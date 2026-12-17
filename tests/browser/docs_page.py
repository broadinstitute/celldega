"""A docs page with a live visualization and its guided demo, in a browser page: what
the demo shows, what the visualization holds, and a person's mouse and keyboard.

The page's scripts keep the visualization and its demo on the element they render in
(``el.viz`` and ``el.demo``; see docs/assets/js/visualization_previews.js), which is
how the tests read them.
"""

from __future__ import annotations

import io
from pathlib import Path
import re
import time


# What a demo shows, and whether its lock is on: for any demo.
DEMO = """(selector) => {
  const el = document.querySelector(selector);
  const own = ['viz-demo', 'viz-demo-bar', 'viz-demo-blocker'];
  const name = (node) => node?.className?.baseVal ?? node?.className ?? '';
  const caption = el.querySelector('.viz-demo-caption');
  const box = el.getBoundingClientRect();
  const within = (node) => {
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.left >= box.left - 1 && rect.right <= box.right + 1
      && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
  };
  const lines = [...caption.querySelectorAll('text')];
  // A part of the demo's bar that is drawn, within the visualization.
  const drawn = (name) => {
    const node = el.querySelector('.viz-demo-' + name);
    return getComputedStyle(node).display !== 'none' && within(node);
  };
  const play = el.querySelector('.viz-demo-play');
  const tip = el.querySelector('.deck-tooltip');
  return {
    demo: el.demo.state(),
    // Paused, and the visitor's to explore.
    exploring: el.demo.exploring(),
    // The tooltip the visualization shows for what is pointed at, and whether
    // the demo's cursor is a ring around it.
    tooltip: tip && tip.style.display !== 'none' && tip.style.visibility !== 'hidden'
      ? tip.textContent.trim() : '',
    ring: el.querySelector('.viz-demo-dot').style.fill === 'none'
      && getComputedStyle(el.querySelector('.viz-demo-cursor')).opacity > 0.5,
    counter: el.querySelector('.viz-demo-counter').textContent,
    caption: Number(getComputedStyle(caption).opacity) > 0.5
      ? lines.map((line) => line.textContent).join(' ') : '',
    caption_lines: lines.length,
    caption_within: lines.every(within),
    outlines: el.querySelectorAll('.viz-demo-outline').length,
    outlines_within: [...el.querySelectorAll('.viz-demo-outline')].every(within),
    pause: el.querySelector('.viz-demo-pause').textContent,
    controls_within: [...el.querySelectorAll('.viz-demo-pause, .viz-demo-stop')].every(within),
    fills: [...el.querySelectorAll('.viz-demo-progress button > div > div')]
      .map((fill) => Math.round(fill.getBoundingClientRect().width * 10) / 10),
    topics: [...el.querySelectorAll('.viz-demo-progress button')]
      .map((segment) => segment.getAttribute('aria-label')),
    // Of the visualization's own parts, which take no input.
    inert: [...el.children].filter((child) => !own.includes(name(child)))
      .map((child) => child.hasAttribute('inert')),
    blocker: el.querySelector('.viz-demo-blocker').style.display,
    busy: el.getAttribute('aria-busy'),
    // The large play button (until a demo has played), and after it the small
    // Replay button, with its timeline while pointed at.
    play_shown: play.style.opacity !== '0' && play.style.display !== 'none',
    replay: drawn('replay'),
    timeline: drawn('progress'),
    active: name(document.activeElement),
    path: location.pathname,
  };
}"""

# What a Landscape holds, beside its demo.
LANDSCAPE = """(selector) => {
  const el = document.querySelector(selector);
  const state = el.viz.get_state({ max_bars: 5 });
  const panel = el.querySelector('.ui_container');
  return {
    zoom: state.view_state.zoom,
    target: state.view_state.target.slice(0, 2),
    color_by: state.color_by,
    clusters: state.selected_clusters,
    genes: state.selected_genes,
    close_up: state.viewport.close_up ?? null,
    leading: [
      state.viewport.clusters.map((bar) => bar.name).join(','),
      state.viewport.genes.map((bar) => bar.name).join(','),
    ],
    layers: state.layers,
    // The transcript size, as the TRX slider counts it (100 is full size).
    trx_size: el.viz.get_replay_state().sliders?.trx?.size ?? null,
    search: el.querySelector('.ui_container input[placeholder="Gene search"]').value,
    dapi: Number(el.querySelector('.ui_container input[name="DAPI"]').value),
    panel_scroll: panel.scrollLeft,
  };
}"""

# What a Landscape draws nearest a place in its view (fractions of it).
PICK = """([selector, x, y, layers]) => {
  const el = document.querySelector(selector);
  const canvas = [...el.querySelectorAll('canvas')]
    .map((each) => each.getBoundingClientRect())
    .sort((a, b) => b.width * b.height - a.width * a.height)[0];
  return el.viz.pick({ x: x * canvas.width, y: y * canvas.height, radius: 80, layers });
}"""

APPLY = """([selector, changes]) =>
  document.querySelector(selector).viz.apply_state(changes).then(
    (done) => ({ done }),
    (error) => ({ error: String(error?.message ?? error) })
  )"""

# Console errors that say nothing about Celldega: a dataset has no file for a
# tile without cells, and the browser logs the server's 404; and the videos
# embedded in the landing page (another site's player, in its own frames) ask
# for what the page does not allow them.
IGNORED_CONSOLE = ("Failed to load resource", "Permissions policy violation")

# How often a wait looks at the page. On a timer, not with each frame the page
# draws: a view busy drawing (in software, without a GPU) draws few frames.
POLL_MS = 100


class DocsPage:
    """A page of the docs site, and the visualization in ``selector`` with its demo."""

    def __init__(
        self,
        browser,
        site: str,
        path: str,
        selector: str,
        *,
        viewport=(1280, 900),
        artifacts: Path | None = None,
        landscape: bool = True,
    ):
        self.selector = selector
        self.landscape = landscape
        self.artifacts = artifacts
        self.name = re.sub(r"[^A-Za-z0-9]+", "_", f"{path}{viewport[0]}").strip("_")
        self.context = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]})
        self.page = self.context.new_page()
        self.page_errors: list[str] = []
        self.console: list[tuple[str, str]] = []
        self.requests: list[str] = []
        self.page.on("pageerror", lambda error: self.page_errors.append(str(error)))
        self.page.on("console", lambda message: self.console.append((message.type, message.text)))
        self.page.on("request", lambda request: self.requests.append(request.url))
        self.page.goto(site + path)
        # A view loads once the visitor is near it: go to it, then wait for it.
        self.el = self.page.locator(selector)
        self.el.scroll_into_view_if_needed()
        self.page.wait_for_function(
            "(selector) => document.querySelector(selector)?.demo", arg=selector, timeout=180_000
        )
        self.el.scroll_into_view_if_needed()
        # The first tiles and bar charts.
        time.sleep(2)

    def close(self) -> None:
        self.context.close()

    # --- what the page holds ---------------------------------------------------
    def probe(self) -> dict:
        """The demo's state and, of a Landscape, what it shows."""
        found = self.page.evaluate(DEMO, self.selector)
        if self.landscape:
            found.update(self.page.evaluate(LANDSCAPE, self.selector))
        return found

    def wait(self, condition: str, timeout: float = 30):
        """Until ``condition`` (JavaScript, given the element) is true."""
        return self.page.wait_for_function(
            f"(selector) => {{ const el = document.querySelector(selector); return ({condition})(el); }}",
            arg=self.selector,
            timeout=timeout * 1000,
            polling=POLL_MS,
        )

    def wait_caption(self, text: str, timeout: float = 30) -> dict:
        """Until the demo's caption says ``text``; what the page holds then."""
        self.page.wait_for_function(
            """([selector, text]) => {
              const caption = document.querySelector(selector).querySelector('.viz-demo-caption');
              const said = [...caption.querySelectorAll('text')].map((line) => line.textContent).join(' ');
              return Number(getComputedStyle(caption).opacity) > 0.5 && said.includes(text);
            }""",
            arg=[self.selector, text],
            timeout=timeout * 1000,
            polling=POLL_MS,
        )
        return self.probe()

    def wait_demo(self, state: str, timeout: float = 30) -> None:
        self.wait(f"(el) => el.demo.state() === '{state}'", timeout)

    def wait_exploring(self, timeout: float = 20) -> None:
        """Until a paused demo has given the visualization to the visitor."""
        self.wait("(el) => el.demo.exploring()", timeout)

    def pick(self, x: float, y: float, layers: list[str] | None = None) -> dict | None:
        """What a Landscape draws nearest a place in its view (fractions of it):
        ``{"layer", "name", "x", "y"}``, in pixels from the view's top left."""
        return self.page.evaluate(PICK, [self.selector, x, y, layers])

    def wait_caption_gone(self, timeout: float = 3) -> None:
        """Until the caption has faded out (which may outlast the demo's last moment)."""
        self.wait(
            "(el) => Number(getComputedStyle(el.querySelector('.viz-demo-caption')).opacity) < 0.05",
            timeout,
        )

    def apply(self, changes: dict) -> dict:
        """``viz.apply_state(changes)``: ``{"done": [...]}`` or ``{"error": message}``."""
        return self.page.evaluate(APPLY, [self.selector, changes])

    def replay_state(self) -> dict:
        return self.page.evaluate(
            "(selector) => document.querySelector(selector).viz.get_replay_state()", self.selector
        )

    def watch(self, until: str = "idle", every: float = 0.25, timeout: float = 240) -> list[dict]:
        """What the page holds, again and again, until the demo is ``until``."""
        seen = []
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            seen.append(self.probe())
            if seen[-1]["demo"] == until:
                return seen
            time.sleep(every)
        raise TimeoutError(f"the demo was still {seen[-1]['demo']} at {seen[-1]['counter']}")

    # --- a person's input -------------------------------------------------------
    def part(self, name: str):
        """A part of the demo: ``play``, ``replay``, ``pause``, ``stop``, ``bar``..."""
        return self.page.locator(f"{self.selector} .viz-demo-{name}")

    def press_play(self) -> None:
        """Start the demo as a visitor does: with the large play button, or with
        Replay once a demo has played (the large button is gone then)."""
        large = self.page.evaluate(
            """(selector) => {
              const play = document.querySelector(selector).querySelector('.viz-demo-play');
              return play.style.opacity !== '0' && play.style.display !== 'none';
            }""",
            self.selector,
        )
        self.part("play" if large else "replay").click()

    def in_view(self) -> None:
        """Scroll the page so the whole visualization is on screen: a click of a
        control (the Pause button, say) may have scrolled it partly away, and a
        mouse press at a position off the screen lands on the page instead."""
        self.page.evaluate(
            """(selector) => document.querySelector(selector)
              .scrollIntoView({ block: 'center', behavior: 'instant' })""",
            self.selector,
        )

    def canvas_box(self) -> dict:
        return self.page.evaluate(
            """(selector) => {
              const canvases = [...document.querySelector(selector).querySelectorAll('canvas')]
                .map((canvas) => canvas.getBoundingClientRect())
                .sort((a, b) => b.width * b.height - a.width * a.height);
              const { x, y, width, height } = canvases[0];
              return { x, y, width, height };
            }""",
            self.selector,
        )

    def wheel(self, delta: float, at=(0.5, 0.5)) -> None:
        """Scroll the mouse wheel over a place in the view (fractions of it): up
        (negative) zooms in."""
        self.in_view()
        box = self.canvas_box()
        self.page.mouse.move(box["x"] + at[0] * box["width"], box["y"] + at[1] * box["height"])
        self.page.mouse.wheel(0, delta)

    def mouse_to(self, x: float, y: float) -> None:
        """Move the mouse to a place in the view, in pixels from its top left."""
        self.in_view()
        box = self.canvas_box()
        self.page.mouse.move(box["x"] + x, box["y"] + y, steps=4)

    def mouse_away(self) -> None:
        """Move the mouse off the visualization (what it hovered shows no tooltip)."""
        self.page.mouse.move(2, 2)

    def poke(self) -> None:
        """What a person might do to a Landscape, with a real mouse and keyboard:
        scroll, drag and double-click on the view, click a cluster bar, press Escape
        and the arrow keys, and click the gene search and type in it. (No Enter or
        Space: on the focused Pause button they are a press of it.)"""
        self.in_view()
        box = self.canvas_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] * 0.6
        mouse, keyboard = self.page.mouse, self.page.keyboard
        whole = self.el.bounding_box()
        screen = self.page.viewport_size

        def click(at_x: float, at_y: float) -> None:
            # A press that misses the visualization says nothing about its lock.
            assert whole["x"] <= at_x <= whole["x"] + whole["width"], (at_x, whole)
            assert (
                max(whole["y"], 0) <= at_y <= min(whole["y"] + whole["height"], screen["height"])
            ), (
                at_y,
                whole,
            )
            mouse.click(at_x, at_y)

        mouse.move(x, y)
        mouse.wheel(0, -700)
        mouse.wheel(0, 300)
        mouse.down()
        mouse.move(x + 130, y + 40, steps=6)
        mouse.up()
        mouse.dblclick(x - 60, y + 20)
        bars = self.page.locator(f"{self.selector} .bar_container").first.bounding_box()
        click(bars["x"] + 20, bars["y"] + 12)
        keyboard.press("Escape")
        for key in ("ArrowLeft", "ArrowUp", "+", "n", "p"):
            keyboard.press(key)
        search = self.page.locator(
            f"{self.selector} .ui_container input[placeholder='Gene search']"
        ).bounding_box()
        if search:
            click(search["x"] + 20, search["y"] + 8)
            keyboard.type("NPHS2")
        mouse.move(x, y)
        # Longer than the Landscape waits before it acts on a move of its view.
        time.sleep(0.6)

    # --- pictures -----------------------------------------------------------------
    def picture(self, part=(0.0, 0.45, 1.0, 0.9)):
        """A picture (PIL image, grayscale) of a part of the view (fractions of its
        canvas: by default its lower half, under the caption and above the bar)."""
        from PIL import Image

        self.in_view()
        box = self.canvas_box()
        clip = {
            "x": box["x"] + part[0] * box["width"],
            "y": box["y"] + part[1] * box["height"],
            "width": (part[2] - part[0]) * box["width"],
            "height": (part[3] - part[1]) * box["height"],
        }
        return Image.open(io.BytesIO(self.page.screenshot(clip=clip))).convert("L")

    def settled_picture(self, timeout: float = 15):
        """A picture of the view once it stops changing (tiles and layers drawn)."""
        from .notebook import difference

        deadline = time.monotonic() + timeout
        last = self.picture()
        while time.monotonic() < deadline:
            time.sleep(0.6)
            now = self.picture()
            if difference(last, now) < 0.2:
                return now
            last = now
        return last

    # --- reports --------------------------------------------------------------------
    def errors(self) -> list[str]:
        """Uncaught errors and console errors the page logged."""
        bad = [f"page error: {error}" for error in self.page_errors]
        bad += [
            f"console error: {text}"
            for kind, text in self.console
            if kind == "error" and not any(ignored in text for ignored in IGNORED_CONSOLE)
        ]
        return bad

    def failure_notes(self, name: str) -> str:
        """Where a screenshot of the page was saved, and what its demo held."""
        notes = []
        try:
            if self.artifacts:
                path = self.artifacts / f"{self.name}-{re.sub(r'[^A-Za-z0-9_.-]+', '_', name)}.png"
                self.page.screenshot(path=str(path))
                notes.append(f"Screenshot: {path}")
            notes.append(f"Page: {self.probe()}")
        except Exception as error:
            notes.append(f"(the page could not be read: {error})")
        notes += self.errors()[-10:]
        return "\n".join(notes)
