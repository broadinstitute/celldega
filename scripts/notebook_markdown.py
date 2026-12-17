"""Write a small Markdown copy of each docs notebook, for AI agents.

An example notebook saves the state of its widgets, so the file and its built
page run to tens of megabytes: too large for an agent to read. This hook
writes the notebook's text, code and short text outputs as Markdown, a few
kilobytes, beside the built page (``<page URL>index.html.md``, the address
https://llmstxt.org proposes), and links it from the top of the page.
``llms.txt`` lists these copies.

Read one notebook from a checkout, without building the docs::

    python scripts/notebook_markdown.py docs/examples/brief_notebooks/Landscape_View_Xenium.ipynb
"""

import json
from pathlib import Path
import posixpath
import re
import sys
from urllib.parse import urljoin


MARKDOWN_NAME = "index.html.md"
DEFAULT_SITE_URL = "https://broadinstitute.github.io/celldega/"
MAX_OUTPUT_LINES = 30
MAX_OUTPUT_CHARS = 2000
REPO_URL = "https://github.com/broadinstitute/celldega/blob/main/"
#: A Markdown link that is not an image: its text and its target.
LINK = re.compile(r"(?<!!)\[([^\]]*)\]\(([^)\s]+)\)")


def _text(value) -> str:
    return "".join(value) if isinstance(value, list) else str(value or "")


def _clip(text: str) -> str:
    """Cut an output to a size worth reading, saying so when lines are left out."""
    text = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", text)  # terminal colors
    lines = text.rstrip().splitlines()
    kept = lines[:MAX_OUTPUT_LINES]
    clipped = "\n".join(kept)[:MAX_OUTPUT_CHARS]
    if len(kept) < len(lines) or len(clipped) < len("\n".join(kept)):
        clipped += f"\n... ({len(lines)} lines in all)"
    return clipped


def _output(output: dict) -> str:
    """One output as Markdown: its text, or a note on what was drawn."""
    kind = output.get("output_type")
    if kind == "stream":
        # Warnings and progress bars say little about what the code does.
        if output.get("name") == "stderr":
            return ""
        return f"```text\n{_clip(_text(output.get('text')))}\n```"
    if kind == "error":
        return f"```text\n{output.get('ename', 'Error')}: {output.get('evalue', '')}\n```"
    data = output.get("data", {})
    if "application/vnd.jupyter.widget-view+json" in data:
        return "*Output: an interactive widget, shown on the notebook's page.*"
    if any(key.startswith("image/") for key in data):
        return "*Output: a figure, shown on the notebook's page.*"
    if "text/plain" in data:
        return f"```text\n{_clip(_text(data['text/plain']))}\n```"
    return ""


def _page_url(docs_path: str, site_url: str) -> str:
    """The built page of a docs file, given its path under the docs folder."""
    stem = posixpath.splitext(docs_path)[0]
    if posixpath.basename(stem) == "index":
        return f"{site_url}/{posixpath.dirname(stem)}/".replace("//", "/").replace(":/", "://")
    return f"{site_url}/{stem}/"


def _absolute_links(text: str, page_url: str, docs_path: str, site_url: str) -> str:
    """Make a cell's relative links absolute, so they also work from the copy.

    A link to a docs file (``.md`` or ``.ipynb``) is relative to the notebook's
    file, as MkDocs reads it; any other relative link is relative to the built page.
    """

    def absolute(match: re.Match) -> str:
        label, target = match.groups()
        if re.match(r"[a-z][a-z0-9+.-]*:|#|/", target, flags=re.I):
            return match.group(0)
        path, hash_, anchor = target.partition("#")
        if path.endswith((".md", ".ipynb")):
            linked = posixpath.normpath(posixpath.join(posixpath.dirname(docs_path), path))
            url = _page_url(linked, site_url)
        else:
            url = urljoin(page_url, path)
        return f"[{label}]({url}{hash_}{anchor})"

    return LINK.sub(absolute, text)


def notebook_markdown(
    path: Path, page_url: str = "", source: str = "", site_url: str = DEFAULT_SITE_URL
) -> str:
    """The notebook's Markdown and code cells, with short text outputs.

    Args:
        path (Path): The notebook file.
        page_url (str): The built page that shows the notebook with its widgets.
            Worked out from ``source`` and ``site_url`` when empty.
        source (str): The notebook's path in the repository, such as
            ``docs/examples/brief_notebooks/Landscape_View_Xenium.ipynb``.
        site_url (str): The docs site, for the notebook's relative links.

    Returns:
        str: Markdown, without widget state or images, its links absolute.
    """
    notebook = json.loads(Path(path).read_text())
    site_url = site_url.rstrip("/")
    # The notebook's path under the docs folder (`source` without its first folder).
    docs_path = source.split("/", 1)[1] if "/" in source else ""
    if not page_url and docs_path:
        page_url = _page_url(docs_path, site_url)
    language = notebook.get("metadata", {}).get("kernelspec", {}).get("language", "python")
    parts = []
    notes = [
        "A plain-text copy of a Celldega example notebook: its text, its code and "
        "its short text outputs. Widgets and figures are left out."
    ]
    if page_url:
        notes.append(f"Rendered, with its widgets: <{page_url}>.")
    if source:
        notes.append(f"Notebook file: <{REPO_URL}{source}>.")
    parts.append("> " + " ".join(notes))
    for cell in notebook.get("cells", []):
        text = _text(cell.get("source")).strip()
        if not text:
            continue
        if cell.get("cell_type") == "markdown":
            parts.append(_absolute_links(text, page_url, docs_path, site_url) if page_url else text)
        elif cell.get("cell_type") == "code":
            parts.append(f"```{language}\n{text}\n```")
            parts.extend(filter(None, (_output(o) for o in cell.get("outputs", []))))
    return "\n\n".join(parts) + "\n"


def _is_notebook(page) -> bool:
    return page.file.src_uri.endswith(".ipynb")


def on_page_content(html, *, page, config, files):
    """Link the Markdown copy from the top of a notebook's page."""
    if not _is_notebook(page):
        return html
    return (
        '<p class="notebook-markdown-link">'
        f'<a href="{MARKDOWN_NAME}">Plain-text copy of this notebook</a> '
        "(Markdown, for AI agents and quick reading).</p>" + html
    )


def on_post_page(output, *, page, config):
    """Write the Markdown copy beside a notebook's built page."""
    if _is_notebook(page):
        site_url = (config.site_url or DEFAULT_SITE_URL).rstrip("/")
        page_url = f"{site_url}/{page.url}"
        source = f"{Path(config.docs_dir).name}/{page.file.src_uri}"
        target = Path(config.site_dir, page.file.dest_uri).parent / MARKDOWN_NAME
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            notebook_markdown(Path(page.file.abs_src_path), page_url, source, site_url)
        )
    return output


if __name__ == "__main__":
    for name in sys.argv[1:]:
        # A path from the repository root gives the notebook's page and its links.
        in_repo = Path(name).resolve().as_posix().partition("/docs/")[2]
        sys.stdout.write(notebook_markdown(Path(name), source=f"docs/{in_repo}" if in_repo else ""))
