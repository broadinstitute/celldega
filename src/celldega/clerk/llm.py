"""Talk to Claude via the local ``claude`` CLI (kernel-side, no API key).

The Clerk widget runs in the browser (JS) but the ``claude`` CLI is only reachable from
the kernel, so all inference happens here in Python. We shell out to the CLI rather than
using an API key -- this reuses the user's existing Claude Code authentication. The user
only needs the ``claude`` CLI installed and logged in once; no terminal session has to be
open while Clerk runs.

Two invocation modes (see :func:`run_claude`):

* text-only -- ``claude -p "<prompt>" --output-format json``; the answer is the
  ``result`` field of the emitted JSON object.
* with an image -- ``claude -p --input-format stream-json --output-format stream-json
  --verbose``; a single JSONL user message (with a base64 ``image`` content block) is
  written to stdin, and the answer is the ``result`` field of the final
  ``{"type": "result", ...}`` line. Nothing is written to disk.

Reasoning is single-shot with no tools: Celldega pre-gathers the evidence (gene list,
Enrichr terms, the Landscape raster, free-text context) and bundles it into one prompt.

Every call is isolated from the user's Claude Code setup (see :data:`ISOLATION_FLAGS`):
Clerk's own system prompt replaces Claude Code's, no tools or MCP servers are available,
the user's settings and hooks are not loaded, nothing is saved as a session, and the CLI
runs in a throwaway working directory so no project ``CLAUDE.md`` or memory is picked up.
Only the CLI's login is shared.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import uuid

from .prompts import (
    ACTIONS_FENCE,
    FINDINGS_FENCE,
    SYSTEM_PROMPT,
    VIEWS_FENCE,
    actions_help,
    relabel_views,
)
from .settings import VIEW_KEYS


DEFAULT_TIMEOUT = 180

# Reasoning effort levels the `claude` CLI accepts (``--effort``).
EFFORT_LEVELS = ("low", "medium", "high", "xhigh", "max")

# Flags that keep each call independent of the user's Claude Code configuration. Clerk's
# system prompt is passed separately via ``--system-prompt``.
ISOLATION_FLAGS = (
    "--tools",
    "",  # no built-in tools
    "--strict-mcp-config",  # ignore the user's MCP servers (none are passed)
    "--no-session-persistence",  # don't save Clerk calls as resumable sessions
    "--setting-sources",
    "",  # skip user/project/local settings, including hooks
)
# A Session (one question and its follow-up rounds) is saved while it is open so it
# can be resumed, then deleted (Session.close).
SESSION_ISOLATION_FLAGS = tuple(f for f in ISOLATION_FLAGS if f != "--no-session-persistence")

# Belt and braces on top of the throwaway working directory: the CLI's switches that
# turn off memory and CLAUDE.md loading. (The CLI still adds the account's email and
# today's date to the context; nothing about earlier work or data.)
ISOLATION_ENV = {
    "CLAUDE_CODE_DISABLE_AUTO_MEMORY": "1",
    "CLAUDE_CODE_DISABLE_CLAUDE_MDS": "1",
}

# The instructions live in prompts.py; re-exported here for convenience.
CLUSTERGRAM_ACTIONS_HELP = actions_help(clustergram=True)

# How much of the conversation goes with each question: the last N questions (each
# with Clerk's replies and actions), within a character budget. 40k characters is
# about 10k tokens. Sent once per question (follow-up rounds resume the session), so a
# longer memory costs little. Clerk sets these per panel (history_questions /
# history_chars).
MAX_HISTORY_QUESTIONS = 10
MAX_HISTORY_CHARS = 40_000
# An action's detail (what it produced, e.g. an analysis notebook's results) kept in
# the history, in characters.
MAX_HISTORY_DETAIL = 3000
# Cap on a briefing (earlier work the scientist shares with Clerk), in characters.
MAX_BRIEFING_CHARS = 60_000


class ClerkBackendError(RuntimeError):
    """Raised when the ``claude`` CLI is unavailable or returns an error."""


LOGIN_HELP = (
    "Clerk needs you to log in to Claude once on this machine: open a terminal where "
    "the kernel runs and run `claude auth login`, then sign in through the page it "
    "opens (or the link it prints). The CLI remembers the login; Celldega never sees "
    "or stores it. Check with `dega.clerk.claude_auth_status()`."
)


def claude_available() -> bool:
    """Return True if the ``claude`` CLI is on PATH."""
    return shutil.which("claude") is not None


def claude_auth_status(timeout: float = 15) -> dict:
    """Report whether the local ``claude`` CLI is logged in, without a model call.

    Runs ``claude auth status --json``. Account details such as the email address and
    organization are deliberately dropped so they don't end up in notebook output.

    Args:
        timeout: Seconds before the check gives up.

    Returns:
        dict: ``logged_in`` (bool), plus ``auth_method`` and ``subscription_type`` when
        the CLI reports them, or ``error`` when the check itself failed.
    """
    if not claude_available():
        return {
            "logged_in": False,
            "error": "The 'claude' CLI was not found on PATH. Install Claude Code first.",
        }
    try:
        proc = subprocess.run(
            ["claude", "auth", "status", "--json"],
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except (subprocess.TimeoutExpired, OSError) as exc:
        return {"logged_in": False, "error": f"Could not check the login status: {exc}"}
    try:
        data = json.loads(proc.stdout or "{}")
    except json.JSONDecodeError:
        detail = (proc.stderr or proc.stdout or "").strip()
        return {"logged_in": False, "error": detail or "Unrecognized 'claude auth status' output."}
    return {
        "logged_in": bool(data.get("loggedIn")),
        "auth_method": data.get("authMethod") or "",
        "subscription_type": data.get("subscriptionType") or "",
    }


def build_prompt(
    question: str,
    gene_list: list[str] | None = None,
    enrichr_terms: list[dict] | None = None,
    info: str = "",
    has_image: bool = False,
    history: list[dict] | None = None,
    clustergram_state: dict | None = None,
    notes: list[str] | None = None,
    enrich_state: dict | None = None,
    yearbook_state: dict | None = None,
    actions_help: str | None = None,
    lookups: list[str] | None = None,
    landscape_state: dict | None = None,
    neighborhoods: list[dict] | None = None,
    briefing: str = "",
    history_questions: int | None = None,
    history_chars: int | None = None,
    matrix_states: dict[str, dict] | None = None,
    matrices: list[dict] | None = None,
    has_yearbook_image: bool = False,
    attachments: list[dict] | None = None,
) -> str:
    """Assemble the prompt for one question from the gathered evidence.

    Args:
        question: The user's free-form question.
        gene_list: Marker / differentially expressed genes for the cluster.
        enrichr_terms: Pre-fetched Enrichr results, each a dict with at least
            ``name`` and (optionally) ``score`` / ``genes`` keys.
        info: Any extra free-text context (dataset, cluster id, notes).
        has_image: Whether a Landscape raster is attached to the message.
        has_yearbook_image: Whether the Yearbook's portraits are attached (after the
            Landscape raster, when both are).
        history: Earlier turns, ``[{"role": "user" | "assistant", "content": ...}]``.
            Error entries are skipped; only the most recent questions are kept (see
            ``history_questions`` / ``history_chars``).
        clustergram_state: A Clustergram snapshot (``Clustergram.latest_state``) of
            what the scientist is looking at; see :func:`format_clustergram_state`.
        notes: Short notes about the evidence, e.g. that a linked view didn't reply.
        enrich_state: An Enrich snapshot (``Enrich.latest_state``) of the enrichment
            results on screen; see :func:`format_enrich_state`.
        yearbook_state: A Yearbook snapshot's observed state (its query, page and
            cells); see :func:`format_yearbook_state`.

        actions_help: How Clerk may change the linked views (e.g.
            :data:`CLUSTERGRAM_ACTIONS_HELP`); omitted when nothing can be changed.
        lookups: Results of lookups Clerk asked for (markers, Enrichr, PubMed).
        landscape_state: A Landscape snapshot (``Landscape.latest_state``).
        neighborhoods: Drawn neighborhoods (``Landscape.neighborhood_summary()``).
        briefing: Earlier work the scientist chose to share (Markdown), e.g. from an
            exported Clerk record; capped at :data:`MAX_BRIEFING_CHARS`.
        history_questions: How many recent questions of ``history`` to include
            (default :data:`MAX_HISTORY_QUESTIONS`).
        history_chars: Character budget for ``history`` (default
            :data:`MAX_HISTORY_CHARS`).
        matrix_states: For a Clustergram with several matrices, summaries of those
            not on screen (``{name: state}``, see :mod:`celldega.clerk.matrices`).
        matrices: The Clustergram's matrices, ``[{name, description, on_screen,
            rows, cols}]``, listed with their descriptions (see :func:`format_matrices`).
        attachments: Snapshots the scientist sent with the question, each
            ``{"title", "note", "widget", "state"}`` (see
            :func:`format_attachments`); their images follow the views' screenshots.
    """
    parts: list[str] = []

    transcript = _format_history(history, history_questions, history_chars)
    if transcript:
        parts += ["## Conversation so far", transcript, ""]

    if info:
        parts += ["## Context", info.strip(), ""]

    if briefing and briefing.strip():
        text = briefing.strip()
        if len(text) > MAX_BRIEFING_CHARS:
            text = text[:MAX_BRIEFING_CHARS] + "\n\n[briefing truncated]"
        parts += [
            "## Earlier work (shared by the scientist)",
            "Conclusions from earlier sessions. Treat them as claims to check against "
            "the evidence below, not as evidence; say when you rely on them.",
            "",
            text,
            "",
        ]

    if gene_list:
        parts += [
            "## Marker / DE genes",
            ", ".join(str(g) for g in gene_list),
            "",
        ]

    lines = _enrichr_lines(enrichr_terms)
    if lines:
        parts += ["## Enrichr enrichment (top terms)", *lines, ""]

    landscape_text = format_landscape_state(landscape_state, neighborhoods)
    if landscape_text:
        parts += ["## Landscape (what the scientist sees)", landscape_text, ""]

    matrices_text = format_matrices(matrices)
    if matrices_text:
        parts += ["## Clustergram matrices", matrices_text, ""]

    clustergram_text = format_clustergram_state(clustergram_state)
    if clustergram_text:
        parts += [
            f"## Clustergram (what the scientist sees){_matrix_suffix(clustergram_state)}",
            clustergram_text,
            "",
        ]

    for title, text in _matrix_sections(matrix_states):
        parts += [f"## {title}", text, ""]

    enrich_text = format_enrich_state(enrich_state)
    if enrich_text:
        parts += ["## Enrich: enrichment results on screen", enrich_text, ""]

    yearbook_text = format_yearbook_state(yearbook_state)
    if yearbook_text:
        parts += ["## Yearbook (what the scientist sees)", yearbook_text, ""]

    parts += _images_section(has_image, has_yearbook_image, attached=len(attachments or ()))
    parts += format_attachments(attachments)

    if notes:
        parts += ["## Evidence notes", *(f"- {note}" for note in notes), ""]

    if lookups:
        parts += ["## Lookup results", *lookups, ""]

    if actions_help:
        parts += ["## Looking things up and changing views", actions_help, ""]

    parts += ["## Question", question.strip() or "Interpret this cluster."]
    return "\n".join(parts)


#: Value-table caps for a matrix not on screen: a clusters x clusters matrix of up
#: to 40 clusters is shown whole.
MATRIX_VALUE_ROWS = 40
MATRIX_VALUE_COLS = 40


def matrix_title(name: str) -> str:
    """How a Clustergram matrix not on screen is titled to Clerk."""
    return f"Clustergram matrix '{name}'"


def _matrix_suffix(state: dict | None) -> str:
    """``": matrix 'name'"`` for a snapshot of one of several matrices."""
    name = (state or {}).get("matrix")
    return f": matrix '{name}'" if name else ""


def _matrix_sections(states: dict[str, dict] | None) -> list[tuple[str, str]]:
    """``(title, text)`` for each matrix not on screen with something to show."""
    sections = []
    for name, state in (states or {}).items():
        text = format_clustergram_state(
            state, max_value_rows=MATRIX_VALUE_ROWS, max_value_cols=MATRIX_VALUE_COLS
        )
        if text:
            sections.append((f"{matrix_title(name)} (not on screen)", text))
    return sections


def format_matrices(matrices: list[dict] | None) -> str:
    """The matrices of a Clustergram with several, what each one is, and which is on
    screen ("" for a Clustergram with one matrix)."""
    if not matrices or len(matrices) < 2:
        return ""
    lines = [
        "The Clustergram holds several matrices about the same objects; the scientist "
        "switches between them with its dropdown. Values mean different things in "
        "each: read every matrix by its description.",
    ]
    for matrix in matrices:
        status = "on screen" if matrix.get("on_screen") else "not on screen, summarized below"
        size = ""
        if matrix.get("rows") is not None and matrix.get("cols") is not None:
            size = f"; {int(matrix['rows']):,} rows x {int(matrix['cols']):,} columns"
        line = f"- '{matrix.get('name')}' ({status}{size})"
        if matrix.get("description"):
            line += f": {matrix['description']}"
        lines.append(line)
    return "\n".join(lines)


def _enrichr_lines(enrichr_terms: list[dict] | None) -> list[str]:
    lines = []
    for t in enrichr_terms or []:
        name = t.get("name") if isinstance(t, dict) else str(t)
        if not name:
            continue
        score = t.get("score") if isinstance(t, dict) else None
        genes = t.get("genes") if isinstance(t, dict) else None
        suffix = ""
        if score is not None:
            suffix += f" (score {float(score):.2f})"
        if genes:
            overlap = ", ".join(str(g) for g in genes[:8])
            suffix += f" [{overlap}]"
        lines.append(f"- {name}{suffix}")
    return lines


_SELECTION_MODES = {
    "viewport": "on screen",
    "ranked": "top of the current order",
    "names": "requested",
}


def _annotated(names: list[str], attributes: list[dict]) -> list[str]:
    """``name [attr=value, ...]`` for each item, skipping empty or redundant values."""
    out = []
    for i, name in enumerate(names):
        notes = []
        for attr in attributes:
            values = attr.get("values") or []
            value = values[i] if i < len(values) else None
            if value in (None, "", "NA", "nan") or str(value) == str(name):
                continue
            notes.append(f"{attr.get('name')}={value}")
        out.append(f"{name} [{', '.join(notes)}]" if notes else str(name))
    return out


#: Most names of a Clustergram crop listed.
MAX_CROP_LISTED = 40


def _rounded(value, digits: int = 4):
    """Numbers (or lists of them) to ``digits`` significant digits, for the prompt."""
    if isinstance(value, list | tuple):
        return [_rounded(v, digits) for v in value]
    if isinstance(value, int | float) and not isinstance(value, bool):
        return float(f"{value:.{digits}g}")
    return value


def format_clustergram_state(
    state: dict | None, *, max_value_rows: int = 25, max_value_cols: int = 20
) -> str:
    """Render a Clustergram snapshot (``Clustergram.latest_state``) as compact text.

    Lists the visible rows and columns with their attributes, the order, marker level,
    dendrogram groups and selection, plus a capped table of values (and dot sizes).
    Returns ``""`` for an empty snapshot.
    """
    if not state:
        return ""
    lines: list[str] = []

    for axis_key, label in (("cols", "Columns"), ("rows", "Rows")):
        axis = state.get(axis_key) or {}
        names = [str(n) for n in axis.get("names") or []]
        if not names:
            continue
        mode = _SELECTION_MODES.get(axis.get("selection_mode"), "selected")
        order = (axis.get("order") or {}).get("label") or "unknown"
        count = f"{axis.get('total', len(names))} {mode}"
        if axis.get("displayed") is not None and axis.get("count") is not None:
            count += f" of {axis['displayed']} shown ({axis['count']} total)"
        more = f", +{axis['total'] - len(names)} more not listed" if axis.get("truncated") else ""
        lines.append(f"{label} ({count}; order: {order}{more}):")
        lines.append("  " + "; ".join(_annotated(names, axis.get("attributes") or [])))
        if axis.get("added"):
            lines.append(
                f"{label} added because they were asked about (may be off screen): "
                + ", ".join(str(n) for n in axis["added"])
            )
        if axis.get("missing"):
            lines.append(
                f"Asked about but not in the Clustergram {label.lower()}: "
                + ", ".join(str(n) for n in axis["missing"])
            )

        groups = axis.get("groups") or {}
        cut = groups.get("cut_percent")
        if groups.get("groups"):
            rendered = [
                f"{g['name']} ({g.get('size', len(g.get('members', [])))}): "
                + ", ".join(g.get("members") or [])
                for g in groups["groups"]
            ]
            head = f"{label} dendrogram groups" + (f" at {cut}% cut" if cut is not None else "")
            more = (
                f" (+{groups['n_groups'] - len(groups['groups'])} more groups)"
                if groups.get("truncated") and groups.get("n_groups")
                else ""
            )
            lines.append(f"{head}: " + " | ".join(rendered) + more)
        elif cut is not None:
            lines.append(f"{label} dendrogram cut at {cut}%")

    camera = state.get("view")
    if isinstance(camera, dict) and camera.get("target") is not None:
        lines.append(
            f"Heatmap camera: target {_rounded(camera.get('target'))}, zoom "
            f"{_rounded(camera.get('zoom'))} (zoom 0 shows the whole matrix)"
        )
    crop = state.get("crop") or {}
    crop_counts = (state.get("selection") or {}).get("crop") or {}
    for axis, label in (("row", "rows"), ("col", "columns")):
        names = [str(n) for n in crop.get(axis) or []]
        if names:
            shown = ", ".join(names[:MAX_CROP_LISTED])
            more = f", +{len(names) - MAX_CROP_LISTED} more" if len(names) > MAX_CROP_LISTED else ""
            lines.append(f"Cropped to {len(names)} {label}: {shown}{more}")
        elif crop_counts.get(axis):
            lines.append(f"Cropped to {crop_counts[axis]} {label}")

    level = state.get("marker_level")
    if level:
        current = level.get("current")
        unit = "markers per cluster" if level.get("unit") == "per_cluster" else "rows"
        shown = f"top {current} {unit}" if current is not None else "all rows"
        lines.append(f"Marker level (DIM slider): {shown}; levels: {level.get('levels')}")
    cluster_markers = state.get("cluster_markers")
    if cluster_markers:
        lines.append(
            "Ranked markers by cluster (rank_genes_groups, best first; value/dot size in "
            "that cluster):"
        )
        for entry in cluster_markers:
            if not entry.get("found"):
                lines.append(f"  {entry.get('cluster')}: no ranked markers")
                continue
            genes = []
            for gene in entry.get("genes") or []:
                value = gene.get("value")
                text = f"{gene['name']} {value:.2f}" if value is not None else str(gene["name"])
                if gene.get("size") is not None:
                    text += f"/{gene['size']:.2f}"
                genes.append(text)
            lines.append(f"  {entry.get('cluster')}: " + ", ".join(genes))
    elif state.get("marker_ranking"):
        lines.append("Ranked markers per cluster are available (lookup.markers).")
    display = state.get("display") or {}
    if display.get("mode"):
        mode = display["mode"] + (f", {display['size'].upper()}" if display.get("size") else "")
        focus = f"; zoomed to {display['focused_row']}" if display.get("focused_row") else ""
        lines.append(f"Display: {mode}{focus}")

    selection = state.get("selection") or {}
    click = selection.get("click")
    if click and click.get("type"):
        lines.append(f"Last click: {click['type']} {click.get('value')}")
    for key, label in (
        ("selected_genes", "Selected genes"),
        ("enrich_term_genes", "Genes in the selected Enrich term"),
    ):
        if selection.get(key):
            lines.append(f"{label}: " + ", ".join(selection[key]))
    group = selection.get("dendro_group")
    if group and group.get("members"):
        lines.append(
            f"Selected dendrogram group ({group.get('axis')} {group.get('name')}): "
            + ", ".join(group["members"])
        )

    block = state.get("values") or {}
    values = block.get("values") or []
    rows_state = state.get("rows") or {}
    all_rows = [str(n) for n in rows_state.get("names") or []]
    all_cols = [str(n) for n in (state.get("cols") or {}).get("names") or []]
    col_names = all_cols[:max_value_cols]
    # Rows asked about always make the table; fill the rest from the selection.
    added = {str(n) for n in rows_state.get("added") or []}
    asked_idx = [i for i, n in enumerate(all_rows) if n in added]
    added_idx = asked_idx[:max_value_rows]
    other_idx = [i for i, n in enumerate(all_rows) if n not in added]
    row_idx = sorted(other_idx[: max(0, max_value_rows - len(added_idx))] + added_idx)
    if values and row_idx and col_names:
        sizes = block.get("sizes")

        def cell(i, j):
            value = values[i][j] if i < len(values) and j < len(values[i]) else None
            text = "." if value is None else f"{value:.2f}"
            if sizes:
                size = sizes[i][j] if i < len(sizes) and j < len(sizes[i]) else None
                text += "" if size is None else f"/{size:.2f}"
            return text

        caption = "Values as displayed (often row z-scores)"
        if sizes:
            caption += " / dot size (often fraction of cells expressing)"
        lines.append(f"{caption}, rows x columns:")
        lines.append("\t".join(["", *col_names]))
        lines.extend(
            "\t".join([all_rows[i], *(cell(i, j) for j in range(len(col_names)))]) for i in row_idx
        )
        # Say what the table leaves out, so missing values aren't read as absent.
        cut = []
        if len(row_idx) < len(all_rows):
            cut.append(f"{len(row_idx)} of the {len(all_rows)} rows")
        if len(col_names) < len(all_cols):
            cut.append(f"the first {len(col_names)} of the {len(all_cols)} columns")
        if cut:
            lines.append(
                f"(The table holds {' and '.join(cut)} listed above. For others, look up "
                "the genes, or crop the Clustergram to the columns.)"
            )
        left_out = [all_rows[i] for i in asked_idx[max_value_rows:]]
        if left_out:
            lines.append("Asked about but left out of the table: " + ", ".join(left_out))

    return "\n".join(lines)


def format_landscape_state(state: dict | None, neighborhoods: list[dict] | None = None) -> str:
    """Render a Landscape snapshot (``Landscape.latest_state``) and drawn neighborhoods
    (``Landscape.neighborhood_summary()``) as compact text."""
    lines: list[str] = []
    if state:
        view = state.get("view_state") or {}
        target = view.get("target")
        camera = (
            f"; camera at ({target[0]}, {target[1]}), zoom {view.get('zoom')}"
            if target and len(target) >= 2
            else ""
        )
        lines.append(f"Space: {state.get('space') or 'unknown'}{camera}")
        dataset = state.get("dataset")
        if isinstance(dataset, dict) and dataset.get("name"):
            lines.append(
                f"Dataset shown: {dataset['name']} (one of {dataset.get('total') or 'several'}); "
                "the cells, clusters and genes here are its"
            )
        if state.get("cell_attribute"):
            lines.append(
                f"Cells shown by {state['cell_attribute']} (not their clusters): the "
                "categories named here are its"
            )
        layers = state.get("layers")
        if isinstance(layers, dict) and layers:
            # Whether transcripts were loaded by TRX at intermediate zoom is said
            # with the transcripts, not as a layer of its own.
            on_demand = bool(layers.get("transcripts_on_demand"))
            shown = ", ".join(
                f"{name} {'on' if on else 'off'}"
                + (
                    " (loaded on demand at this zoom)"
                    if name == "transcripts" and on_demand
                    else ""
                )
                for name, on in layers.items()
                if name != "transcripts_on_demand"
            )
            if state.get("image_source") == "he":
                shown += "; the image is the H&E"
            lines.append(f"Layers: {shown}")
        channels = state.get("channels")
        if isinstance(channels, dict) and channels:
            lines.append(
                "Image channels: "
                + ", ".join(
                    f"{name} ({'on' if (channel or {}).get('visible', True) else 'off'}"
                    + (
                        f", intensity {channel['intensity']:g}"
                        if isinstance((channel or {}).get("intensity"), int | float)
                        else ""
                    )
                    + ")"
                    for name, channel in list(channels.items())[:12]
                )
            )
        sliders = _format_sliders(state.get("sliders"))
        if sliders:
            lines.append(f"Sliders: {sliders}")
        color_by = state.get("color_by")
        if color_by and color_by != "cluster":
            lines.append(f"Cells colored by gene expression: {color_by}")
        elif state.get("selected_clusters"):
            lines.append("Highlighted clusters: " + ", ".join(state["selected_clusters"]))
        else:
            lines.append("Cells colored by cluster; nothing selected")
        if isinstance(state.get("selected_cells"), int) and state["selected_cells"]:
            lines.append(f"Selected cells: {state['selected_cells']} (drawn highlighted)")
        viewport = state.get("viewport") or {}
        if viewport.get("clusters"):
            lines.append(
                "Cells in view by cluster: "
                + ", ".join(f"{c['name']} ({c['value']:g})" for c in viewport["clusters"])
            )
        if viewport.get("genes"):
            summary = viewport.get("gene_summary") or {}
            mode = summary.get("mode")
            caption = {
                "estimate": "Estimated genes in view from cell-type means",
                "dataset": "Whole-dataset genes (not specific to this field of view)",
                "whole": "Whole-dataset genes (all cells are in view)",
                "unavailable": "Gene bars (current viewport summary unavailable)",
            }.get(mode, "Gene bars (scope and method not recorded)")
            if summary.get("units"):
                caption += f" [{summary['units']}]"
            lines.append(
                caption
                + ": "
                + ", ".join(f"{g['name']} ({g['value']:g})" for g in viewport["genes"])
            )
            if summary.get("status"):
                lines.append(str(summary["status"]))
    for nbhd in neighborhoods or []:
        mix = ", ".join(
            f"{c['name']} {round(100 * c['fraction'])}%" for c in nbhd.get("clusters") or []
        )
        lines.append(
            f"Drawn neighborhood {nbhd.get('name') or '(unnamed)'} ({nbhd.get('space')}): "
            f"{nbhd.get('n_cells', 0)} cells" + (f"; clusters {mix}" if mix else "")
        )
    return "\n".join(lines)


_SLIDER_NAMES = {"cell": "cell size", "nbhd": "neighborhood opacity", "trx": "transcript"}


def _format_sliders(sliders) -> str:
    """A Landscape's sliders (``{"cell": 30, "trx": {"size": 50, ...}}``) as text."""
    if not isinstance(sliders, dict):
        return ""
    parts = []
    for key, value in sliders.items():
        name = _SLIDER_NAMES.get(key, str(key))
        if isinstance(value, dict):
            parts += [
                f"{name} {part} {number:g}"
                for part, number in value.items()
                if isinstance(number, int | float) and not isinstance(number, bool)
            ]
        elif isinstance(value, int | float) and not isinstance(value, bool):
            parts.append(f"{name} {value:g}")
    return ", ".join(parts)


def _region_shape(elongation) -> str:
    """A region's shape in words, from its elongation (longest over shortest spread)."""
    try:
        value = float(elongation)
    except (TypeError, ValueError):
        return "shape unknown"
    if not value < 3:  # also infinite: cells in a line
        return f"elongated (elongation {value:.3g})"
    return f"{'oval' if value >= 1.6 else 'round'} (elongation {value:.2g})"


#: Most categories of a region's composition listed.
MAX_REGION_COMPOSITION = 6


def format_regions(
    *,
    query,
    regions: list[dict],
    matched: int,
    total: int,
    radius: list,
    spacing: list,
    min_cells: int,
    found: int,
    by: str | None,
) -> str:
    """A regions lookup's result as text for Clerk: what matched, how cells were
    linked, and each region listed (its size, center, shape and the cells inside
    it), with how to show one. Positions are in the AnnData's ``obsm["spatial"]``
    units; only these summaries are sent, never cell values or positions.

    Args:
        query: The query, as Clerk wrote it.
        regions: The regions listed, each with ``name``, ``dataset``, ``n_cells``,
            ``n_inside``, ``x``, ``y``, ``width``, ``height``, ``area``,
            ``elongation`` and ``composition`` (``{category: share}``).
        matched: Cells the query matched.
        total: Cells in the AnnData.
        radius: The linking radius per dataset.
        spacing: The typical distance between neighboring cells, per dataset.
        min_cells: Fewest matching cells in a region.
        found: Regions found (more than listed when capped).
        by: The obs column the composition counts.
    """
    wanted = json.dumps(query, separators=(",", ":"))
    if len(wanted) > 300:
        wanted = wanted[:297] + "..."
    head = f"Regions lookup: {matched:,} of {total:,} cells match the query {wanted}"
    if not matched:
        return head + "; no regions."
    radii = sorted({float(f"{r:.3g}") for r in radius if r})
    gaps = [s for s in spacing if s]
    how = f"{radii[0]:g}" if len(radii) == 1 else "from " + " to ".join(f"{r:g}" for r in radii)
    if len(radii) == 1 and len(gaps) == 1:
        how += (
            f" ({radii[0] / gaps[0]:.1f}x the typical distance between neighboring cells, "
            f"{gaps[0]:.3g})"
        )
    head += (
        f". Matching cells within {how} of each other are linked (positions in the "
        f"AnnData's obsm['spatial'] units); "
    )
    if not found:
        return head + (
            f"no group of at least {min_cells} lies together. A larger radius or a "
            "smaller min_cells finds looser groups."
        )
    head += f"{found} region{'s' if found != 1 else ''} of at least {min_cells}"
    if len(regions) < found:
        head += f", the {len(regions)} largest listed"
    lines = [head + ":"]
    for region in regions:
        where = f" (dataset {region['dataset']})" if region.get("dataset") else ""
        mix = ", ".join(
            f"{name} {round(100 * share)}%"
            for name, share in list((region.get("composition") or {}).items())[
                :MAX_REGION_COMPOSITION
            ]
        )
        lines.append(
            f"- {region['name']}{where}: {int(region['n_cells'])} matching cells, "
            f"{int(region['n_inside'])} cells inside its outline; "
            f"{region['width']:.3g} x {region['height']:.3g} across, centered at "
            f"({region['x']:.4g}, {region['y']:.4g}); {_region_shape(region['elongation'])}"
            + (f"; inside by {by}: {mix}" if mix else "")
        )
    name = regions[0]["name"]
    lines.append(
        f'Show a region on the Landscape with "zoom_to": {{"region": "{name}"}}, or '
        f'select its matching cells with "selected_cells": {{"region": "{name}"}}.'
    )
    if any(region.get("dataset") for region in regions):
        lines.append(
            "A region can be shown only while the Landscape shows its dataset (the "
            "Landscape state names the dataset shown); for a region of another dataset, "
            "ask the scientist to bring that dataset into view."
        )
    return "\n".join(lines)


def format_dataset_portraits(options: dict | None, *, max_names: int = 30) -> str:
    """Say what the portraits of a Yearbook of datasets are, from the options it
    was made with (``entity="dataset"``, as a Snapshot's source records them).

    Such a Yearbook is drawn as a Landscape is, and its state is a Landscape's
    (:func:`format_landscape_state`), not that of portraits of cells
    (:func:`format_yearbook_state`): this is the line that goes before it.

    Args:
        options: The Yearbook's constructor options: ``base_urls`` (its datasets),
            ``color`` (the cell attributes of a multiverse Yearbook) and
            ``color_labels`` (their titles).
        max_names: Most portraits named.

    Returns:
        str: One sentence, e.g. that there is a portrait per dataset and which
        they are; "" when the options name neither datasets nor attributes.
    """
    options = options if isinstance(options, dict) else {}

    def listed(names: list[str]) -> str:
        more = f", +{len(names) - max_names} more" if len(names) > max_names else ""
        return ", ".join(names[:max_names]) + more

    datasets = [entry for entry in options.get("base_urls") or [] if isinstance(entry, dict)]
    if len(datasets) > 1:
        names = [
            str(entry.get("short_label") or entry.get("label") or f"DS-{position + 1}")
            for position, entry in enumerate(datasets)
        ]
        return (
            f"A Yearbook of {len(names)} portraits, one per dataset ({listed(names)}), "
            "under one camera. What follows is of the dataset in focus."
        )
    colors = [str(color) for color in options.get("color") or []]
    if not colors:
        return ""
    labels = options.get("color_labels") if isinstance(options.get("color_labels"), dict) else {}
    titled = [
        f"{labels[color]} ({color})" if labels.get(color) not in (None, "", color) else color
        for color in colors
    ]
    if len(colors) == 1:
        return f"A Yearbook with one portrait of a dataset, its cells shown by {titled[0]}."
    return (
        f"A multiverse Yearbook: {len(colors)} portraits of one dataset under one camera, "
        f"each showing its cells by another attribute ({listed(titled)}). What follows is "
        "the view they share."
    )


def format_yearbook_state(state: dict | None, *, max_cells: int = 30) -> str:
    """Render a Yearbook snapshot (its query, page and the cells shown) as short text.

    A Yearbook is a grid of portraits of single cells, chosen by a query (a cluster's
    cells, ranked by a gene's expression when one is given), a page at a time.
    """
    if not state:
        return ""
    query = state.get("query") or {}
    cluster = (query.get("cluster") or {}) if isinstance(query.get("cluster"), dict) else {}
    parts = []
    if cluster.get("value") not in (None, ""):
        parts.append(f"cells of cluster {cluster['value']}")
    if query.get("gene"):
        parts.append(f"ranked by {query['gene']} expression (highest first)")
    selection = state.get("selection") or {}
    if not parts and selection:
        parts.append(
            "cells selected from the AnnData with the query "
            + json.dumps(selection.get("query"), separators=(",", ":"))
            + " and sampler "
            + json.dumps(selection.get("sampler"), separators=(",", ":"))
        )
    cells = [str(c) for c in state.get("cells") or []]
    lines = [
        "A grid of single-cell portraits: "
        + (", ".join(parts) if parts else "no query")
        + f"; {len(cells)} cells, page {int(state.get('page') or 0) + 1}."
    ]
    if cells:
        shown = ", ".join(cells[:max_cells]) + (
            f", +{len(cells) - max_cells}" if len(cells) > max_cells else ""
        )
        lines.append(f"Cells: {shown}")
    selected = [str(c) for c in state.get("selected_cells") or []]
    if selected:
        lines.append("Selected by the scientist: " + ", ".join(selected[:max_cells]))
    display = state.get("display") or {}
    if display.get("genes"):
        # Each gene's transcripts are dots in its own color (in the portraits' image).
        colors = state.get("gene_colors") or {}
        lines.append(
            "Colored by: "
            + ", ".join(
                f"{gene} (transcripts {colors[gene]})" if gene in colors else str(gene)
                for gene in map(str, display["genes"])
            )
        )
    return "\n".join(lines)


def describe_anndata(
    adata, *, max_columns: int = 24, max_categories: int = 40, max_genes: int = 300
) -> str:
    """Describe an AnnData's cells for selecting them: its size, its genes (all of
    them up to ``max_genes``), whether its values look like counts, and each ``obs``
    column with its categories or numeric range ("" without an AnnData)."""
    if adata is None or not hasattr(adata, "obs"):
        return ""
    import pandas as pd

    obs = adata.obs
    genes = [str(g) for g in list(getattr(adata, "var_names", []))]
    if len(genes) <= max_genes:
        named = "genes: " + ", ".join(genes)
    else:
        named = f"genes like {', '.join(genes[:20])} (+{len(genes) - 20} more)"
    parts = [f"{adata.n_obs} cells x {adata.n_vars} genes{_value_kind(adata)}; {named}."]
    parts.append("obs columns:")
    for name in list(obs.columns)[:max_columns]:
        column = obs[name]
        if isinstance(column.dtype, pd.CategoricalDtype) or column.dtype == object:
            values = pd.Series(column).dropna().astype(str).unique()
            shown = ", ".join(sorted(values, key=_natural_key)[:max_categories])
            more = f", +{len(values) - max_categories}" if len(values) > max_categories else ""
            parts.append(f"- {name}: {len(values)} values ({shown}{more})")
        elif pd.api.types.is_bool_dtype(column):
            parts.append(f"- {name}: true/false")
        elif pd.api.types.is_numeric_dtype(column):
            low, high = column.min(), column.max()
            parts.append(f"- {name}: numbers {low:.4g} to {high:.4g}")
    if len(obs.columns) > max_columns:
        parts.append(f"- +{len(obs.columns) - max_columns} more columns")
    graph = _describe_graph(adata)
    if graph:
        parts.append(graph)
    positions = _describe_positions(adata)
    if positions:
        parts.append(positions)
    return "\n".join(parts)


def _describe_positions(adata, key: str = "spatial") -> str:
    """One line about the AnnData's cell positions: their extent, never the
    positions ("" without them)."""
    import numpy as np

    obsm = getattr(adata, "obsm", None)
    try:
        if obsm is None or key not in obsm:
            return ""
        xy = np.asarray(obsm[key])[:, :2].astype(float)
        low, high = np.nanmin(xy, axis=0), np.nanmax(xy, axis=0)
    except Exception:  # unusual or backed arrays: say nothing
        return ""
    return (
        f"cell positions (obsm '{key}'; x {low[0]:.4g} to {high[0]:.4g}, y {low[1]:.4g} "
        f"to {high[1]:.4g}): find where chosen cells gather with a regions lookup."
    )


def _describe_graph(adata, key: str = "spatial_connectivities") -> str:
    """One line about the AnnData's spatial neighbor graph and how to select by it
    ("" without one). Only its size is described, never its values."""
    import numpy as np

    obsp = getattr(adata, "obsp", None)
    try:
        if obsp is None or key not in obsp:
            return ""
        graph = obsp[key]
        degree = np.diff(graph.tocsr().indptr) if hasattr(graph, "tocsr") else None
    except Exception:  # unusual or backed matrices: say nothing
        return ""
    params = ((getattr(adata, "uns", {}) or {}).get("spatial_neighbors") or {}).get("params") or {}
    how = ""
    if params.get("delaunay"):
        how = "Delaunay neighbors"
        if params.get("max_edge_um"):
            how += f" closer than {params['max_edge_um']:g} um"
        how += "; "
    median = f"median {np.median(degree):.0f} neighbors per cell; " if degree is not None else ""
    return (
        f"spatial neighbor graph ({how}{median}obsp '{key}'): select cells by their "
        'neighbors with the attribute {"type": "neighbors", "name": "<obs column>", '
        '"value": "<category>", "stat": "count"} (how many of a cell\'s neighbors have '
        'that value; "stat": "fraction" for their share), in queries or samplers.'
    )


def _value_kind(adata) -> str:
    """ " (raw counts)" when a sample of X is whole numbers, else " (normalized values)"."""
    import numpy as np

    try:
        sample = adata.X[: min(adata.n_obs, 2000)]
        values = np.asarray(sample.data if hasattr(sample, "data") else sample).ravel()
        values = values[np.isfinite(values)][:100_000]
        if values.size == 0:
            return ""
        return " (raw counts)" if np.all(values == np.round(values)) else " (normalized values)"
    except Exception:  # backed or unusual matrices: say nothing
        return ""


def _natural_key(text: str):
    return [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", text)]


def format_enrich_state(state: dict | None, *, max_genes: int = 12) -> str:
    """Render an Enrich snapshot (``Enrich.latest_state``) as compact text.

    Returns ``""`` when there is nothing to report (no gene list).
    """
    if not state or not (state.get("gene_list") or state.get("terms")):
        return ""
    lines: list[str] = []
    genes = [str(g) for g in state.get("gene_list") or []]
    n_genes = state.get("n_genes") or len(genes)
    source = f", from {state['source_label']}" if state.get("source_label") else ""
    shown = ", ".join(genes[:40]) + (f", +{n_genes - 40} more" if n_genes > 40 else "")
    lines.append(f"Library: {state.get('library') or 'unknown'}")
    lines.append(f"Input genes ({n_genes}{source}): {shown}")
    if state.get("loading"):
        lines.append(
            "(Enrichment was still loading; the terms below may be for the previous list.)"
        )

    def stat(value, label):
        return f"{label} {value:.3g}" if isinstance(value, int | float) else None

    for rank, term in enumerate(state.get("terms") or [], start=1):
        stats = [
            s
            for s in (
                stat(term.get("score"), "combined score"),
                stat(term.get("adjusted_p"), "adj. p"),
                stat(term.get("odds_ratio"), "odds ratio"),
            )
            if s
        ]
        overlap = [str(g) for g in term.get("genes") or []]
        more = f", +{len(overlap) - max_genes}" if len(overlap) > max_genes else ""
        lines.append(
            f"{rank}. {term.get('name')} ({'; '.join(stats)}): "
            + ", ".join(overlap[:max_genes])
            + more
        )
    selected = state.get("selected_term")
    if selected and selected != "Select Term":
        lines.append(
            f"Selected term: {selected}; its genes: "
            + ", ".join(str(g) for g in state.get("term_genes") or [])
        )
    if state.get("link"):
        lines.append(f"Full results: {state['link']}")
    return "\n".join(lines)


_ACTIONS_BLOCK = re.compile(
    rf"```{re.escape(ACTIONS_FENCE)}[ \t]*\n(.*?)\n?```", re.DOTALL | re.IGNORECASE
)
_FINDINGS_BLOCK = re.compile(
    rf"```{re.escape(FINDINGS_FENCE)}[ \t]*\n(.*?)\n?```", re.DOTALL | re.IGNORECASE
)
_VIEWS_BLOCK = re.compile(
    rf"```{re.escape(VIEWS_FENCE)}[ \t]*\n(.*?)\n?```", re.DOTALL | re.IGNORECASE
)
# Settings a cited view may use, per widget: see celldega.clerk.settings, the one
# table Clerk's prompts and these keys come from.
#: Settings a view holds once :func:`resolve_dendrogram_groups` has expanded a
#: ``dendrogram_group`` (the cut it was seen at, and that group selected).
RESOLVED_VIEW_KEYS = {"clustergram": ("dendrogram", "selection")}
MAX_VIEWS = 12


def resolve_dendrogram_groups(
    views: dict | None,
    clustergram_state: dict | None,
    matrix_states: dict[str, dict] | None = None,
) -> tuple[dict | None, list[str]]:
    """Pin each view's ``dendrogram_group`` to the Clustergram state Clerk saw.

    A view naming another of the Clustergram's matrices (``"matrix": name``) reads
    that matrix's groups (``matrix_states``, the summaries Clerk was sent).

    Clerk names a group as listed in the Clustergram snapshot, e.g.
    ``{"dendrogram_group": {"axis": "col", "name": "39"}}``. Group names depend on
    the dendrogram cut, so the view keeps that cut and selects the group by its
    members (by name when the snapshot lists only some of them). Groups the
    snapshot doesn't show are dropped from the view and reported.

    Returns:
        tuple: ``(views, problems)``.
    """
    if not views:
        return views, []
    problems: list[str] = []
    resolved = {}
    for view_id, view in views.items():
        settings = (view or {}).get("clustergram")
        if not isinstance(settings, dict) or "dendrogram_group" not in settings:
            resolved[view_id] = view
            continue
        settings = dict(settings)
        spec = settings.pop("dendrogram_group")
        axis = str((spec or {}).get("axis") or "col") if isinstance(spec, dict) else ""
        name = str((spec or {}).get("name") or "") if isinstance(spec, dict) else ""
        name = re.sub(r"^\s*group\s+", "", name, flags=re.IGNORECASE).strip()
        key = {"col": "cols", "row": "rows"}.get(axis)
        state = clustergram_state
        wanted = settings.get("matrix")
        if wanted and wanted != (clustergram_state or {}).get("matrix"):
            state = (matrix_states or {}).get(str(wanted))
        groups = ((state or {}).get(key) or {}).get("groups") or {} if key else {}
        group = next((g for g in groups.get("groups") or [] if str(g.get("name")) == name), None)
        if group is None:
            problems.append(f"view {view_id}: no {axis or '?'} dendrogram group {name!r} in view")
        else:
            members = [str(m) for m in group.get("members") or []]
            complete = members and len(members) >= int(group.get("size") or len(members))
            selection = dict(settings.get("selection") or {})
            selection["dendrogram"] = (
                {"axis": axis, "members": members} if complete else {"axis": axis, "name": name}
            )
            settings["selection"] = selection
            if groups.get("cut_percent") is not None:
                settings["dendrogram"] = {
                    **(settings.get("dendrogram") or {}),
                    axis: float(groups["cut_percent"]),
                }
        view = {**view, "clustergram": settings}
        if not settings:
            view.pop("clustergram")
        if any(widget in view for widget in VIEW_KEYS):
            resolved[view_id] = view
    return resolved or None, problems


_VIEW_ID = re.compile(r"^[A-Za-z0-9_.-]{1,32}$")


def _merge_into(target: dict, extra: dict) -> dict:
    """Merge ``extra`` into ``target``, recursing into dicts both have."""
    for key, value in extra.items():
        if isinstance(value, dict) and isinstance(target.get(key), dict):
            _merge_into(target[key], value)
        else:
            target[key] = value
    return target


def _load_block(text: str):
    """The JSON in a fenced block, tolerating what models sometimes write.

    Several objects one after another (e.g. one per cluster) are merged into one;
    stray closing brackets after the last object are ignored. Anything else raises
    the original :class:`json.JSONDecodeError`.
    """
    try:
        return json.loads(text)
    except json.JSONDecodeError as first:
        decoder = json.JSONDecoder()
        objects, i, n = [], 0, len(text)
        while True:
            while i < n and text[i] in " \t\r\n,":
                i += 1
            if i >= n or not text[i:].strip(" \t\r\n}]"):
                break
            try:
                value, i = decoder.raw_decode(text, i)
            except json.JSONDecodeError:
                raise first from None
            objects.append(value)
        if not objects or not all(isinstance(o, dict) for o in objects):
            raise first from None
        merged: dict = {}
        for value in objects:
            _merge_into(merged, value)
        return merged


def extract_findings(answer: str) -> tuple[str, dict | None, str | None]:
    """Split an answer into its text and any ``celldega-findings`` block.

    Returns:
        tuple: ``(text, findings, error)``; ``findings`` is the parsed JSON object
        (e.g. ``{"cell_types": [...]}``) or ``None``.
    """
    match = _FINDINGS_BLOCK.search(answer or "")
    if not match:
        return (answer or "").strip(), None, None
    text = (answer[: match.start()] + answer[match.end() :]).strip()
    try:
        findings = _load_block(match.group(1))
    except json.JSONDecodeError as exc:
        return text, None, f"Could not read the recorded findings: {exc}"
    if not isinstance(findings, dict):
        return text, None, "Recorded findings must be a JSON object."
    return text, findings, None


def extract_views(answer: str) -> tuple[str, dict | None, str | None]:
    """Split an answer into its text and any ``celldega-views`` block.

    A view is what Clerk wants to show for a point it makes: ``{"caption": ...,
    "landscape": {...}, "clustergram": {...}}`` with ``apply_state`` settings (see
    :data:`VIEW_KEYS`). The answer cites it as ``[Clerk-Fig 1A](view:1A)``; nothing changes
    until the scientist clicks. Invalid views are dropped and reported.

    Returns:
        tuple: ``(text, views, error)``; ``views`` maps view ids to views, or is
        ``None``.
    """
    match = _VIEWS_BLOCK.search(answer or "")
    if not match:
        return (answer or "").strip(), None, None
    text = (answer[: match.start()] + answer[match.end() :]).strip()
    try:
        raw = _load_block(match.group(1))
    except json.JSONDecodeError as exc:
        return text, None, f"Could not read the cited views: {exc}"
    if not isinstance(raw, dict):
        return text, None, "Cited views must be a JSON object of view ids."
    views, problems = {}, []
    for view_id, view in list(raw.items())[:MAX_VIEWS]:
        view_id = str(view_id)
        if not _VIEW_ID.match(view_id) or not isinstance(view, dict):
            problems.append(f"{view_id!r} is not a valid view")
            continue
        clean: dict = {"caption": str(view.get("caption") or "")}
        for widget, keys in VIEW_KEYS.items():
            settings = view.get(widget)
            if settings is None:
                continue
            unknown = sorted(set(settings) - set(keys)) if isinstance(settings, dict) else None
            if unknown is None or unknown:
                problems.append(f"view {view_id}: unknown {widget} setting(s) {unknown}")
                clean = {}
                break
            clean[widget] = settings
        if clean and any(widget in clean for widget in VIEW_KEYS):
            views[view_id] = clean
        elif clean:
            problems.append(f"view {view_id} changes nothing")
    error = "Some cited views were dropped: " + "; ".join(problems) if problems else None
    return text, views or None, error


def extract_actions(answer: str) -> tuple[str, dict | None, str | None]:
    """Split an answer into its text and any ``celldega-actions`` block.

    Returns:
        tuple: ``(text, actions, error)``. ``text`` is the answer without the block;
        ``actions`` maps a widget name (e.g. ``"clustergram"``) to its settings, plus
        an optional ``"continue": true``, or is ``None``; ``error`` describes a
        malformed block.
    """
    match = _ACTIONS_BLOCK.search(answer or "")
    if not match:
        return (answer or "").strip(), None, None
    text = (answer[: match.start()] + answer[match.end() :]).strip()
    try:
        actions = _load_block(match.group(1))
    except json.JSONDecodeError as exc:
        return text, None, f"Could not read the requested view change: {exc}"
    # Widget names map to settings; "continue" (bool) asks to see the result.
    if not isinstance(actions, dict) or not all(
        isinstance(v, bool) if k == "continue" else isinstance(v, dict) for k, v in actions.items()
    ):
        return text, None, "The requested view change must map widget names to settings."
    return text, actions, None


def _enrichment_line(message: dict, top: int = 3) -> str:
    """An Enrichr result in the history, compactly: its top terms per library, so a
    later question can use it instead of looking it up again."""
    parts = [
        f"{library}: " + ", ".join(str(t.get("name")) for t in (terms or [])[:top])
        for library, terms in (message.get("libraries") or {}).items()
    ]
    label = message.get("label") or "genes"
    return f"Enrichr for {label} (already looked up; top terms) " + "; ".join(parts)


def _format_history(
    history: list[dict] | None,
    max_questions: int | None = None,
    max_chars: int | None = None,
) -> str:
    """Render the recent conversation as text, newest last, within the caps.

    Keeps the last ``max_questions`` questions with Clerk's replies and actions, then
    drops the oldest lines until it fits ``max_chars`` (defaults:
    :data:`MAX_HISTORY_QUESTIONS`, :data:`MAX_HISTORY_CHARS`).
    """
    max_questions = MAX_HISTORY_QUESTIONS if max_questions is None else max_questions
    max_chars = MAX_HISTORY_CHARS if max_chars is None else max_chars
    labels = {
        "user": "Scientist",
        "assistant": "Clerk",
        "action": "Clerk did",
        "enrichment": "Clerk looked up",
    }
    groups: list[list[str]] = []
    for m in history or []:
        if not isinstance(m, dict) or m.get("role") not in labels:
            continue
        if m["role"] == "user" or not groups:
            groups.append([])
        if m["role"] == "enrichment":
            text = _enrichment_line(m)
        else:
            # Earlier answers with the current view label (older ones say "Fig 1A").
            text = relabel_views(m.get("content", ""))
        # What an action produced (the cell types recorded, an analysis notebook's
        # results): the panel folds it under the line, and Clerk needs it too.
        detail = str(m.get("detail") or "").strip() if m["role"] == "action" else ""
        if detail:
            if len(detail) > MAX_HISTORY_DETAIL:
                detail = detail[:MAX_HISTORY_DETAIL].rstrip() + " [cut short]"
            text = f"{str(text).strip()}\n{detail}"
        sent = m.get("attachments") if m["role"] == "user" else None
        if sent:
            # Snapshots sent with a question: what they were, not their images.
            text = (
                f"{str(text).strip()}\n(Sent with snapshots: "
                + "; ".join(
                    f"{str(a.get('widget') or 'view').title()}"
                    + (f' "{a["title"]}"' if a.get("title") else "")
                    + (f" ({a['note']})" if a.get("note") else "")
                    for a in sent
                    if isinstance(a, dict)
                )
                + ")"
            )
        groups[-1].append(f"{labels[m['role']]}: {str(text).strip()}")
    lines = [line for group in groups[-max_questions:] for line in group] if max_questions else []
    # Drop the oldest lines until the transcript fits the character budget.
    while lines and sum(len(t) for t in lines) > max_chars:
        lines.pop(0)
    return "\n\n".join(lines)


def _extract_result_text(stdout: str, streaming: bool) -> str:
    """Pull the answer text out of the CLI's JSON output."""
    if streaming:
        # stream-json emits one JSON object per line; the final success object holds
        # the full result.
        result = ""
        for line in stdout.splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            if obj.get("type") == "result":
                if obj.get("is_error"):
                    raise ClerkBackendError(obj.get("result") or "claude reported an error")
                result = obj.get("result", result)
        if not result:
            raise ClerkBackendError("No result found in claude stream output.")
        return result

    obj = json.loads(stdout)
    if obj.get("is_error"):
        raise ClerkBackendError(obj.get("result") or "claude reported an error")
    return obj.get("result", "")


def _claude_projects_dir() -> Path:
    return Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude") / "projects"


class Session:
    """One CLI conversation: a question and its follow-up rounds.

    The first call starts it (``--session-id``) with the full prompt; each later call
    resumes it (``--resume``) and sends only what is new (lookup results, views that
    changed). The API caches the conversation so far, so a follow-up round re-reads it
    at about a tenth of the price instead of paying for all of it again; in a test, a
    follow-up round on a 34k-token prompt cost $0.008 instead of $0.12.

    The CLI saves the transcript (under ``~/.claude/projects``) so it can be resumed;
    :meth:`close` deletes it and the working directory. Transcripts left behind by a
    crashed kernel are removed the next time a Session starts.
    """

    # Transcripts of Clerk sessions older than this are assumed abandoned.
    STALE_SECONDS = 3600

    def __init__(self) -> None:
        self.id = str(uuid.uuid4())
        self.workdir = tempfile.mkdtemp(prefix="celldega-clerk-")
        self.calls = 0
        self.usage: list[dict] = []
        _remove_stale_sessions(self.STALE_SECONDS)

    @property
    def started(self) -> bool:
        return self.calls > 0

    def totals(self, since: int = 0) -> dict:
        """Tokens and the CLI's cost estimate summed over the calls so far (from call
        number ``since``: a session can carry several questions)."""
        usage = self.usage[since:]
        keys = ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")
        out = {k: sum(int(u.get(k) or 0) for u in usage) for k in keys}
        out["output_tokens"] = sum(int(u.get("output_tokens") or 0) for u in usage)
        out["cost_usd"] = round(sum(float(u.get("cost_usd") or 0) for u in usage), 5)
        out["calls"] = len(usage)
        return out

    def close(self) -> None:
        """Delete the saved transcript and the working directory."""
        shutil.rmtree(self.workdir, ignore_errors=True)
        projects = _claude_projects_dir()
        for path in projects.glob(f"*/{self.id}.jsonl"):
            path.unlink(missing_ok=True)
        for path in projects.glob(f"*/{self.id}"):
            shutil.rmtree(path, ignore_errors=True)
        own = projects / re.sub(r"[^A-Za-z0-9]", "-", os.path.realpath(self.workdir))
        shutil.rmtree(own, ignore_errors=True)


def _remove_stale_sessions(max_age: float) -> None:
    """Delete transcripts of Clerk sessions that were never closed (e.g. a crash)."""
    cutoff = time.time() - max_age
    for path in _claude_projects_dir().glob("*celldega-clerk-*"):
        try:
            if path.is_dir() and path.stat().st_mtime < cutoff:
                shutil.rmtree(path, ignore_errors=True)
        except OSError:
            continue


#: What Clerk is asked for after a request that was not carried out.
CORRECTION_REQUEST = (
    "Send a corrected celldega-actions block that uses only the settings and names "
    "you were given, or answer without one and tell the scientist what could not be "
    "done. Don't send the same block again, and don't describe a change that was not "
    "made as made."
)


def build_follow_up(
    notes: list[str] | None = None,
    lookups: list[str] | None = None,
    clustergram_state: dict | None = None,
    landscape_state: dict | None = None,
    neighborhoods: list[dict] | None = None,
    enrich_state: dict | None = None,
    yearbook_state: dict | None = None,
    has_image: bool = False,
    matrix_states: dict[str, dict] | None = None,
    has_yearbook_image: bool = False,
    correction: str = "",
) -> str:
    """The message for a follow-up round: only what is new since the last message.

    ``correction`` is for a ``celldega-actions`` request that was not carried out:
    what went wrong and what, if anything, did change. The message then leads with
    it and asks for a corrected request, or an answer without one, instead of a
    continuation.
    """
    parts: list[str] = []
    if correction.strip():
        parts += ["## Your request was not carried out", correction.strip(), ""]
    landscape_text = format_landscape_state(landscape_state, neighborhoods)
    if landscape_text:
        parts += ["## Landscape now", landscape_text, ""]
    clustergram_text = format_clustergram_state(clustergram_state)
    if clustergram_text:
        parts += [f"## Clustergram now{_matrix_suffix(clustergram_state)}", clustergram_text, ""]
    for title, text in _matrix_sections(matrix_states):
        parts += [f"## {title}, now", text, ""]
    enrich_text = format_enrich_state(enrich_state)
    if enrich_text:
        parts += ["## Enrich now", enrich_text, ""]
    yearbook_text = format_yearbook_state(yearbook_state)
    if yearbook_text:
        parts += ["## Yearbook now", yearbook_text, ""]
    parts += _images_section(has_image, has_yearbook_image, new=True)
    if notes:
        parts += ["## Notes", *(f"- {note}" for note in notes), ""]
    if lookups:
        parts += ["## Lookup results", *lookups, ""]
    if correction.strip():
        parts += [CORRECTION_REQUEST]
    else:
        parts += [
            "Continue answering the scientist's question with this. Don't repeat what "
            "you already said or request anything you already did."
        ]
    return "\n".join(parts)


def _images_section(
    has_image: bool, has_yearbook_image: bool, *, new: bool = False, attached: int = 0
) -> list[str]:
    """The prompt's note on the attached images, in the order they are attached:
    the views' screenshots, then ``attached`` Snapshots the scientist sent."""
    kind = "a new screenshot" if new else "a screenshot"
    shots = []
    if has_image:
        shots.append(f"{kind} of the current Landscape view")
    if has_yearbook_image:
        shots.append(
            f"{kind} of the Yearbook's portraits: the cells of its current page, in the "
            "order listed under Yearbook (left to right, top to bottom), each centered on "
            "its cell, with the tissue image, cell outlines and, for the genes it is "
            "colored by, their transcripts as dots"
        )
    if attached:
        shots.append(
            f"the {attached} snapshot{'s' if attached != 1 else ''} the scientist sent, "
            'numbered as under "Snapshots the scientist sent"'
        )
    if not shots:
        return []
    if len(shots) == 1 and not attached:
        return ["## Image", f"Attached: {shots[0]}.", ""]
    return ["## Images", "Attached, in this order: " + "; then ".join(shots) + ".", ""]


#: Most characters of one attached Snapshot's state sent to Clerk.
MAX_ATTACHMENT_STATE_CHARS = 4000


def format_attachments(attachments: list[dict] | None) -> list[str]:
    """The prompt section on Snapshots the scientist sent with a question: each one's
    title, the scientist's note and the state of the view when it was taken.

    Args:
        attachments: The Snapshots sent (``Clerk.attach``), each with its
            ``widget``, ``title``, ``note`` and ``state`` (the view's state as
            text); their images are attached apart, in the same order.

    Returns:
        list[str]: The section's lines, numbering the Snapshots as their images
        are; empty without any.
    """
    if not attachments:
        return []
    parts = [
        "## Snapshots the scientist sent",
        "The scientist took these snapshots, perhaps at other moments or of other "
        "views than those shown now, and sent them with this question. Their notes "
        "say what they are showing you; read the images with them.",
    ]
    for number, item in enumerate(attachments, start=1):
        widget = str(item.get("widget") or "view").title()
        title = str(item.get("title") or "").strip()
        head = f"{number}. {widget}" + (f': "{title}"' if title else "")
        parts.append(head)
        note = str(item.get("note") or "").strip()
        if note:
            parts.append(f"   The scientist's note: {note}")
        state = str(item.get("state") or "").strip()
        if state:
            if len(state) > MAX_ATTACHMENT_STATE_CHARS:
                state = state[:MAX_ATTACHMENT_STATE_CHARS] + " [...]"
            parts.append("   The view when it was taken:")
            parts += [f"   {line}" for line in state.splitlines()]
    return [*parts, ""]


VIEW_NAMES = {
    "landscape_state": "Landscape",
    "clustergram_state": "Clustergram",
    "enrich_state": "Enrich panel",
    "yearbook_state": "Yearbook",
}


def build_next_question(
    question: str,
    *,
    unchanged: list[str] | None = None,
    since: str = "",
    gene_list: list[str] | None = None,
    enrichr_terms: list[dict] | None = None,
    clustergram_state: dict | None = None,
    landscape_state: dict | None = None,
    neighborhoods: list[dict] | None = None,
    enrich_state: dict | None = None,
    yearbook_state: dict | None = None,
    has_image: bool = False,
    notes: list[str] | None = None,
    actions_help: str | None = None,
    matrix_states: dict[str, dict] | None = None,
    matrices: list[dict] | None = None,
    has_yearbook_image: bool = False,
    attachments: list[dict] | None = None,
) -> str:
    """The message for a new question in a conversation that continues one session.

    Clerk already has the earlier questions, its answers and the evidence it was shown
    in the session, so this carries only what changed since: the views whose state
    differs from what Clerk last saw (``unchanged`` names the others), the selected
    genes or Enrichr terms if they changed, and ``since`` (what happened in the panel
    between questions, e.g. labels Clerk applied or an analysis that ran).
    """
    parts: list[str] = []
    if since.strip():
        parts += ["## Since your last answer", since.strip(), ""]
    changed = []
    for title, text in (
        ("Landscape", format_landscape_state(landscape_state, neighborhoods)),
        ("Clustergram matrices", format_matrices(matrices)),
        (
            f"Clustergram{_matrix_suffix(clustergram_state)}",
            format_clustergram_state(clustergram_state),
        ),
        *_matrix_sections(matrix_states),
        ("Enrich: enrichment results on screen", format_enrich_state(enrich_state)),
        ("Yearbook", format_yearbook_state(yearbook_state)),
    ):
        if text:
            changed.append(title)
            parts += [f"## {title} now (changed since you last saw it)", text, ""]
    parts += _images_section(
        has_image, has_yearbook_image, new=True, attached=len(attachments or ())
    )
    parts += format_attachments(attachments)
    if unchanged:
        parts += [
            "## Unchanged",
            f"{_join(unchanged)}: as you last saw {'it' if len(unchanged) == 1 else 'them'} "
            "earlier in this conversation.",
            "",
        ]
    if gene_list:
        parts += ["## Marker / DE genes now", ", ".join(str(g) for g in gene_list), ""]
    lines = _enrichr_lines(enrichr_terms)
    if lines:
        parts += ["## Enrichr enrichment now (top terms)", *lines, ""]
    if notes:
        parts += ["## Evidence notes", *(f"- {note}" for note in notes), ""]
    if actions_help:
        parts += ["## Looking things up and changing views (updated)", actions_help, ""]
    parts += ["## Question", question.strip() or "Interpret this cluster."]
    return "\n".join(parts)


def _attachment_images(attachments: list[dict] | None) -> list[str]:
    """The images of the Snapshots the scientist sent, in their order."""
    return [str(item["image_b64"]) for item in attachments or () if item.get("image_b64")]


def _join(names: list[str]) -> str:
    names = [str(n) for n in names]
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def next_question(
    session: Session,
    question: str,
    *,
    image_b64: str | None = None,
    yearbook_image_b64: str | None = None,
    model: str = "",
    timeout: int = DEFAULT_TIMEOUT,
    effort: str = "",
    attachments: list[dict] | None = None,
    **evidence,
) -> str:
    """Ask a new question in a started :class:`Session`, sending only what changed
    (see :func:`build_next_question`), and any Snapshots the scientist sent with it
    (each with its ``image_b64``)."""
    if not session.started:
        raise ValueError("start the session with ask(..., session=session) first")
    prompt = build_next_question(
        question,
        has_image=bool(image_b64),
        has_yearbook_image=bool(yearbook_image_b64),
        attachments=attachments,
        **evidence,
    )
    return run_claude(
        prompt,
        image_b64=image_b64,
        yearbook_image_b64=yearbook_image_b64,
        extra_images=_attachment_images(attachments),
        model=model,
        timeout=timeout,
        effort=effort,
        session=session,
    )


def run_claude(
    prompt: str,
    image_b64: str | None = None,
    model: str = "",
    timeout: int = DEFAULT_TIMEOUT,
    effort: str = "",
    session: Session | None = None,
    yearbook_image_b64: str | None = None,
    extra_images: list[str] | None = None,
) -> str:
    """Call the ``claude`` CLI (no tools) and return the answer text.

    Args:
        prompt: The fully-assembled prompt (see :func:`build_prompt`).
        image_b64: Optional base64 PNG payload (no ``data:`` prefix) to attach as an
            image content block: the Landscape's screenshot. With any image, the
            streaming stdin path is used.
        yearbook_image_b64: Optional base64 PNG of the Yearbook's portraits, attached
            after the Landscape's screenshot.
        model: Optional model alias or id (e.g. ``"opus"``, ``"sonnet"``, ``"haiku"``).
            Empty string inherits the CLI's configured default.
        timeout: Seconds before the subprocess is killed.
        effort: Reasoning effort (``"low"``, ``"medium"``, ``"high"``, ``"xhigh"``,
            ``"max"``); empty inherits the CLI default. Higher effort is slower and
            uses more tokens.
        session: Optional :class:`Session`. Without one the call is single-shot and
            nothing is saved; with one, the first call starts the session and later
            calls resume it.
        extra_images: More base64 PNGs, attached after those two (Snapshots the
            scientist sent).
    """
    if not claude_available():
        raise ClerkBackendError(
            "The 'claude' CLI was not found on PATH. Install and authenticate Claude "
            "Code once (run 'claude' in a terminal and log in); after that the Clerk "
            "widget works without an open terminal session."
        )

    if session is None:
        cmd = ["claude", "-p", "--system-prompt", SYSTEM_PROMPT, *ISOLATION_FLAGS]
    else:
        cmd = ["claude", "-p", "--system-prompt", SYSTEM_PROMPT, *SESSION_ISOLATION_FLAGS]
        cmd += ["--resume" if session.started else "--session-id", session.id]
    if model:
        cmd += ["--model", model]
    if effort:
        if effort not in EFFORT_LEVELS:
            raise ClerkBackendError(f"effort must be one of {list(EFFORT_LEVELS)}, not {effort!r}")
        cmd += ["--effort", effort]

    stdin_data: str | None = None
    images = [image for image in (image_b64, yearbook_image_b64, *(extra_images or ())) if image]
    if images:
        # Multimodal: stream-json in requires stream-json out + --verbose.
        cmd += [
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
        ]
        # The images in the order the prompt names them (see _images_section).
        user_msg = {
            "type": "user",
            "message": {
                "role": "user",
                "content": [
                    *(
                        {
                            "type": "image",
                            "source": {"type": "base64", "media_type": "image/png", "data": image},
                        }
                        for image in images
                    ),
                    {"type": "text", "text": prompt},
                ],
            },
        }
        stdin_data = json.dumps(user_msg) + "\n"
        streaming = True
    else:
        cmd += [prompt, "--output-format", "json"]
        streaming = False

    def _run(workdir: str):
        return subprocess.run(
            cmd,
            input=stdin_data,
            capture_output=True,
            text=True,
            timeout=timeout,
            cwd=workdir,
            env={**os.environ, **ISOLATION_ENV},
        )

    try:
        # A throwaway working directory keeps the CLI from discovering a project
        # CLAUDE.md or per-project memory from wherever the kernel happens to run.
        if session is not None:
            proc = _run(session.workdir)
        else:
            with tempfile.TemporaryDirectory(prefix="celldega-clerk-") as workdir:
                proc = _run(workdir)
    except subprocess.TimeoutExpired as exc:
        raise ClerkBackendError(f"claude timed out after {timeout}s.") from exc
    except OSError as exc:  # pragma: no cover - depends on environment
        raise ClerkBackendError(f"Failed to launch claude: {exc}") from exc

    if proc.returncode != 0:
        # The most common first-run failure: explain how to log in rather than echoing
        # the CLI's raw error.
        if not claude_auth_status().get("logged_in"):
            raise ClerkBackendError(LOGIN_HELP)
        detail = (proc.stderr or proc.stdout or "").strip()
        raise ClerkBackendError(f"claude exited with code {proc.returncode}: {detail}")

    text = _extract_result_text(proc.stdout, streaming).strip()
    if session is not None:
        session.calls += 1
        session.usage.append(_extract_usage(proc.stdout))
    return text


def _extract_usage(stdout: str) -> dict:
    """Token counts and the CLI's cost estimate from its JSON output (best effort)."""
    for line in reversed((stdout or "").strip().splitlines()):
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict) and obj.get("type", "result") == "result":
            usage = dict(obj.get("usage") or {})
            usage["cost_usd"] = obj.get("total_cost_usd")
            return usage
    return {}


def ask(
    question: str,
    gene_list: list[str] | None = None,
    enrichr_terms: list[dict] | None = None,
    info: str = "",
    image_b64: str | None = None,
    model: str = "",
    timeout: int = DEFAULT_TIMEOUT,
    effort: str = "",
    history: list[dict] | None = None,
    clustergram_state: dict | None = None,
    notes: list[str] | None = None,
    enrich_state: dict | None = None,
    yearbook_state: dict | None = None,
    actions_help: str | None = None,
    lookups: list[str] | None = None,
    landscape_state: dict | None = None,
    neighborhoods: list[dict] | None = None,
    session: Session | None = None,
    briefing: str = "",
    history_questions: int | None = None,
    history_chars: int | None = None,
    matrix_states: dict[str, dict] | None = None,
    matrices: list[dict] | None = None,
    yearbook_image_b64: str | None = None,
    attachments: list[dict] | None = None,
) -> str:
    """Build the prompt from evidence (and earlier turns) and run the model.

    With a :class:`Session`, this starts it; continue with :func:`follow_up`.
    ``image_b64`` is the Landscape's screenshot and ``yearbook_image_b64`` the
    Yearbook's portraits (each attached when given). ``attachments`` are Snapshots
    the scientist sent with the question (see :func:`format_attachments`), each with
    its image as ``image_b64``, attached after those.
    """
    prompt = build_prompt(
        question,
        gene_list=gene_list,
        enrichr_terms=enrichr_terms,
        info=info,
        has_image=bool(image_b64),
        has_yearbook_image=bool(yearbook_image_b64),
        history=history,
        clustergram_state=clustergram_state,
        matrix_states=matrix_states,
        matrices=matrices,
        notes=notes,
        enrich_state=enrich_state,
        yearbook_state=yearbook_state,
        actions_help=actions_help,
        lookups=lookups,
        landscape_state=landscape_state,
        neighborhoods=neighborhoods,
        briefing=briefing,
        history_questions=history_questions,
        history_chars=history_chars,
        attachments=attachments,
    )
    return run_claude(
        prompt,
        image_b64=image_b64,
        yearbook_image_b64=yearbook_image_b64,
        extra_images=_attachment_images(attachments),
        model=model,
        timeout=timeout,
        effort=effort,
        session=session,
    )


def follow_up(
    session: Session,
    *,
    notes: list[str] | None = None,
    lookups: list[str] | None = None,
    clustergram_state: dict | None = None,
    landscape_state: dict | None = None,
    neighborhoods: list[dict] | None = None,
    enrich_state: dict | None = None,
    yearbook_state: dict | None = None,
    image_b64: str | None = None,
    model: str = "",
    timeout: int = DEFAULT_TIMEOUT,
    effort: str = "",
    matrix_states: dict[str, dict] | None = None,
    yearbook_image_b64: str | None = None,
    correction: str = "",
) -> str:
    """Continue a started :class:`Session` with only what is new (see
    :func:`build_follow_up`; ``correction`` reports a request that was not carried
    out)."""
    if not session.started:
        raise ValueError("start the session with ask(..., session=session) first")
    prompt = build_follow_up(
        notes=notes,
        lookups=lookups,
        clustergram_state=clustergram_state,
        matrix_states=matrix_states,
        landscape_state=landscape_state,
        neighborhoods=neighborhoods,
        enrich_state=enrich_state,
        yearbook_state=yearbook_state,
        has_image=bool(image_b64),
        has_yearbook_image=bool(yearbook_image_b64),
        correction=correction,
    )
    return run_claude(
        prompt,
        image_b64=image_b64,
        yearbook_image_b64=yearbook_image_b64,
        model=model,
        timeout=timeout,
        effort=effort,
        session=session,
    )
