"""A Landscape's tour, made and given in a notebook: the bar of ``tour_edit``
(**+**, a caption, Save through the kernel to the tour's file), ``tour_edit``
switched from Python, the large play button playing the stops with their captions,
and a second Landscape giving the tour from its file."""

from playwright.sync_api import expect

from .data import PANCREAS


SETUP = f"""
import json
import pathlib
import tempfile

import celldega as dega

PANCREAS = {PANCREAS!r}
TOURS = pathlib.Path(tempfile.mkdtemp())
FILE = TOURS / "islets.json"
landscape = dega.viz.Landscape(
    technology="Xenium",
    base_url=PANCREAS,
    height=450,
    tour="islets",
    tour_edit=True,
    tour_dir=TOURS,
)
"""

# Run again once the tour has a file: a Landscape that gives the tour by name.
GIVEN = """
given = (
    dega.viz.Landscape(
        technology="Xenium", base_url=PANCREAS, height=450, tour="islets", tour_dir=TOURS
    )
    if FILE.exists()
    else None
)
given
"""

CELLS = {"setup": SETUP, "landscape": "landscape", "given": GIVEN}

CAPTION = "Islets sit among the acini"


def part(notebook, selector, cell="landscape"):
    return notebook.output(cell).locator(selector)


def stops(notebook) -> int:
    return notebook.value("len(landscape.tour_data.get('stops', []))")


def test_a_new_tour_opens_with_an_empty_bar(notebook):
    expect(part(notebook, ".viz-tour-add")).to_be_visible(timeout=120_000)
    expect(part(notebook, ".viz-tour-status")).to_have_text("No stops yet")
    expect(part(notebook, ".viz-tour-preview")).to_be_disabled()
    expect(part(notebook, ".viz-demo-play")).to_be_hidden()
    assert notebook.value("landscape.tour['name']") == "islets"
    assert stops(notebook) == 0
    assert notebook.value("FILE.exists()") is False


def test_plus_adds_the_view_as_a_stop(notebook):
    part(notebook, ".viz-tour-add").click()
    notebook.wait_value("len(landscape.tour_data.get('stops', []))", 1)
    expect(part(notebook, ".viz-tour-status")).to_have_text("1 / 1")
    notebook.wait_value("landscape.tour_unsaved", True)
    stop = notebook.value("landscape.tour_data['stops'][0]")
    assert stop["state"]["view"]["target"], "the stop holds no view"
    assert stop["thumbnail"].startswith("data:image/png;base64,")
    # What the tour is of, for a Landscape of other data to refuse it.
    assert notebook.value("landscape.tour_data['source']['base_url']") == PANCREAS


def test_a_caption_is_written_in_the_view(notebook):
    part(notebook, ".viz-demo-note-caption").click()
    notebook.page.keyboard.type(CAPTION)
    notebook.page.keyboard.press("Enter")
    expect(part(notebook, ".viz-demo-note-text")).to_have_text(CAPTION)
    notebook.wait_value("landscape.tour_data['stops'][0]['caption']", CAPTION)


def test_a_zoomed_view_is_a_second_stop(notebook):
    box = notebook.canvas_box(notebook.output("landscape"))
    notebook.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    for _ in range(4):
        notebook.page.mouse.wheel(0, -250)
        notebook.page.wait_for_timeout(150)
    # The view is no longer the selected stop's: it can be re-taken from it.
    expect(part(notebook, ".viz-tour-use-view")).to_be_visible(timeout=20_000)
    part(notebook, ".viz-tour-add").click()
    notebook.wait_value("len(landscape.tour_data.get('stops', []))", 2)
    expect(part(notebook, ".viz-tour-status")).to_have_text("2 / 2")
    zooms = notebook.value(
        "[stop['state']['view']['zoom'] for stop in landscape.tour_data['stops']]"
    )
    assert zooms[1] > zooms[0], f"the second stop is not zoomed in: {zooms}"


def test_save_writes_the_tour_file(notebook):
    expect(part(notebook, ".viz-tour-unsaved")).to_be_visible()
    part(notebook, ".viz-tour-save").click()
    notebook.wait_value("FILE.exists()", True)
    notebook.wait_value("landscape.tour_unsaved", False)
    expect(part(notebook, ".viz-tour-unsaved")).to_be_hidden()
    saved = notebook.value("json.loads(FILE.read_text())")
    assert saved["celldega_tour"] == 1
    assert saved["name"] == "islets"
    assert [stop["caption"] for stop in saved["stops"]] == [CAPTION, ""]
    assert list(saved)[-1] == "stops"
    assert saved["created"] and saved["updated"] and saved["celldega_version"]


def test_tour_edit_off_gives_the_tour(notebook):
    notebook.python("landscape.tour_edit = False")
    play = part(notebook, ".viz-demo-play")
    expect(play).to_be_visible(timeout=20_000)
    expect(play).to_have_attribute("aria-label", "Play the islets tour")
    expect(part(notebook, ".viz-tour-add")).to_be_hidden()
    play.click()
    expect(part(notebook, ".viz-demo-counter")).to_have_text("1 / 2", timeout=20_000)
    expect(part(notebook, ".viz-demo-note-text")).to_have_text(CAPTION)
    expect(part(notebook, ".viz-demo-counter")).to_have_text("2 / 2", timeout=60_000)
    # Over: the small Replay is left, and nothing of the tour was changed.
    expect(part(notebook, ".viz-demo-replay")).to_be_visible(timeout=60_000)
    assert stops(notebook) == 2
    assert notebook.value("landscape.tour_unsaved") is False


def test_tour_edit_on_brings_the_bar_back(notebook):
    notebook.python("landscape.tour_edit = True")
    expect(part(notebook, ".viz-tour-add")).to_be_visible(timeout=20_000)
    expect(part(notebook, ".viz-demo-progress button")).to_have_count(2)


def test_another_landscape_gives_the_tour_from_its_file(notebook):
    notebook.run("given")
    play = part(notebook, ".viz-demo-play", "given")
    expect(play).to_be_visible(timeout=120_000)
    expect(play).to_have_attribute("aria-label", "Play the islets tour")
    assert notebook.value("[stop['caption'] for stop in given.tour['stops']]") == [CAPTION, ""]
    play.click()
    expect(part(notebook, ".viz-demo-note-text", "given")).to_have_text(CAPTION, timeout=20_000)
    part(notebook, ".viz-demo-stop", "given").click()
    expect(part(notebook, ".viz-demo-replay", "given")).to_be_visible(timeout=20_000)


def test_no_errors_were_logged(notebook):
    assert not notebook.errors()
