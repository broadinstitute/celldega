"""Landscape and Clustergram setters (Viz API) and Clerk's use of them."""

import json
import warnings

import numpy as np
import pandas as pd
import pytest

from tests.unit.test_viz.snapshot_helpers import snapshot_browser


try:
    from celldega import clerk as clerk_llm
    from celldega.clust import Matrix
    from celldega.viz import Clerk, Clustergram, Landscape
except Exception as e:  # pragma: no cover - skip if deps missing
    pytest.skip(f"celldega modules unavailable: {e}", allow_module_level=True)


def _landscape() -> Landscape:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)  # no transform file: identity
        return Landscape()


def _clustergram(**kwargs) -> Clustergram:
    df = pd.DataFrame(
        np.arange(12).reshape(3, 4).astype(float),
        index=["MUC2", "TFF3", "JCHAIN"],
        columns=["4", "5", "6", "7"],
    )
    mat = Matrix(df)
    mat.cluster()
    cgm = Clustergram(matrix=mat, **kwargs)
    cgm.col_names = ["4", "5", "6", "7"]
    cgm.row_names = ["MUC2", "TFF3", "JCHAIN"]
    return cgm


# ---- Landscape -------------------------------------------------------------------


def test_format_landscape_state() -> None:
    state = {
        "space": "spatial",
        "view_state": {"target": [100.5, 200.25, 0], "zoom": 2.5},
        "color_by": "cluster",
        "selected_clusters": ["4"],
        "viewport": {
            "clusters": [{"name": "4", "value": 1203}, {"name": "5", "value": 980}],
            "genes": [{"name": "MUC2", "value": 512}],
        },
    }
    nbhds = [
        {
            "name": "crypt_A",
            "space": "spatial",
            "n_cells": 3,
            "clusters": [{"name": "4", "count": 2, "fraction": 0.667}],
        }
    ]
    text = clerk_llm.format_landscape_state(state, nbhds)
    assert "Space: spatial; camera at (100.5, 200.25), zoom 2.5" in text
    assert "Highlighted clusters: 4" in text
    assert "Cells in view by cluster: 4 (1203), 5 (980)" in text
    assert "Gene bars (scope and method not recorded): MUC2 (512)" in text
    assert "Drawn neighborhood crypt_A (spatial): 3 cells; clusters 4 67%" in text
    assert "Sliders" not in text and "Selected cells" not in text
    assert "Dataset shown" not in text

    # Of several datasets, the one the cells, clusters and genes are of.
    state["dataset"] = {"index": 1, "name": "Section B", "total": 3}
    text = clerk_llm.format_landscape_state(state)
    assert "Dataset shown: Section B (one of 3); the cells, clusters and genes here are its" in text
    del state["dataset"]

    state["sliders"] = {"cell": 40, "nbhd": 50, "trx": {"size": 100, "opacity": 120}}
    state["selected_cells"] = 12
    text = clerk_llm.format_landscape_state(state)
    assert (
        "Sliders: cell size 40, neighborhood opacity 50, transcript size 100, "
        "transcript opacity 120"
    ) in text
    assert "Selected cells: 12 (drawn highlighted)" in text


def test_format_clustergram_state_gives_camera_crop_and_cut() -> None:
    state = {
        "view": {"target": [12.345678, 3.0], "zoom": [1.23456, 0]},
        "crop": {"row": ["MUC2", "TFF3"]},
        "selection": {"crop": {"row": 2, "col": 300}},
        "cols": {"names": ["4"], "groups": {"cut_percent": 40, "groups": []}},
    }
    text = clerk_llm.format_clustergram_state(state)
    assert "Heatmap camera: target [12.35, 3.0], zoom [1.235, 0.0]" in text
    assert "Cropped to 2 rows: MUC2, TFF3" in text
    assert "Cropped to 300 columns" in text
    assert "Columns dendrogram cut at 40%" in text


# ---- Clustergram manual categories ------------------------------------------------


# ---- Clerk ---------------------------------------------------------------------------
def test_clerk_drives_the_landscape_and_waits_for_it(monkeypatch) -> None:
    ls = _landscape()
    w = Clerk(landscape=ls, capture_on_select=False)
    w.snapshot_timeout = 5
    applied = []

    def fake_send(content):
        event = content.get("event")
        if event == "capture_raster":
            ls._on_custom_msg(ls, {"event": "raster", "id": content["id"], "png": "P"}, [])
        elif event == "get_state":
            state = {"kind": "landscape", "selected_clusters": list(applied)}
            ls._on_state_msg(ls, {"event": "state", "id": content["id"], "state": state}, [])
        elif event == "apply_state":
            applied.extend(content["changes"].get("clusters", []))
            ls._on_apply_msg(ls, {"event": "applied", "id": content["id"], "done": []}, [])

    monkeypatch.setattr(ls, "send", snapshot_browser(ls, fake_send))
    calls = []
    replies = [
        '```celldega-actions\n{"landscape": {"clusters": ["4"]}, "continue": true}\n```',
        "Cluster 4 lines the crypts.",
    ]

    def fake_ask(question, **kwargs):
        calls.append(kwargs)
        return replies[len(calls) - 1]

    monkeypatch.setattr(clerk_llm, "ask", fake_ask)

    w.request = {"id": "1", "question": "Show me cluster 4"}
    assert w.wait(timeout=5)

    assert "zoom_to" in calls[0]["actions_help"]  # Landscape actions offered
    assert w.messages[1]["content"] == "Changed the Landscape: highlighted clusters 4"
    assert calls[1]["landscape_state"]["selected_clusters"] == ["4"]
    assert w.messages[-1]["content"] == "Cluster 4 lines the crypts."


def test_clerk_asks_before_labeling_and_keeps_scientist_labels(monkeypatch) -> None:
    cgm = _clustergram(manual_col_cat="cell_type")
    cgm.manual_cat = json.dumps(
        {"col": {"cell_type": {"values": {"5": "My plasma label"}, "colors": {}}}}
    )
    w = Clerk(clustergram=cgm)
    w.label_clustergram = "ask"  # offer first (the default labels right away)
    w.snapshot_timeout = 0.05
    sent = []
    monkeypatch.setattr(cgm, "send", sent.append)
    findings = {
        "cell_types": [
            {"cluster": "4", "label": "Goblet cells", "confidence": "high"},
            {"cluster": "5", "label": "Plasma cells", "confidence": "high"},
        ]
    }
    answer = f"4 goblet, 5 plasma.\n```celldega-findings\n{json.dumps(findings)}\n```"
    monkeypatch.setattr(clerk_llm, "ask", lambda question, **kw: answer)

    w.request = {"id": "1", "question": "label 4 and 5"}
    assert w.wait(timeout=5)

    # Nothing is labeled yet: the recorded types come with an offer to label.
    assert not [m for m in sent if m.get("event") == "set_categories"]
    recorded = w.messages[-1]
    assert recorded["content"] == "Recorded tentative cell types for 2 clusters"
    assert recorded["detail"] == (
        "Recorded cell types: 4 → Goblet cells (high), 5 → Plasma cells (high)"
    )
    offer = recorded["label_offer"]
    assert offer["status"] == "offered"
    assert offer["attribute"] == "cell_type"  # the manual column category
    assert [c["label"] for c in offer["cell_types"]] == ["Goblet cells", "Plasma cells"]

    # The scientist clicks LABEL.
    w._on_panel_msg(w, {"event": "label_clustergram", "id": offer["id"]}, [])
    labels = [m for m in sent if m.get("event") == "set_categories"]
    assert labels[-1]["values"] == {"4": "Goblet cells"}  # 5 was the scientist's
    done = w.messages[-1]["label_offer"]
    assert done["status"] == "done"
    assert done["result"] == "Labeled 1 Clustergram column; kept your labels for 1"
    assert "Clustergram columns (cell_type): 4 → Goblet cells" in done["result_detail"]
    assert "Kept your labels for 5 (My plasma label)" in done["result_detail"]
    # A second click (or a stale one) changes nothing.
    count = len(sent)
    w._on_panel_msg(w, {"event": "label_clustergram", "id": offer["id"]}, [])
    w._on_panel_msg(w, {"event": "label_clustergram", "id": "nope"}, [])
    assert len(sent) == count


def test_clerk_labels_right_away_when_asked_to(monkeypatch) -> None:
    cgm = _clustergram(manual_col_cat="cell_type")
    w = Clerk(clustergram=cgm)
    w.snapshot_timeout = 0.05
    sent = []
    monkeypatch.setattr(cgm, "send", sent.append)
    findings = {"cell_types": [{"cluster": "4", "label": "Goblet cells"}], "label": True}
    answer = f"4 goblet.\n```celldega-findings\n{json.dumps(findings)}\n```"
    monkeypatch.setattr(clerk_llm, "ask", lambda question, **kw: answer)
    w.request = {"id": "1", "question": "label cluster 4"}
    assert w.wait(timeout=5)
    labels = [m for m in sent if m.get("event") == "set_categories"]
    assert labels[-1]["values"] == {"4": "Goblet cells"}
    assert "label_offer" not in w.messages[-2]
    assert w.messages[-1]["content"] == "Labeled 1 Clustergram column"


def test_no_label_offer_without_a_clustergram_and_none_when_off(monkeypatch) -> None:
    findings = {"cell_types": [{"cluster": "4", "label": "Goblet cells"}]}
    answer = f"4 goblet.\n```celldega-findings\n{json.dumps(findings)}\n```"
    monkeypatch.setattr(clerk_llm, "ask", lambda question, **kw: answer)
    w = Clerk()
    w.request = {"id": "1", "question": "what is 4?"}
    assert w.wait(timeout=5)
    assert "label_offer" not in w.messages[-1]

    cgm = _clustergram(manual_col_cat="cell_type")
    w = Clerk(clustergram=cgm)
    w.snapshot_timeout = 0.05
    w.label_clustergram = False
    w.request = {"id": "1", "question": "what is 4?"}
    assert w.wait(timeout=5)
    assert "label_offer" not in w.messages[-1]


def test_clerk_marks_marker_genes_in_the_clustergram_rows(monkeypatch) -> None:
    cgm = _clustergram(manual_col_cat="cell_type")
    w = Clerk(clustergram=cgm)
    w.snapshot_timeout = 0.05
    w.label_clustergram = True  # label right away, without asking
    sent = []
    monkeypatch.setattr(cgm, "send", sent.append)

    def answer_with(label, markers):
        findings = {"cell_types": [{"cluster": "4", "label": label, "markers": markers}]}
        return f"4 is {label}.\n```celldega-findings\n{json.dumps(findings)}\n```"

    monkeypatch.setattr(
        clerk_llm, "ask", lambda q, **kw: answer_with("Goblet cells", ["MUC2", "tff3", "NOPE"])
    )
    w.request = {"id": "1", "question": "what is 4?"}
    assert w.wait(timeout=5)

    labels = [m for m in sent if m.get("event") == "set_categories"]
    assert [(m["axis"], m["attribute"]) for m in labels] == [
        ("col", "cell_type"),
        ("row", "clerk_marker"),  # no manual row category: Clerk's own attribute
    ]
    assert labels[-1]["values"] == {"MUC2": "Goblet cells", "TFF3": "Goblet cells"}
    assert w.messages[-1]["content"] == "Labeled 1 Clustergram column; marked 2 marker genes"
    assert "Marker genes (clerk_marker): MUC2, TFF3" in w.messages[-1]["detail"]
    assert w.findings[-1]["markers"] == ["MUC2", "tff3", "NOPE"]

    # The browser syncs the labels back; then Clerk relabels cluster 4. Its old marks
    # are cleared unless cited again, and the scientist's row label is kept.
    cgm.manual_cat = json.dumps(
        {
            "col": {"cell_type": {"values": {"4": "Goblet cells"}, "colors": {}}},
            "row": {
                "clerk_marker": {
                    "values": {"MUC2": "Goblet cells", "TFF3": "Goblet cells", "JCHAIN": "Mine"},
                    "colors": {},
                }
            },
        }
    )
    monkeypatch.setattr(
        clerk_llm, "ask", lambda q, **kw: answer_with("Enterocytes", ["MUC2", "JCHAIN"])
    )
    w.request = {"id": "2", "question": "look again"}
    assert w.wait(timeout=5)
    rows = [m for m in sent if m.get("event") == "set_categories" and m["axis"] == "row"]
    assert rows[-1]["values"] == {"MUC2": "Enterocytes", "TFF3": None}


def test_marker_marks_share_the_column_color() -> None:
    """A category already colored on the other axis keeps its color (JS behavior is
    covered in manual_categories.test.js); here, Clerk sends no colors of its own."""
    cgm = _clustergram(manual_col_cat="cell_type")
    sent = []
    cgm.send = sent.append
    w = Clerk(clustergram=cgm)
    w._label_clustergram({"4": "Goblet cells"}, {"4": ["MUC2"]})
    assert all(m["colors"] == {} for m in sent if m.get("event") == "set_categories")


def test_clerk_records_captures_with_reproduction_state(monkeypatch) -> None:
    ls = _landscape()
    w = Clerk(landscape=ls, capture_on_select=False)
    w.snapshot_timeout = 5
    selected = []

    def fake_send(content):
        event = content.get("event")
        if event == "capture_raster":
            ls._on_custom_msg(ls, {"event": "raster", "id": content["id"], "png": "P"}, [])
        elif event == "get_state":
            state = {
                "kind": "landscape",
                "space": "spatial",
                "view_state": {"target": [10.0, 20.0, 0], "zoom": -2.5},
                "color_by": "cluster",
                "selected_clusters": list(selected),
                "selected_genes": [],
            }
            ls._on_state_msg(ls, {"event": "state", "id": content["id"], "state": state}, [])
        elif event == "apply_state":
            selected[:] = content["changes"].get("clusters", [])
            ls._on_apply_msg(ls, {"event": "applied", "id": content["id"], "done": []}, [])

    monkeypatch.setattr(ls, "send", snapshot_browser(ls, fake_send))
    monkeypatch.setattr(
        clerk_llm,
        "ask",
        lambda q, **kw: 'Crypts.\n```celldega-actions\n{"landscape": {"clusters": ["4"]}}\n```',
    )
    w.request = {"id": "1", "question": "What is here?"}
    assert w.wait(timeout=5)

    entry = w.record[-1]
    assert entry["question"] == "What is here?"
    captures = [s for s in entry["steps"] if s["kind"] == "capture"]
    assert [c["text"] for c in captures] == [
        "When asked",
        "Changed the Landscape: highlighted clusters 4",
    ]
    assert captures[0]["image"] == "P"
    assert captures[0]["landscape"] == {
        "space": "spatial",
        "view": {"target": [10.0, 20.0, 0], "zoom": -2.5},
        "clusters": [],
    }
    assert captures[1]["landscape"]["clusters"] == ["4"]
    assert [s["kind"] for s in entry["steps"]] == ["capture", "answer", "action", "capture"]


def test_clerk_records_clustergram_screenshots(monkeypatch) -> None:
    cgm = _clustergram()
    w = Clerk(clustergram=cgm)
    w.capture_clustergram = True
    w.snapshot_timeout = 5

    def fake_send(content):
        event = content.get("event")
        if event == "capture_raster":
            cgm._on_custom_msg(cgm, {"event": "raster", "id": content["id"], "png": "C"}, [])
        elif event == "get_state":
            state = {"kind": "clustergram", "marker_level": {"current": 25}, "display": {}}
            cgm._on_state_msg(cgm, {"event": "state", "id": content["id"], "state": state}, [])

    monkeypatch.setattr(cgm, "send", snapshot_browser(cgm, fake_send))
    monkeypatch.setattr(clerk_llm, "ask", lambda q, **kw: "Answer.")
    w.request = {"id": "1", "question": "q"}
    assert w.wait(timeout=5)
    capture = w.record[-1]["steps"][0]
    assert capture["kind"] == "capture"
    assert capture["clustergram_image"] == "C"
    assert capture["clustergram"] == {"marker_level": 25}


@pytest.mark.parametrize("reply", ["error", "timeout"])
@pytest.mark.parametrize("kind", ["landscape", "clustergram"])
def test_failed_browser_action_is_not_recorded_as_success(monkeypatch, reply, kind):
    widget = _landscape() if kind == "landscape" else _clustergram()
    w = Clerk(**{kind: widget}, capture_on_select=False)
    w.snapshot_timeout = 0.01

    def send(content):
        if content.get("event") == "apply_state" and reply == "error":
            widget._on_apply_msg(
                widget,
                {"event": "apply_error", "id": content["id"], "error": "no matching cells"},
                [],
            )

    told = []

    def fake_ask(question, **kwargs):
        told.append(kwargs)
        return "I couldn't show it."

    monkeypatch.setattr(widget, "send", send)
    monkeypatch.setattr(clerk_llm, "ask", fake_ask)
    w.record = [{"steps": []}]
    changes = {"clusters": ["4"]} if kind == "landscape" else {"marker_level": 5}
    w._work("show it", {}, 0, answer=f"```celldega-actions\n{json.dumps({kind: changes})}\n```")
    # The scientist sees the failure, and Clerk is told of it, once.
    assert [m["role"] for m in w.messages] == ["error", "assistant"]
    assert all(m["role"] != "action" for m in w.messages)
    assert [s["kind"] for s in w.record[0]["steps"]][-3:] == ["error", "correction", "answer"]
    assert len(told) == 1
    expected = "no matching cells" if reply == "error" else "before the timeout"
    assert any(note.startswith("Not carried out") and expected in note for note in told[0]["notes"])
    assert w._untold == []


# ---- A request is checked whole, and Clerk hears what became of it -------------------


def _both_views(monkeypatch, landscape_reply=None, clustergram_reply=None):
    """A Clerk with a Landscape and a Clustergram whose 'browsers' answer setters
    with the given replies (default: applied) and record what they were sent."""
    ls, cgm = _landscape(), _clustergram()
    w = Clerk(landscape=ls, clustergram=cgm, capture_on_select=False)
    w.snapshot_timeout = 0.05
    sent = {"landscape": [], "clustergram": []}

    def browser(name, widget, reply):
        def send(content):
            if content.get("event") != "apply_state":
                return
            sent[name].append(content["changes"])
            widget._on_apply_msg(
                widget, {"event": "applied", "done": [], **(reply or {}), "id": content["id"]}, []
            )

        monkeypatch.setattr(widget, "send", send)

    browser("landscape", ls, landscape_reply)
    browser("clustergram", cgm, clustergram_reply)
    return w, ls, cgm, sent


@pytest.mark.parametrize(
    ("actions", "problem"),
    [
        (
            {"clustergram": {"marker_level": 10}, "landscape": {"genes": ["G"] * 21}},
            "at most 20",
        ),
        ({"clustergram": {"mode": "bars"}, "landscape": {"space": "umap"}}, "mode must be"),
        (
            {"clustergram": {"marker_level": 10}, "landscape": {"zoom": 3}},
            "unknown Landscape setting",
        ),
        ({"landscape": {"space": "umap"}, "lookup": {"markers": {"n": "many"}}}, "whole number"),
        (
            {"landscape": {"space": "umap"}, "lookup": {"enrichr": {"genes": ["A"], "n": [3]}}},
            "whole number",
        ),
        ({"landscape": {"space": "umap"}, "lookup": {"markers": {"n": 0}}}, "must be positive"),
        ({"landscape": {"space": "umap"}, "clustergram": ["marker_level"]}, "object of settings"),
        ({"landscape": {"space": "umap"}, "yearbook": {"cluster": "4"}}, "no Yearbook"),
    ],
)
def test_a_request_with_a_bad_part_changes_nothing(monkeypatch, actions, problem) -> None:
    w, _ls, cgm, sent = _both_views(monkeypatch)
    before = (cgm.rank_dim, cgm.viz_mode)
    with pytest.raises(ValueError, match=problem):
        w._apply_actions(actions)
    assert sent == {"landscape": [], "clustergram": []}
    assert (cgm.rank_dim, cgm.viz_mode) == before


def test_apply_state_dry_run_checks_without_changing(monkeypatch) -> None:
    w, ls, cgm, sent = _both_views(monkeypatch)
    assert ls.apply_state({"space": "umap"}, dry_run=True) == ["switched to the umap view"]
    assert cgm.apply_state({"marker_level": 5}, dry_run=True) == ["DIM -> 5 markers per cluster"]
    with pytest.raises(ValueError, match="space must be"):
        ls.apply_state({"space": "tsne"}, dry_run=True)
    assert sent == {"landscape": [], "clustergram": []}
    assert (ls.apply_request_id, cgm.apply_request_id) == (0, 0)
    assert w._apply_actions({"landscape": {"space": "umap"}})[0] == [
        "the Landscape: switched to the umap view"
    ]
    assert sent["landscape"] == [{"space": "umap"}]


def test_clerk_hears_what_one_view_changed_when_the_other_refuses(monkeypatch) -> None:
    w, _ls, _cgm, sent = _both_views(
        monkeypatch,
        landscape_reply={"event": "apply_error", "error": "unknown Landscape genes: NOPE"},
        clustergram_reply={"done": ["DIM -> 10 markers per cluster"]},
    )
    told = []

    def fake_ask(question, **kwargs):
        told.append(kwargs)
        return "The Landscape has no gene NOPE; the Clustergram shows 10 markers."

    monkeypatch.setattr(clerk_llm, "ask", fake_ask)
    w.record = [{"steps": []}]
    block = {"clustergram": {"marker_level": 10}, "landscape": {"genes": ["NOPE"]}}
    w._work("show NOPE", {}, 0, answer=f"```celldega-actions\n{json.dumps(block)}\n```")

    assert len(sent["clustergram"]) == len(sent["landscape"]) == 1
    assert [m["role"] for m in w.messages] == ["action", "error", "assistant"]
    assert w.messages[0]["content"] == "Changed the Clustergram: DIM -> 10 markers per cluster"
    assert w.messages[1]["content"] == (
        "Couldn't do that: Landscape view change failed: unknown Landscape genes: NOPE"
    )
    correction = told[0]["notes"][-1]
    assert "Not carried out: Landscape view change failed: unknown Landscape genes: NOPE." in (
        correction
    )
    assert "Carried out from the same request: the Clustergram: DIM -> 10 markers" in correction
    assert "may be partly changed" in correction
    # What was done stays on the question's record for later rounds.
    assert any("changed the Clustergram: DIM -> 10" in note for note in told[0]["notes"])


def test_a_change_is_described_in_the_browsers_words(monkeypatch) -> None:
    done = ["cell attribute tissue isn't available here; showing clusters"]
    w, _ls, _cgm, _sent = _both_views(monkeypatch, landscape_reply={"done": done})
    monkeypatch.setattr(clerk_llm, "ask", lambda question, **kw: "unused")
    w.record = [{"steps": []}]
    block = {"landscape": {"cell_attribute": "tissue"}}
    w._work("by tissue", {}, 0, answer=f"```celldega-actions\n{json.dumps(block)}\n```")
    assert w.messages[0] == {"role": "action", "content": f"Changed the Landscape: {done[0]}"}


def test_a_matrix_switch_stays_in_the_report_when_the_browser_omits_it(monkeypatch) -> None:
    w, _ls, _cgm, _sent = _both_views(monkeypatch)
    w._submitted = {"clustergram": ["matrix -> B", "DIM -> 5 markers per cluster"]}
    w._pending_clustergram_apply = 7
    cgm = w._linked_widgets["clustergram"]
    cgm._on_apply_msg(
        cgm, {"event": "applied", "id": 7, "done": ["DIM -> 5 markers per cluster"]}, []
    )
    assert w._wait_for_landscape_apply() == [
        "the Clustergram: matrix -> B",
        "the Clustergram: DIM -> 5 markers per cluster",
    ]


def test_unknown_landscape_clusters_are_refused_where_its_names_are_known(monkeypatch) -> None:
    w, ls, _cgm, sent = _both_views(monkeypatch)
    # Not known in Python and no list from the browser: the browser decides.
    w._apply_actions({"landscape": {"clusters": ["9"]}})
    assert sent["landscape"] == [{"clusters": ["9"]}]

    listed = {"landscape_available": {"clusters": {"names": ["1", "2"]}}}
    with pytest.raises(ValueError, match="no cluster 9; its clusters are: 1, 2"):
        w._apply_actions({"landscape": {"clusters": ["1", "9"]}}, seen=listed)
    partial = {"landscape_available": {"clusters": {"names": ["1"], "truncated": True}}}
    w._apply_actions({"landscape": {"clusters": ["9"]}}, seen=partial)
    # A list of another attribute's categories says nothing about the clusters.
    other = {"landscape_available": {"clusters": {"names": ["1"], "attribute": "tissue"}}}
    w._apply_actions({"landscape": {"clusters": ["9"]}}, seen=other)

    # Cells shown by another attribute, and its categories named as clusters: the
    # refusal says how to name them.
    ls.meta_cell = pd.DataFrame({"leiden": ["1", "2"], "tissue": ["crypt", "villus"]})
    shown_by = {"landscape_available": {"clusters": {"names": ["crypt"], "attribute": "tissue"}}}
    with pytest.raises(ValueError) as refused:
        w._apply_actions({"landscape": {"clusters": ["crypt"]}}, seen=shown_by)
    assert 'to name categories of tissue, add "cell_attribute": "tissue"' in str(refused.value)
    with pytest.raises(ValueError) as refused:
        w._apply_actions({"landscape": {"clusters": ["9"]}}, seen=shown_by)
    assert "cell_attribute" not in str(refused.value)

    ls.meta_cell = pd.DataFrame({"leiden": ["1", "2", "2"], "tissue": ["crypt", "villus", "crypt"]})
    with pytest.raises(ValueError, match="no cluster 9; its clusters are: 1, 2"):
        w._apply_actions({"landscape": {"zoom_to": {"clusters": ["9"]}}})
    with pytest.raises(ValueError, match="its categories of tissue are: crypt, villus"):
        w._apply_actions({"landscape": {"cell_attribute": "tissue", "clusters": ["1"]}})
    sent["landscape"].clear()
    w._apply_actions({"landscape": {"cell_attribute": "tissue", "clusters": ["crypt"]}})
    # A label set's names are the browser's to know.
    w._apply_actions({"landscape": {"cell_attribute": "my labels", "clusters": ["anything"]}})
    w._apply_actions({"landscape": {"clusters": ["2"]}})
    assert len(sent["landscape"]) == 3


# ---- Clerk is offered only what the views have ------------------------------------------


def test_clerk_is_told_the_names_the_landscape_has(monkeypatch) -> None:
    ls = _landscape()
    cgm = _clustergram()
    w = Clerk(landscape=ls, clustergram=cgm, capture_on_select=False)
    w.snapshot_timeout = 5
    asked_for, applied = [], []

    def landscape_browser(content):
        event = content.get("event")
        if event == "apply_state":
            applied.append(content["changes"])
        elif event == "capture_raster":
            ls._on_custom_msg(ls, {"event": "raster", "id": content["id"], "png": "P"}, [])
        elif event == "get_state":
            asked_for.append(dict(content.get("options") or {}))
            state = {
                "kind": "landscape",
                "space": "umap",
                "cell_attribute": "region",
                "layers": {"image": True, "cells": True, "transcripts": False},
                "available": {
                    "spaces": ["spatial", "umap"],
                    "clusters": {"attribute": "", "names": ["A", "B", "C"], "total": 3},
                    "cell_attributes": [
                        {"value": "", "label": "leiden", "kind": None},
                        {"value": "region", "label": "region", "kind": "cell"},
                    ],
                },
            }
            ls._on_state_msg(ls, {"event": "state", "id": content["id"], "state": state}, [])

    def clustergram_browser(content):
        if content.get("event") == "get_state":
            state = {"kind": "clustergram", "marker_level": {"current": 25}}
            cgm._on_state_msg(cgm, {"event": "state", "id": content["id"], "state": state}, [])

    monkeypatch.setattr(ls, "send", snapshot_browser(ls, landscape_browser))
    monkeypatch.setattr(cgm, "send", snapshot_browser(cgm, clustergram_browser))
    calls = []
    replies = ['```celldega-actions\n{"landscape": {"clusters": ["Z"]}}\n```', "There is no Z."]
    monkeypatch.setattr(
        clerk_llm, "ask", lambda question, **kw: calls.append(kw) or replies[len(calls) - 1]
    )
    w.request = {"id": "1", "question": "Show me cluster Z"}
    assert w.wait(timeout=5)

    assert asked_for == [{"available": True}]
    guide = calls[0]["actions_help"]
    assert "Its clusters (3): A, B, C" in guide
    assert '"space" switches the view: "spatial" or "umap".' in guide
    assert 'Cells can be shown by: "" (the clusters, leiden); "region" (a cell attribute).' in guide
    assert "Its columns (4, whether or not in view): 4, 5, 6, 7" in guide
    # What it offers is guidance, kept out of the view's state and the record.
    assert "available" not in calls[0]["landscape_state"]
    assert "landscape_available" not in calls[0]
    assert "available" not in json.dumps(w.record)
    text = clerk_llm.format_landscape_state(calls[0]["landscape_state"])
    assert "Cells shown by region (not their clusters)" in text
    assert "Layers: image on, cells on, transcripts off" in text
    # The browser's list checks a request before it is sent, and Clerk is told.
    assert applied == []
    assert w.messages[1]["content"] == (
        "Couldn't do that: the Landscape has no cluster Z; its clusters are: A, B, C"
    )
    assert "Nothing was changed." in calls[1]["notes"][-1]
    assert w.messages[-1]["content"] == "There is no Z."


@pytest.mark.parametrize(
    ("actions", "sent_as"),
    [
        ({"landscape": {"selected_cells": ["c1"]}}, None),
        ({"landscape": {"sliders": {"cell": 50, "trx": {"size": 80}}}}, None),
        ({"clustergram": {"view": {"target": [1, 2], "zoom": [1, 1]}}}, None),
        (
            {
                "clustergram": {
                    "annotations": {
                        "row": {
                            "attribute": "program",
                            "values": {"MUC2": "secretory"},
                            "colors": {"secretory": "#1f77b4"},
                        }
                    }
                }
            },
            None,
        ),
    ],
)
def test_clerk_can_use_every_setting(monkeypatch, actions, sent_as) -> None:
    w, _ls, _cgm, sent = _both_views(monkeypatch)
    w._apply_actions(actions)
    ((name, changes),) = actions.items()
    assert sent[name] == [sent_as or changes]


def _labeled_views(monkeypatch, labels: dict):
    """Both views, with a manual column category holding ``labels`` (the scientist's)."""
    w, ls, cgm, sent = _both_views(monkeypatch)
    cgm.manual_col_cat = "cell_type"
    cgm.manual_cat = json.dumps({"col": {"cell_type": {"values": labels, "colors": {}}}})
    return w, cgm, sent


def test_requests_keep_the_scientists_labels(monkeypatch) -> None:
    w, cgm, sent = _labeled_views(monkeypatch, {"5": "My label"})
    for actions in (
        {"clustergram": {"categories": {"values": {"5": "Other"}}}},
        {"clustergram": {"categories": {"values": {"5": ""}}}},
        {"clustergram": {"categories": {"values": {"4": "X"}, "replace": True}}},
        {"clustergram": {"annotations": {"col": None}}},
        {
            "clustergram": {
                "annotations": {"col": {"attribute": "other", "values": {"4": "X"}, "colors": {}}}
            }
        },
    ):
        with pytest.raises(ValueError, match=r"the scientist labeled col 5 \(My label\)"):
            w._apply_actions(actions)
    assert sent["clustergram"] == []

    # Names without a label, and labels Clerk set, are Clerk's to change.
    w._apply_actions({"clustergram": {"categories": {"values": {"4": "Clerk label"}}}})
    assert w._clerk_marks["col"] == {"4": "Clerk label"}
    cgm.manual_cat = json.dumps(
        {"col": {"cell_type": {"values": {"4": "Clerk label", "5": "My label"}, "colors": {}}}}
    )
    w._apply_actions({"clustergram": {"categories": {"values": {"4": "Better"}}}})
    assert w._clerk_marks["col"] == {"4": "Better"}
    cgm.manual_cat = json.dumps(
        {"col": {"cell_type": {"values": {"4": "Better", "5": "My label"}, "colors": {}}}}
    )
    # An axis replaced with the scientist's labels kept as they are.
    spec = {"attribute": "cell_type", "values": {"5": "My label", "6": "Y"}, "colors": {}}
    w._apply_actions({"clustergram": {"annotations": {"col": spec}}})
    assert w._clerk_marks["col"] == {"6": "Y"}
    assert len(sent["clustergram"]) == 3


# ---- Regions ---------------------------------------------------------------------------


def _tissue():
    """Cells scattered over a square, with an aggregate of B cells and a line (a
    vessel) of E cells."""
    import anndata as ad

    rng = np.random.default_rng(0)
    xy = np.vstack(
        [
            rng.uniform(0, 1000, size=(400, 2)),
            rng.normal([200, 200], 8, size=(60, 2)),
            np.column_stack([np.linspace(500, 900, 80), 700 + rng.normal(0, 1, 80)]),
        ]
    )
    labels = ["T"] * 400 + ["B"] * 60 + ["E"] * 80
    adata = ad.AnnData(
        np.zeros((len(labels), 2), dtype=np.float32),
        obs=pd.DataFrame(
            {"leiden": pd.Categorical(labels)}, index=[f"cell{i}" for i in range(len(labels))]
        ),
    )
    adata.obsm["spatial"] = xy
    return adata


def _query(value: str) -> dict:
    return {"op": "eq", "attr": {"type": "obs", "name": "leiden"}, "value": value}


def test_clerk_finds_regions_and_shows_them(monkeypatch) -> None:
    w, _ls, _cgm, sent = _both_views(monkeypatch)
    w.adata = _tissue()
    assert w._can_find_regions()
    help_text = clerk_llm.actions_help(
        clustergram=False, landscape=True, anndata=w._describe_selectable(), regions=True
    )
    assert '"regions"' in help_text and "cell positions (obsm 'spatial'" in help_text

    changes, reads = w._apply_actions(
        {"lookup": {"regions": [{"query": _query("B"), "min_cells": 20}, {"query": _query("E")}]}}
    )
    assert changes == [] and sent == {"landscape": [], "clustergram": []}
    assert w._describe_reads(reads) == [
        "Looked for regions of 60 matching cells: found 1",
        "Looked for regions of 80 matching cells: found 1",
    ]
    found = w._run_lookups(reads, None)
    assert found[0].startswith("Regions lookup: 60 of 540 cells match the query")
    assert "- R1: 60 matching cells" in found[0] and "round" in found[0]
    assert "inside by leiden: B " in found[0]
    # Numbered on across lookups; the vessel is elongated.
    assert "- R2: 80 matching cells" in found[1] and "elongated" in found[1]

    w._apply_actions({"landscape": {"zoom_to": {"region": "R1"}}})
    assert sent["landscape"][-1]["zoom_to"] == {"cells": [f"cell{i}" for i in range(400, 460)]}
    assert w._name_region_changes("landscape", ["zoomed to 60 cells"]) == ["zoomed to region R1"]
    w._apply_actions({"landscape": {"selected_cells": {"region": "R2"}}})
    assert sent["landscape"][-1]["selected_cells"] == [f"cell{i}" for i in range(460, 540)]
    with pytest.raises(ValueError, match="no region 'R9'; the regions found are: R1, R2"):
        w._apply_actions({"landscape": {"zoom_to": {"region": "R9"}}})

    # A cited view keeps the region's cells, so its link works later.
    views, problems = w._resolve_view_regions(
        {
            "1A": {"landscape": {"zoom_to": {"region": "R1"}}},
            "1B": {"landscape": {"zoom_to": {"region": "R7"}}},
        }
    )
    assert views == {
        "1A": {"landscape": {"zoom_to": {"cells": [f"cell{i}" for i in range(400, 460)]}}}
    }
    assert problems == ["view 1B: no region 'R7'; the regions found are: R1, R2"]


@pytest.mark.parametrize(
    ("spec", "problem"),
    [
        ({"min_cells": 3}, "needs a 'query'"),
        ({"query": _query("B"), "size": 3}, "unknown lookup.regions setting"),
        ({"query": _query("B"), "radius": -1}, "radius must be a positive number"),
        ({"query": _query("B"), "by": "nope"}, "no obs column 'nope'"),
        (
            {"query": {"op": "eq", "attr": {"type": "obs", "name": "nope"}, "value": 1}},
            "query failed",
        ),
    ],
)
def test_region_lookups_are_checked(monkeypatch, spec, problem) -> None:
    w, _ls, _cgm, _sent = _both_views(monkeypatch)
    w.adata = _tissue()
    with pytest.raises(ValueError, match=problem):
        w._apply_actions({"lookup": {"regions": spec}})


def test_regions_need_cell_positions(monkeypatch) -> None:
    w, _ls, _cgm, _sent = _both_views(monkeypatch)
    with pytest.raises(ValueError, match="no AnnData to find regions in"):
        w._apply_actions({"lookup": {"regions": {"query": _query("B")}}})
    adata = _tissue()
    del adata.obsm["spatial"]
    w.adata = adata
    assert not w._can_find_regions()
    with pytest.raises(ValueError, match="no cell positions"):
        w._apply_actions({"lookup": {"regions": {"query": _query("B")}}})


def test_regions_use_the_landscapes_cell_names(monkeypatch) -> None:
    """With cell_name_prefix, obs names are "<dataset>_<cell>": the Landscape is
    sent the cell names."""
    w, ls, _cgm, sent = _both_views(monkeypatch)
    adata = _tissue()
    adata.obs_names = [f"sampleA_{name}" for name in adata.obs_names]
    w.adata = adata
    ls.cell_name_prefix = True
    ls.dataset_name = "sampleA"
    _changes, reads = w._apply_actions({"lookup": {"regions": {"query": _query("B")}}})
    w._run_lookups(reads, None)
    w._apply_actions({"landscape": {"zoom_to": {"region": "R1"}}})
    assert sent["landscape"][-1]["zoom_to"]["cells"][:2] == ["cell400", "cell401"]


def test_a_region_of_another_dataset_is_refused(monkeypatch) -> None:
    """A Landscape of several datasets finds cells by name in the dataset it shows,
    and the datasets here reuse cell names: a region of the other dataset would
    frame the wrong cells."""
    import anndata as ad

    w, ls, _cgm, sent = _both_views(monkeypatch)
    one, two = _tissue(), _tissue()
    one.obs_names = [f"A_{name}" for name in one.obs_names]
    two.obs_names = [f"B_{name}" for name in two.obs_names]
    w.adata = ad.concat([one, two])
    ls.cell_name_prefix = True
    ls.base_urls = [
        {"url": "a", "label": "Section A", "short_label": "A"},
        {"url": "b", "label": "Section B", "short_label": "B"},
    ]
    _changes, reads = w._apply_actions({"lookup": {"regions": {"query": _query("B")}}})
    found = w._run_lookups(reads, None)[0]
    assert "- R1 (dataset A)" in found and "- R2 (dataset B)" in found
    assert "only while the Landscape shows its dataset" in found
    assert [w._regions[name]["dataset_index"] for name in ("R1", "R2")] == [0, 1]

    showing_a = {"landscape_state": {"dataset": {"index": 0, "name": "A", "total": 2}}}
    w._apply_actions({"landscape": {"zoom_to": {"region": "R1"}}}, seen=showing_a)
    assert sent["landscape"][-1]["zoom_to"]["cells"][:2] == ["cell400", "cell401"]
    sent["landscape"].clear()
    for request in ({"zoom_to": {"region": "R2"}}, {"selected_cells": {"region": "R2"}}):
        with pytest.raises(
            ValueError, match="region R2 is in dataset B, and the Landscape shows dataset A"
        ):
            w._apply_actions({"landscape": request}, seen=showing_a)
    assert sent["landscape"] == []
    # The dataset shown isn't known (no state yet): the browser decides, as before.
    w._apply_actions({"landscape": {"zoom_to": {"region": "R2"}}})
    assert len(sent["landscape"]) == 1
