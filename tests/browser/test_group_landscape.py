"""A Landscape of three datasets side by side (a group landscape): drawn in a row, no
dataset menu, a loading mark on each dataset while it loads (its cells, then the
genes selected), focus moving to a dataset clicked or zoomed in on, and its Snapshot
reopened side by side on the dataset that was in focus."""

from playwright.sync_api import expect

from .data import COHORT
from .notebook import spread


SETUP = f"""
import celldega as dega

COHORT = {COHORT!r}
group_landscape = dega.viz.Landscape(
    technology="Xenium", base_url=COHORT, datasets=["P1", "P2", "P5"], grid=(1, 3), height=450
)

# Its Snapshot, once a test saves one, and the Landscape reopened from it.
import tempfile
group_landscape.snapshot_dir = tempfile.mkdtemp()
saved = None
"""

# The last cell shows nothing until a test has saved a Snapshot and runs it again.
REOPENED = """
reopened = dega.viz.from_png(saved.path) if saved is not None else None
reopened
"""

CELLS = {"setup": SETUP, "group_landscape": "group_landscape", "reopened": REOPENED}

# The datasets, left to right; P1 is in focus first.
P1, P2, P5 = range(3)
# A gene every dataset has, with another max in each.
GENE = "GPX2"


def canvas(notebook):
    return notebook.canvas_box(notebook.output("group_landscape"))


def dataset_columns(notebook) -> list[tuple[float, float]]:
    """Where each dataset sits across the page, left to right: the map is white
    around the datasets, each a black footprint holding its cells (the photo is
    centered, so the map's thirds aren't its datasets)."""
    box = canvas(notebook)
    picture = notebook.picture(box)
    width, height = picture.size
    pixels = picture.load()
    rows = range(0, height, 4)
    filled = [sum(pixels[x, y] < 200 for y in rows) > len(rows) / 2 for x in range(width)]
    columns, start = [], None
    for x, inside in enumerate([*filled, False]):
        if inside and start is None:
            start = x
        elif not inside and start is not None:
            if x - start >= 50:
                columns.append((box["x"] + start, box["x"] + x))
            start = None
    return columns


def dataset_under(columns, mark) -> int | None:
    """Which dataset a loading mark is centered over."""
    center = mark["left"] + mark["width"] / 2
    for index, (left, right) in enumerate(columns):
        if left - 5 <= center <= right + 5:
            return index
    return None


def wait_marks_gone(notebook, timeout=90_000):
    boxes = notebook.output("group_landscape").locator(".celldega-dataset-loading > *")
    expect(boxes).to_have_count(0, timeout=timeout)


def test_a_group_landscape_has_no_dataset_menu(notebook):
    expect(notebook.output("group_landscape").locator("canvas").first).to_be_visible(timeout=60_000)
    expect(notebook.output("group_landscape").locator("select.dataset-dropdown")).to_have_count(0)


def test_the_datasets_are_drawn_side_by_side(notebook):
    wait_marks_gone(notebook)
    for _ in range(60):
        columns = dataset_columns(notebook)
        if len(columns) == 3:
            break
        notebook.page.wait_for_timeout(1000)
    assert len(columns) == 3, columns
    box = canvas(notebook)
    picture = notebook.picture(box)
    for left, right in columns:
        drawn = picture.crop((int(left - box["x"]), 0, int(right - box["x"]), picture.size[1]))
        assert spread(drawn) > 5, "a dataset is blank"


def test_the_datasets_out_of_focus_show_a_mark_while_their_cells_load(notebook):
    wait_marks_gone(notebook)
    columns = dataset_columns(notebook)
    marks = notebook.marks()
    assert sum(mark["kind"] == "box" for mark in marks) >= 2, marks
    shown = [mark for mark in marks if mark["kind"] == "mark"]
    assert shown, "the Celldega mark never showed"
    assert {dataset_under(columns, mark) for mark in shown} == {P2, P5}, marks


def test_selected_genes_load_in_every_dataset_under_a_mark_each(notebook):
    """A gene's expression loads in every dataset at once, a loading mark's box over
    each meanwhile (the datasets take the gene together, once all have loaded)."""
    wait_marks_gone(notebook)
    columns = dataset_columns(notebook)
    notebook.marks()
    notebook.python(f"group_landscape.apply_state({{'genes': [{GENE!r}]}})")
    reply = notebook.wait_reply("group_landscape")
    assert reply["event"] == "applied", reply
    wait_marks_gone(notebook)
    boxes = [mark for mark in notebook.marks() if mark["kind"] == "box"]
    assert {dataset_under(columns, mark) for mark in boxes} == {P1, P2, P5}, boxes
    # Back to the clusters' colors, for the tests below.
    notebook.python("group_landscape.apply_state({'genes': []})")
    reply = notebook.wait_reply("group_landscape")
    assert reply["event"] == "applied", reply
    wait_marks_gone(notebook)


def test_clicking_a_dataset_focuses_it(notebook):
    wait_marks_gone(notebook)
    columns = dataset_columns(notebook)
    box = canvas(notebook)
    notebook.marks()
    # A click focuses a dataset where it lands on one of its cells: try spots
    # around the middle of P5 until one does.
    x0, y0 = sum(columns[P5]) / 2, box["y"] + box["height"] / 2
    spots = [(x0 + dx, y0 + dy) for dy in range(-60, 61, 20) for dx in range(-60, 61, 20)]
    focusing = []
    for x, y in spots:
        notebook.page.mouse.click(x, y)
        notebook.page.wait_for_timeout(300)
        focusing = [mark for mark in notebook.marks() if mark["kind"] == "box"]
        if focusing:
            break
    assert focusing, "no click on P5 focused it"
    assert {dataset_under(columns, mark) for mark in focusing} == {P5}
    wait_marks_gone(notebook)


def test_zooming_in_on_a_dataset_focuses_it(notebook):
    wait_marks_gone(notebook)
    columns = dataset_columns(notebook)
    box = canvas(notebook)
    notebook.marks()
    notebook.page.mouse.move(sum(columns[P2]) / 2, box["y"] + box["height"] / 2)
    for _ in range(4):
        notebook.page.mouse.wheel(0, -250)
        notebook.page.wait_for_timeout(150)
    # P5 was in focus; once the camera rests on P2 it takes focus, with a mark
    # over it while it loads.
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


def test_a_snapshot_reopens_side_by_side_on_the_dataset_in_focus(notebook):
    """Capture, then ``from_png``, with P2 in focus (zoomed in on, above): a Landscape
    of the same datasets in the same grid, on P2 and the saved view."""
    wait_marks_gone(notebook)
    box = canvas(notebook)
    notebook.settled_picture(box)
    notebook.python("saved = group_landscape.snapshot(name='Cohort')")
    notebook.wait_value("bool(saved.done)", True, timeout=60)
    assert not notebook.value("saved.error")
    record = notebook.value("dega.viz.load_snapshot(saved.path)['widgets'][0]")
    view = record["snapshot"]
    # The dataset in focus and the grid, as the browser and Python each recorded them.
    assert view["state"]["dataset"] == P2
    assert view["source"]["options"]["grid"] == [1, 3]
    assert record["source"]["options"]["grid"] == [1, 3]

    notebook.run("reopened")
    assert notebook.value("[type(reopened).__name__, list(reopened.grid_shape)]") == [
        "Landscape",
        [1, 3],
    ]
    assert notebook.value("[d['url'] for d in reopened.base_urls]") == notebook.value(
        "[d['url'] for d in group_landscape.base_urls]"
    )
    expect(notebook.output("reopened").locator("canvas").first).to_be_visible(timeout=90_000)
    # A view of P2 opens on P2, though a Landscape starts on its first dataset.
    reply = notebook.wait_reply("reopened")
    assert reply["event"] == "applied", reply
    expect(notebook.output("reopened").locator("select.dataset-dropdown")).to_have_count(0)
    again = notebook.canvas_box(notebook.output("reopened"))
    assert abs(again["width"] - box["width"]) <= 2 and abs(again["height"] - box["height"]) <= 2
    notebook.python("check = reopened.request_snapshot()")
    now = None
    for _ in range(120):
        now = notebook.value("(reopened.latest_snapshot or {}).get('state')")
        if now:
            break
        notebook.page.wait_for_timeout(500)
    assert now and now["dataset"] == P2, now
    camera = view["state"]["view"]
    assert abs(now["view"]["zoom"] - camera["zoom"]) < 1e-6, (now["view"], camera)
    assert all(
        abs(a - b) < 1e-3 for a, b in zip(now["view"]["target"], camera["target"], strict=True)
    )


def test_no_errors_in_the_page(notebook):
    assert not notebook.errors()
