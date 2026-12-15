"""The dataset menu under the IMG row: the dataset shown, named in small text with
a ▾, above the image channels. A Landscape of several datasets shown one at a time
switches with it, and so does a Yearbook of cells from several datasets, which
shows one dataset's cells at a time."""

from playwright.sync_api import expect

from .data import COHORT
from .notebook import spread


SETUP = f"""
import celldega as dega

COHORT = {COHORT!r}
landscape = dega.viz.Landscape(
    technology="Xenium", base_url=COHORT, datasets=["P1", "P2", "P5"], height=450
)
cells = dega.viz.Yearbook(
    base_url=COHORT, datasets=["P1", "P2", "P5"], entity="cell", rows=2, cols=3, height=450
)

# One AnnData for the cohort, its obs names "<dataset>_<cell>", and cells picked in
# Python from two of its datasets: four of P1, three of P2, none of P5.
import anndata as ad
import pandas as pd

names = []
for dataset in ["P1", "P2"]:
    meta = pd.read_parquet(COHORT.format(dataset=dataset) + "/cell_metadata.parquet")
    names += [f"{{dataset}}_{{cell}}" for cell in meta["name"].astype(str)[:50]]
adata = ad.AnnData(obs=pd.DataFrame({{"leiden": pd.Categorical(["1"] * len(names))}}, index=names))
PICKED = names[:4] + names[50:53]
picked = dega.viz.Yearbook(
    base_url=COHORT,
    datasets=["P1", "P2", "P5"],
    entity="cell",
    adata=adata,
    cell_name_prefix=True,
    cells=PICKED,
    rows=2,
    cols=3,
    height=450,
)
"""

CELLS = {"setup": SETUP, "landscape": "landscape", "cells": "cells", "picked": "picked"}

# Where the menu sits in the image column: under the IMG row, above the channels.
MENU_PLACE = """(output) => {
  const menu = output.querySelector('.dataset-dropdown-container');
  const column = menu.parentElement;
  const channels = column.querySelector('.img_layers_container');
  const box = (element) => element.getBoundingClientRect();
  return {
    under_row: box(menu).top >= box(column.firstElementChild).bottom - 1,
    above_channels: box(menu).bottom <= box(channels).top + 1,
    height: box(menu).height,
    channels_height: channels.style.height,
    wider_than_channels: box(menu).right > box(channels).right + 1,
  };
}"""


def label(notebook, cell):
    return notebook.output(cell).locator(".dataset-label")


def menu(notebook, cell):
    return notebook.output(cell).locator("select.dataset-dropdown")


def test_a_landscape_names_its_dataset_under_the_img_row(notebook):
    expect(label(notebook, "landscape")).to_have_text("P1", timeout=60_000)
    place = notebook.output("landscape").evaluate(MENU_PLACE)
    assert place == {
        "under_row": True,
        "above_channels": True,
        "height": 12,
        "channels_height": "60px",
        "wider_than_channels": False,
    }


def test_picking_a_dataset_switches_the_landscape(notebook):
    box = notebook.canvas_box(notebook.output("landscape"))
    before = notebook.settled_picture(box)
    menu(notebook, "landscape").select_option(label="P5")
    expect(label(notebook, "landscape")).to_have_text("P5", timeout=60_000)
    expect(menu(notebook, "landscape")).to_be_enabled(timeout=60_000)
    after = notebook.settled_picture(box)
    assert before.tobytes() != after.tobytes(), "the Landscape did not change"


def test_a_yearbook_of_cells_names_its_dataset(notebook):
    expect(label(notebook, "cells")).to_have_text("P1", timeout=60_000)
    place = notebook.output("cells").evaluate(MENU_PLACE)
    assert place["under_row"] and place["above_channels"]
    assert place["channels_height"] == "60px"
    assert notebook.value("cells.dataset_index") == 0
    notebook.wait_value("len(cells.cells) > 0", True)


def test_picking_a_dataset_shows_its_cells(notebook):
    first = notebook.value("list(cells.cells)")
    box = notebook.canvas_box(notebook.output("cells"))
    before = notebook.settled_picture(box)
    menu(notebook, "cells").select_option(label="P2")
    expect(label(notebook, "cells")).to_have_text("P2", timeout=60_000)
    notebook.wait_value("cells.dataset_index", 1)
    # Its own cells, found again in the dataset picked: one Yearbook, drawn again.
    notebook.wait_value(f"len(cells.cells) > 0 and list(cells.cells) != {first!r}", True)
    expect(notebook.output("cells").locator("canvas")).to_have_count(1)
    after = notebook.settled_picture(notebook.canvas_box(notebook.output("cells")))
    assert before.tobytes() != after.tobytes(), "the portraits did not change"


def test_python_switches_the_dataset_too(notebook):
    notebook.python("cells.dataset_index = 2")
    expect(label(notebook, "cells")).to_have_text("P5", timeout=60_000)
    expect(notebook.output("cells").locator("canvas")).to_have_count(1)


def portraits_drawn(notebook, cell) -> list[bool]:
    """Which of the six places of a 2 x 3 page show a portrait. The portraits are
    square, from the canvas's left, a small gap apart; a place with no cell is blank.
    Only the upper half of a place is looked at: the scale bar is drawn over the
    bottom of the canvas, portraits or not."""
    box = notebook.canvas_box(notebook.output(cell))
    notebook.settled_picture(box)
    gap = 4
    size = (box["height"] - gap) / 2
    drawn = []
    for row in range(2):
        for col in range(3):
            part = {
                "x": box["x"] + col * (size + gap) + 8,
                "y": box["y"] + row * (size + gap) + 8,
                "width": size - 16,
                "height": size / 2,
            }
            drawn.append(spread(notebook.picture(part)) > 2)
    return drawn


def test_each_dataset_shows_its_own_cells_of_those_python_named(notebook):
    expect(label(notebook, "picked")).to_have_text("P1", timeout=60_000)
    assert portraits_drawn(notebook, "picked") == [True, True, True, True, False, False]
    menu(notebook, "picked").select_option(label="P2")
    expect(label(notebook, "picked")).to_have_text("P2", timeout=60_000)
    assert portraits_drawn(notebook, "picked") == [True, True, True, False, False, False]
    # The cells Python named are kept: each dataset shows its own of them.
    assert notebook.value("picked.cells == PICKED") is True


def test_a_dataset_with_none_of_the_cells_named_shows_none(notebook):
    menu(notebook, "picked").select_option(label="P5")
    expect(label(notebook, "picked")).to_have_text("P5", timeout=60_000)
    assert portraits_drawn(notebook, "picked") == [False] * 6
    assert notebook.value("picked.cells == PICKED") is True
    # Cells named while it shows are read as this dataset's too: back to P1's.
    menu(notebook, "picked").select_option(label="P1")
    expect(label(notebook, "picked")).to_have_text("P1", timeout=60_000)
    notebook.python("picked.cells = PICKED[:2]")
    notebook.page.wait_for_timeout(1500)
    assert portraits_drawn(notebook, "picked") == [True, True, False, False, False, False]


def test_no_errors_in_the_page(notebook):
    # Random cells can sit by a tile with no cell boundaries, which the DegaFiles
    # lack (P5's cell_tile_25_44): the request fails and is logged, a known issue.
    errors = [error for error in notebook.errors() if "cell_segmentation/cell_tile_" not in error]
    assert not errors
