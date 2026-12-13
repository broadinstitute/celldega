"""Regions of nearby cells (celldega.nbhd.find_regions)."""

import anndata as ad
import numpy as np
import pandas as pd
import pytest

from celldega.nbhd import cell_spacing, find_regions


def _tissue() -> ad.AnnData:
    """Scattered cells, an aggregate of B cells, a line of E cells (a vessel) and
    two far-apart B cells."""
    rng = np.random.default_rng(0)
    xy = np.vstack(
        [
            rng.uniform(0, 1000, size=(400, 2)),
            rng.normal([200, 200], 8, size=(60, 2)),
            np.column_stack([np.linspace(500, 900, 80), 700 + rng.normal(0, 1, 80)]),
            [[50.0, 950.0], [950.0, 50.0]],
        ]
    )
    labels = ["T"] * 400 + ["B"] * 60 + ["E"] * 80 + ["B"] * 2
    adata = ad.AnnData(
        np.zeros((len(labels), 1), dtype=np.float32),
        obs=pd.DataFrame(
            {"cell_type": pd.Categorical(labels)},
            index=[f"cell{i}" for i in range(len(labels))],
        ),
    )
    adata.obsm["spatial"] = xy
    return adata


def test_cell_spacing_is_the_median_nearest_neighbor_distance() -> None:
    adata = ad.AnnData(np.zeros((4, 1), dtype=np.float32))
    adata.obsm["spatial"] = np.array([[0, 0], [1, 0], [10, 0], [12, 0]], dtype=float)
    assert cell_spacing(adata) == pytest.approx(1.5)


def test_find_regions_groups_nearby_cells() -> None:
    adata = _tissue()
    b_cells = adata.obs["cell_type"] == "B"
    regions = find_regions(adata, b_cells, min_cells=10, groupby="cell_type")
    # The aggregate; the two lone B cells are too few for a region.
    assert list(regions.index) == ["R1"]
    region = regions.loc["R1"]
    assert region["n_cells"] == 60
    assert region["cells"] == [f"cell{i}" for i in range(400, 460)]
    assert region["n_inside"] >= 60
    assert region["x"] == pytest.approx(200, abs=5)
    assert region["elongation"] < 1.6
    assert region["composition"]["B"] > 0.5
    assert region.geometry.contains(region.geometry.centroid)
    assert regions.attrs["n_given"] == 62 and regions.attrs["n_regions"] == 1
    assert regions.attrs["radius"] == pytest.approx(3 * cell_spacing(adata))


def test_a_vessel_is_elongated_and_ids_work_as_cells() -> None:
    adata = _tissue()
    ids = adata.obs_names[adata.obs["cell_type"] == "E"]
    regions = find_regions(adata, list(ids), radius=20)
    assert len(regions) == 1
    assert regions.iloc[0]["elongation"] > 10
    assert regions.iloc[0]["width"] == pytest.approx(400, abs=1)


def test_max_regions_and_no_matches() -> None:
    adata = _tissue()
    every = np.ones(adata.n_obs, dtype=bool)
    capped = find_regions(adata, every, radius=15, min_cells=2, max_regions=2)
    assert len(capped) == 2 and capped.attrs["n_regions"] >= 2
    assert capped["n_cells"].is_monotonic_decreasing
    none = find_regions(adata, np.zeros(adata.n_obs, dtype=bool))
    assert none.empty and none.attrs["n_given"] == 0


def test_find_regions_checks_its_input() -> None:
    adata = _tissue()
    with pytest.raises(ValueError, match="radius"):
        find_regions(adata, ["cell0"], radius=0)
    with pytest.raises(KeyError, match="not in the data"):
        find_regions(adata, ["nope"])
    with pytest.raises(ValueError, match="one value per cell"):
        find_regions(adata, np.ones(3, dtype=bool))


def test_find_regions_takes_cells_as_a_series() -> None:
    # A Series of cell ids, or a boolean one (nullable too: a missing value is
    # not chosen), gives the regions a list of the ids does.
    adata = _tissue()
    is_b = adata.obs["cell_type"] == "B"
    ids = adata.obs_names[is_b]
    expected = find_regions(adata, list(ids), radius=20)
    nullable = is_b.astype("boolean")
    nullable.iloc[0] = pd.NA
    for cells in (pd.Series(ids), is_b, nullable):
        regions = find_regions(adata, cells, radius=20)
        assert regions["cells"].tolist() == expected["cells"].tolist()
