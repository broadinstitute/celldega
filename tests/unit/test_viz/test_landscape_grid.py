"""``Landscape(grid=...)``: a grid of tiles under one camera, a tile per
``cell_attr`` column (one dataset: an analysis comparison) or per dataset (a
dataset comparison)."""

import warnings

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
RESOLUTIONS = ["L1", "L2", "L3", "L4"]


def _adata() -> ad.AnnData:
    """Four cells clustered at four resolutions, each with its own palette."""
    obs = pd.DataFrame(
        {
            level: pd.Categorical([f"{level}-{i % (n + 1)}" for i in range(4)])
            for n, level in enumerate(RESOLUTIONS)
        },
        index=[f"cell{i}" for i in range(4)],
    )
    uns = {
        f"{level}_colors": ["#1f77b4", "#ff7f0e", "#2ca02c", "#d62728"][
            : len(obs[level].cat.categories)
        ]
        for level in RESOLUTIONS
    }
    return ad.AnnData(obs=obs, uns=uns)


def _landscape(**kwargs) -> Landscape:
    kwargs.setdefault("base_url", URL)
    return Landscape(technology="Xenium", transform=np.eye(3), **kwargs)


def test_tiles_each_cell_attr_column_of_one_dataset() -> None:
    landscape = _landscape(adata=_adata(), cell_attr=RESOLUTIONS, cluster_attr="L1", grid=True)

    assert landscape.grid_cell_attr == RESOLUTIONS
    assert landscape.grid_shape == [2, 2]
    # Each tiled column keeps its palette for the front end.
    assert set(landscape.cell_attr_colors) == {"L2", "L3", "L4"}


@pytest.mark.parametrize(
    ("grid", "shape"),
    [
        ((1, 4), [1, 4]),
        ((4, 1), [4, 1]),
        ((None, 3), [2, 3]),
        ((3, None), [3, 2]),
        ([2, 2], [2, 2]),
    ],
)
def test_grid_sets_its_shape(grid, shape) -> None:
    landscape = _landscape(adata=_adata(), cell_attr=RESOLUTIONS, cluster_attr="L1", grid=grid)

    assert landscape.grid_shape == shape


def test_tiles_cell_attr_as_given_without_the_added_columns() -> None:
    # cluster_attr is added to cell_attr (for the CELL menu), not to the tiles.
    landscape = _landscape(adata=_adata(), cell_attr=["L3", "L2"], cluster_attr="L1", grid=True)

    assert landscape.grid_cell_attr == ["L3", "L2"]
    assert landscape.grid_shape == [1, 2]
    assert "L1" in landscape.cell_attr


def test_tiles_only_the_columns_found() -> None:
    with pytest.warns(UserWarning, match=r"\['L9'\] not found"):
        landscape = _landscape(
            adata=_adata(), cell_attr=["L1", "L9", "L2"], cluster_attr="L1", grid=True
        )

    assert landscape.grid_cell_attr == ["L1", "L2"]


def test_tiles_each_dataset_of_several() -> None:
    landscape = _landscape(base_url=URLS, dataset_names=["A", "B", "C"], grid=(1, None))

    assert landscape.grid_cell_attr == []
    assert landscape.grid_shape == [1, 3]


def test_no_grid_by_default() -> None:
    landscape = _landscape(adata=_adata(), cell_attr=RESOLUTIONS, cluster_attr="L1")

    assert landscape.grid_shape == []
    assert landscape.grid_cell_attr == []


@pytest.mark.parametrize("grid", [3, "2x2", (0, 2), (2, -1), (2, 2, 1), (True, 2), (1.5, 2)])
def test_rejects_anything_but_true_or_a_shape(grid) -> None:
    with pytest.raises(ValueError, match=r"\(rows, cols\)"):
        _landscape(adata=_adata(), cell_attr=RESOLUTIONS, cluster_attr="L1", grid=grid)


def test_rejects_a_grid_too_small_for_the_tiles() -> None:
    with pytest.raises(ValueError, match="room for 2 tiles, but there are 4 cell_attr columns"):
        _landscape(adata=_adata(), cell_attr=RESOLUTIONS, cluster_attr="L1", grid=(1, 2))

    with pytest.raises(ValueError, match="room for 2 tiles, but there are 3 datasets"):
        _landscape(base_url=URLS, grid=(2, 1))


def test_rejects_columns_that_are_all_missing() -> None:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        with pytest.raises(ValueError, match="none of"):
            _landscape(adata=_adata(), cell_attr=["L9"], cluster_attr="L1", grid=True)


def test_rejects_point_clouds() -> None:
    with pytest.raises(ValueError, match="point-cloud"):
        Landscape(
            technology="point-cloud",
            base_url=URL,
            transform=np.eye(3),
            adata=_adata(),
            cell_attr=RESOLUTIONS,
            cluster_attr="L1",
            grid=True,
        )
