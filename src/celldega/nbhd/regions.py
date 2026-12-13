"""Find where a set of cells gathers in the tissue: regions of nearby cells.

``find_regions(adata, cells)`` links the given cells that lie within ``radius`` of
each other and keeps each connected group of at least ``min_cells`` cells as a
region, with its outline and what is inside it. Choose the cells with a query
(``celldega.select``): for example the B and T cells of an aggregate, or the
endothelial cells of a vessel.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
import shapely
from shapely.geometry import MultiPoint

from .utils import _cell_coords, _cell_obs_column


#: Cells used to measure the typical distance between neighboring cells.
_SPACING_SAMPLE = 50_000


def cell_spacing(adata: Any, *, spatial_key: str = "spatial", seed: int = 0) -> float:
    """The median distance from a cell to its nearest neighbor, in the units of
    ``adata.obsm[spatial_key]`` (from a sample of at most 50,000 cells).

    Args:
        adata: ``AnnData`` (or ``MuData``) with cell coordinates.
        spatial_key: ``obsm`` key of the coordinates.
        seed: Seed of the sample.

    Returns:
        float: The median nearest-neighbor distance (0 with fewer than two cells).
    """
    xy = _cell_coords(adata, spatial_key=spatial_key).to_numpy()
    xy = xy[np.isfinite(xy).all(axis=1)]
    if len(xy) < 2:
        return 0.0
    sample = xy
    if len(xy) > _SPACING_SAMPLE:
        rng = np.random.default_rng(seed)
        sample = xy[rng.choice(len(xy), _SPACING_SAMPLE, replace=False)]
    distances, _ = cKDTree(xy).query(sample, k=2)
    return float(np.median(distances[:, 1]))


def _cell_mask(index: pd.Index, cells: Any) -> np.ndarray:
    """``cells`` (a boolean mask or Series, or cell ids) as a boolean mask over ``index``."""
    if isinstance(cells, pd.Series):
        if pd.api.types.is_bool_dtype(cells.dtype):
            # By cell id: a cell left out, or missing its value, is not chosen.
            mask = cells.reindex(index, fill_value=False).fillna(False)
            return mask.to_numpy(dtype=bool)
        cells = cells.to_numpy()  # a Series of cell ids
    values = np.asarray(cells)
    if values.dtype == bool:
        if len(values) != len(index):
            raise ValueError("a boolean cells mask needs one value per cell")
        return values
    if isinstance(cells, str) or not isinstance(cells, Sequence | np.ndarray | pd.Index):
        raise TypeError("cells must be a boolean mask or a list of cell ids")
    wanted = pd.Index([str(cell) for cell in cells])
    unknown = wanted.difference(index)
    if len(unknown):
        shown = ", ".join(map(str, unknown[:5]))
        raise KeyError(f"{len(unknown)} cell id(s) not in the data, e.g. {shown}")
    return index.isin(wanted)


def _elongation(xy: np.ndarray) -> float:
    """How elongated a set of points is: the ratio of its longest to its shortest
    spread (1 for a round group; a vessel or a band is higher)."""
    if len(xy) < 3:
        return 1.0
    spread = np.sort(np.linalg.eigvalsh(np.cov(xy.T)))
    if spread[0] <= 0:
        return float("inf")
    return float(np.sqrt(spread[-1] / spread[0]))


def find_regions(
    adata: Any,
    cells: Any,
    *,
    radius: float | None = None,
    min_cells: int = 10,
    max_regions: int | None = None,
    groupby: str | None = None,
    spatial_key: str = "spatial",
) -> gpd.GeoDataFrame:
    """Find where the given cells gather in the tissue.

    The cells are linked when they lie within ``radius`` of each other, and each
    connected group of at least ``min_cells`` cells is a region. A region's
    outline is the convex hull of its cells, widened by half the radius; it can
    hold other cells too, which its composition counts.

    Args:
        adata: ``AnnData`` (or ``MuData``) with cell coordinates in
            ``obsm[spatial_key]``.
        cells: The cells to group: a boolean mask over the cells (array or
            ``Series``), or cell ids, e.g. a ``celldega.select`` selection's
            ``ids``.
        radius: Cells this close are linked, in the coordinates' units.
            Default: three times :func:`cell_spacing`, so cells a few cells
            apart stay together.
        min_cells: Fewest cells in a region.
        max_regions: Keep only this many regions, largest first (all by default).
        groupby: An ``obs`` column (e.g. cell types) whose share among all the
            cells inside each region's outline goes in ``composition``.
        spatial_key: ``obsm`` key of the coordinates.

    Returns:
        GeoDataFrame: One row per region, largest first, indexed by ``name``
        (``"R1"``, ``"R2"``, ...), with the outline as ``geometry`` and the
        columns ``n_cells`` (the given cells in it), ``n_inside`` (all cells
        inside its outline), ``x``, ``y`` (the center of its cells), ``width``,
        ``height`` (the extent of its cells), ``area`` (of the outline),
        ``elongation`` (1 for a round region, higher for a band or vessel),
        ``cells`` (ids of its given cells) and, with ``groupby``,
        ``composition`` (``{category: share}``, largest first). Its ``attrs``
        record the ``radius``, ``min_cells``, the number of cells given and
        the number of regions before ``max_regions``. Draw the outlines as
        neighborhoods on a Landscape, or summarize them with
        :func:`calc_nbhd_by_pop`.

    Raises:
        ValueError: Without coordinates, or for a nonpositive ``radius``.

    Example::

        selector = dega.select.Selector(adata)
        query = selector.attr("cell_type").isin(["B cell", "T cell"])
        ids = selector.select(query, sampler="all").ids
        regions = dega.nbhd.find_regions(adata, ids, min_cells=50, groupby="cell_type")
    """
    coords = _cell_coords(adata, spatial_key=spatial_key)
    mask = _cell_mask(coords.index, cells) & np.isfinite(coords.to_numpy()).all(axis=1)
    if radius is None:
        radius = 3 * cell_spacing(adata, spatial_key=spatial_key)
    if not np.isfinite(radius) or radius <= 0:
        raise ValueError("radius must be a positive number")
    min_cells = max(int(min_cells), 1)

    columns = [
        "n_cells",
        "n_inside",
        "x",
        "y",
        "width",
        "height",
        "area",
        "elongation",
        "cells",
        *(["composition"] if groupby else []),
    ]
    members_xy = coords.to_numpy()[mask]
    member_ids = coords.index[mask]
    groups: list[np.ndarray] = []
    found = 0
    if len(members_xy):
        pairs = cKDTree(members_xy).query_pairs(radius, output_type="ndarray")
        n = len(members_xy)
        graph = coo_matrix(
            (np.ones(len(pairs), dtype=np.int8), (pairs[:, 0], pairs[:, 1])), shape=(n, n)
        )
        _, labels = connected_components(graph, directed=False)
        sizes = np.bincount(labels)
        kept = np.flatnonzero(sizes >= min_cells)
        kept = kept[np.argsort(-sizes[kept], kind="stable")]
        found = len(kept)
        if max_regions is not None:
            kept = kept[: max(int(max_regions), 0)]
        # The members of the groups kept, from one sort of the cells by group
        # (not a pass over the cells for each group).
        order = np.argsort(labels, kind="stable")
        starts = np.concatenate(([0], np.cumsum(sizes)))
        groups = [order[starts[label] : starts[label + 1]] for label in kept]

    labels_all = _cell_obs_column(adata, groupby).reindex(coords.index) if groupby else None
    all_xy = coords.to_numpy()
    rows, outlines = [], []
    for members in groups:
        xy = members_xy[members]
        outline = MultiPoint(xy).convex_hull.buffer(radius / 2)
        low, high = xy.min(axis=0), xy.max(axis=0)
        x0, y0, x1, y1 = outline.bounds
        near = np.flatnonzero(
            (all_xy[:, 0] >= x0)
            & (all_xy[:, 0] <= x1)
            & (all_xy[:, 1] >= y0)
            & (all_xy[:, 1] <= y1)
        )
        inside = near[shapely.contains_xy(outline, all_xy[near, 0], all_xy[near, 1])]
        row = {
            "n_cells": len(members),
            "n_inside": len(inside),
            "x": float(xy[:, 0].mean()),
            "y": float(xy[:, 1].mean()),
            "width": float(high[0] - low[0]),
            "height": float(high[1] - low[1]),
            "area": float(outline.area),
            "elongation": _elongation(xy),
            "cells": [str(cell) for cell in member_ids[members]],
        }
        if labels_all is not None:
            shares = labels_all.iloc[inside].astype(str).value_counts(normalize=True)
            row["composition"] = {str(k): float(v) for k, v in shares.items()}
        rows.append(row)
        outlines.append(outline)

    names = pd.Index([f"R{i + 1}" for i in range(len(rows))], name="name")
    frame = gpd.GeoDataFrame(
        pd.DataFrame(rows, columns=columns, index=names),
        geometry=gpd.GeoSeries(outlines, index=names),
    )
    frame.attrs.update(
        radius=float(radius),
        min_cells=min_cells,
        n_given=int(mask.sum()),
        n_regions=found,
        spatial_key=spatial_key,
    )
    return frame
