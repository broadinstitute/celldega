"""Pins: Snapshots pinned on a Landscape, like photos and notes on a map."""

import base64
import warnings

import pytest


try:
    from celldega import viz
    from celldega.viz import Landscape, Snapshots
    from celldega.viz.screenshots import write_screenshot
except Exception as e:  # pragma: no cover - skip if deps missing
    pytest.skip(f"celldega modules unavailable: {e}", allow_module_level=True)

PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="


def _view(kind="landscape", space="spatial", target=(10.0, 20.0, 0)):
    state = {"view": {"target": list(target), "zoom": -2}, "clusters": ["4"]}
    if space:
        state["space"] = space
    return {
        "schema": "celldega.view",
        "version": 2,
        "kind": kind,
        "state": state,
        "identity": {"cells": {"count": 3, "names": "abc"}},
    }


def _snapshot(folder, name, memo, **view):
    kind = view.get("kind", "landscape")
    return write_screenshot(
        folder / f"{name}.png",
        [
            {
                "image": PNG,
                "source": {"widget": kind.title(), "base_url": "https://example.com/data"},
                "snapshot": _view(**view),
            }
        ],
        title=name,
        description=memo,
    )


def _landscape(**kwargs):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        return Landscape(base_url="https://example.com/data", **kwargs)


def test_snapshots_become_pins_at_their_view_centers(tmp_path):
    glom = _snapshot(tmp_path, "Glomerulus", "Podocytes ring the tuft.")
    medulla = _snapshot(tmp_path, "Medulla", "Collecting ducts.", target=(30, 40, 0))
    _snapshot(tmp_path, "Markers", "Clustergram view", kind="clustergram")
    _snapshot(tmp_path, "UMAP island", "", space="umap", target=(5, 6, 0))
    _snapshot(tmp_path, "Two genes", "", space="xy")

    poi = Snapshots(tmp_path)  # every Snapshot PNG in the folder
    assert poi.names() == ["Glomerulus", "Markers", "Medulla", "Two genes", "UMAP island"]
    pins = poi.pins()
    # Landscape Snapshots of the tissue or the UMAP have a place there; a Clustergram's
    # (shown as a card instead) or XY's (whose axes depend on the genes) don't.
    assert [p["name"] for p in pins] == ["Glomerulus", "Medulla", "UMAP island"]
    assert [p["space"] for p in pins] == ["spatial", "spatial", "umap"]
    assert pins[2]["target"] == [5.0, 6.0]
    assert pins[0]["description"] == "Podocytes ring the tuft."
    assert pins[0]["target"] == [10.0, 20.0]
    assert pins[1]["target"] == [30.0, 40.0]
    assert pins[0]["snapshot"]["state"]["clusters"] == ["4"]
    assert "image" not in pins[0]["snapshot"]  # the saved view only, no pixels
    # A small JPEG of the Snapshot's image, for the pin's tooltip.
    assert base64.b64decode(pins[0]["thumb"]).startswith(b"\xff\xd8")

    # Paths, named collections and repeated names.
    named = Snapshots({"Start here": glom, "Then": medulla})
    assert named.names() == ["Start here", "Then"]
    again = Snapshots([glom, glom])
    assert again.names() == ["Glomerulus", "Glomerulus (2)"]
    assert len(again) == 2 and "Glomerulus (2)" in again


def test_a_pin_keeps_the_dataset_its_snapshot_was_taken_in(tmp_path):
    """A Snapshot of several datasets is of the one in focus: its pin says which, and
    carries the saved view's source, so the Landscape draws it on that dataset."""
    snapshot = _view()
    snapshot["state"]["dataset"] = 2
    path = write_screenshot(
        tmp_path / "Crypts.png",
        [
            {
                "image": PNG,
                "source": {
                    "widget": "Landscape",
                    "base_url": "https://example.com/P5",
                    "options": {
                        "base_urls": [
                            {"url": f"https://example.com/{name}"} for name in ("P1", "P2", "P5")
                        ],
                        "grid": [1, 3],
                    },
                },
                "snapshot": snapshot,
            }
        ],
        title="Crypts",
        description="In the third section.",
    )
    (pin,) = Snapshots([path]).pins()
    assert pin["dataset"] == 2
    assert pin["target"] == [10.0, 20.0]
    assert pin["snapshot"]["state"]["dataset"] == 2
    assert pin["snapshot"]["source"]["base_url"] == "https://example.com/P5"
    # A Snapshot of one dataset names none.
    (single,) = Snapshots([_snapshot(tmp_path, "Glomerulus", "")]).pins()
    assert "dataset" not in single


def test_a_landscape_takes_pins_at_creation_or_later(tmp_path):
    glom = _snapshot(tmp_path, "Glomerulus", "Podocytes ring the tuft.")
    ls = _landscape(pins=[glom])
    assert [p["name"] for p in ls.pins] == ["Glomerulus"]
    assert ls.pin_data == ls.pins and ls.show_pins is False

    # A viewer's own snap collection works too, and None clears the pins.
    ls.snap = {"Mine": {**viz.load_snapshot(glom), "_path": str(glom)}}
    ls.pins = ls.snap
    assert [p["name"] for p in ls.pins] == ["Mine"]
    ls.pins = None
    assert ls.pin_data == []


def test_bad_pins_are_refused(tmp_path):
    plain = tmp_path / "plain.png"
    plain.write_bytes(base64.b64decode(PNG))
    with pytest.raises(ValueError, match="no Celldega Snapshot record"):
        Snapshots([plain])
    with pytest.raises(ValueError, match="PNG path"):
        Snapshots([42])


def test_snapshots_of_other_data_are_not_pinned(tmp_path):
    mine = _snapshot(tmp_path, "Mine", "")
    other = write_screenshot(
        tmp_path / "Other.png",
        [
            {
                "image": PNG,
                "source": {"widget": "Landscape", "base_url": "https://example.com/other"},
                "snapshot": {**_view(), "source": {"base_url": "https://example.com/other"}},
            }
        ],
        title="Other",
    )
    ls = _landscape()
    with pytest.warns(UserWarning, match="other data than this Landscape: Other"):
        ls.pins = [mine, other]
    assert [p["name"] for p in ls.pins] == ["Mine"]
    # snapshots= at creation (pins= is an alias).
    assert [p["name"] for p in _landscape(snapshots=[mine]).pins] == ["Mine"]


def test_a_card_is_chosen_by_name_and_opens_its_view_in_the_browser(tmp_path):
    poi = Snapshots([_snapshot(tmp_path, "Glomerulus", "Podocytes ring the tuft.")])
    ls = _landscape()
    card = poi.card("Glomerulus", landscape=ls)
    assert card.name == "Glomerulus" and card.description == "Podocytes ring the tuft."
    # Linked in the browser, so the card's link works without a kernel too.
    assert card.can_restore and card.js_link
    assert card.view["state"]["clusters"] == ["4"]
    card.view_request = {"id": "1", "snapshot": card.view}
    with pytest.raises(KeyError, match="No Snapshot named"):
        poi.card("Nope")


def test_clerk_keeps_the_views_it_was_shown_as_snapshots(tmp_path):
    from celldega.viz import Clerk

    w = Clerk()
    capture = {
        "kind": "capture",
        "image": PNG,
        "clustergram_image": PNG,
        "snapshots": {"landscape": _view(), "clustergram": _view(kind="clustergram")},
    }
    w.record = [
        {"question": "What is cluster 4?", "steps": [capture, {"kind": "answer", "text": "x"}]},
        {"question": "And here?", "steps": [capture, dict(capture, clustergram_image="")]},
    ]
    snaps = w.snapshots
    assert snaps.names() == [
        "Q1 Landscape",
        "Q1 Clustergram",
        "Q2 Landscape",
        "Q2 Clustergram",
        "Q2.2 Landscape",
    ]
    assert snaps["Q1 Landscape"]["description"] == "What is cluster 4?"
    # Pinned on a Landscape (only the Landscape views have a place there) ...
    ls = _landscape()
    ls.pins = snaps
    assert [p["name"] for p in ls.pins] == ["Q1 Landscape", "Q2 Landscape", "Q2.2 Landscape"]
    # ... shown as cards, and written to disk to reopen in a later session.
    card = snaps.card("Q1 Clustergram")
    assert card.name == "Q1 Clustergram" and card.description == "What is cluster 4?"
    written = snaps.save(tmp_path / "clerk_snapshots")
    assert [p.name for p in written][:2] == ["Q1_Landscape.png", "Q1_Clustergram.png"]
    again = Snapshots(tmp_path / "clerk_snapshots")
    assert (
        "Q2.2 Landscape" in again and again["Q1 Landscape"]["description"] == "What is cluster 4?"
    )
    assert {p["name"] for p in again.pins()} == {"Q1 Landscape", "Q2 Landscape", "Q2.2 Landscape"}


def test_degafiles_snapshots_are_not_pinned_on_a_zarr_landscape(tmp_path):
    glom = _snapshot(tmp_path, "Glomerulus", "")  # from https://example.com/data
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        zarr = Landscape(zarr_url="https://example.com/cells.zarr")
    with pytest.warns(UserWarning, match="other data than this Landscape: Glomerulus"):
        zarr.pins = [glom]
    assert zarr.pins == []
    # The Landscape normalizes base_url into base_urls; the same URL still matches.
    assert [p["name"] for p in _landscape(snapshots=[glom]).pins] == ["Glomerulus"]


def test_a_reopened_conversation_pins_each_question_view(tmp_path):
    # A saved conversation leaves out full-size captures; each question keeps the
    # previews of the views it was asked with, which become its pins.
    from celldega.viz import Clerk

    w = Clerk(name="saver")
    capture = {
        "kind": "capture",
        "text": "When asked",
        "image": PNG,
        "clustergram_image": PNG,
        "snapshots": {"landscape": _view(), "clustergram": _view(kind="clustergram")},
    }
    later = dict(capture, text="Changed the Landscape", snapshots={"landscape": _view()})
    w.messages = [
        {"role": "user", "content": "What is cluster 4?", "image": PNG, "clustergram_image": PNG},
        {"role": "assistant", "content": "Goblet cells."},
    ]
    w.record = [{"question": "What is cluster 4?", "steps": [capture, later]}]
    saved = w.save_conversation(tmp_path / "case.json")

    ls = _landscape()
    reopened = Clerk(name="reopened", landscape=ls, clerk_files=saved)
    # The question's first capture, from its previews; the later one had no image.
    assert reopened.snapshots.names() == ["Q1 Landscape", "Q1 Clustergram"]
    assert [p["name"] for p in ls.pins] == ["Q1 Landscape"]
