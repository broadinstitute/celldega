"""A Clustergram of several matrices: the MAT dropdown, ``active_matrix``, each
matrix's own zoom, and a caption view that switches matrices."""

from playwright.sync_api import expect

from .notebook import difference


SETUP = """
import numpy as np
import pandas as pd
import celldega as dega

rng = np.random.default_rng(0)
clusters = [str(i) for i in range(8)]
genes = [f"GENE{i}" for i in range(40)]
expression = dega.clust.Matrix(
    pd.DataFrame(rng.normal(size=(len(genes), len(clusters))), index=genes, columns=clusters),
    description="Mean expression of each gene in each cluster",
)
enrichment = dega.clust.Matrix(
    pd.DataFrame(rng.normal(size=(len(clusters), len(clusters))), index=clusters, columns=clusters),
    row_entity="cell_cluster",
    description="Neighborhood enrichment z-scores between clusters",
)
for matrix in (expression, enrichment):
    matrix.cluster()
cgm = dega.viz.Clustergram(
    matrix={"Gene expression": expression, "Neighborhood enrichment": enrichment},
    width=400,
    height=400,
)
note = dega.viz.caption(
    "Some clusters [neighbor each other](view:nbhd).",
    {"nbhd": {"clustergram": {"matrix": "Neighborhood enrichment"}}},
    clustergram=cgm,
)
"""

CELLS = {"setup": SETUP, "clustergram": "cgm", "caption": "note"}


def dropdown(notebook):
    return notebook.output("clustergram").locator("select.matrix-dropdown")


def show(notebook, name):
    """Show a matrix from Python and wait for the browser to show it."""
    notebook.python(f"cgm.active_matrix = {name!r}")
    expect(dropdown(notebook)).to_have_value(name)


def matrix_picture(notebook):
    return notebook.settled_picture(notebook.canvas_box(notebook.output("clustergram")))


def test_the_dropdown_lists_each_matrix_with_its_description(notebook):
    menu = dropdown(notebook)
    expect(menu).to_have_value("Gene expression")
    options = menu.locator("option")
    expect(options).to_have_text(["Gene expression", "Neighborhood enrichment"])
    assert [options.nth(i).get_attribute("title") for i in range(2)] == [
        "Gene expression: Mean expression of each gene in each cluster",
        "Neighborhood enrichment: Neighborhood enrichment z-scores between clusters",
    ]
    assert notebook.value("cgm.active_matrix") == "Gene expression"


def test_choosing_a_matrix_redraws_it_and_tells_python(notebook):
    show(notebook, "Gene expression")
    before = matrix_picture(notebook)
    dropdown(notebook).select_option("Neighborhood enrichment")
    notebook.wait_value("cgm.active_matrix", "Neighborhood enrichment")
    assert difference(before, matrix_picture(notebook)) > 1


def test_python_switches_the_matrix(notebook):
    show(notebook, "Neighborhood enrichment")
    enrichment = matrix_picture(notebook)
    show(notebook, "Gene expression")
    assert difference(enrichment, matrix_picture(notebook)) > 1


def test_each_matrix_keeps_its_own_zoom(notebook):
    show(notebook, "Gene expression")
    unzoomed = matrix_picture(notebook)
    box = notebook.canvas_box(notebook.output("clustergram"))
    notebook.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    for _ in range(3):
        notebook.page.mouse.wheel(0, -200)
        notebook.page.wait_for_timeout(150)
    zoomed = matrix_picture(notebook)
    assert difference(unzoomed, zoomed) > 1, "the wheel didn't zoom the matrix"

    dropdown(notebook).select_option("Neighborhood enrichment")
    matrix_picture(notebook)
    dropdown(notebook).select_option("Gene expression")
    back = matrix_picture(notebook)
    assert difference(back, zoomed) < difference(back, unzoomed) / 3


def test_a_caption_view_link_switches_the_matrix(notebook):
    show(notebook, "Gene expression")
    link = notebook.output("caption").locator("a.clerk-view")
    expect(link).to_have_text("neighbor each other")
    link.click()
    expect(dropdown(notebook)).to_have_value("Neighborhood enrichment", timeout=30_000)
    notebook.wait_value("cgm.active_matrix", "Neighborhood enrichment")


def test_no_errors_in_the_page(notebook):
    assert not notebook.errors()
