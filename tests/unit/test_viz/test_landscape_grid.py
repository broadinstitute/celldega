"""``Landscape(grid=...)``: several datasets side by side under one camera (a
group landscape). Several attributes of one dataset are a Yearbook's portraits
(``test_yearbook_entities.py``)."""

import numpy as np
import pandas as pd
import pytest


try:
    import anndata as ad

    from celldega.viz import Landscape, from_png, load_snapshot
    from celldega.viz.screenshots import save_from_browser
    from tests.unit.test_viz.test_screenshot import _png
except Exception as e:  # pragma: no cover - if deps missing skip
    pytest.skip(f"celldega modules unavailable: {e}", allow_module_level=True)


URL = "https://example.invalid/ds"
URLS = ["https://example.invalid/dsA", "https://example.invalid/dsB", "https://example.invalid/dsC"]


def _adata() -> ad.AnnData:
    """Four cells in two clusters."""
    obs = pd.DataFrame(
        {"L1": pd.Categorical(["a", "a", "b", "b"])}, index=[f"cell{i}" for i in range(4)]
    )
    return ad.AnnData(obs=obs)


def _landscape(**kwargs) -> Landscape:
    kwargs.setdefault("base_url", URLS)
    return Landscape(technology="Xenium", transform=np.eye(3), **kwargs)


def test_lays_out_each_dataset_of_several() -> None:
    landscape = _landscape(dataset_names=["A", "B", "C"], grid=(1, None))

    assert landscape.grid_shape == [1, 3]
    assert [entry["short_label"] for entry in landscape.base_urls] == ["A", "B", "C"]


@pytest.mark.parametrize(
    ("grid", "shape"),
    [
        (True, [2, 2]),
        ((1, 3), [1, 3]),
        ((3, 1), [3, 1]),
        ((None, 2), [2, 2]),
        ((2, None), [2, 2]),
        ([1, 4], [1, 4]),
    ],
)
def test_grid_sets_its_shape(grid, shape) -> None:
    assert _landscape(grid=grid).grid_shape == shape


def test_datasets_by_name_in_one_folder() -> None:
    landscape = _landscape(
        base_url="https://example.invalid/cohort/", datasets=["P1", "P2"], grid=True
    )

    assert [entry["url"] for entry in landscape.base_urls] == [
        "https://example.invalid/cohort/P1",
        "https://example.invalid/cohort/P2",
    ]
    assert [entry["label"] for entry in landscape.base_urls] == ["P1", "P2"]
    assert [entry["short_label"] for entry in landscape.base_urls] == ["P1", "P2"]
    assert landscape.base_url == "https://example.invalid/cohort/P1"
    assert landscape.grid_shape == [1, 2]


def test_datasets_fill_in_a_url_template() -> None:
    landscape = _landscape(
        base_url="https://example.invalid/cohort/{dataset}/degafiles", datasets=["P1", "P2"]
    )

    assert [entry["url"] for entry in landscape.base_urls] == [
        "https://example.invalid/cohort/P1/degafiles",
        "https://example.invalid/cohort/P2/degafiles",
    ]


@pytest.mark.parametrize(
    ("base_url", "datasets", "message"),
    [(URLS, ["P1"], "one folder"), ("https://example.invalid/cohort", [], "empty")],
)
def test_datasets_need_one_folder_and_a_name(base_url, datasets, message) -> None:
    with pytest.raises(ValueError, match=message):
        _landscape(base_url=base_url, datasets=datasets)


def test_no_grid_by_default() -> None:
    assert _landscape().grid_shape == []


def test_one_dataset_points_to_the_yearbook() -> None:
    with pytest.raises(ValueError, match=r"Yearbook\(base_url=\.\.\., adata=adata, color="):
        _landscape(base_url=URL, adata=_adata(), cell_attr=["L1"], grid=True)


@pytest.mark.parametrize("grid", [3, "2x2", (0, 2), (2, -1), (2, 2, 1), (True, 2), (1.5, 2)])
def test_rejects_anything_but_true_or_a_shape(grid) -> None:
    with pytest.raises(ValueError, match=r"\(rows, cols\)"):
        _landscape(grid=grid)


def test_rejects_a_grid_too_small_for_the_datasets() -> None:
    with pytest.raises(ValueError, match=r"room for 2, but there are 3 datasets"):
        _landscape(grid=(2, 1))


def test_rejects_point_clouds() -> None:
    with pytest.raises(ValueError, match="point-cloud"):
        Landscape(technology="point-cloud", base_url=URLS, transform=np.eye(3), grid=True)


def _snap(landscape: Landscape, folder, *, dataset: int, grid=None):
    """Save ``landscape``'s Snapshot as its SNAP button does, with the dataset at
    position ``dataset`` in focus; returns the PNG's path. The browser records
    the grid drawn (js/viz/snapshot.js, ``landscape_source``) and, in the replay
    settings, the dataset shown."""
    landscape.snapshot_dir = folder
    options = {"base_url": landscape.base_urls[dataset]["url"], "technology": "Xenium"}
    if grid:
        options["grid"] = grid
    view = {
        "schema": "celldega.view",
        "version": 2,
        "kind": "landscape",
        "identity": {"revision": "", "cells": {"count": 4, "hash": "0" * 14}},
        "viewport": {"width": 900, "height": 600},
        "source": {"widget": "Landscape", "options": options, "requires_data": False},
        "state": {
            "dataset": dataset,
            "space": "spatial",
            "view": {"target": [10.0, 20.0, 0], "zoom": -2.0},
        },
        "observed_state": {"kind": "landscape"},
        "image": {"png": _png(30, 20), "view_state": {"zoom": -2}},
    }
    return save_from_browser(landscape, {"snapshot": view, "title": "Cohort"})


def test_a_snapshot_reopens_with_its_datasets_side_by_side(tmp_path) -> None:
    landscape = _landscape(dataset_names=["A", "B", "C"], grid=(1, 3))
    path = _snap(landscape, tmp_path, dataset=1, grid=[1, 3])

    recorded = load_snapshot(path)["widgets"][0]["source"]
    assert recorded["options"]["grid"] == [1, 3]

    reopened = from_png(path, transform=np.eye(3))
    try:
        assert isinstance(reopened, Landscape)
        assert reopened.grid_shape == [1, 3]
        assert [entry["url"] for entry in reopened.base_urls] == URLS
        assert [entry["short_label"] for entry in reopened.base_urls] == ["A", "B", "C"]
        # Its browser brings the dataset that was in focus forward before it
        # compares the saved view's data with what is loaded.
        queued = reopened._initial_snapshot
        assert queued["event"] == "restore_snapshot"
        assert queued["snapshot"]["state"]["dataset"] == 1
    finally:
        landscape.close()
        reopened.close()


def test_the_grid_python_made_is_recorded_without_the_browsers(tmp_path) -> None:
    """A PNG whose browser source has no grid (saved before it recorded one)."""
    landscape = _landscape(grid=True)
    path = _snap(landscape, tmp_path, dataset=0)

    reopened = from_png(path, transform=np.eye(3))
    try:
        assert reopened.grid_shape == [2, 2]
    finally:
        landscape.close()
        reopened.close()


def test_datasets_shown_one_at_a_time_reopen_that_way(tmp_path) -> None:
    landscape = _landscape()
    path = _snap(landscape, tmp_path, dataset=2)

    assert "grid" not in load_snapshot(path)["widgets"][0]["source"]["options"]
    reopened = from_png(path, transform=np.eye(3))
    try:
        assert reopened.grid_shape == []
        assert len(reopened.base_urls) == 3
        # A grid can still be asked for when reopening.
        again = from_png(path, transform=np.eye(3), grid=(3, 1))
        assert again.grid_shape == [3, 1]
        again.close()
    finally:
        landscape.close()
        reopened.close()
