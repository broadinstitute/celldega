"""A Yearbook with a portrait per dataset of a cohort: titled by name, the dataset in
focus in bold, its Snapshot reopening as the same Yearbook, and focus moving to a
dataset clicked or zoomed in on."""

from playwright.sync_api import expect

from .data import COHORT


SETUP = f"""
import celldega as dega

COHORT = {COHORT!r}
portraits = dega.viz.Yearbook(base_url=COHORT, datasets=["P1", "P2", "P5"], rows=1, cols=3, height=450)

# Its Snapshot, once a test saves one, and the Yearbook reopened from it.
import tempfile
portraits.snapshot_dir = tempfile.mkdtemp()
saved = None
"""

# The last cell shows nothing until a test has saved a Snapshot and runs it again.
REOPENED = """
reopened = dega.viz.from_png(saved.path) if saved is not None else None
reopened
"""

CELLS = {"setup": SETUP, "portraits": "portraits", "reopened": REOPENED}

BOLD = "600"


def titles(notebook):
    return notebook.output("portraits").locator(".celldega-panel-title")


def focused(notebook) -> list[str]:
    """The titles in bold: the dataset in focus."""
    return titles(notebook).evaluate_all(
        f"(titles) => titles.filter((t) => t.style.fontWeight === '{BOLD}').map((t) => t.textContent)"
    )


def wait_focused(notebook, name, timeout=60):
    for _ in range(timeout * 4):
        if focused(notebook) == [name]:
            return
        notebook.page.wait_for_timeout(250)
    raise AssertionError(f"{focused(notebook)} in focus, expected {name}")


def portrait_center(notebook, index):
    box = notebook.canvas_box(notebook.output("portraits"))
    return box["x"] + box["width"] * (index + 0.5) / 3, box["y"] + box["height"] / 2


def test_each_dataset_has_a_titled_portrait(notebook):
    expect(titles(notebook)).to_have_text(["P1", "P2", "P5"], timeout=60_000)
    wait_focused(notebook, "P1")


def test_a_snapshot_reopens_as_the_same_portraits_of_datasets(notebook):
    """Capture, then ``from_png``, with the first dataset in focus: a Yearbook of the
    same datasets, a portrait each, that shows the saved view."""
    notebook.python("saved = portraits.snapshot(name='Cohort')")
    notebook.wait_value("bool(saved.done)", True, timeout=60)
    assert not notebook.value("saved.error")
    # What the browser recorded: a Landscape's kind of view, of a Yearbook.
    view = notebook.value("dega.viz.load_snapshot(saved.path)['widgets'][0]['snapshot']")
    assert view["kind"] == "landscape"
    assert view["source"]["widget"] == "Yearbook"
    options = view["source"]["options"]
    assert [options["entity"], options["num_rows"], options["num_cols"]] == ["dataset", 1, 3]

    notebook.run("reopened")
    assert notebook.value(
        "[type(reopened).__name__, reopened.entity, reopened.num_rows, reopened.num_cols]"
    ) == ["Yearbook", "dataset", 1, 3]
    assert notebook.value("[d['url'] for d in reopened.base_urls]") == notebook.value(
        "[d['url'] for d in portraits.base_urls]"
    )
    again = notebook.output("reopened").locator(".celldega-panel-title")
    expect(again).to_have_text(["P1", "P2", "P5"], timeout=90_000)
    reply = notebook.wait_reply("reopened")
    assert reply["event"] == "applied", reply
    box = notebook.canvas_box(notebook.output("portraits"))
    reopened = notebook.canvas_box(notebook.output("reopened"))
    assert abs(reopened["width"] - box["width"]) <= 2
    assert abs(reopened["height"] - box["height"]) <= 2


def test_clicking_a_cell_of_a_dataset_focuses_it(notebook):
    x0, y0 = portrait_center(notebook, 2)
    # A click focuses a dataset where it lands on one of its cells.
    for dy in range(-60, 61, 20):
        for dx in range(-60, 61, 20):
            notebook.page.mouse.click(x0 + dx, y0 + dy)
            notebook.page.wait_for_timeout(400)
            if focused(notebook) == ["P5"]:
                return
    raise AssertionError(f"no click on P5 focused it ({focused(notebook)} in focus)")


def test_zooming_in_on_a_portrait_focuses_its_dataset(notebook):
    x, y = portrait_center(notebook, 1)
    notebook.page.mouse.move(x, y)
    for _ in range(4):
        notebook.page.mouse.wheel(0, -250)
        notebook.page.wait_for_timeout(150)
    wait_focused(notebook, "P2")


def test_no_errors_in_the_page(notebook):
    assert not notebook.errors()
