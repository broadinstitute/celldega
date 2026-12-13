"""Widgets open with what their front end reads as it first draws.

A front end may draw a widget before the updates sent after it opened arrive
(JupyterLab with jupyter-server-documents sends a cell's outputs apart from its
widget messages), so these traits must be in the state the widget opens with.
"""

import json

import ipywidgets
import numpy as np
import pandas as pd
import pytest


try:
    import anndata as ad
    import geopandas as gpd
    from shapely.geometry import Polygon

    from celldega.clust import Matrix
    from celldega.viz import Clustergram, Landscape, Yearbook
except Exception as e:  # pragma: no cover - if deps missing skip
    pytest.skip(f"celldega modules unavailable: {e}", allow_module_level=True)


@pytest.fixture
def opened(monkeypatch):
    """The state each widget class last opened with, by class name."""
    states = {}
    original = ipywidgets.Widget.open

    def open_and_record(self):
        if self.comm is None:
            states[type(self).__name__] = self.get_state()
        original(self)

    monkeypatch.setattr(ipywidgets.Widget, "open", open_and_record)
    return states


def _adata():
    adata = ad.AnnData(np.zeros((4, 2)))
    adata.obs_names = ["c1", "c2", "c3", "c4"]
    adata.obs["dispute"] = pd.Categorical(
        ["0/2", "1/2", "2/2", "1/2"], categories=["0/2", "1/2", "2/2"], ordered=True
    )
    adata.uns["dispute_colors"] = ["#440154", "#21918c", "#fde725"]
    adata.obs["domain"] = pd.Categorical(["a", "b", "a", "b"])
    adata.uns["domain_colors"] = ["#ff0000", "#0000ff"]
    return adata


def test_landscape_opens_with_what_it_colors_by(opened) -> None:
    """Drawn before a later cluster_attr arrived, the legend showed category codes."""
    Landscape(
        adata=_adata(), transform=np.eye(3), cluster_attr="dispute", cell_attr=["dispute", "domain"]
    )
    state = opened["Landscape"]
    assert state["cluster_attr"] == "dispute"
    assert state["cell_attr"] == ["dispute", "domain"]
    assert state["cell_attr_colors"] == {"domain": {"a": "#ff0000", "b": "#0000ff"}}


def test_landscape_opens_with_its_neighborhoods(opened) -> None:
    square = Polygon([(0, 0), (1, 0), (1, 1), (0, 1)])
    Landscape(nbhd=gpd.GeoDataFrame({"name": ["a"]}, geometry=[square]), transform=np.eye(3))
    features = opened["Landscape"]["nbhd_geojson"]["features"]
    assert [feature["properties"]["name"] for feature in features] == ["a"]

    Landscape(nbhd_edit=True)
    state = opened["Landscape"]
    assert state["nbhd_edit"] is True
    assert state["nbhd_geojson"] == {"type": "FeatureCollection", "features": []}


def test_yearbook_opens_with_what_it_colors_by(opened) -> None:
    Yearbook(
        base_url="https://example.com/data",
        adata=_adata(),
        cluster_attr="dispute",
        cell_attr=["dispute", "domain"],
    )
    state = opened["Yearbook"]
    assert state["cluster_attr"] == "dispute"
    assert state["cell_attr"] == ["dispute", "domain"]
    assert state["cell_attr_colors"] == {"domain": {"a": "#ff0000", "b": "#0000ff"}}


def test_clustergram_opens_with_its_manual_categories(opened) -> None:
    mat = Matrix(pd.DataFrame(np.ones((2, 3)), index=["a", "b"], columns=["4", "7", "9"]))
    mat.cluster()
    Clustergram(matrix=mat, manual_row_cat=True, manual_col_cat="cell_type")
    config = json.loads(opened["Clustergram"]["manual_cat_config"])
    assert config["row"]["attribute"] == "manual_cat"
    assert config["col"]["attribute"] == "cell_type"
