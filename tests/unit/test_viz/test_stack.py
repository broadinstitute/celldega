"""Stacks: several widgets in one place, one shown at a time (``dega.viz.stack``)."""

import ipywidgets
import pytest


def _view():
    """A small widget with a ``view_request`` trait, like Celldega's viewers."""
    import traitlets

    widget = ipywidgets.Text()
    widget.add_traits(view_request=traitlets.Dict({}).tag(sync=True))
    return widget


def test_stack_shows_one_widget_and_links_the_rest_in_the_browser():
    from celldega.viz import stack

    tissue, cells = _view(), _view()
    spatial = stack({"Tissue": tissue, "Cells": cells}, selected="Cells")

    assert spatial.shown == "Cells"
    assert spatial.switch.labels == ["Tissue", "Cells"]
    assert spatial.children == (spatial.switch, tissue, cells)
    assert (tissue.layout.display, cells.layout.display) == ("none", "")
    # Kernel-free links: the switch drives each layout, and follows view requests.
    from ipywidgets.widgets.widget_link import DirectionalLink, Link

    links = spatial._links
    assert sum(type(link) is Link for link in links) == 2
    assert sum(type(link) is DirectionalLink for link in links) == 2
    assert spatial.switch.has_trait("request_0") and spatial.switch.has_trait("request_1")

    # Never narrower than the widget shown: a row too wide for the notebook scrolls.
    assert spatial.layout.flex == "0 0 auto"

    spatial.show("Tissue")
    assert spatial.switch.selected == 0
    assert (spatial.switch.display_0, spatial.switch.display_1) == ("", "none")
    spatial.show(cells)
    assert spatial.shown == "Cells"
    with pytest.raises(KeyError):
        spatial.show("Clusters")


def test_stack_needs_two_widgets_and_labels_lists_by_type():
    from celldega.viz import stack

    with pytest.raises(ValueError, match="two"):
        stack({"Only": ipywidgets.Text()})
    listed = stack([ipywidgets.Text(), ipywidgets.Text()])
    assert listed.switch.labels == ["Text", "Text'"]
    # A widget without view_request only gets a display link.
    assert not listed.switch.has_trait("request_0")


def test_a_stack_of_sidecars_fills_the_room_the_row_leaves():
    """A sidecar Clerk and the Enrich beside it fill the room a row leaves; stacked,
    the stack does, and they fill the stack."""
    import numpy as np
    import pandas as pd

    from celldega import viz
    from celldega.clust import Matrix
    from celldega.viz import Clustergram, Enrich, Landscape, stack
    from celldega.viz.stack import fills_row

    with pytest.warns(UserWarning):
        landscape = Landscape(base_url="https://example.org/sample")
    mat = Matrix(pd.DataFrame(np.eye(2), index=["G1", "G2"], columns=["A", "B"]))
    mat.cluster()
    cgm = Clustergram(matrix=mat)
    row = viz.spatial_clustergram(landscape, cgm, enrich=True, clerk=True)
    *_, enrich, clerk = row.children
    assert isinstance(enrich, Enrich) and fills_row(enrich) and fills_row(clerk)
    assert not fills_row(landscape) and not fills_row(cgm)

    information = stack([clerk, enrich])
    assert information.layout.flex == "1 1 240px"
    assert (information.layout.min_width, information.layout.max_width) == ("240px", "480px")
    for widget in (clerk, enrich):
        assert (widget.layout.min_width, widget.layout.max_width, widget.layout.width) == (
            None,
            None,
            None,
        )

    # Widgets of fixed widths keep the stack as wide as the one shown.
    spatial = stack([landscape, ipywidgets.Text()])
    assert spatial.layout.flex == "0 0 auto"


def test_bring_forward_and_is_hidden():
    from celldega.viz import stack
    from celldega.viz.stack import bring_forward, is_hidden

    tissue, cells = _view(), _view()
    spatial = stack({"Tissue": tissue, "Cells": cells})
    assert is_hidden(cells) and not is_hidden(tissue)
    bring_forward(cells)
    assert spatial.shown == "Cells"
    bring_forward(_view())  # not in a stack: nothing happens
    assert spatial.shown == "Cells"


def test_clerk_skips_hidden_widgets_and_brings_changed_ones_forward(monkeypatch):
    from celldega.viz import Clerk, Landscape, stack

    landscape = Landscape.__new__(Landscape)  # no data needed: only its layout is read
    ipywidgets.DOMWidget.__init__(landscape)
    clerk = Clerk()
    clerk._linked_widgets = {"landscape": landscape}
    landscape.layout.display = "none"
    views = clerk._refresh_views("q")
    assert views["hidden"] == ["landscape"]
    assert any("The Landscape is hidden" in note for note in views["notes"])
    assert not any("No Landscape" in note for note in views["notes"])

    # A view change from Clerk shows the widget it changed.
    tissue, cells = _view(), _view()
    spatial = stack({"Tissue": tissue, "Cells": cells})
    from celldega.viz.stack import bring_forward

    bring_forward(cells)
    assert spatial.shown == "Cells"


def test_remember_shown_and_show_again():
    from celldega.viz import stack
    from celldega.viz.stack import bring_forward, remember_shown, show_again

    tissue, cells, other = _view(), _view(), _view()
    spatial = stack([tissue, cells])
    unrelated = stack([_view(), other], selected=1)
    remembered = remember_shown([cells, None])
    assert remembered == [(spatial, 0)]  # only stacks holding the widgets named
    bring_forward(cells)
    bring_forward(unrelated.views["Text"])
    show_again(remembered)
    assert spatial.shown == "Text" and unrelated.shown == "Text"
