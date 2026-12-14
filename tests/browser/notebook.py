"""Run a notebook in a live JupyterLab and look at its widgets, for the browser tests.

`Lab` is a JupyterLab server of its own (a free port, its own settings, a scratch
folder of notebooks). `Notebook` writes a notebook into it, opens it in a new browser
page, runs its cells one at a time as a person would, and offers what the tests need:
the output of a cell, Python values from the kernel, pictures of a canvas, and the
errors the page logged.

Cells are written as ``{label: code}``: tests name a cell by its label.
"""

from __future__ import annotations

import contextlib
import io
import json
from pathlib import Path
import re
import secrets
import textwrap
import time
import urllib.request
import uuid


ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")

# Console errors that aren't Celldega's: a DegaFiles folder lacks some optional files
# (a UMAP, a favicon), which the browser logs as failed loads; and JupyterLab's own
# shared notebook document now and then fails on an update from the server (in its
# code, with jupyter-server-documents), which changes nothing a test looks at.
IGNORED_CONSOLE = ("Failed to load resource", "Caught error while handling a Yjs update")

# How long a cell asked to run may sit unstarted while the kernel is idle before
# it is asked again (see Notebook._run_once).
NEVER_STARTED = 20

# Records each loading mark a group landscape shows (see make_dataset_loading_marks):
# a box when a dataset starts loading, the Celldega mark when it shows in the box,
# and the box's removal, with where it sat on the page.
MARK_RECORDER = """
(() => {
  window.__celldega_marks = [];
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  };
  const start = () =>
    new MutationObserver((records) => {
      for (const record of records) {
        const layer = record.target.closest?.('.celldega-dataset-loading');
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.parentElement?.classList.contains('celldega-dataset-loading')) {
            window.__celldega_marks.push({ t: performance.now(), kind: 'box', ...rect(node) });
          } else if (layer && node.classList.contains('celldega-loading-overlay')) {
            window.__celldega_marks.push({ t: performance.now(), kind: 'mark', ...rect(node) });
          }
        }
        for (const node of record.removedNodes) {
          if (node.nodeType === 1 && record.target.classList?.contains('celldega-dataset-loading')) {
            window.__celldega_marks.push({ t: performance.now(), kind: 'removed' });
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
"""

# Open a notebook and wait for its kernel to answer a kernel_info request, for up
# to `wait` milliseconds. JupyterLab asks once, when its connection opens, and the
# answer to that first request can be lost (the kernel may still be starting): the
# kernel is asked again every three seconds. Returns how often it was.
_OPEN = """async ([path, wait]) => {
  const deadline = Date.now() + wait;
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const within = (promise, what) =>
    Promise.race([
      promise,
      sleep(Math.max(deadline - Date.now(), 0)).then(() => {
        throw new Error(`${what} did not open`);
      }),
    ]);
  const app = window.jupyterapp;
  await within(app.restored, 'JupyterLab');
  const panel = await within(
    app.commands.execute('docmanager:open', { path, factory: 'Notebook' }),
    'the notebook'
  );
  await within(panel.context.ready, 'the notebook');
  await within(panel.sessionContext.ready, "the notebook's session");
  // The session's kernel connection can be replaced while it starts: wait on the
  // one it has now, not the first.
  const watched = new WeakSet();
  const answered = new WeakSet();
  let asked = Date.now();
  let asks = 0;
  for (;;) {
    const kernel = panel.sessionContext.session?.kernel;
    if (kernel && !watched.has(kernel)) {
      watched.add(kernel);
      kernel.info.then(() => answered.add(kernel), () => {});
    }
    if (kernel && answered.has(kernel)) break;
    if (Date.now() > deadline) {
      throw new Error(
        `the kernel did not answer (status ${kernel?.status}, connection ` +
          `${kernel?.connectionStatus}, asked again ${asks} times)`
      );
    }
    if (kernel?.connectionStatus === 'connected' && Date.now() - asked > 3000) {
      asked = Date.now();
      asks += 1;
      kernel.requestKernelInfo().catch(() => {});
    }
    await sleep(200);
  }
  if (!app.shell.leftCollapsed) app.shell.collapseLeft();
  if (!app.shell.rightCollapsed) app.shell.collapseRight();
  window.__nb = panel;
  return asks;
}"""

_RUN_CELL = """(index) => {
  const panel = window.__nb;
  const notebook = panel.content;
  const before = notebook.widgets[index].model.executionCount;
  window.jupyterapp.shell.activateById(panel.id);
  notebook.activeCellIndex = index;
  notebook.deselectAll();
  window.__run = { done: false };
  window.jupyterapp.commands
    .execute('notebook:run-cell')
    .then((ok) => { window.__run = { done: true, ok }; })
    .catch((error) => { window.__run = { done: true, ok: false, error: String(error) }; });
  return before;
}"""

# A cell has started once its execution count changes (jupyter-server-documents sets
# it as the cell starts), and has finished when JupyterLab's run command returns.
_CELL_STATE = """([index, before]) => {
  const panel = window.__nb;
  const count = panel.content.widgets[index].model.executionCount;
  const kernel = panel.sessionContext.session?.kernel;
  return {
    started: count != null && count !== before,
    finished: Boolean(window.__run?.done) && kernel?.status !== 'busy',
    kernel: kernel?.id ?? null,
  };
}"""

_OUTPUT_TEXT = "(index) => window.__nb.content.widgets[index].outputArea?.node.innerText ?? ''"

# Each cell as the page has it: its prompt, the text of its outputs, and how many
# canvases they hold (a drawn widget has at least one).
_CELLS = """() => window.__nb.content.widgets.map((cell) => ({
  prompt: cell.node.querySelector('.jp-InputPrompt')?.innerText?.trim() ?? '',
  text: cell.outputArea?.node.innerText ?? '',
  canvases: cell.outputArea?.node.querySelectorAll('canvas').length ?? 0,
}))"""

# Sends code to the kernel without waiting for its reply, which can be lost on its
# way to the page: a probe reports how it ended in a file instead (see _PROBE).
_EXECUTE = """(code) => {
  const kernel = window.__nb.sessionContext.session.kernel;
  kernel.requestExecute({ code, store_history: false, stop_on_error: true });
}"""

# What a probe runs in the kernel: the code, then a file saying how it ended.
_PROBE = """
import json as _json, pathlib as _pathlib, traceback as _traceback
try:
    exec(compile({code!r}, "<probe>", "exec"), globals())
    _ended = {{"status": "ok", "traceback": ""}}
except BaseException:
    _ended = {{"status": "error", "traceback": _traceback.format_exc()}}
_pathlib.Path({ended!r} + ".part").write_text(_json.dumps(_ended))
_pathlib.Path({ended!r} + ".part").rename({ended!r})
"""

# The largest canvas in an element (a widget's deck.gl map or matrix), in page pixels.
_CANVAS_BOX = """(el) => {
  const boxes = [...el.querySelectorAll('canvas')]
    .map((canvas) => canvas.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0)
    .sort((a, b) => b.width * b.height - a.width * a.height);
  if (!boxes.length) return null;
  const { x, y, width, height } = boxes[0];
  return { x, y, width, height };
}"""


class CellError(AssertionError):
    """A cell, or code run in the kernel, raised an error."""


class KernelStalledError(TimeoutError):
    """A cell never started though it was asked to run, with its kernel idle."""


class Lab:
    """A JupyterLab server started for the tests (see conftest.py)."""

    def __init__(self, url: str, token: str, root: Path):
        self.url = url
        self.token = token
        self.root = root
        self.notebooks = root / "notebooks"
        self.artifacts = root / "artifacts"
        self.artifacts.mkdir(exist_ok=True)

    def write_notebook(self, name: str, sources: list[str]) -> str:
        """Write a notebook of code cells; return its path from the server's root."""
        cells = [
            {
                "cell_type": "code",
                "execution_count": None,
                "id": f"cell-{index}",
                "metadata": {},
                "outputs": [],
                "source": source,
            }
            for index, source in enumerate(sources)
        ]
        notebook = {
            "cells": cells,
            "metadata": {
                "kernelspec": {
                    "display_name": "Python 3 (ipykernel)",
                    "language": "python",
                    "name": "python3",
                },
                "language_info": {"name": "python"},
            },
            "nbformat": 4,
            "nbformat_minor": 5,
        }
        path = self.notebooks / f"{name}.ipynb"
        path.write_text(json.dumps(notebook, indent=1))
        return path.name

    def request(self, method: str, path: str) -> None:
        """Call the server's REST API (e.g. to shut a kernel down)."""
        request = urllib.request.Request(
            f"{self.url}{path}",
            method=method,
            headers={"Authorization": f"token {self.token}"},
        )
        with urllib.request.urlopen(request, timeout=10):
            pass

    def end_sessions(self, path: str) -> int:
        """Shut down the kernels of a notebook (its sessions), so that opening it
        again starts a new one; return how many there were."""
        request = urllib.request.Request(
            f"{self.url}/api/sessions", headers={"Authorization": f"token {self.token}"}
        )
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                sessions = [each for each in json.load(response) if each.get("path") == path]
        except (OSError, ValueError):
            return 0
        for session in sessions:
            with contextlib.suppress(OSError):
                self.request("DELETE", f"/api/sessions/{session['id']}")
        return len(sessions)

    def kernel_state(self, kernel: str | None) -> str | None:
        """A kernel's execution state ("busy", "idle", ...), as the server sees it."""
        if not kernel:
            return None
        request = urllib.request.Request(
            f"{self.url}/api/kernels/{kernel}",
            headers={"Authorization": f"token {self.token}"},
        )
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return json.load(response).get("execution_state")
        except (OSError, ValueError):
            return None


class Notebook:
    """A notebook of ``{label: code}`` cells, open in its own browser page."""

    def __init__(
        self, lab: Lab, browser, name: str, cells: dict[str, str], *, viewport=(1800, 1200)
    ):
        self.lab = lab
        self.name = name
        self.labels = list(cells)
        sources = [textwrap.dedent(code).strip() for code in cells.values()]
        self.path = lab.write_notebook(name, sources)
        self.context = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]})
        self.page = self.context.new_page()
        self.page.set_default_timeout(60_000)
        self.console: list[tuple[str, str]] = []
        self.page_errors: list[str] = []
        self.reruns: list[str] = []
        # Why the notebook was given a new kernel, each time it was (see new_kernel).
        self.new_kernels: list[str] = []
        # How often the kernel was asked again before it answered the page (see open).
        self.kernel_asks = 0
        self.page.on("console", lambda message: self.console.append((message.type, message.text)))
        self.page.on("pageerror", lambda error: self.page_errors.append(str(error)))
        self.page.add_init_script(MARK_RECORDER)

    # Opening and running

    def open(self, attempts: int = 3, wait: float = 45) -> None:
        """Open the notebook in a fresh workspace and wait for its kernel, ``wait``
        seconds at most (a kernel answers within a few).

        The kernel's answer to the page's first request can be lost (with
        jupyter-server-documents), and JupyterLab asks only once, so the page asks
        again every few seconds (``kernel_asks`` counts them). A kernel that still
        has not answered after ``wait`` is shut down, and the notebook opened again
        with a new one.
        """
        for attempt in range(attempts):
            workspace = f"{self.name}-{secrets.token_hex(3)}"
            self.page.goto(
                f"{self.lab.url}/lab/workspaces/{workspace}/tree/{self.path}?token={self.lab.token}"
            )
            try:
                self.page.wait_for_function("() => window.jupyterapp", timeout=120_000)
                self.kernel_asks += self.page.evaluate(_OPEN, [self.path, int(wait * 1000)])
                return
            except Exception as error:
                if attempt == attempts - 1:
                    raise
                reason = str(error).strip().splitlines()[0][-200:]
                self._drop_kernel(f"it did not open in {wait:g} s: {reason}")

    def _drop_kernel(self, why: str) -> None:
        """Shut the notebook's kernel down. What the page logged with it (a closed
        connection, say) is not the tests' subject."""
        self.new_kernels.append(why)
        self.lab.end_sessions(self.path)
        self.console.clear()
        self.page_errors.clear()

    def new_kernel(self, why: str) -> None:
        """Shut the notebook's kernel down and open the notebook again, with a new
        one. Nothing the old kernel held is kept: run the cells again."""
        self._drop_kernel(why)
        self.open()

    def runs_code(self, timeout: float = 15) -> bool:
        """Whether the kernel runs code sent to it now (a probe that ends in time)."""
        try:
            self.python("pass", timeout=timeout)
        except CellError:
            return False
        return True

    def index(self, cell: str | int) -> int:
        return cell if isinstance(cell, int) else self.labels.index(cell)

    def run(self, cell: str | int, timeout: float = 300) -> None:
        """Run one cell and wait for it to finish; raise CellError if it failed.

        A cell whose widget was drawn before its model arrived ("Error displaying
        widget: model not found", a race in some JupyterLab setups) is run again, as
        a person would, and listed in ``reruns``.
        """
        index = self.index(cell)
        for attempt in range(3):
            self._run_once(index, timeout)
            if attempt == 2 or "model not found" not in self.text(index):
                break
            time.sleep(2)
            self._run_again_for_its_model(index)
        text = self.text(index)
        if "Traceback (most recent call last)" in text:
            raise CellError(f"cell {self.labels[index]!r} failed:\n{ANSI.sub('', text)}")

    def _run_again_for_its_model(self, index: int) -> None:
        """Note a cell run again because its widget was drawn before its model
        arrived, and drop the error the page logged for that draw: the race is the
        notebook server's, and the run that follows is what the tests look at."""
        self.reruns.append(self.labels[index])
        self.console[:] = [
            (kind, text) for kind, text in self.console if "widget model not found" not in text
        ]

    def _run_once(self, index: int, timeout: float) -> None:
        """Ask JupyterLab to run a cell and wait until it has.

        JupyterLab's run command returns once the kernel's reply and its idle status
        reach the page, and with jupyter-server-documents a status message can be lost
        on the way. So a cell that has started has also finished once the server
        reports the kernel idle. A cell can also stay marked as running without ever
        starting, its kernel idle: after NEVER_STARTED seconds of that it is asked to
        run again (twice at most), and then KernelStalledError is raised, saying whether
        the kernel still runs code (if it does, it is its messages that don't arrive).
        """
        before = self.page.evaluate(_RUN_CELL, index)
        asked, asks = time.monotonic(), 1
        deadline = asked + timeout
        while True:
            state = self.page.evaluate(_CELL_STATE, [index, before])
            if state["started"]:
                if state["finished"] or self.lab.kernel_state(state["kernel"]) == "idle":
                    break
            elif (
                time.monotonic() - asked > NEVER_STARTED
                and self.lab.kernel_state(state["kernel"]) == "idle"
            ):
                if asks == 3:
                    runs = "runs" if self.runs_code() else "does not run"
                    raise KernelStalledError(
                        f"cell {self.labels[index]!r} never started, asked {asks} times "
                        f"over {asks * NEVER_STARTED} s with its kernel idle (the kernel "
                        f"{runs} code sent to it)"
                    )
                self.reruns.append(self.labels[index])
                self.page.evaluate(_RUN_CELL, index)
                asked, asks = time.monotonic(), asks + 1
            if time.monotonic() > deadline:
                raise TimeoutError(
                    f"cell {self.labels[index]!r} did not finish in {timeout:g} s "
                    f"(asked {asks} time(s); started: {state['started']}; kernel: "
                    f"{self.lab.kernel_state(state['kernel'])})"
                )
            time.sleep(0.25)
        # Let the cell's outputs and widget messages land before the next cell runs.
        time.sleep(0.75)

    def run_all(self) -> None:
        """Run every cell in order, as a person would, one after another.

        A widget's "model not found" (see :meth:`run`) can also show a moment after
        its cell has finished; such cells are run again once all have run. A kernel
        that never starts a cell (KernelStalledError) is replaced, twice at most, and the
        cells run again from the first.
        """
        while True:
            try:
                for index in range(len(self.labels)):
                    self.run(index)
                break
            except KernelStalledError as stalled:
                if len(self.new_kernels) >= 2:
                    raise
                self.new_kernel(str(stalled))
        for _ in range(2):
            missing = [i for i in range(len(self.labels)) if "model not found" in self.text(i)]
            if not missing:
                return
            time.sleep(2)
            for index in missing:
                self._run_again_for_its_model(index)
                self.run(index)

    def text(self, cell: str | int) -> str:
        """The text of a cell's outputs."""
        return self.page.evaluate(_OUTPUT_TEXT, self.index(cell))

    def describe(self, limit: int = 400) -> str:
        """The notebook as the page has it, for a failure's report: each cell's
        prompt, how many canvases its outputs hold and the start of their text (a
        screenshot shows only the part of the page in view), then the new kernels it
        was given, the cells run again and the errors the page logged."""
        lines = []
        for label, cell in zip(self.labels, self.page.evaluate(_CELLS), strict=False):
            text = " ".join(ANSI.sub("", cell["text"]).split())
            if len(text) > limit:
                text = f"{text[:limit]}..."
            lines.append(
                f"{cell['prompt'] or '[ ]:'} {label} ({cell['canvases']} canvases): {text}"
            )
        if self.kernel_asks:
            lines.append(f"kernel asked again before it answered: {self.kernel_asks}")
        lines.extend(f"given a new kernel: {why}" for why in self.new_kernels)
        if self.reruns:
            lines.append(f"run again: {', '.join(self.reruns)}")
        lines.extend(self.errors())
        return "\n".join(lines)

    def close(self) -> None:
        """Close the page and shut its kernel down."""
        try:
            kernel = self.page.evaluate(
                "() => window.__nb?.sessionContext?.session?.kernel?.id ?? null"
            )
        except Exception:
            kernel = None
        self.context.close()
        if kernel:
            with contextlib.suppress(OSError):
                self.lab.request("DELETE", f"/api/kernels/{kernel}")

    # The kernel

    def python(self, code: str, timeout: float = 120) -> None:
        """Run code in the notebook's kernel (outside its cells).

        The code reports how it ended in a file, and that file is what is waited
        for: the kernel's reply can be lost on its way to the page, which would
        leave a wait for it pending forever.
        """
        code = textwrap.dedent(code)
        ended = self.lab.root / "probes" / f"{uuid.uuid4().hex}.ended"
        ended.parent.mkdir(exist_ok=True)
        self.page.evaluate(_EXECUTE, _PROBE.format(code=code, ended=str(ended)))
        deadline = time.monotonic() + timeout
        while not ended.exists():
            if time.monotonic() > deadline:
                raise CellError(f"the kernel did not run, in {timeout:.0f} s:\n{code}")
            time.sleep(0.02)
        result = json.loads(ended.read_text())
        ended.unlink()
        if result["status"] != "ok":
            raise CellError(f"kernel code failed:\n{code}\n{result['traceback']}")

    def value(self, expression: str):
        """The JSON value of a Python expression in the kernel."""
        out = self.lab.root / "probes" / f"{uuid.uuid4().hex}.json"
        out.parent.mkdir(exist_ok=True)
        self.python(
            f"import json as _json, pathlib as _pathlib\n"
            f"_pathlib.Path({str(out)!r}).write_text(_json.dumps({expression}, default=str))"
        )
        value = json.loads(out.read_text())
        out.unlink()
        return value

    def wait_value(self, expression: str, expected, timeout: float = 20):
        """Wait for a Python expression to equal ``expected`` (widget state syncs
        from the browser to the kernel a moment after a click)."""
        deadline = time.monotonic() + timeout
        while True:
            value = self.value(expression)
            if value == expected:
                return value
            if time.monotonic() > deadline:
                raise AssertionError(f"{expression} is {value!r}, expected {expected!r}")
            time.sleep(0.5)

    def wait_reply(self, widget: str, timeout: float = 120) -> dict:
        """The browser's answer to the last view ``widget`` (a variable in the
        kernel) was asked to show, such as the saved view a widget reopened with
        ``from_png`` opens on: ``{"event": "applied" | "apply_error", ...}``."""
        deadline = time.monotonic() + timeout
        while True:
            reply = self.value(f"{widget}.get_apply_result({widget}.apply_request_id)")
            if reply is not None:
                return reply
            if time.monotonic() > deadline:
                raise AssertionError(f"{widget} never answered the view it was asked to show")
            time.sleep(0.5)

    # The page

    def output(self, cell: str | int):
        """A Playwright locator for a cell's output area."""
        return (
            self.page.locator(".jp-Notebook .jp-Cell")
            .nth(self.index(cell))
            .locator(".jp-OutputArea")
        )

    def canvas_box(self, locator) -> dict:
        """The page box of the largest canvas in ``locator`` (scrolled into view)."""
        locator.scroll_into_view_if_needed()
        box = locator.evaluate(_CANVAS_BOX)
        assert box, "no canvas drawn"
        return box

    def picture(self, box: dict):
        """A picture (PIL image, grayscale) of a box of the page."""
        from PIL import Image

        shot = self.page.screenshot(clip=box)
        return Image.open(io.BytesIO(shot)).convert("L")

    def settled_picture(self, box: dict, timeout: float = 20):
        """A picture of a box once it stops changing (animations and tiles done)."""
        deadline = time.monotonic() + timeout
        last = self.picture(box)
        while time.monotonic() < deadline:
            time.sleep(0.6)
            now = self.picture(box)
            if difference(last, now) < 0.2:
                return now
            last = now
        return last

    def marks(self) -> list[dict]:
        """The loading marks recorded so far (see MARK_RECORDER), and clear them."""
        return self.page.evaluate("() => window.__celldega_marks.splice(0)")

    def errors(self) -> list[str]:
        """Uncaught errors and console errors the page logged."""
        bad = [f"page error: {error}" for error in self.page_errors]
        bad += [
            f"console error: {text}"
            for kind, text in self.console
            if kind == "error" and not any(ignored in text for ignored in IGNORED_CONSOLE)
        ]
        return bad

    def screenshot(self, name: str) -> Path:
        """Save a screenshot of the page among the artifacts; return its path."""
        path = self.lab.artifacts / f"{self.name}-{re.sub(r'[^A-Za-z0-9_.-]+', '_', name)}.png"
        self.page.screenshot(path=str(path))
        return path


def spread(picture) -> float:
    """How much a picture varies (the standard deviation of its gray levels): near
    zero for a blank canvas."""
    from PIL import ImageStat

    return ImageStat.Stat(picture).stddev[0]


def difference(first, second) -> float:
    """The mean gray-level difference between two pictures of the same size."""
    from PIL import ImageChops, ImageStat

    return ImageStat.Stat(ImageChops.difference(first, second)).mean[0]


def crop(picture, part: int, parts: int):
    """One of ``parts`` equal columns of a picture."""
    width, height = picture.size
    return picture.crop((width * part // parts, 0, width * (part + 1) // parts, height))
