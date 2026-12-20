"""Context for a filtered view: the tissue border and cell cluster neighborhoods.

``tissue_context`` makes both as alpha shapes in microns, from an AnnData (or
one per dataset), or from DegaFiles. A ``Landscape`` draws the tissue border
when its view is filtered (clusters selected, or a gene's expression), and a
cluster's neighborhood while a gene's expression is shown within that cluster:
pass them as ``tissue_border`` and ``cluster_nbhd``. The mini map shows the
tissue border, holes included.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import MultiPolygon

from .alpha_shapes import alpha_shape
from .utils import _cell_coords, _cell_obs_column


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


def _labels(adata: Any, cat: str | None) -> pd.Series | None:
    """``obs[cat]`` by cell name, or None when ``adata`` has no such column."""
    if adata is None or cat is None:
        return None
    try:
        labels = _cell_obs_column(adata, cat)
    except Exception:  # no such column
        return None
    return pd.Series(labels.to_numpy(), index=labels.index.astype(str), dtype="object")


def _has_coords(adata: Any, spatial_key: str) -> bool:
    try:
        _cell_coords(adata, spatial_key=spatial_key)
    except Exception:
        return False
    return True


def _from_degafiles(
    base_url: str | Sequence[str], adata: Any, cat: str | None, datasets: Sequence[str] | None
) -> list[tuple[np.ndarray, np.ndarray | None]]:
    """Each dataset's cells from DegaFiles: coordinates, and clusters from
    ``adata.obs[cat]`` (else the DegaFiles' own)."""
    urls = [base_url] if isinstance(base_url, str) else [str(url) for url in base_url]
    labels = _labels(adata, cat)
    tables = []
    for index, url in enumerate(urls):
        cells = _read_cells(url)
        own = labels if labels is not None else _read_clusters(url)
        cats = None
        if own is not None:
            cats = own.reindex(cells.index)
            if datasets is not None and cats.isna().all():
                # Cells named "<dataset>_<cell>" (a Landscape's cell_name_prefix).
                cats = own.reindex(pd.Index([f"{datasets[index]}_{name}" for name in cells.index]))
            cats = cats.to_numpy(dtype="object")
        tables.append((cells[["x", "y"]].to_numpy(), cats))
    return tables


def _from_adata(
    adata: Any,
    cat: str | None,
    dataset_key: str | None,
    datasets: Sequence[str] | None,
    spatial_key: str,
) -> list[tuple[np.ndarray, np.ndarray | None]]:
    """Each dataset's cells from an AnnData: all of it, or its rows by ``dataset_key``."""
    coords = _cell_coords(adata, spatial_key=spatial_key)
    xy = coords.to_numpy()
    labels = _labels(adata, cat)
    cats = None if labels is None else labels.reindex(coords.index).to_numpy(dtype="object")
    if dataset_key is None:
        return [(xy, cats)]
    of = _cell_obs_column(adata, dataset_key)
    of = pd.Series(of.to_numpy(), index=of.index.astype(str)).reindex(coords.index)
    if datasets is None:
        datasets = (
            list(of.cat.categories)
            if isinstance(of.dtype, pd.CategoricalDtype)
            else list(of.unique())
        )
    tables = []
    for name in datasets:
        rows = (of.astype(str) == str(name)).to_numpy()
        tables.append((xy[rows], None if cats is None else cats[rows]))
    return tables


def tissue_context(
    adata: Any = None,
    *,
    cat: str | None = "leiden",
    base_url: str | Sequence[str] | None = None,
    dataset_key: str | None = None,
    datasets: Sequence[str] | None = None,
    spatial_key: str = "spatial",
    inv_alpha: float = 75,
    cluster_inv_alpha: float | None = None,
    min_cells: int = 25,
) -> tuple[gpd.GeoDataFrame, gpd.GeoDataFrame]:
    """The tissue border and the cell cluster neighborhoods of one or more datasets.

    Both are alpha shapes in microns: the tissue border of all of a dataset's
    cells (holes included), and a neighborhood for each cluster's cells. A
    Landscape draws them as context for a filtered view: the tissue border when
    clusters are selected or cells are colored by a gene, and a cluster's
    neighborhood while a gene's expression is shown within that cluster, so the
    expression is seen against where the cluster and the tissue are.

    Cells come from the AnnData when it has coordinates
    (``obsm[spatial_key]``, in microns), else from DegaFiles (``base_url``).

    Args:
        adata: An AnnData (or MuData) with clusters in ``obs[cat]``, or a list
            of them, one per dataset in the order of the Landscape's
            ``base_url``. Optional when ``base_url`` is given.
        cat: The ``obs`` column of clusters (cell types, niches) to make
            neighborhoods of. Default: ``"leiden"``. Without the column (or
            ``None``), DegaFiles' own clusters are used when ``base_url`` is
            given; otherwise no neighborhoods are made.
        base_url: A dataset's DegaFiles (a folder or URL), or a list of them:
            where cell coordinates are read when ``adata`` has none, or there
            is no ``adata``. Cells are matched to ``adata`` by name.
        dataset_key: For one AnnData holding several datasets with coordinates:
            the ``obs`` column naming each cell's dataset.
        datasets: The datasets' names, in the order of the Landscape's
            ``base_url``: the values of ``dataset_key`` (default: in their
            categorical order), or, with ``base_url``, the prefixes of cells
            named ``<dataset>_<cell>`` in ``adata`` (a Landscape's
            ``cell_name_prefix=True``).
        spatial_key: Key of the cell coordinates in ``obsm``. Default: ``"spatial"``.
        inv_alpha: The tissue border's coarseness, in microns: gaps and holes
            narrower than about this are closed. Default: 75.
        cluster_inv_alpha: The neighborhoods' coarseness, in microns: at most
            ``inv_alpha``, so that a neighborhood is never coarser than the
            tissue border. Default: ``inv_alpha``.
        min_cells: Clusters with fewer cells in a dataset get no neighborhood.
            Default: 25.

    Returns:
        tuple of GeoDataFrame: ``(tissue_border, cluster_nbhd)``.
        ``tissue_border`` has one row per dataset (``dataset``, ``geometry``);
        ``cluster_nbhd`` one row per cluster of each dataset (``dataset``,
        ``cat``, ``inv_alpha``, ``geometry``), empty without clusters.
        ``dataset`` is the dataset's position, so that each shape stays in its
        own dataset's physical space. Pass them to
        ``Landscape(tissue_border=..., cluster_nbhd=...)``.

    Raises:
        ValueError: ``cluster_inv_alpha`` is coarser than ``inv_alpha``, or
            there are no cell coordinates (no ``obsm[spatial_key]`` and no
            ``base_url``).

    Example::

        tissue_border, cluster_nbhd = dega.nbhd.tissue_context(adata, cat="leiden")
        dega.viz.Landscape(
            base_url=url, adata=adata, tissue_border=tissue_border, cluster_nbhd=cluster_nbhd
        )

        # A cohort: coordinates from each dataset's DegaFiles, shared clusters
        # from one AnnData whose cells are named "<dataset>_<cell>".
        tissue_border, cluster_nbhd = dega.nbhd.tissue_context(
            adata, cat="leiden", base_url=urls, datasets=["P1", "P2", "P5"]
        )
    """
    if cluster_inv_alpha is None:
        cluster_inv_alpha = inv_alpha
    if cluster_inv_alpha > inv_alpha:
        raise ValueError(
            f"cluster_inv_alpha ({cluster_inv_alpha}) is coarser than inv_alpha ({inv_alpha}): "
            "a cluster's neighborhood is at least as fine as the tissue border."
        )

    # DegaFiles given in the AnnData's place.
    if isinstance(adata, str) or (
        isinstance(adata, list | tuple) and adata and all(isinstance(item, str) for item in adata)
    ):
        adata, base_url = None, adata

    if isinstance(adata, list | tuple):
        tables = [
            table for item in adata for table in _from_adata(item, cat, None, None, spatial_key)
        ]
    elif adata is not None and base_url is None:
        if not _has_coords(adata, spatial_key):
            raise ValueError(
                f"adata has no cell coordinates in obsm[{spatial_key!r}]: pass base_url "
                "(the datasets' DegaFiles) to read them there."
            )
        tables = _from_adata(adata, cat, dataset_key, datasets, spatial_key)
    elif base_url is not None:
        tables = _from_degafiles(base_url, adata, cat, datasets)
    else:
        raise ValueError("tissue_context needs an AnnData with coordinates, or base_url.")

    tissue_rows: list[dict] = []
    cluster_rows: list[dict] = []
    for index, (xy, cats) in enumerate(tables):
        tissue_rows.append({"dataset": index, "geometry": tissue_border(xy, inv_alpha)})
        if cats is None:
            continue
        cats = pd.Series(cats, dtype="object")
        for name in cats.dropna().unique():
            mask = (cats == name).to_numpy()
            if mask.sum() < min_cells:
                continue
            shape = tissue_border(xy[mask], cluster_inv_alpha)
            if shape.is_empty:
                continue
            cluster_rows.append(
                {
                    "dataset": index,
                    "cat": str(name),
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
