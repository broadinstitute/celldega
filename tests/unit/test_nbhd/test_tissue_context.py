"""``tissue_border`` and ``tissue_context``: outlines from cells and from DegaFiles."""

import numpy as np
import pandas as pd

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


def test_tissue_context_from_degafiles(tmp_path):
    left, right = _grid(0, 0, 400), _grid(600, 0, 400)
    xy = np.vstack([left, right])
    clusters = ["A"] * len(left) + ["B"] * len(right)
    names = _write_degafiles(tmp_path / "one", xy, clusters)

    tissue, cluster = dega.nbhd.tissue_context(str(tmp_path / "one"))
    # In microns, whatever the image's scale.
    assert tissue["dataset"].to_list() == [0]
    assert np.allclose(tissue.total_bounds, [0, 0, 990, 390], atol=1)
    assert sorted(cluster["cat"]) == ["A", "B"]
    bounds = cluster.set_index("cat").bounds
    assert bounds.loc["A", "maxx"] < 500 < bounds.loc["B", "minx"]

    # Clusters of our own, by cell name; small clusters get no neighborhood.
    own = pd.Series(["top"] * (len(names) - 3) + ["few"] * 3, index=names)
    _, cluster = dega.nbhd.tissue_context(str(tmp_path / "one"), clusters=own)
    assert cluster["cat"].to_list() == ["top"]


def test_tissue_context_of_several_datasets(tmp_path):
    for name, x0 in (("P1", 0), ("P2", 5000)):
        xy = _grid(x0, 0, 400)
        _write_degafiles(tmp_path / name, xy, ["A"] * len(xy))
    cells = [f"{name}_cell-{i}" for name in ("P1", "P2") for i in range(1600)]
    shared = pd.Series(["T"] * 1600 + ["B"] * 1600, index=cells)

    tissue, cluster = dega.nbhd.tissue_context(
        [str(tmp_path / "P1"), str(tmp_path / "P2")], clusters=shared, names=["P1", "P2"]
    )
    assert tissue["dataset"].to_list() == [0, 1]
    # Each neighborhood stays in its own dataset's space.
    assert cluster[["dataset", "cat"]].to_numpy().tolist() == [[0, "T"], [1, "B"]]
    assert cluster.geometry.iloc[1].bounds[0] >= 5000 - 1
