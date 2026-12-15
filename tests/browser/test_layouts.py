"""Stacks and rows drawn by Celldega, and a caption whose links change the figure.

A Landscape and a Yearbook share a stack (TISSUE | CELLS) beside a Clustergram, and a
sidecar Clerk and an Enrich share a stack of their own (CLERK | ENRICH), as
``spatial_clustergram`` lays them out. A caption under the row links a gene and a
view to the Landscape. It is a Clerk too, which must not replace the sidecar Clerk.
"""

import itertools
import re

from playwright.sync_api import expect

from .data import PANCREAS
from .notebook import spread


SETUP = f"""
import numpy as np
import pandas as pd
import celldega as dega

PANCREAS = {PANCREAS!r}
"""
SETUP += """
rng = np.random.default_rng(0)
genes = ["INS", "GCG", "SST", "PRSS1", "KRT19", "CPA1", "PECAM1", "PTPRC"]
clusters = [str(i) for i in range(1, 9)]
expression = dega.clust.Matrix(
    pd.DataFrame(rng.random((len(genes), len(clusters))), index=genes, columns=clusters)
)
expression.cluster()
cgm = dega.viz.Clustergram(matrix=expression, width=300, height=400)

landscape = dega.viz.Landscape(base_url=PANCREAS, height=600)
yearbook = dega.viz.Yearbook(base_url=PANCREAS, rows=2, cols=2, height=600)
spatial = dega.viz.Stack({"Tissue": landscape, "Cells": yearbook})
row = dega.viz.spatial_clustergram(
    spatial, cgm, width="560px", height="600px", enrich=True, clerk=True
)
note = dega.viz.caption(
    "Islet cells express INS, and [alpha cells](view:alpha) GCG.",
    {"alpha": {"landscape": {"genes": ["GCG"]}}},
    landscape=landscape,
    clustergram=cgm,
)
"""

CELLS = {"setup": SETUP, "row": "row", "caption": "note"}

PLACES = """(output) => {
  const layout = output.querySelector('.celldega-layout');
  return [...layout.children]
    .filter((child) => child.classList.contains('celldega-place'))
    .map((place) => {
      const r = place.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
}"""


def switch(notebook, first: str):
    """The stack switch whose first button is ``first``."""
    first_button = notebook.page.locator("button", has_text=re.compile(f"^{first}$"))
    return notebook.output("row").locator(".celldega-stack-switch").filter(has=first_button)


def panels(bar):
    """The panels of a stack switch, in its buttons' order."""
    return bar.locator("xpath=following-sibling::div[contains(@class, 'celldega-stack-panel')]")


def wait_drawn(notebook, locator, timeout=90):
    """Wait for the largest canvas in ``locator`` to show something (tiles loaded)."""
    notebook.page.wait_for_timeout(500)
    for _ in range(int(timeout)):
        if spread(notebook.picture(notebook.canvas_box(locator))) > 5:
            return
        notebook.page.wait_for_timeout(1000)
    raise AssertionError("the canvas stayed blank")


def test_the_row_places_its_widgets_side_by_side(notebook):
    expect(notebook.output("row").locator(".celldega-layout").first).to_be_visible()
    places = notebook.output("row").evaluate(PLACES)
    # The spatial stack, the Clustergram, and the Clerk and Enrich's stack.
    assert len(places) == 3
    assert max(p["top"] for p in places) - min(p["top"] for p in places) < 2
    lefts = [p["left"] for p in places]
    assert lefts == sorted(lefts)
    for before, after in itertools.pairwise(places):
        assert before["left"] + before["width"] <= after["left"] + 1, "places overlap"
    assert all(p["width"] > 200 and p["height"] > 400 for p in places)
    # The sidecar takes the room the row leaves, 240 to 480 px.
    assert 239 <= places[2]["width"] <= 481


def test_a_stack_shows_one_widget_at_a_time(notebook):
    bar = switch(notebook, "TISSUE")
    buttons = bar.locator("button")
    expect(buttons).to_have_text(["TISSUE", "CELLS"])
    expect(buttons.nth(0)).to_have_attribute("aria-pressed", "true")
    shown = panels(bar)
    expect(shown).to_have_count(2)
    expect(shown.nth(0)).to_be_visible()
    expect(shown.nth(1)).to_be_hidden()
    wait_drawn(notebook, shown.nth(0))

    buttons.nth(1).click()
    expect(buttons.nth(1)).to_have_attribute("aria-pressed", "true")
    expect(buttons.nth(0)).to_have_attribute("aria-pressed", "false")
    expect(shown.nth(1)).to_be_visible()
    expect(shown.nth(0)).to_be_hidden()
    wait_drawn(notebook, shown.nth(1))
    notebook.wait_value("spatial.selected", 1)


def test_python_chooses_the_widget_shown(notebook):
    notebook.python("spatial.selected = 1")
    bar = switch(notebook, "TISSUE")
    expect(bar.locator("button").nth(1)).to_have_attribute("aria-pressed", "true")
    notebook.python("spatial.selected = 0")
    expect(bar.locator("button").nth(0)).to_have_attribute("aria-pressed", "true")
    expect(panels(bar).nth(0)).to_be_visible()
    expect(panels(bar).nth(1)).to_be_hidden()


def test_clerk_and_enrich_share_a_stack(notebook):
    bar = switch(notebook, "CLERK")
    buttons = bar.locator("button")
    expect(buttons).to_have_text(["CLERK", "ENRICH"])
    expect(panels(bar).nth(0)).to_be_visible()
    buttons.nth(1).click()
    expect(buttons.nth(1)).to_have_attribute("aria-pressed", "true")
    expect(panels(bar).nth(1)).to_be_visible()
    expect(panels(bar).nth(0)).to_be_hidden()
    buttons.nth(0).click()
    expect(panels(bar).nth(0)).to_be_visible()


def test_a_caption_gene_link_brings_the_landscape_forward(notebook):
    bar = switch(notebook, "TISSUE")
    tissue, cells = bar.locator("button").nth(0), bar.locator("button").nth(1)
    cells.click()
    expect(cells).to_have_attribute("aria-pressed", "true")

    link = notebook.output("caption").locator(".clerk-gene", has_text=re.compile("^INS$"))
    expect(link).to_have_count(1)
    link.click()
    # The link changes the Landscape, which a stack hid: it comes forward.
    expect(tissue).to_have_attribute("aria-pressed", "true", timeout=30_000)
    search = panels(bar).nth(0).locator('input[placeholder="Gene search"]')
    expect(search).to_have_value("INS", timeout=30_000)
    expect(link).to_have_class(re.compile(r"\bshown\b"))
    notebook.wait_value("spatial.selected", 0)


def test_a_caption_view_link_opens_its_view(notebook):
    link = notebook.output("caption").locator("a.clerk-view")
    expect(link).to_have_text("alpha cells")
    link.click()
    search = panels(switch(notebook, "TISSUE")).nth(0).locator('input[placeholder="Gene search"]')
    expect(search).to_have_value("GCG", timeout=30_000)


def test_no_errors_in_the_page(notebook):
    assert not notebook.errors()
