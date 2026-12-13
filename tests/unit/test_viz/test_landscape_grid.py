"""``Landscape(grid=...)``: several datasets side by side under one camera (a
group landscape). Several attributes of one dataset are a Yearbook's portraits
(``test_yearbook_entities.py``)."""

import numpy as np
import pandas as pd
import pytest


try:
    import anndata as ad

    from celldega.viz import Landscape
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
