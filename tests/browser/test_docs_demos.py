"""The docs' guided demos, on the pages a visitor gets (the site built with
``mkdocs build``): the Atera kidney Landscape's demo on the Landscape guide and on
the landing page, at desktop and phone widths, and the lock, Pause, stop button and Replay
of every demo. A real mouse and keyboard stand in for the visitor.

The Landscape guide's tests share one page and run in order: the first ones follow
one play of the demo from its play button to its end.
"""

import time

import pytest

from .docs_page import DocsPage
from .notebook import difference


GUIDE = "/visualizations/landscape/"
HOME = "/"
ATERA_KIDNEY = "Celldega_Atera_v1_WTA_Kidney_non_diseased_FFPE"

TOPICS = [
    "Introduction",
    "Zoom in to transcripts",
    "Bar charts of the viewport",
    "Select cell clusters",
    "Select genes",
    "Expression across the tissue",
    "Search for several genes",
    "Kidney structures",
    "Image channels",
    "Back to the whole tissue",
]
# The demo's places (docs/assets/js/atera_kidney_landscape.js).
OVERVIEW = [28965, 16350]
TUBULES = [17350, 16125]
GLOMERULI = [19150, 16125]
SEARCH_REGION = [6563, 17082]
STRUCTURES = {
    "A glomerulus": ([7825, 15675], "NPHS2"),
    "A blood vessel": ([5026, 16354], "MYH11 + TAGLN"),
    "A tubule": ([4225, 17025], "AQP1 + AQP2"),
}

# What a person's input must leave alone while a demo holds the Landscape.
HELD = ("zoom", "target", "color_by", "clusters", "genes", "search", "dapi", "path")


def at(probe: dict, place: list[int], tolerance: float = 1.0) -> bool:
    return all(
        abs(got - want) <= tolerance for got, want in zip(probe["target"], place, strict=False)
    )


def drawn(probe: dict) -> bool:
    """Transcripts and cell boundaries are loaded for the view."""
    held = probe["close_up"]
    return bool(held and held["transcripts"] > 0 and held["cell_boundaries"] > 0)


def locked(probe: dict) -> bool:
    return all(probe["inert"]) and probe["blocker"] == "block" and probe["busy"] == "true"


def unlocked(probe: dict) -> bool:
    return not any(probe["inert"]) and probe["blocker"] == "none" and probe["busy"] is None


def step(probe: dict) -> int:
    return int(probe["counter"].split("/")[0])


@pytest.fixture(scope="module")
def artifacts(tmp_path_factory):
    return tmp_path_factory.mktemp("docs_demos")


@pytest.fixture(scope="module")
def guide(docs_site, browser, artifacts):
    """The Landscape guide, at a desktop width."""
    page = DocsPage(browser, docs_site, GUIDE, "#preview-landscape", artifacts=artifacts)
    yield page
    page.close()


@pytest.fixture(scope="module")
def home(docs_site, browser, artifacts):
    """The landing page, at a desktop width."""
    page = DocsPage(browser, docs_site, HOME, "#home-landscape", artifacts=artifacts)
    yield page
    page.close()


# --- expression loading, through the page's own requests -------------------------


def test_a_failed_expression_request_is_not_kept_and_the_gene_loads_when_asked_again(guide):
    """HTTP 503 for a gene's file, then the file: the failure is reported and nothing
    of it is kept, and the same selection then works."""
    asked = []

    def answer(route):
        asked.append(route.request.url)
        if len(asked) == 1:
            route.fulfill(status=503, body="Service Unavailable")
        else:
            route.continue_()

    guide.page.route("**/cbg/UMOD.parquet", answer)
    try:
        failed = guide.apply({"genes": ["UMOD"]})
        assert "could not load the expression of UMOD" in failed.get("error", ""), failed
        assert "503" in failed["error"]
        # Cells are not left colored by an expression of zero: the selection is back
        # to what they show, and the gene panel says why.
        shown = guide.probe()
        assert shown["genes"] == [] and shown["color_by"] == "cluster"
        note = guide.el.get_by_text("Could not load UMOD. Select again to retry.")
        assert note.count() == 1

        loaded = guide.apply({"genes": ["UMOD"]})
        assert loaded == {"done": ["colored cells by UMOD"]}
        assert len(asked) == 2
        shown = guide.probe()
        assert shown["genes"] == ["UMOD"] and shown["color_by"] == "UMOD"
        assert note.count() == 0
    finally:
        guide.page.unroute("**/cbg/UMOD.parquet")
        guide.apply({"genes": []})


# --- one play of the Landscape demo, from its play button to its end ---------------


def test_the_play_button_starts_a_demo_that_takes_the_landscape_from_the_visitor(guide):
    before = guide.probe()
    assert before["demo"] == "idle" and unlocked(before)
    # The large play button, and nothing else of the demo over the view.
    assert before["play_shown"] and not before["replay"] and not before["timeline"]
    assert [topic.split(". ", 1)[1] for topic in before["topics"]] == TOPICS
    assert before["zoom"] == -6.5 and at(before, OVERVIEW)

    guide.press_play()
    playing = guide.wait_caption("Landscape lets you visualize large spatial")
    assert playing["caption"] == (
        "Landscape lets you visualize large spatial transcriptomics datasets across "
        "scales, from whole tissue to subcellular detail"
    )
    assert playing["demo"] == "playing" and locked(playing)
    assert playing["counter"] == "1 / 10" and not playing["play_shown"]
    # A labeled Pause beside the stop button, the keyboard on Pause.
    assert guide.page.get_by_role("button", name="Pause the demo").is_visible()
    assert guide.page.get_by_role("button", name="Stop the demo").is_visible()
    assert playing["pause"] == "Pause" and playing["active"] == "viz-demo-pause"
    assert playing["controls_within"] and playing["caption_within"]

    # Nothing a person does reaches the Landscape, the page, or the demo: neither a
    # click on the view nor Escape stops it.
    guide.poke()
    after = guide.probe()
    assert {key: after[key] for key in HELD} == {key: playing[key] for key in HELD}
    assert after["demo"] == "playing" and after["counter"] == "1 / 10" and locked(after)


def test_pause_holds_a_caption_and_resume_goes_on_from_it(guide):
    guide.wait_caption("Landscape lets you visualize large spatial", timeout=5)
    guide.part("pause").click()
    held = guide.probe()
    assert held["demo"] == "paused" and held["pause"] == "Resume"
    assert guide.page.get_by_role("button", name="Resume the demo where it paused").is_visible()

    # Longer than the caption had left, with a person at the mouse and keyboard.
    time.sleep(6)
    guide.poke()
    still = guide.probe()
    for key in (*HELD, "demo", "caption", "counter", "fills", "pause"):
        assert still[key] == held[key], key
    assert locked(still)

    # What the script does still reaches the Landscape: a click it dispatches on a
    # cell cluster's bar selects the cluster, and another clears it.
    press_bar = """(selector) => document.querySelector(selector)
      .querySelector('.bar_container svg g').dispatchEvent(new MouseEvent('click', { bubbles: true }))"""
    guide.page.evaluate(press_bar, guide.selector)
    assert len(guide.probe()["clusters"]) == 1
    guide.page.evaluate(press_bar, guide.selector)
    assert guide.probe()["clusters"] == []

    # Resumed from the keyboard (the button has the focus): the same caption ends,
    # then the next one comes. Nothing starts again, and nothing is skipped.
    guide.page.keyboard.press("Enter")
    resumed = guide.probe()
    assert resumed["demo"] == "playing" and resumed["pause"] == "Pause"
    assert resumed["counter"] == "1 / 10"
    following = guide.wait_caption("Here we're exploring an Atera kidney dataset", timeout=10)
    assert following["counter"] == "1 / 10" and following["zoom"] == -6.5


def test_pause_holds_the_camera_and_then_what_loads(guide):
    # The view's transcripts and cell boundaries arrive when the test lets them.
    tiles = ("**/transcript_tiles/**", "**/cell_segmentation/**")
    waiting = []
    holding = [True]

    def hold(route):
        if holding[0]:
            waiting.append(route)
        else:
            route.continue_()

    def release():
        holding[0] = False
        for route in waiting.copy():
            waiting.remove(route)
            route.continue_()

    for pattern in tiles:
        guide.page.route(pattern, hold)
    try:
        # In flight: the first zoom, from the whole section.
        guide.wait(
            "(el) => { const { zoom } = el.viz.get_state({ max_bars: 0 }).view_state;"
            " return zoom > -6.3 && zoom < -2.5; }",
            timeout=20,
        )
        guide.part("pause").click()
        held = guide.probe()
        assert held["demo"] == "paused" and held["counter"] == "2 / 10"
        assert -6.5 < held["zoom"] < -1.2
        time.sleep(1.5)
        guide.poke()
        still = guide.probe()
        assert still["zoom"] == held["zoom"] and still["target"] == held["target"]
        assert still["fills"] == held["fills"]

        # It goes on from there, deep enough for transcripts, whether or not what
        # the views on its way hold has arrived.
        guide.part("pause").click()
        guide.wait(
            "(el) => Math.abs(el.viz.get_state({ max_bars: 0 }).view_state.zoom + 1) < 1e-6",
            timeout=15,
        )
        arrived = guide.probe()
        assert at(arrived, TUBULES)

        # Loading: nothing is said of what is not drawn yet.
        deadline = time.monotonic() + 10
        while not waiting and time.monotonic() < deadline:
            time.sleep(0.1)
        assert waiting, "the view asked for no transcripts or cell boundaries"
        loading = guide.probe()
        assert loading["close_up"] == {"transcripts": 0, "cell_boundaries": 0}
        assert "At high zoom" not in loading["caption"]

        # Paused while it loads: the data arrives, and the script waits.
        guide.part("pause").click()
        release()
        guide.wait(
            "(el) => { const held = el.viz.get_state({ max_bars: 0 }).viewport.close_up;"
            " return held && held.transcripts > 0 && held.cell_boundaries > 0; }",
            timeout=90,
        )
        time.sleep(2)
        paused = guide.probe()
        assert paused["demo"] == "paused" and drawn(paused)
        assert "At high zoom" not in paused["caption"]
    finally:
        # Whatever happened, the tests after this one get their tiles.
        release()
        for pattern in tiles:
            guide.page.unroute(pattern)

    guide.part("pause").click()
    described = guide.wait_caption("At high zoom you see transcripts", timeout=10)
    assert described["caption"] == (
        "At high zoom you see transcripts, colored by gene, and cell boundaries, "
        "colored by cell cluster"
    )
    assert drawn(described) and at(described, TUBULES) and described["counter"] == "2 / 10"


def test_the_first_zoom_draws_transcripts_and_cell_boundaries(guide):
    """In the picture of the view, not only in what it has loaded: each layer, hidden,
    changes it."""
    guide.part("pause").click()
    try:
        full = guide.settled_picture()
        assert difference(full, guide.picture()) < 0.5
        for layer in ("transcripts", "cells"):
            assert guide.apply({"layers": {layer: False}}).get("done"), layer
            without = guide.settled_picture()
            assert guide.apply({"layers": {layer: True}}).get("done"), layer
            assert difference(full, without) > 2, layer
        assert difference(full, guide.settled_picture()) < 1
    finally:
        guide.part("pause").click()


def test_the_demo_plays_to_its_end_on_the_whole_tissue(guide):
    start = guide.probe()
    seen = guide.watch("idle", timeout=240)
    playing = [probe for probe in seen if probe["demo"] != "idle"]
    assert all(locked(probe) for probe in playing)
    assert all(probe["caption_within"] and probe["controls_within"] for probe in playing)
    assert sorted({step(probe) for probe in playing}) == list(range(2, 11))

    def part(number):
        return [probe for probe in playing if step(probe) == number]

    def said(probes, text):
        found = [probe for probe in probes if text in probe["caption"]]
        assert found, f"no caption says {text!r}"
        return found

    # The bar charts: each outlined while it is explained, both while the view pans
    # and they change; no outline is left after.
    bars = part(3)
    assert {probe["outlines"] for probe in said(bars, "The cell cluster bars count")} == {1}
    assert {probe["outlines"] for probe in said(bars, "The gene bars count")} <= {1, 2}
    assert {probe["outlines"] for probe in said(bars, "Drag to pan")} <= {2, 3}
    assert all(probe["outlines_within"] for probe in bars)
    before_pan = said(bars, "The cell cluster bars count")[0]
    after_pan = said(bars, "Here cell cluster")[0]
    assert at(before_pan, TUBULES) and at(after_pan, GLOMERULI)
    assert before_pan["zoom"] == after_pan["zoom"] == -1
    assert drawn(after_pan) and after_pan["outlines"] == 2
    assert before_pan["leading"][0] != after_pan["leading"][0]
    assert before_pan["leading"][1] != after_pan["leading"][1]
    cluster, gene = (names.split(",")[0] for names in after_pan["leading"])
    assert after_pan["caption"] == (
        f"Here cell cluster {cluster} is the most abundant, and {gene} the most abundant transcript"
    )
    assert all(probe["outlines"] == 0 for probe in playing if step(probe) > 3)

    # Cell clusters: one, more with Shift-clicks, then none.
    selections = []
    for probe in part(4):
        if not selections or selections[-1] != probe["clusters"]:
            selections.append(probe["clusters"])
    leading = after_pan["leading"][0].split(",")[:3]
    assert selections == [[], leading[:1], leading[:2], leading, []]
    assert all(at(probe, GLOMERULI) and probe["zoom"] == -1 for probe in part(4))

    # Genes: one from its bar, another added; then the whole tissue by their sum.
    colored = []
    for probe in part(5):
        if not colored or colored[-1] != probe["color_by"]:
            colored.append(probe["color_by"])
    assert colored == ["cluster", "PODXL", "PODXL + CLIC5"]
    zoomed_out = part(6)[-1]
    assert zoomed_out["color_by"] == "PODXL + CLIC5"
    assert zoomed_out["zoom"] == start_zoom(seen) and at(zoomed_out, OVERVIEW)

    # The search: typed with commas, then to where the genes are strongest.
    search = part(7)
    assert any(probe["search"] == "TRAC, CD8A" for probe in search)
    named = said(search, "this colors cells by what they express")[0]
    assert named["color_by"] == "TRAC + CD8A" and at(named, OVERVIEW)
    assert named["genes"] == ["TRAC", "CD8A"]
    close = said(search, "transcripts show within the cell boundaries")[-1]
    assert at(close, SEARCH_REGION) and abs(close["zoom"] + 0.2) < 1e-6 and drawn(close)
    assert close["color_by"] == "TRAC + CD8A"

    # The structures: each named once the camera is there with its genes drawn.
    for name, (place, genes) in STRUCTURES.items():
        for probe in said(part(8), name):
            assert at(probe, place) and probe["color_by"] == genes and drawn(probe), name

    # The image: the DAPI slider moves, and is put back.
    image = part(9)
    assert {probe["dapi"] for probe in image} - {start["dapi"]}
    assert image[-1]["dapi"] == start["dapi"]

    # The end: the whole tissue, as the view first loaded, and the visitor's again.
    assert said(part(10), "Now try it yourself")
    assert seen[-1]["demo"] == "idle"
    guide.wait_caption_gone()
    end = guide.probe()
    assert end["demo"] == "idle" and unlocked(end)
    # The large play button is gone: a small Replay button is what is left.
    assert not end["play_shown"] and end["replay"]
    assert guide.page.get_by_role("button", name="Play the demo again").is_visible()
    assert at(end, OVERVIEW) and end["zoom"] == -6.5
    assert end["color_by"] == "cluster" and end["clusters"] == [] and end["genes"] == []
    assert end["outlines"] == 0 and end["caption"] == "" and end["dapi"] == start["dapi"]
    assert end["layers"]["transcripts"] and end["layers"]["cells"] and end["layers"]["image"]
    assert end["search"] == ""

    box = guide.canvas_box()
    guide.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    guide.page.mouse.wheel(0, -500)
    guide.wait("(el) => el.viz.get_state({ max_bars: 0 }).view_state.zoom > -6.4", timeout=10)
    assert guide.errors() == []


def start_zoom(seen: list[dict]) -> float:
    """The zoom of the whole section: where the demo ends."""
    return seen[-1]["zoom"]


# --- the stop button, and the view it gives back -----------------------------------

# Where a visitor left the view before pressing play.
VISITORS = {"view": {"target": [30000, 12000], "zoom": -3.2}, "clusters": ["16"]}
# Notes, for each change asked of the Landscape, the demo's state when it was asked
# and whether the Landscape was still locked when it was made.
NOTE_CHANGES = """(selector) => {
  const el = document.querySelector(selector);
  const apply = el.viz.apply_state;
  window.__changes = [];
  el.viz.apply_state = (...args) => {
    const change = { asked: el.demo.state() };
    window.__changes.push(change);
    return apply(...args).finally(() => {
      change.made = el.demo.state();
      change.locked = [...el.children].filter((child) => child.hasAttribute('inert')).length > 0
        && el.querySelector('.viz-demo-blocker').style.display === 'block';
    });
  };
}"""


def same_view(first: dict, second: dict) -> bool:
    return (
        all(
            abs(a - b) < 0.5
            for a, b in zip(first["view"]["target"], second["view"]["target"], strict=False)
        )
        and abs(first["view"]["zoom"] - second["view"]["zoom"]) < 1e-6
        and first.get("clusters") == second.get("clusters")
        and first.get("genes") == second.get("genes")
    )


def test_the_x_stops_a_playing_demo_and_gives_back_the_view_from_before_it(guide):
    assert guide.apply(VISITORS).get("done")
    before = guide.replay_state()
    assert before["clusters"] == ["16"]
    guide.page.evaluate(NOTE_CHANGES, guide.selector)

    guide.press_play()
    # The camera on its way in (the demo starts from the whole section).
    guide.wait(
        "(el) => el.querySelector('.viz-demo-counter').textContent === '2 / 10'"
        " && el.viz.get_state({ max_bars: 0 }).view_state.zoom > -5.6",
        timeout=40,
    )
    # From the keyboard: Pause has the focus, the stop button is next.
    assert guide.probe()["active"] == "viz-demo-pause"
    guide.page.keyboard.press("Tab")
    assert guide.probe()["active"] == "viz-demo-stop"
    guide.page.keyboard.press("Enter")
    guide.wait_demo("idle", timeout=30)
    guide.wait_caption_gone()

    after = guide.probe()
    assert unlocked(after) and after["caption"] == "" and after["outlines"] == 0
    # The keyboard is on Replay, and with it there the timeline is in reach.
    assert not after["play_shown"] and after["replay"] and after["timeline"]
    assert after["active"] == "viz-demo-replay"
    assert same_view(guide.replay_state(), before)
    # The Landscape stayed locked until the view was back.
    restored = guide.page.evaluate("() => window.__changes[window.__changes.length - 1]")
    assert restored == {"asked": "restoring", "made": "restoring", "locked": True}


def test_the_x_stops_a_paused_demo(guide):
    before = guide.replay_state()
    guide.press_play()
    guide.wait_caption("Landscape lets you visualize large spatial")
    guide.part("pause").click()
    time.sleep(1)
    assert guide.probe()["demo"] == "paused"

    guide.part("stop").click()
    guide.wait_demo("idle", timeout=30)
    after = guide.probe()
    assert unlocked(after) and after["replay"] and not after["play_shown"]
    assert same_view(guide.replay_state(), before)

    # The Landscape is the visitor's again.
    box = guide.canvas_box()
    guide.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    guide.page.mouse.wheel(0, -500)
    guide.wait(
        f"(el) => el.viz.get_state({{ max_bars: 0 }}).view_state.zoom > {before['view']['zoom'] + 0.1}",
        timeout=10,
    )
    assert guide.errors() == []


# --- Replay, and its timeline ---------------------------------------------------------


def test_replay_is_all_that_is_left_and_its_timeline_plays_from_a_section(guide):
    """After a demo: a small Replay button at the lower right of the view. Pointing
    at it unfolds the timeline, and a click on a section plays the demo from it."""
    before = guide.replay_state()
    guide.in_view()
    box = guide.canvas_box()
    # The pointer on the view, and the keyboard off the demo's buttons.
    guide.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    guide.page.evaluate("() => document.activeElement?.blur()")
    alone = guide.probe()
    assert alone["replay"] and not alone["timeline"] and not alone["play_shown"]
    # Small, in the lower right corner of the view, clear of the scale bar.
    replay = guide.part("replay").bounding_box()
    bar = guide.part("bar").bounding_box()
    assert bar["width"] <= 100 and bar["height"] <= 40
    assert abs(bar["x"] + bar["width"] - (box["x"] + box["width"])) <= 1
    assert abs(bar["y"] + bar["height"] - (box["y"] + box["height"])) <= 1
    assert replay["x"] > box["x"] + box["width"] / 2

    guide.part("replay").hover()
    assert guide.probe()["timeline"]
    # The button stays where it was: the timeline unfolds to its left.
    unfolded = guide.part("bar").bounding_box()
    assert unfolded["width"] > 2 * bar["width"]
    assert abs(unfolded["x"] + unfolded["width"] - (bar["x"] + bar["width"])) <= 1
    assert abs(guide.part("replay").bounding_box()["x"] - replay["x"]) <= 1
    section = guide.page.locator(f"{guide.selector} .viz-demo-progress button").nth(2)
    section.hover()
    assert guide.part("topic").inner_text() == "3. Bar charts of the viewport"
    section.click()
    guide.wait(
        "(el) => el.demo.state() === 'playing'"
        " && el.querySelector('.viz-demo-counter').textContent === '3 / 10'",
        timeout=20,
    )
    playing = guide.probe()
    assert locked(playing) and not playing["replay"] and playing["controls_within"]

    guide.part("stop").click()
    guide.wait_demo("idle", timeout=30)
    after = guide.probe()
    assert unlocked(after) and after["replay"] and not after["play_shown"]
    assert same_view(guide.replay_state(), before)
    assert guide.errors() == []


# --- the landing page ---------------------------------------------------------------


def test_the_landing_page_shows_the_atera_kidney_landscape_and_says_so(home):
    shown = home.probe()
    assert at(shown, OVERVIEW) and shown["color_by"] == "cluster"
    assert any(ATERA_KIDNEY in url for url in home.requests)
    assert not any("Xenium_Prime_Human_Skin" in url for url in home.requests)
    # The whole Landscape shows: its view is not cut off by the box it is in.
    fits = home.page.evaluate(
        """(selector) => {
          const el = document.querySelector(selector);
          const canvas = el.querySelector('canvas').getBoundingClientRect();
          const box = el.parentElement.getBoundingClientRect();
          return canvas.bottom <= box.bottom + 1 && canvas.right <= box.right + 1;
        }""",
        home.selector,
    )
    assert fits
    caption = home.page.locator(".viz-preview + div")
    text = caption.inner_text()
    assert "Atera" in text and "kidney" in text and "10x Genomics" in text
    assert "skin" not in text
    assert caption.locator(f"a[href*='{ATERA_KIDNEY}']").count() == 1


def test_the_landing_page_plays_the_same_demo(home):
    assert [topic.split(". ", 1)[1] for topic in home.probe()["topics"]] == TOPICS
    home.press_play()
    intro = home.wait_caption("Landscape lets you visualize large spatial")
    assert locked(intro) and intro["controls_within"] and intro["caption_within"]
    described = home.wait_caption("At high zoom you see transcripts", timeout=90)
    assert drawn(described) and at(described, TUBULES) and described["zoom"] == -1

    home.part("stop").click()
    home.wait_demo("idle", timeout=30)
    after = home.probe()
    assert unlocked(after) and at(after, OVERVIEW) and after["color_by"] == "cluster"
    assert after["replay"] and not after["play_shown"]
    assert home.errors() == []


# --- phone widths ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("path", "selector"), [(HOME, "#home-landscape"), (GUIDE, "#preview-landscape")]
)
def test_the_demo_fits_a_narrow_page(docs_site, browser, artifacts, path, selector):
    page = DocsPage(browser, docs_site, path, selector, viewport=(390, 844), artifacts=artifacts)
    try:
        shown = page.probe()
        # The whole section, in a view half as wide.
        assert at(shown, OVERVIEW) and shown["zoom"] < -7
        widths = page.page.evaluate(
            "(selector) => [document.documentElement.scrollWidth, innerWidth,"
            " document.querySelector(selector).getBoundingClientRect().width]",
            selector,
        )
        assert widths[0] <= widths[1] and widths[2] <= widths[1]

        page.press_play()
        intro = page.wait_caption("Landscape lets you visualize large")
        # Its lines within the view, with Pause and the stop button in reach.
        assert intro["caption_lines"] >= 3 and intro["caption_within"] and intro["controls_within"]
        for name in ("pause", "stop"):
            box = page.part(name).bounding_box()
            assert box["x"] >= 0 and box["x"] + box["width"] <= widths[1]

        # To the bar charts (the third segment of the progress bar): the control
        # panel, wider than the page, is scrolled to the chart outlined.
        page.page.locator(f"{selector} .viz-demo-progress button").nth(2).click()
        genes = page.wait_caption("The gene bars count", timeout=120)
        assert genes["counter"] == "3 / 10" and drawn(genes)
        assert genes["outlines"] >= 1 and genes["outlines_within"] and genes["caption_within"]
        assert genes["panel_scroll"] > 0 and locked(genes)

        page.part("stop").click()
        page.wait_demo("idle", timeout=30)
        after = page.probe()
        assert unlocked(after) and after["outlines"] == 0 and after["panel_scroll"] == 0
        assert at(after, OVERVIEW) and after["zoom"] == shown["zoom"]
        # Replay, within the page.
        assert after["replay"] and not after["play_shown"]
        box = page.part("replay").bounding_box()
        assert box["x"] >= 0 and box["x"] + box["width"] <= widths[1]
        assert page.errors() == []
    except Exception:
        print(page.failure_notes(f"narrow{path.replace('/', '_')}"))
        raise
    finally:
        page.close()


# --- the other demos --------------------------------------------------------------------


@pytest.mark.parametrize(
    ("path", "selector"),
    [
        ("/visualizations/clustergram/", "#preview-clustergram"),
        ("/visualizations/yearbook/", "#preview-yearbook"),
        ("/visualizations/cell-cloud/", "#preview-cell-cloud"),
        # Several linked views under one demo: every one of them is locked.
        ("/visualizations/landscape-clustergram-enrich/", ".linked-example"),
    ],
)
def test_every_demo_locks_its_views_pauses_stops_and_replays(
    docs_site, browser, artifacts, path, selector
):
    page = DocsPage(browser, docs_site, path, selector, artifacts=artifacts, landscape=False)
    try:
        before = page.probe()
        assert before["demo"] == "idle" and unlocked(before) and len(before["inert"]) >= 1
        assert before["play_shown"] and not before["replay"]

        page.press_play()
        page.wait("(el) => getComputedStyle(el.querySelector('.viz-demo-caption')).opacity > 0.5")
        playing = page.probe()
        assert playing["demo"] == "playing" and locked(playing) and playing["caption"]
        assert playing["controls_within"]

        page.part("pause").click()
        held = page.probe()
        assert held["demo"] == "paused" and held["pause"] == "Resume"
        page.page.keyboard.press("Escape")
        time.sleep(5)
        still = page.probe()
        for key in ("demo", "caption", "counter", "fills"):
            assert still[key] == held[key], key
        assert locked(still)

        page.part("pause").click()
        assert page.probe()["demo"] == "playing"
        page.part("stop").click()
        page.wait_demo("idle", timeout=60)
        after = page.probe()
        assert unlocked(after) and after["outlines"] == 0
        # The large play button does not come back: Replay plays the demo again.
        assert not after["play_shown"] and after["replay"]
        page.part("replay").click()
        page.wait("(el) => getComputedStyle(el.querySelector('.viz-demo-caption')).opacity > 0.5")
        again = page.probe()
        assert again["demo"] == "playing" and locked(again) and not again["replay"]
        assert again["counter"].startswith("1 / ")
        page.part("stop").click()
        page.wait_demo("idle", timeout=60)
        after = page.probe()
        assert unlocked(after) and after["replay"] and not after["play_shown"]
        assert page.errors() == []
    except Exception:
        print(page.failure_notes(f"demo{path.replace('/', '_')}"))
        raise
    finally:
        page.close()
