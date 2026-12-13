"""Captions: Markdown under a figure whose links change it (``dega.viz.caption``)."""

import pytest


def test_caption_is_a_clerk_in_caption_mode_with_views():
    from celldega.viz import Clerk, caption

    widget = caption(
        "Cluster 4 sits with cluster 7 [in every glomerulus](view:glom).",
        {
            "glom": {
                "caption": "Glomeruli",
                "landscape": {"zoom_to": {"clusters": ["7"]}, "clusters": ["4", "7"]},
                "clustergram": {"matrix": "Neighborhood enrichment"},
            }
        },
    )
    assert isinstance(widget, Clerk)
    assert widget.mode == "caption"
    assert widget.caption.startswith("Cluster 4")
    view = widget.caption_views["glom"]
    assert view["clustergram"] == {"matrix": "Neighborhood enrichment"}
    assert view["landscape"]["clusters"] == ["4", "7"]


def test_caption_views_take_snapshots_and_reject_unknown_settings():
    from celldega.viz.caption import caption_view

    saved = {"kind": "landscape", "state": {"view": {}}, "description": "Glomerulus"}
    assert caption_view(saved) == {"caption": "Glomerulus", "snapshot": {"landscape": saved}}
    assert caption_view({"snapshot": {"clustergram": saved}})["snapshot"] == {"clustergram": saved}
    with pytest.raises(ValueError, match="unknown caption view"):
        caption_view({"table": {}})
    with pytest.raises(ValueError, match="unknown landscape"):
        caption_view({"landscape": {"explode": True}})
    with pytest.raises(TypeError):
        caption_view("view:1")


def test_caption_links_the_genes_it_names(monkeypatch):
    from celldega.viz import Clerk

    monkeypatch.setattr(Clerk, "_known_genes", lambda self: ["PODXL", "NPHS2", "EMCN"])
    widget = Clerk(mode="caption", caption="PODXL and NPHS2 but not EMCN")
    assert widget.caption_genes == ["PODXL", "NPHS2", "EMCN"]
    widget.caption = "Only NPHS2 here."
    assert widget.caption_genes == ["NPHS2"]
    with pytest.raises(Exception, match="mode"):
        Clerk(mode="journal-ish")


def test_a_caption_replaces_no_clerk_and_no_other_caption():
    # A new Clerk replaces the last one, closing it; a figure's sidecar Clerk and
    # the captions of several figures all stay.
    from celldega.viz import Clerk, caption

    sidecar = Clerk()
    first = caption("The first figure.")
    second = caption("The second figure.")
    assert sidecar.comm is not None
    assert first.comm is not None
    assert second.comm is not None
    replacement = Clerk()
    assert sidecar.comm is None
    assert first.comm is not None
    replacement.close()


def test_a_caption_links_genes_before_its_clustergram_draws():
    # A Clustergram's row_names come from the browser once it draws; a caption
    # made before then (e.g. in the same cell) takes the names from its matrix.
    import numpy as np
    import pandas as pd

    from celldega.clust import Matrix
    from celldega.viz import Clustergram, caption

    data = pd.DataFrame(
        np.arange(6.0).reshape(3, 2), index=["INS", "GCG", "SST"], columns=["1", "2"]
    )
    cgm = Clustergram(matrix=Matrix(data))
    assert cgm.row_names == []
    widget = caption("Islet cells express INS and GCG, in cluster 2.", clustergram=cgm)
    assert widget.caption_genes == ["INS", "GCG"]
    assert widget.cluster_names == ["1", "2"]
