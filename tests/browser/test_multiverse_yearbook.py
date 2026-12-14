"""One dataset across a multiverse of analysis approaches (the results of different
algorithms or parameters on its cells): the Landscape's attribute menu under CELL,
and a multiverse Yearbook, a portrait per attribute (``multiverse=...``) that share
one camera, and whose Snapshot reopens as the same Yearbook."""

from playwright.sync_api import expect

from .data import DOMAINS
from .notebook import difference


SETUP = (
    DOMAINS
    + """
landscape = dega.viz.Landscape(
    base_url=PANCREAS,
    adata=adata,
    cluster_attr="neighborhood",
    cell_attr=["neighborhood", "dispute", *METHODS],
    height=520,
)
def portraits_titles():
    return [(portraits.color_labels.get(c, c), c) for c in portraits.color]

# Each portrait is titled by its attribute; a dict names them instead.
TITLES = {"Method A": "domain_a", "domain_b": "domain_b", "domain_c": "domain_c"}
portraits = dega.viz.Yearbook(
    base_url=PANCREAS, adata=adata, multiverse={**TITLES, "neighborhood": "neighborhood"}, height=650
)

# Its Snapshot, once a test saves one, and the Yearbook reopened from it.
import tempfile
portraits.snapshot_dir = tempfile.mkdtemp()
saved = None
"""
)

# The last cell shows nothing until a test has saved a Snapshot and runs it again.
REOPENED = """
reopened = dega.viz.from_png(saved.path, adata=adata) if saved is not None else None
reopened
"""

CELLS = {"setup": SETUP, "landscape": "landscape", "portraits": "portraits", "reopened": REOPENED}

# The labels of the cell bars under the CELL attribute menu.
CELL_BARS = """(output) => {
  let el = output.querySelector('.cell_attribute_menu');
  while (el && !el.querySelector('.bar_container')) el = el.parentElement;
  const bars = el?.querySelector('.bar_container');
  return bars ? [...bars.querySelectorAll('svg text')].map((t) => t.textContent) : [];
}"""


def cell_bars(notebook, expect_some=True, timeout=60):
    """The cell bars' labels, once there are some."""
    for _ in range(timeout * 2):
        labels = notebook.output("landscape").evaluate(CELL_BARS)
        if labels or not expect_some:
            return labels
        notebook.page.wait_for_timeout(500)
    raise AssertionError("no cell bars")


def quarters(picture):
    width, height = picture.size
    return [
        picture.crop(
            (col * width // 2, row * height // 2, (col + 1) * width // 2, (row + 1) * height // 2)
        )
        for row in range(2)
        for col in range(2)
    ]


def test_the_landscape_opens_colored_by_its_cluster_attribute(notebook):
    # Opened with cluster_attr="neighborhood": its categories by name, not codes.
    labels = cell_bars(notebook)
    assert all(label.startswith("nbhd_") for label in labels), labels
    expect(notebook.output("landscape").locator(".cell_attribute_label")).to_have_text(
        "neighborhood"
    )


def test_the_attribute_menu_under_cell_shows_another_attribute(notebook):
    menu = notebook.output("landscape").locator("select.cell_attribute_select")
    menu.select_option("dispute")
    expect(notebook.output("landscape").locator(".cell_attribute_label")).to_have_text("dispute")
    counts = set(notebook.value("adata.obs['dispute'].cat.categories.tolist()"))
    for _ in range(40):
        labels = cell_bars(notebook)
        if labels and set(labels) <= counts:
            break
        notebook.page.wait_for_timeout(250)
    assert labels and set(labels) <= counts, labels
    notebook.wait_value("landscape.cell_attribute", "dispute")
    menu.select_option("neighborhood")
    expect(notebook.output("landscape").locator(".cell_attribute_label")).to_have_text(
        "neighborhood"
    )


def test_each_portrait_is_titled_by_its_attribute_or_as_named(notebook):
    assert notebook.value("portraits.color") == notebook.value("COLUMNS")
    expected = notebook.value(
        "[f'{title} ({adata.obs[c].nunique()})' for title, c in portraits_titles()]"
    )
    assert expected[0].startswith("Method A (")
    titles = notebook.output("portraits").locator(".celldega-panel-title")
    expect(titles).to_have_text(expected, timeout=60_000)


def test_the_portraits_share_one_camera(notebook):
    box = notebook.canvas_box(notebook.output("portraits"))
    before = notebook.settled_picture(box)
    # Zoom in over the first portrait (top left of a 2 x 2 grid).
    notebook.page.mouse.move(box["x"] + box["width"] / 4, box["y"] + box["height"] / 4)
    for _ in range(3):
        notebook.page.mouse.wheel(0, -250)
        notebook.page.wait_for_timeout(150)
    after = notebook.settled_picture(box)
    changes = [difference(a, b) for a, b in zip(quarters(before), quarters(after), strict=True)]
    assert all(change > 1 for change in changes), changes


def test_hovering_a_cell_lists_its_category_in_every_portrait(notebook):
    box = notebook.canvas_box(notebook.output("portraits"))
    attrs = notebook.value("[title for title, _ in portraits_titles()]")
    tooltip = notebook.output("portraits").locator(".deck-tooltip")
    x0, y0 = box["x"] + box["width"] / 4, box["y"] + box["height"] / 4
    for dy in range(-40, 41, 8):
        for dx in range(-40, 41, 8):
            notebook.page.mouse.move(x0 + dx, y0 + dy)
            notebook.page.wait_for_timeout(120)
            if tooltip.count() and tooltip.first.is_visible():
                text = tooltip.first.inner_text()
                if all(f"{attr}:" in text for attr in attrs):
                    return
    raise AssertionError("no tooltip listed every portrait's category")


def test_a_snapshot_reopens_as_the_same_multiverse_yearbook(notebook):
    """Capture, then ``from_png``: a Yearbook of the same portraits, on the view saved
    (the camera is still zoomed in from the tests above, to intermediate zoom: where
    TRX loads transcripts on a click, and nothing loaded them here)."""
    box = notebook.canvas_box(notebook.output("portraits"))
    notebook.settled_picture(box)
    notebook.page.mouse.move(5, 5)
    notebook.python("saved = portraits.snapshot(name='Multiverse')")
    notebook.wait_value("bool(saved.done)", True, timeout=60)
    assert not notebook.value("saved.error")
    # What the browser recorded: a Landscape's kind of view, of a Yearbook.
    view = notebook.value("dega.viz.load_snapshot(saved.path)['widgets'][0]['snapshot']")
    assert view["kind"] == "landscape"
    assert view["source"]["widget"] == "Yearbook"
    options = view["source"]["options"]
    assert options["entity"] == "dataset"
    assert options["color"] == notebook.value("COLUMNS")
    labels = notebook.value("portraits.color_labels")
    assert labels["domain_a"] == "Method A"
    assert options["color_labels"] == labels
    assert [options["num_rows"], options["num_cols"]] == [2, 2]
    # Transcripts were not loaded on demand, and the reopened Yearbook loads none
    # (their empty tiles would be errors in the page, see the last test).
    layers = view["state"]["layers"]
    assert [layers["transcripts"], layers["transcripts_on_demand"]] == [True, False], layers
    canvas = view["source"]["canvas"]
    assert abs(canvas["width"] - box["width"]) <= 2 and abs(canvas["height"] - box["height"]) <= 2
    # The view itself is one portrait's.
    assert abs(view["viewport"]["width"] - box["width"] / 2) <= 2

    notebook.run("reopened")
    assert notebook.value(
        "[type(reopened).__name__, reopened.entity, reopened.color, reopened.color_labels]"
    ) == ["Yearbook", "dataset", notebook.value("COLUMNS"), labels]
    assert notebook.value("[reopened.num_rows, reopened.num_cols]") == [2, 2]
    titles = notebook.output("reopened").locator(".celldega-panel-title")
    expected = notebook.output("portraits").locator(".celldega-panel-title").all_inner_texts()
    assert len(expected) == 4
    expect(titles).to_have_text(expected, timeout=90_000)

    reply = notebook.wait_reply("reopened")
    assert reply["event"] == "applied", reply
    # The same canvas, on the same view.
    again = notebook.canvas_box(notebook.output("reopened"))
    assert abs(again["width"] - box["width"]) <= 2 and abs(again["height"] - box["height"]) <= 2
    camera = view["state"]["view"]
    notebook.python("check = reopened.request_snapshot()")
    for _ in range(120):
        now = notebook.value("(reopened.latest_snapshot or {}).get('state', {}).get('view')")
        if now:
            break
        notebook.page.wait_for_timeout(500)
    assert now and abs(now["zoom"] - camera["zoom"]) < 1e-6, (now, camera)
    assert all(abs(a - b) < 1e-3 for a, b in zip(now["target"], camera["target"], strict=True))


def test_no_errors_in_the_page(notebook):
    assert not notebook.errors()
