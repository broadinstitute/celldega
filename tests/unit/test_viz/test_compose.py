"""Rows, columns and stacks drawn by Celldega (``dega.viz.Row``, ``Column``, ``Stack``)."""

import warnings

import ipywidgets
import numpy as np
import pandas as pd
import pytest


try:
    from celldega import viz
    from celldega.clust import Matrix
    from celldega.viz import (
        Clerk,
        Clustergram,
        Column,
        Enrich,
        Landscape,
        Row,
        Stack,
        Yearbook,
        stack,
    )
    from celldega.viz.compose import (
        bring_forward,
        fills_row,
        is_hidden,
        remember_shown,
        show_again,
        view_kind,
    )
except Exception as e:  # pragma: no cover
    pytest.skip(f"celldega viz unavailable: {e}", allow_module_level=True)


def _landscape() -> Landscape:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        return Landscape(base_url="https://example.org/sample")


def _yearbook() -> Yearbook:
    return Yearbook(base_url="https://example.org/sample")


def _clustergram() -> Clustergram:
    mat = Matrix(pd.DataFrame(np.eye(2), index=["G1", "G2"], columns=["A", "B"]))
    mat.cluster()
    return Clustergram(matrix=mat)


def test_widgets_have_kinds():
    assert [view_kind(w) for w in (_landscape(), _yearbook(), _clustergram())] == [
        "spatial",
        "spatial",
        "data",
    ]
    assert view_kind(Clerk()) == view_kind(Enrich()) == "info"
    assert view_kind(ipywidgets.Text()) is None


def test_a_stack_shows_one_widget_and_switches_in_the_browser():
    tissue, cells = _landscape(), _yearbook()
    spatial = Stack({"Tissue": tissue, "Cells": cells}, selected="Cells")

    assert spatial.component == "Stack" and spatial.kind == "spatial"
    assert spatial.labels == ["Tissue", "Cells"] and spatial.children == [tissue, cells]
    assert spatial.views == {"Tissue": tissue, "Cells": cells}
    assert spatial.shown == "Cells" and spatial.selected == 1
    # No ipywidgets layout is changed to hide one: the stack's own browser code
    # shows the selected widget.
    assert tissue.layout.display is None and cells.layout.display is None
    # Never narrower than the widget shown: a row too wide for the notebook scrolls.
    assert spatial.layout.flex == "0 0 auto" and spatial.own_css == {"flex": "0 0 auto"}

    spatial.show("Tissue")
    assert spatial.selected == 0
    spatial.show(cells)
    assert spatial.shown == "Cells"
    with pytest.raises(KeyError):
        spatial.show("Clusters")
    with pytest.raises(KeyError):
        spatial.show(_yearbook())
    # The function makes the same widget.
    assert isinstance(stack([_landscape(), _yearbook()]), Stack)


def test_a_stack_holds_two_or_more_widgets_of_one_kind():
    with pytest.raises(ValueError, match="two"):
        Stack({"Only": _landscape()})
    with pytest.raises(ValueError, match="Landscape is spatial, Clustergram is data"):
        Stack([_landscape(), _clustergram()])
    with pytest.raises(TypeError, match="Text"):
        Stack([_landscape(), ipywidgets.Text()])
    with pytest.raises(TypeError, match="Stack"):
        Stack([_landscape(), Stack([_landscape(), _yearbook()])])
    # A list is labeled by type.
    assert Stack([_landscape(), _landscape()]).labels == ["Landscape", "Landscape'"]
    with pytest.raises(IndexError):
        Stack([_landscape(), _yearbook()], selected=2)


def test_widgets_in_a_stack_take_its_place_and_follow_their_layouts():
    tissue, cells = _landscape(), _yearbook()
    tissue.layout = ipywidgets.Layout(width="600px", height="650px", flex="0 0 auto")
    spatial = Stack([tissue, cells])
    # A widget's share of a row is the stack's own layout, not its own.
    assert spatial.child_css == [{"width": "600px", "height": "650px"}, {}]
    tissue.layout.width = "500px"
    assert spatial.child_css[0]["width"] == "500px"
    cells.layout = ipywidgets.Layout(height="400px")  # a new layout is followed too
    assert spatial.child_css[1] == {"height": "400px"}
    cells.layout.height = "450px"
    assert spatial.child_css[1] == {"height": "450px"}


def test_a_stack_of_sidecars_fills_the_room_the_row_leaves():
    """A sidecar Clerk and the Enrich beside it share a stack, which fills the room
    a row leaves; they fill the stack."""
    landscape, cgm = _landscape(), _clustergram()
    row = viz.spatial_clustergram(landscape, cgm, enrich=True, clerk=True)
    assert isinstance(row, Row)
    left, middle, information = row.children
    assert (left, middle) == (landscape, cgm)
    assert isinstance(information, Stack) and information.labels == ["Clerk", "Enrich"]
    clerk, enrich = information.children
    assert isinstance(clerk, Clerk) and isinstance(enrich, Enrich)
    assert fills_row(clerk) and fills_row(enrich) and fills_row(information)
    assert information.layout.flex == "1 1 240px"
    assert (information.layout.min_width, information.layout.max_width) == ("240px", "480px")
    assert information.child_css == [{"width": "100%"}, {"width": "100%"}]
    assert row.widgets == [landscape, cgm, clerk, enrich]
    # Widgets of fixed widths keep the stack as wide as the one shown.
    assert Stack([_landscape(), _yearbook()]).layout.flex == "0 0 auto"


def test_bring_forward_and_is_hidden():
    tissue, cells = _landscape(), _yearbook()
    spatial = Stack({"Tissue": tissue, "Cells": cells})
    assert is_hidden(cells) and not is_hidden(tissue)
    bring_forward(cells)
    assert spatial.shown == "Cells" and is_hidden(tissue)
    bring_forward(_yearbook())  # not in a stack: nothing happens
    assert spatial.shown == "Cells"
    # A widget its own layout hides is hidden too.
    alone = _landscape()
    alone.layout.display = "none"
    assert is_hidden(alone)


def test_a_stack_made_again_replaces_the_old_one():
    """Running a cell again makes a new stack of the same widgets: only it says what's
    hidden."""
    tissue, cells = _landscape(), _yearbook()
    old = Stack([tissue, cells])
    new = Stack([tissue, cells], selected=1)
    assert is_hidden(tissue) and not is_hidden(cells)
    bring_forward(tissue)
    assert new.shown == "Landscape" and old.shown == "Landscape"  # old was never switched
    old.selected = 1
    assert not is_hidden(tissue)


def test_clerk_skips_hidden_widgets_and_brings_changed_ones_forward():
    landscape = _landscape()
    clerk = Clerk()
    clerk._linked_widgets = {"landscape": landscape}
    spatial = Stack([landscape, _yearbook()], selected=1)
    views = clerk._refresh_views("q")
    assert views["hidden"] == ["landscape"]
    assert any("The Landscape is hidden" in note for note in views["notes"])
    assert not any("No Landscape" in note for note in views["notes"])
    # A view change from Clerk shows the widget it changed.
    bring_forward(landscape)
    assert spatial.shown == "Landscape"


def test_remember_shown_and_show_again():
    tissue, cells, other = _landscape(), _yearbook(), _yearbook()
    spatial = Stack([tissue, cells])
    unrelated = Stack([_landscape(), other], selected=1)
    remembered = remember_shown([cells, None])
    assert remembered == [(spatial, 0)]  # only stacks holding the widgets named
    bring_forward(cells)
    bring_forward(unrelated.views["Landscape"])
    show_again(remembered)
    assert spatial.shown == "Landscape" and unrelated.shown == "Landscape"


def test_rows_and_columns_hold_celldega_widgets_placed_by_their_layouts():
    landscape, cgm = _landscape(), _clustergram()
    landscape.layout = ipywidgets.Layout(width="600px", height="700px")
    row = Row([landscape, cgm], layout=ipywidgets.Layout(width="100%", overflow="auto hidden"))
    assert row.component == "Row" and row.children == [landscape, cgm]
    assert row.child_css == [{"width": "600px", "height": "700px"}, {}]
    assert row.own_css == {"width": "100%", "overflow": "auto hidden"}
    cgm.layout.width = "602px"
    assert row.child_css[1] == {"width": "602px"}
    row.layout.padding = "0 0 14px 0"
    assert row.own_css["padding"] == "0 0 14px 0"

    # The browser looks the widgets up by reference: no ipywidgets boxes or links.
    state = row.get_state()
    assert state["children"] == [f"IPY_MODEL_{w.model_id}" for w in (landscape, cgm)]

    column = Column([row, _yearbook()])
    assert column.component == "Column" and column.widgets[:2] == [landscape, cgm]
    # Widgets added later are placed by their layouts too.
    later = _yearbook()
    later.layout.height = "300px"
    column.children = [row, later]
    assert column.child_css[1] == {"height": "300px"}
    later.layout.height = "320px"
    assert column.child_css[1] == {"height": "320px"}

    with pytest.raises(TypeError, match="ipywidgets HBox or VBox"):
        Row([landscape, ipywidgets.Text()])


def test_spatial_clustergram_links_every_widget_of_a_stack(monkeypatch):
    links = []

    def capture(kind):
        def _link(source, target):
            links.append((kind, source, target))

        return _link

    monkeypatch.setattr(viz, "jslink", capture("jslink"))
    monkeypatch.setattr(viz, "jsdlink", capture("jsdlink"))
    landscape, cells, cgm = _landscape(), _yearbook(), _clustergram()
    spatial = Stack({"Tissue": landscape, "Cells": cells})
    row = viz.spatial_clustergram(spatial, cgm, height="650px", enrich=True, clerk=True)

    assert row.children[:2] == [spatial, cgm]
    # The Landscape follows clicks in the browser; the Yearbook of cells through its
    # query.
    assert ("jslink", (cgm, "click_info"), (landscape, "update_trigger")) in links
    assert not any(target[0] is cells for _, _, target in links)
    cgm.click_info = {"type": "col_label", "value": {"name": "A"}}
    assert cells.front_end_query.get("cluster") == {"attr": "leiden", "value": "A"}
    # Each takes the spatial place's size.
    assert (landscape.layout.width, cells.layout.height) == ("600px", "650px")
    assert spatial.child_css == [{"width": "600px", "height": "650px"}] * 2
    enrich = row.widgets[-1]
    assert ("jslink", (enrich, "focused_gene"), (landscape, "focused_gene")) in links
    # Clerk reads the Landscape and shows cells in the Yearbook.
    clerk = row.widgets[-2]
    assert clerk._linked_widgets["landscape"] is landscape
    assert clerk._linked_widgets["yearbook"] is cells


def test_spatial_clustergram_takes_a_stack_of_spatial_widgets_only():
    with pytest.raises(ValueError, match="spatial widgets"):
        viz.spatial_clustergram(Stack([Clerk(), Enrich()]), _clustergram())
