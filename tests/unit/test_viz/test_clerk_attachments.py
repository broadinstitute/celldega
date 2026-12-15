"""Snapshots sent to Clerk: SNAP's SEND TO CLERK, Clerk.attach and the next question."""

import base64
import io
import json
import warnings

import pytest


try:
    from PIL import Image

    from celldega import clerk as clerk_llm
    from celldega.clerk import llm as clerk_impl
    from celldega.viz import Clerk, Landscape, link_clerk, load_screenshot
except Exception as e:  # pragma: no cover - skip if deps missing
    pytest.skip(f"celldega modules unavailable: {e}", allow_module_level=True)


def _png(width: int, height: int, color=(200, 30, 30)) -> str:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), color).save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode()


STATE = {
    "kind": "landscape",
    "space": "spatial",
    "view_state": {"target": [10.0, 20.0, 0], "zoom": -2.0},
    "color_by": "GENE1",
    "selected_genes": ["GENE1"],
    "viewport": {"clusters": [{"name": "A", "value": 120}], "genes": []},
}


def _pic(id_: int, title: str, note: str, size: int = 40) -> dict:
    """A SNAP message, as the dialog sends it."""
    return {
        "event": "pic",
        "id": id_,
        "title": title,
        "description": note,
        "to_clerk": True,
        "snapshot": {
            "schema": "celldega.view",
            "version": 2,
            "kind": "landscape",
            "state": {"space": "spatial", "genes": ["GENE1"]},
            "observed_state": STATE,
            "identity": {"revision": "", "cells": {"count": 2, "hash": "0" * 14}},
            "image": {"png": _png(size, size), "view_state": {"zoom": -2}},
        },
    }


def _linked(tmp_path):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)  # no transform file: identity
        ls = Landscape(dataset_name="Section 1")
    clerk = Clerk(capture_on_select=False)
    clerk.output_dir = str(tmp_path / "clerk_files")
    link_clerk(clerk, landscape=ls, capture_on_select=False)
    sent = []
    ls.send = sent.append
    return clerk, ls, sent


def test_snap_sends_snapshots_to_a_linked_clerk(tmp_path) -> None:
    clerk, ls, sent = _linked(tmp_path)
    assert ls.clerk_linked is True
    ls._on_pic_msg(ls, _pic(1, "Border", "GENE1 high along the border", size=2000), [])
    ls._on_pic_msg(ls, _pic(2, "", "the same gene in the other area"), [])
    assert [m["event"] for m in sent] == ["pic_saved", "pic_saved"]
    assert sent[0]["to_clerk"] is True
    # Saved in Clerk's folder, and kept in the Landscape's collection as SAVE does.
    path = sent[0]["path"]
    assert path.startswith(str(tmp_path / "clerk_files" / "screenshots"))
    assert load_screenshot(path)["description"] == "GENE1 high along the border"
    assert len(ls.snap) == 2
    # Waiting in the tray: no full image or state there.
    tray = clerk.attachments
    assert [a.get("title") for a in tray] == ["Border", None]
    assert tray[1]["note"] == "the same gene in the other area"
    assert all("image_b64" not in a and "state" not in a and a["thumb"] for a in tray)
    item = clerk._attached[tray[0]["id"]]
    assert item["widget"] == "landscape"
    assert "Cells colored by gene expression: GENE1" in item["state"]
    # Clerk gets an image no larger than ATTACHMENT_IMAGE_SIZE.
    with Image.open(io.BytesIO(base64.b64decode(item["image_b64"]))) as image:
        assert max(image.size) == clerk.ATTACHMENT_IMAGE_SIZE
    assert item["snapshots"]["landscape"]["kind"] == "landscape"


def test_snapshots_go_with_the_next_question(tmp_path, monkeypatch) -> None:
    clerk, ls, _sent = _linked(tmp_path)
    clerk.snapshot_timeout = 0.05
    ls._on_pic_msg(ls, _pic(1, "Border", "GENE1 high here"), [])
    ls._on_pic_msg(ls, _pic(2, "Core", "and low here"), [])
    calls = []

    def fake_ask(question, **kwargs):
        calls.append(kwargs)
        return "They differ."

    monkeypatch.setattr(clerk_llm, "ask", fake_ask)
    clerk.request = {"id": "1", "question": "How do these differ?"}
    assert clerk.wait(timeout=5)
    sent = calls[0]["attachments"]
    assert [a["title"] for a in sent] == ["Border", "Core"]
    assert all(a["image_b64"] for a in sent)
    # The tray empties; the question shows what went with it.
    assert clerk.attachments == [] and clerk._attached == {}
    question = clerk.messages[0]
    assert [a["note"] for a in question["attachments"]] == ["GENE1 high here", "and low here"]
    assert "image_b64" not in question["attachments"][0]
    steps = clerk.record[0]["steps"]
    assert [s["kind"] for s in steps[:2]] == ["attachment", "attachment"]
    assert steps[0]["text"] == "Border" and steps[0]["description"] == "GENE1 high here"
    # The report says what the scientist sent.
    from celldega.clerk.report import _work_markdown

    assert "**Sent by the scientist:** landscape Snapshot “Border”: GENE1 high here" in (
        _work_markdown(steps)
    )


def test_a_snapshot_can_be_taken_back(tmp_path) -> None:
    clerk, ls, _sent = _linked(tmp_path)
    ls._on_pic_msg(ls, _pic(1, "Border", "x"), [])
    first = clerk.attachments[0]["id"]
    clerk.request = {"id": "r1", "remove_attachment": first}
    assert clerk.attachments == [] and clerk._attached == {}


def test_attach_takes_paths_and_cards_and_has_a_limit(tmp_path) -> None:
    from celldega.viz import Snapshot

    clerk, ls, sent = _linked(tmp_path)
    ls.screenshot_dir = tmp_path / "mine"
    pic = _pic(1, "Mine", "saved with SAVE")
    pic.pop("to_clerk")
    ls._on_pic_msg(ls, pic, [])
    path = sent[-1]["path"]
    assert clerk.attachments == []  # SAVE doesn't send it

    clerk.attach(path, "my note")
    assert clerk.attachments[-1]["note"] == "my note"
    assert clerk.attachments[-1]["title"] == "Mine"
    clerk.attach(Snapshot(path), title="A card")
    assert clerk.attachments[-1]["title"] == "A card"
    clerk.attach(next(iter(ls.snap.values())))
    plain = tmp_path / "plain.png"
    plain.write_bytes(base64.b64decode(_png(10, 10)))
    clerk.attach(plain, "a plain PNG")
    assert clerk._attached[clerk.attachments[-1]["id"]]["widget"] == "view"
    with pytest.raises(FileNotFoundError):
        clerk.attach(tmp_path / "missing.png")
    while len(clerk.attachments) < clerk.MAX_ATTACHMENTS:
        clerk.attach(plain)
    with pytest.raises(ValueError, match="waiting for the next question"):
        clerk.attach(plain)
    # The SNAP dialog is told too.
    ls._on_pic_msg(ls, _pic(9, "", ""), [])
    assert sent[-1]["event"] == "pic_error" and "waiting in Clerk" in sent[-1]["error"]


def test_snap_without_a_clerk_refuses_to_send(tmp_path) -> None:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        ls = Landscape()
    sent = []
    ls.send = sent.append
    assert ls.clerk_linked is False
    ls._on_pic_msg(ls, _pic(1, "", ""), [])
    assert sent[-1] == {"event": "pic_error", "id": 1, "error": "no Clerk is linked"}


def test_a_caption_takes_no_snapshots(tmp_path) -> None:
    # A caption on a widget's figure doesn't offer SEND TO CLERK, and doesn't take
    # the place of the Clerk the widget sends to.
    from celldega.viz import caption

    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        alone = Landscape()
    caption("A figure.", landscape=alone)
    assert alone.clerk_linked is False

    clerk, ls, sent = _linked(tmp_path)
    caption("Another figure.", landscape=ls)
    ls._on_pic_msg(ls, _pic(1, "Border", "for the next question"), [])
    assert sent[-1]["event"] == "pic_saved"
    assert [item["title"] for item in clerk.attachments] == ["Border"]


def test_each_view_of_a_snapshot_of_several_is_labeled(tmp_path) -> None:
    from celldega.viz.widget import _snapshot_attachment

    png = tmp_path / "both.png"
    png.write_bytes(base64.b64decode(_png(10, 10)))
    panel = {"source": {"widget": "Landscape"}, "observed_state": STATE}
    # (a snap entry: the record, and where its PNG was saved)
    one = _snapshot_attachment({"_path": str(png), "widgets": [panel]})
    assert one["state"].startswith("Space: spatial")
    several = _snapshot_attachment(
        {
            "_path": str(png),
            "widgets": [panel, {"source": {"widget": "Yearbook"}, "observed_state": STATE}],
        }
    )
    assert several["widget"] == "landscape + yearbook"
    # The first view's state says whose it is, as the others do.
    assert several["state"].startswith("Landscape:\nSpace: spatial")


def test_transcripts_loaded_on_demand_are_said_with_the_transcripts() -> None:
    layers = {"image": True, "cells": True, "transcripts": True, "transcripts_on_demand": True}
    text = clerk_llm.format_landscape_state({"space": "spatial", "layers": layers})
    assert "Layers: image on, cells on, transcripts on (loaded on demand at this zoom)" in text
    assert "transcripts_on_demand" not in text

    layers["transcripts_on_demand"] = False
    text = clerk_llm.format_landscape_state({"space": "spatial", "layers": layers})
    assert "Layers: image on, cells on, transcripts on\n" in text + "\n"
    assert "on demand" not in text


def _portraits(tmp_path, options: dict, *, browser: dict | None = None) -> dict:
    """A sent Snapshot of a Yearbook of datasets: a Landscape's state and saved
    view, of a Yearbook (what Python records of it, and what its browser does)."""
    from celldega.viz.widget import _snapshot_attachment

    png = tmp_path / "portraits.png"
    png.write_bytes(base64.b64decode(_png(10, 10)))
    panel = {
        "source": {"widget": "Yearbook", "options": {"entity": "dataset", **options}},
        "observed_state": STATE,
        "snapshot": {"kind": "landscape", "source": {"widget": "Yearbook", "options": browser}},
    }
    return _snapshot_attachment({"_path": str(png), "widgets": [panel]})


def test_a_multiverse_yearbook_is_described_as_the_landscape_it_draws(tmp_path) -> None:
    sent = _portraits(
        tmp_path,
        {"color": ["attr_a", "attr_b", "attr_c"], "color_labels": {"attr_a": "Method A"}},
    )

    first, *rest = sent["state"].split("\n")
    assert first == (
        "A multiverse Yearbook: 3 portraits of one dataset under one camera, each showing "
        "its cells by another attribute (Method A (attr_a), attr_b, attr_c). What follows "
        "is the view they share."
    )
    assert rest[0].startswith("Space: spatial")
    assert "GENE1" in sent["state"]
    # Not the state of portraits of cells, which it has none of.
    assert "single-cell portraits" not in sent["state"]
    assert sent["widget"] == "yearbook"
    # Clerk's Yearbook shows portraits of cells: no link to show this view again.
    assert sent["snapshots"] == {}


def test_portraits_of_several_datasets_are_named(tmp_path) -> None:
    datasets = [
        {"url": "https://example.invalid/a", "label": "Section A", "short_label": "A"},
        {"url": "https://example.invalid/b", "label": "Section B"},
        {"url": "https://example.invalid/c"},
    ]
    # Its datasets as its browser recorded them, where Python's record has none.
    for sent in (
        _portraits(tmp_path, {"base_urls": datasets}),
        _portraits(tmp_path, {}, browser={"base_urls": datasets}),
    ):
        assert sent["state"].startswith(
            "A Yearbook of 3 portraits, one per dataset (A, Section B, DS-3), under one "
            "camera. What follows is of the dataset in focus.\nSpace: spatial"
        )


def test_portraits_of_cells_keep_their_own_description(tmp_path) -> None:
    from celldega.viz.widget import _snapshot_attachment

    png = tmp_path / "cells.png"
    png.write_bytes(base64.b64decode(_png(10, 10)))
    view = {"kind": "yearbook"}
    panel = {
        "source": {"widget": "Yearbook"},
        "observed_state": {"kind": "yearbook", "cells": ["cell1", "cell2"], "page": 0},
        "snapshot": view,
    }
    sent = _snapshot_attachment({"_path": str(png), "widgets": [panel]})
    assert sent["state"].startswith("A grid of single-cell portraits: no query; 2 cells")
    assert sent["snapshots"] == {"yearbook": view}


def test_dataset_portraits_say_nothing_without_datasets_or_attributes() -> None:
    assert clerk_llm.format_dataset_portraits(None) == ""
    assert clerk_llm.format_dataset_portraits({"entity": "dataset"}) == ""
    assert clerk_llm.format_dataset_portraits({"color": ["attr_a"]}) == (
        "A Yearbook with one portrait of a dataset, its cells shown by attr_a."
    )
    many = clerk_llm.format_dataset_portraits({"color": [f"a{i}" for i in range(40)]})
    assert "a29, +10 more" in many


def test_the_prompt_numbers_the_sent_snapshots_after_the_views() -> None:
    attachments = [
        {"title": "Border", "note": "GENE1 high", "widget": "landscape", "state": "Space: spatial"},
        {"title": "", "note": "low here", "widget": "landscape", "state": ""},
    ]
    prompt = clerk_llm.build_prompt("How do they differ?", has_image=True, attachments=attachments)
    assert (
        "Attached, in this order: a screenshot of the current Landscape view; then the 2 "
        'snapshots the scientist sent, numbered as under "Snapshots the scientist sent".'
    ) in prompt
    assert '1. Landscape: "Border"' in prompt
    assert "   The scientist's note: GENE1 high" in prompt
    assert "   The view when it was taken:\n   Space: spatial" in prompt
    assert "2. Landscape\n   The scientist's note: low here" in prompt
    later = clerk_llm.build_next_question("And now?", attachments=attachments[:1])
    assert "then the 1 snapshot the scientist sent" not in later
    assert "Attached, in this order: the 1 snapshot the scientist sent" in later
    # The conversation so far names them (not their images).
    history = clerk_impl._format_history(
        [{"role": "user", "content": "Compare", "attachments": [attachments[0]]}]
    )
    assert 'Scientist: Compare\n(Sent with snapshots: Landscape "Border" (GENE1 high))' in history


def test_run_claude_attaches_the_sent_snapshots_last(monkeypatch) -> None:
    captured = {}
    result = json.dumps(
        {"type": "result", "subtype": "success", "is_error": False, "result": "Ok."}
    )

    class Done:
        returncode = 0
        stdout = result
        stderr = ""

    def fake_run(cmd, input=None, **kwargs):
        captured["input"] = input
        return Done()

    monkeypatch.setattr(clerk_impl.shutil, "which", lambda _n: "/usr/bin/claude")
    monkeypatch.setattr(clerk_impl.subprocess, "run", fake_run)
    clerk_llm.ask(
        "q",
        image_b64="TEFORA==",
        attachments=[{"title": "a", "image_b64": "QQ=="}, {"title": "b", "image_b64": "Qg=="}],
    )
    blocks = json.loads(captured["input"])["message"]["content"]
    assert [b["source"]["data"] for b in blocks if b["type"] == "image"] == [
        "TEFORA==",
        "QQ==",
        "Qg==",
    ]
