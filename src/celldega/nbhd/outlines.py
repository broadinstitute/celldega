"""Outlines that give a view its context: the tissue's and each cluster's.

``tissue_context`` makes both from a dataset's DegaFiles, as alpha shapes in
microns. A ``Landscape`` draws them when its view is filtered (one cluster's
cells, or a gene's expression): pass them as ``tissue_border`` and
``cluster_nbhd``. The mini map shows the tissue's outline, holes included.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import MultiPolygon

from .alpha_shapes import alpha_shape


def _thin(points: np.ndarray, spacing: float) -> np.ndarray:
    """One point per ``spacing`` x ``spacing`` bin: far fewer points, the same shape."""
    if spacing <= 0 or len(points) == 0:
        return points
    bins = np.floor(points / spacing).astype(np.int64)
    _, keep = np.unique(bins, axis=0, return_index=True)
    return points[np.sort(keep)]


def tissue_border(points: Any, inv_alpha: float = 75, thin: float | None = None) -> MultiPolygon:
    """The outline of a set of cells: their alpha shape, holes included.

    Args:
        points: Cell coordinates, ``(n, 2)``, in microns.
        inv_alpha: The alpha shape's coarseness, in microns: gaps and holes
            narrower than about this are closed. Default: 75.
        thin: Keep one cell per bin of this size before computing the shape,
            which is much faster on a whole tissue and changes the shape
            little. Default: a fifth of ``inv_alpha``; 0 keeps every cell.

    Returns:
        MultiPolygon: The outline (empty when none could be computed). Pass it
        to ``Landscape(tissue_border=...)``, which draws it over the cells of a
        filtered view and in the mini map.

    Example::

        outline = dega.nbhd.tissue_border(adata.obsm["spatial"])
        dega.viz.Landscape(base_url=url, adata=adata, tissue_border=outline)
    """
    xy = np.asarray(points, dtype=float)[:, :2]
    xy = xy[np.isfinite(xy).all(axis=1)]
    xy = _thin(xy, inv_alpha / 5 if thin is None else thin)
    if len(xy) < 4:
        return MultiPolygon()
    return alpha_shape(xy, inv_alpha)


def _read_cells(source: str) -> pd.DataFrame:
    """A dataset's cells from its DegaFiles: ``x`` and ``y`` in microns, by name."""
    from celldega.viz._transforms import read_transform

    base = str(source).rstrip("/")
    cells = pd.read_parquet(f"{base}/cell_metadata.parquet")
    xy = np.vstack(cells["geometry"].to_numpy())[:, :2].astype(float)
    # The DegaFiles keep image coordinates: back to microns.
    transform = np.asarray(read_transform(base), dtype=float)
    microns = np.linalg.solve(transform, np.column_stack([xy, np.ones(len(xy))]).T).T[:, :2]
    return pd.DataFrame(microns, columns=["x", "y"], index=cells["name"].astype(str).to_numpy())


def _read_clusters(source: str) -> pd.Series | None:
    """A dataset's default clusters from its DegaFiles, by cell name, or None."""
    try:
        clusters = pd.read_parquet(f"{str(source).rstrip('/')}/cell_clusters/cluster.parquet")
    except Exception:  # no clusters in these DegaFiles
        return None
    if "cluster" not in clusters:
        return None
    labels = clusters["cluster"]
    labels.index = labels.index.astype(str)
    return labels


def tissue_context(
    source: str | Sequence[str],
    *,
    clusters: pd.Series | None = None,
    names: Sequence[str] | None = None,
    inv_alpha: float = 75,
    cluster_inv_alpha: float = 100,
    min_cells: int = 25,
) -> tuple[gpd.GeoDataFrame, gpd.GeoDataFrame]:
    """The tissue's outline and each cluster's, from DegaFiles.

    Alpha shapes in microns, computed from the cell centroids in
    ``cell_metadata.parquet``. A Landscape draws them as context when its view
    is filtered: the tissue border, and the outline of the selected cluster in
    its color, so that a gene's expression within a cluster is seen against
    where the cluster and the tissue are.

    Args:
        source: A dataset's DegaFiles (a folder or URL), or a list of them: the
            datasets of a group landscape, in the order of its ``base_url``.
        clusters: Each cell's cluster, indexed by cell name, such as
            ``adata.obs["leiden"]``. Default: the DegaFiles' own clusters
            (``cell_clusters/cluster.parquet``).
        names: With several datasets whose cells are named ``<dataset>_<cell>``
            in ``clusters`` (a Landscape's ``cell_name_prefix=True``): the
            datasets' names, in order.
        inv_alpha: The tissue outline's coarseness, in microns
            (see ``tissue_border``). Default: 75.
        cluster_inv_alpha: The cluster outlines' coarseness, in microns.
            Default: 100.
        min_cells: Clusters with fewer cells in a dataset get no outline.
            Default: 25.

    Returns:
        tuple of GeoDataFrame: ``(tissue, cluster)``. ``tissue`` has one row per
        dataset (``dataset``, ``geometry``); ``cluster`` one row per cluster of
        each dataset (``dataset``, ``cat``, ``inv_alpha``, ``geometry``), empty
        without clusters. ``dataset`` is the dataset's position in ``source``.
        Pass them to ``Landscape(tissue_border=tissue, cluster_nbhd=cluster)``.

    Example::

        tissue, cluster = dega.nbhd.tissue_context(base_url)
        dega.viz.Landscape(base_url=base_url, tissue_border=tissue, cluster_nbhd=cluster)
    """
    sources = [source] if isinstance(source, str) else [str(item) for item in source]
    tissue_rows: list[dict] = []
    cluster_rows: list[dict] = []
    for index, base in enumerate(sources):
        cells = _read_cells(base)
        xy = cells[["x", "y"]].to_numpy()
        tissue_rows.append({"dataset": index, "geometry": tissue_border(xy, inv_alpha)})

        labels = clusters if clusters is not None else _read_clusters(base)
        if labels is None:
            continue
        labels = pd.Series(labels)
        labels.index = labels.index.astype(str)
        if names is not None:
            # The cluster of "<dataset>_<cell>" for each of this dataset's cells.
            prefixed = pd.Index([f"{names[index]}_{name}" for name in cells.index])
            cats = labels.reindex(prefixed).to_numpy()
        else:
            cats = labels.reindex(cells.index).to_numpy()
        cats = pd.Series(cats, dtype="object")
        for cat in cats.dropna().unique():
            mask = (cats == cat).to_numpy()
            if mask.sum() < min_cells:
                continue
            shape = tissue_border(xy[mask], cluster_inv_alpha)
            if shape.is_empty:
                continue
            cluster_rows.append(
                {
                    "dataset": index,
                    "cat": str(cat),
                    "inv_alpha": cluster_inv_alpha,
                    "geometry": shape,
                }
            )
    tissue = gpd.GeoDataFrame(tissue_rows, geometry="geometry")
    cluster = gpd.GeoDataFrame(
        cluster_rows or {"dataset": [], "cat": [], "inv_alpha": [], "geometry": []},
        geometry="geometry",
    )
    return tissue, cluster
