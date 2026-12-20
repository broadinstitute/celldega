"""``tissue_border`` and ``tissue_context``: outlines from cells and from DegaFiles."""

import numpy as np
import pandas as pd
import pytest

import celldega as dega


def _grid(x0, y0, side, step=10):
    xs, ys = np.meshgrid(np.arange(x0, x0 + side, step), np.arange(y0, y0 + side, step))
    return np.column_stack([xs.ravel(), ys.ravel()]).astype(float)


def _write_degafiles(path, xy, clusters, scale=4.0):
    """Minimal DegaFiles: cells in image coordinates (microns x ``scale``)."""
    (path / "cell_clusters").mkdir(parents=True)
    names = [f"cell-{i}" for i in range(len(xy))]
    pd.DataFrame({"name": names, "geometry": list(xy * scale)}).to_parquet(
        path / "cell_metadata.parquet"
    )
    pd.DataFrame({"cluster": clusters}, index=names).to_parquet(
        path / "cell_clusters" / "cluster.parquet"
    )
    np.savetxt(
        path / "micron_to_image_transform.csv",
        np.array([[scale, 0, 0], [0, scale, 0], [0, 0, 1]]),
    )
    return names


def test_tissue_border_keeps_a_hole():
    xy = _grid(0, 0, 1000)
    hole = (xy[:, 0] > 300) & (xy[:, 0] < 700) & (xy[:, 1] > 300) & (xy[:, 1] < 700)
    border = dega.nbhd.tissue_border(xy[~hole], inv_alpha=75)
    assert len(border.geoms) == 1
    assert len(border.geoms[0].interiors) == 1
    assert 800_000 < border.area < 900_000


def test_tissue_border_of_too_few_cells_is_empty():
    assert dega.nbhd.tissue_border(np.zeros((2, 2))).is_empty


def _adata(xy, obs):
    import anndata as ad

    adata = ad.AnnData(np.zeros((len(xy), 1)), obs=obs)
    adata.obsm["spatial"] = xy
    return adata


def test_tissue_context_from_anndata():
    left, right = _grid(0, 0, 400), _grid(600, 0, 400)
    xy = np.vstack([left, right])
    obs = pd.DataFrame(
        {"leiden": ["A"] * len(left) + ["B"] * len(right)},
        index=[f"cell-{i}" for i in range(len(xy))],
    )
    tissue, cluster = dega.nbhd.tissue_context(_adata(xy, obs))
    assert tissue["dataset"].to_list() == [0]
    assert np.allclose(tissue.total_bounds, [0, 0, 990, 390], atol=1)
    assert sorted(cluster["cat"]) == ["A", "B"]
    # Neighborhoods are as fine as the tissue border by default.
    assert set(cluster["inv_alpha"]) == {75}

    # Without the column: the tissue border alone.
    tissue, cluster = dega.nbhd.tissue_context(_adata(xy, obs), cat="cell_type")
    assert len(tissue) == 1
    assert len(cluster) == 0


def test_neighborhoods_are_never_coarser_than_the_tissue_border():
    xy = _grid(0, 0, 400)
    obs = pd.DataFrame({"leiden": ["A"] * len(xy)}, index=[f"c{i}" for i in range(len(xy))])
    with pytest.raises(ValueError, match="coarser"):
        dega.nbhd.tissue_context(_adata(xy, obs), inv_alpha=75, cluster_inv_alpha=150)
    _, cluster = dega.nbhd.tissue_context(_adata(xy, obs), inv_alpha=75, cluster_inv_alpha=50)
    assert cluster["inv_alpha"].to_list() == [50]


def test_tissue_context_of_a_cohort_anndata():
    one, two = _grid(0, 0, 400), _grid(0, 0, 300)
    xy = np.vstack([one, two])
    obs = pd.DataFrame(
        {
            "leiden": ["T"] * len(xy),
            "dataset": pd.Categorical(
                ["P2"] * len(one) + ["P1"] * len(two), categories=["P2", "P1"]
            ),
        },
        index=[f"c{i}" for i in range(len(xy))],
    )
    adata = _adata(xy, obs)
    # One dataset per value of dataset_key, in the order given.
    tissue, cluster = dega.nbhd.tissue_context(adata, dataset_key="dataset", datasets=["P1", "P2"])
    assert tissue["dataset"].to_list() == [0, 1]
    assert tissue.geometry.iloc[0].bounds[2] < tissue.geometry.iloc[1].bounds[2]
    assert cluster[["dataset", "cat"]].to_numpy().tolist() == [[0, "T"], [1, "T"]]
    # Or a list of AnnData, one per dataset.
    tissue, _ = dega.nbhd.tissue_context([adata[adata.obs["dataset"] == "P1"], adata])
    assert tissue["dataset"].to_list() == [0, 1]


def test_tissue_context_needs_coordinates():
    import anndata as ad

    adata = ad.AnnData(np.zeros((3, 1)), obs=pd.DataFrame({"leiden": list("AAB")}))
    with pytest.raises(ValueError, match="base_url"):
        dega.nbhd.tissue_context(adata)
    with pytest.raises(ValueError, match="AnnData"):
        dega.nbhd.tissue_context()


def test_tissue_context_from_degafiles(tmp_path):
    left, right = _grid(0, 0, 400), _grid(600, 0, 400)
    xy = np.vstack([left, right])
    clusters = ["A"] * len(left) + ["B"] * len(right)
    names = _write_degafiles(tmp_path / "one", xy, clusters)

    # DegaFiles alone: their coordinates and their own clusters.
    tissue, cluster = dega.nbhd.tissue_context(base_url=str(tmp_path / "one"))
    # In microns, whatever the image's scale.
    assert tissue["dataset"].to_list() == [0]
    assert np.allclose(tissue.total_bounds, [0, 0, 990, 390], atol=1)
    assert sorted(cluster["cat"]) == ["A", "B"]
    bounds = cluster.set_index("cat").bounds
    assert bounds.loc["A", "maxx"] < 500 < bounds.loc["B", "minx"]
    # Given in the AnnData's place, DegaFiles are read the same.
    assert len(dega.nbhd.tissue_context(str(tmp_path / "one"))[1]) == 2

    # An AnnData without coordinates: its clusters, the DegaFiles' coordinates.
    import anndata as ad

    obs = pd.DataFrame({"leiden": ["top"] * (len(names) - 3) + ["few"] * 3}, index=names)
    adata = ad.AnnData(np.zeros((len(names), 1)), obs=obs)
    _, cluster = dega.nbhd.tissue_context(adata, base_url=str(tmp_path / "one"))
    # Small clusters get no neighborhood.
    assert cluster["cat"].to_list() == ["top"]


def test_tissue_context_of_several_datasets(tmp_path):
    import anndata as ad

    for name, x0 in (("P1", 0), ("P2", 5000)):
        xy = _grid(x0, 0, 400)
        _write_degafiles(tmp_path / name, xy, ["A"] * len(xy))
    cells = [f"{name}_cell-{i}" for name in ("P1", "P2") for i in range(1600)]
    obs = pd.DataFrame({"leiden": ["T"] * 1600 + ["B"] * 1600}, index=cells)
    adata = ad.AnnData(np.zeros((len(cells), 1)), obs=obs)

    tissue, cluster = dega.nbhd.tissue_context(
        adata,
        base_url=[str(tmp_path / "P1"), str(tmp_path / "P2")],
        datasets=["P1", "P2"],
    )
    assert tissue["dataset"].to_list() == [0, 1]
    # Each neighborhood stays in its own dataset's space.
    assert cluster[["dataset", "cat"]].to_numpy().tolist() == [[0, "T"], [1, "B"]]
    assert cluster.geometry.iloc[1].bounds[0] >= 5000 - 1
