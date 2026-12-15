"""Several datasets whose cell clusters and UMAP come from one AnnData for the
cohort (its obs names "<dataset>_<cell>"): the dataset switched to draws its
cells, in a group landscape (zoom in on it) and from the dataset menu. With the
UMAP the cell layer animates its positions, and a layer that kept the last
dataset's id then drew none of the next one's cells."""

from playwright.sync_api import expect

from .data import COHORT
from .test_group_landscape import dataset_columns, wait_marks_gone


# Every cell of the three datasets, in made-up clusters at made-up UMAP positions.
SETUP = f"""
import celldega as dega
import anndata as ad
import numpy as np
import pandas as pd

COHORT = {COHORT!r}
SECTIONS = ["P1", "P2", "P5"]
names = []
for dataset in SECTIONS:
    meta = pd.read_parquet(COHORT.format(dataset=dataset) + "/cell_metadata.parquet")
    names += [f"{{dataset}}_{{cell}}" for cell in meta["name"].astype(str)]
clusters = pd.Categorical((np.arange(len(names)) % 4).astype(str))
adata = ad.AnnData(
    obs=pd.DataFrame({{"leiden": clusters}}, index=names),
    obsm={{"X_umap": np.random.default_rng(0).normal(size=(len(names), 2))}},
)
group_landscape = dega.viz.Landscape(
    technology="Xenium",
    base_url=COHORT,
    datasets=SECTIONS,
    adata=adata,
    cell_name_prefix=True,
    cluster_attr="leiden",
    grid=(1, 3),
    height=450,
)
one_at_a_time = dega.viz.Landscape(
    technology="Xenium",
    base_url=COHORT,
    datasets=SECTIONS,
    adata=adata,
    cell_name_prefix=True,
    cluster_attr="leiden",
    height=450,
)
"""

CELLS = {
    "setup": SETUP,
    "group_landscape": "group_landscape",
    "one_at_a_time": "one_at_a_time",
}

# The datasets, left to right; P1 is in focus first.
P2 = 1


def cells_drawn(notebook, output, box) -> bool:
    """Hiding the cells (CELL) changes the picture only if they were drawn."""
    shown = notebook.settled_picture(box)
    cell_button = output.get_by_text("CELL", exact=True)
    cell_button.click()
    hidden = notebook.settled_picture(box)
    cell_button.click()
    return shown.tobytes() != hidden.tobytes()


def test_the_dataset_zoomed_in_on_draws_its_cells(notebook):
    """Zoom in on P2, far enough for it to take focus and not so far that its cell
    boundaries are drawn: its cells show as dots."""
    output = notebook.output("group_landscape")
    output.locator("canvas").first.wait_for(timeout=180_000)
    wait_marks_gone(notebook)
    columns = dataset_columns(notebook)
    box = notebook.canvas_box(output)
    notebook.marks()
    notebook.page.mouse.move(sum(columns[P2]) / 2, box["y"] + box["height"] / 2)
    for _ in range(4):
        notebook.page.mouse.wheel(0, -250)
        notebook.page.wait_for_timeout(150)
    # P2 takes focus once the camera rests on it, under a mark while it loads.
    for _ in range(40):
        if any(
            mark["kind"] == "box"
            for mark in notebook.page.evaluate("() => window.__celldega_marks")
        ):
            break
        notebook.page.wait_for_timeout(250)
    else:
        raise AssertionError("zooming in on P2 didn't focus it")
    wait_marks_gone(notebook)
    assert cells_drawn(notebook, output, box), "the dataset in focus drew no cells"


def test_the_dataset_picked_in_the_menu_draws_its_cells(notebook):
    output = notebook.output("one_at_a_time")
    output.locator("canvas").first.wait_for(timeout=180_000)
    expect(output.locator(".dataset-label")).to_have_text("P1", timeout=60_000)
    output.locator("select.dataset-dropdown").select_option(label="P2")
    expect(output.locator(".dataset-label")).to_have_text("P2", timeout=60_000)
    expect(output.locator("select.dataset-dropdown")).to_be_enabled(timeout=60_000)
    box = notebook.canvas_box(output)
    assert cells_drawn(notebook, output, box), "the dataset picked drew no cells"


def test_no_errors_in_the_page(notebook):
    assert not notebook.errors()
