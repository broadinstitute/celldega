"""A Landscape's tour, made and given in a notebook: the bar of ``tour_edit``
(**+**, a caption, Cancel and Escape putting a moved view back, Save turning blue
and writing the tour's file through the kernel, with the view shown), ``tour_edit``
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
# Longer than the camera takes back to a section's view (0.7 s), and to rest there.
GLIDE_BACK_MS = 2000


def part(notebook, selector, cell="landscape"):
    return notebook.output(cell).locator(selector)


def stops(notebook) -> int:
    return notebook.value("len(landscape.tour_data.get('stops', []))")


def test_a_new_tour_opens_with_an_empty_bar(notebook):
    expect(part(notebook, ".viz-tour-add")).to_be_visible(timeout=120_000)
    expect(part(notebook, ".viz-tour-status")).to_have_text("No sections yet")
    # Nothing to save or to cancel yet.
    expect(part(notebook, ".viz-tour-save")).to_have_attribute("data-ready", "false")
    expect(part(notebook, ".viz-tour-cancel")).to_be_disabled()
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


def zoom_in(notebook):
    """Zoom the Landscape in with the mouse wheel, the pointer left over it."""
    box = notebook.canvas_box(notebook.output("landscape"))
    notebook.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    for _ in range(4):
        notebook.page.mouse.wheel(0, -250)
        notebook.page.wait_for_timeout(150)


def test_escape_and_cancel_put_a_moved_view_back(notebook):
    cancel = part(notebook, ".viz-tour-cancel")
    expect(cancel).to_be_disabled()
    first = notebook.value("landscape.tour_data['stops'][0]['state']['view']")
    # The view is no longer the selected section's: it can be cancelled.
    zoom_in(notebook)
    expect(cancel).to_be_enabled(timeout=20_000)
    notebook.page.keyboard.press("Escape")
    expect(cancel).to_be_disabled(timeout=20_000)
    # The camera glides back: the view is the section's again once it is there.
    notebook.page.wait_for_timeout(GLIDE_BACK_MS)
    zoom_in(notebook)
    expect(cancel).to_be_enabled(timeout=20_000)
    cancel.click()
    expect(cancel).to_be_disabled(timeout=20_000)
    notebook.page.wait_for_timeout(GLIDE_BACK_MS)
    assert notebook.value("landscape.tour_data['stops'][0]['state']['view']") == first
    assert stops(notebook) == 1


def test_a_zoomed_view_is_a_second_stop(notebook):
    zoom_in(notebook)
    expect(part(notebook, ".viz-tour-cancel")).to_be_enabled(timeout=20_000)
    part(notebook, ".viz-tour-add").click()
    notebook.wait_value("len(landscape.tour_data.get('stops', []))", 2)
    expect(part(notebook, ".viz-tour-status")).to_have_text("2 / 2")
    zooms = notebook.value(
        "[stop['state']['view']['zoom'] for stop in landscape.tour_data['stops']]"
    )
    assert zooms[1] > zooms[0], f"the second stop is not zoomed in: {zooms}"


def test_save_writes_the_tour_file(notebook):
    save = part(notebook, ".viz-tour-save")
    expect(save).to_have_attribute("data-ready", "true")
    save.click()
    notebook.wait_value("FILE.exists()", True)
    notebook.wait_value("landscape.tour_unsaved", False)
    expect(save).to_have_attribute("data-ready", "false")
    saved = notebook.value("json.loads(FILE.read_text())")
    assert saved["celldega_tour"] == 1
    assert saved["name"] == "islets"
    assert [stop["caption"] for stop in saved["stops"]] == [CAPTION, ""]
    assert list(saved)[-1] == "stops"
    assert saved["created"] and saved["updated"] and saved["celldega_version"]


def test_save_takes_the_view_shown(notebook):
    save = part(notebook, ".viz-tour-save")
    before = notebook.value("landscape.tour_data['stops'][1]['state']['view']['zoom']")
    zoom_in(notebook)
    expect(save).to_have_attribute("data-ready", "true", timeout=20_000)
    save.click()
    notebook.wait_value(
        f"landscape.tour_data['stops'][1]['state']['view']['zoom'] > {before!r}", True
    )
    notebook.wait_value("landscape.tour_unsaved", False)
    expect(save).to_have_attribute("data-ready", "false")
    expect(part(notebook, ".viz-tour-cancel")).to_be_disabled()
    zoom = notebook.value("landscape.tour_data['stops'][1]['state']['view']['zoom']")
    assert (
        notebook.value("json.loads(FILE.read_text())['stops'][1]['state']['view']['zoom']") == zoom
    )
    assert stops(notebook) == 2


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
