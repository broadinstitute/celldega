"""Widget module for interactive visualization components."""

import asyncio
from collections.abc import Mapping, Sequence
import colorsys
import concurrent.futures
import contextlib
from copy import deepcopy
import importlib.metadata
import json
import math
import numbers
import os
from pathlib import Path
import re
import threading
import time
from typing import Any, Literal
from urllib.parse import quote, urlparse
import uuid
import warnings

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.affinity import affine_transform
import traitlets

from celldega.nbhd.utils import _nbhd_geometry

from ._transforms import DatasetTransforms
from ._widget_lifecycle import CelldegaWidget
from .screenshots import Screenshots


_LOCAL_ESM = (Path(__file__).parent / "../static" / "celldega.js").resolve()
_ESM_CDN = "https://cdn.jsdelivr.net/npm/celldega@{version}/src/celldega/static/celldega.js"


def _serve_local_esm() -> str:
    """Serve the local bundle over HTTP once and return a shim that imports it.

    Uses Celldega's CORS-enabled local server on ``src/celldega/static``. The URL carries
    the bundle's modification time, so a rebuilt bundle is not served from the browser
    cache after a kernel restart.
    """
    from .local_server import get_local_server

    port = get_local_server(_LOCAL_ESM.parent)
    stamp = int(_LOCAL_ESM.stat().st_mtime)
    url = f"http://localhost:{port}/{_LOCAL_ESM.name}?v={stamp}"
    return f"export {{ default }} from '{url}';"


def _resolve_widget_esm() -> "Path | str":
    """Front-end module for the celldega anywidgets.

    Returns the local ``celldega.js`` for development (anywidget inlines it into
    the widget state on save), or a tiny ESM shim that imports the published
    bundle from jsdelivr otherwise. The shim is what lets saved widget state stay
    small: instead of embedding the ~10 MB bundle once per widget, each widget
    stores ~80 bytes and the browser fetches/caches the CDN bundle a single time,
    reused across every widget and notebook.

    Resolution order:
      1. ``CELLDEGA_LOCAL_ESM=serve``                    -> local file served once over
         HTTP, imported by a tiny shim (dev; small widget state, see below).
      2. ``CELLDEGA_LOCAL_ESM`` (any other value) or ``ANYWIDGET_HMR`` set -> local file
         inlined into each widget (dev / HMR).
      3. ``CELLDEGA_ESM_VERSION`` env var               -> CDN at that version.
      4. installed version, if a clean ``X.Y.Z`` release -> CDN at that version; a
         pre-release installed from a package (not an editable checkout) -> CDN at
         its npm version (``0.30.0a1`` -> ``0.30.0-alpha.1``).
      5. otherwise (dev / editable / unpublished) -> local file (safe,
         self-contained, since that version may not be on the CDN).

    Inlining puts the whole ~12 MB bundle into every widget's state. A row of linked
    widgets then sends tens of MB at once, and some front ends (notably VS Code) try to
    draw the row before every child widget has arrived ("Error displaying widget: model
    not found"). ``serve`` avoids that while developing against a local build; it needs
    the browser to reach ``localhost`` on the kernel's machine, so it suits a local
    kernel, not a remote JupyterHub.
    """
    local = os.environ.get("CELLDEGA_LOCAL_ESM", "")
    if local.strip().lower() == "serve":
        return _serve_local_esm()
    if local or os.environ.get("ANYWIDGET_HMR"):
        return _LOCAL_ESM
    version = os.environ.get("CELLDEGA_ESM_VERSION", "")
    if not version:
        try:
            candidate = importlib.metadata.version("celldega")
        except importlib.metadata.PackageNotFoundError:
            candidate = ""
        version = _npm_version(candidate)
    if not version:
        return _LOCAL_ESM
    return f"export {{ default }} from '{_ESM_CDN.format(version=version)}';"


def _npm_version(version: str) -> str:
    """The npm version published with an installed Python version ("" for none).

    A clean ``X.Y.Z`` is published as is; an alpha, beta or release candidate as
    ``X.Y.Z-alpha.N`` (``-beta.N``, ``-rc.N``), unless Celldega is an editable
    checkout, whose version string can be stale and whose JS is the local build.
    """
    if re.fullmatch(r"\d+\.\d+\.\d+", version):
        return version
    match = re.fullmatch(r"(\d+\.\d+\.\d+)(a|b|rc)(\d+)", version)
    if not match or _editable_install():
        return ""
    tag = {"a": "alpha", "b": "beta", "rc": "rc"}[match[2]]
    return f"{match[1]}-{tag}.{match[3]}"


def _editable_install() -> bool:
    """Whether Celldega is installed in editable (development) mode."""
    try:
        record = importlib.metadata.distribution("celldega").read_text("direct_url.json")
    except Exception:  # not installed, or no record
        return False
    try:
        return bool(json.loads(record or "{}").get("dir_info", {}).get("editable"))
    except ValueError:
        return False


_WIDGET_ESM = _resolve_widget_esm()

_DEFAULT_MANUAL_ATTRIBUTE_TITLES = {
    "row": "manual_cat",
    "col": "manual_cat",
}
_MANUAL_FILL_VALUE = "N.A."
_DEFAULT_NBHD_COLOR = "#4f80ff"


def _hsv_to_hex(h: float) -> str:
    """Convert HSV color to hex string."""
    r, g, b = colorsys.hsv_to_rgb(h, 0.65, 0.9)
    return f"#{int(r * 255):02x}{int(g * 255):02x}{int(b * 255):02x}"


def _obs_category_colors(adata, columns) -> dict:
    """``{column: {category: hex}}`` from AnnData's stored palettes
    (``uns[f"{column}_colors"]``), for the categorical columns that have one."""
    out = {}
    for column in columns:
        colors = adata.uns.get(f"{column}_colors")
        series = adata.obs[column]
        if colors is None or not isinstance(series.dtype, pd.CategoricalDtype):
            continue
        out[str(column)] = {
            str(category): str(color)
            for category, color in zip(series.cat.categories, colors, strict=False)
        }
    return out


def _is_orbit_technology(technology) -> bool:
    """3D technologies, drawn with one orbiting camera (the front end's
    ``is_orbit_technology``)."""
    technology = str(technology or "")
    return any(
        technology == family or technology.startswith(f"{family}-")
        for family in ("point-cloud", "neighborhood-cloud")
    )


def _grid_option(grid):
    """A Landscape's ``grid`` as ``(rows, cols)``, ``None`` in a dimension
    for as many as needed; ``None`` when off.

    Raises:
        ValueError: For anything but True, False or a ``(rows, cols)`` shape of
            positive integers and ``None``.
    """
    if grid is None or grid is False:
        return None
    if grid is True:
        return (None, None)
    shape = tuple(grid) if isinstance(grid, (tuple, list)) else ()
    if len(shape) != 2 or not all(
        n is None or (isinstance(n, numbers.Integral) and not isinstance(n, bool) and n > 0)
        for n in shape
    ):
        raise ValueError(
            "grid takes True or a (rows, cols) shape of positive integers, where "
            f"None means as many as needed, e.g. (2, 2) or (None, 3); not {grid!r}."
        )
    return tuple(None if n is None else int(n) for n in shape)


def _grid_shape(shape, count: int, what: str, name: str = "grid") -> list[int]:
    """``[rows, cols]`` holding ``count`` tiles, from ``(rows, cols)``
    (:func:`_grid_option`) with ``None`` in a dimension for as many as needed.

    Raises:
        ValueError: When the shape is too small for the tiles (``what`` names
            them in the message, ``name`` the option).
    """
    rows, cols = shape
    if rows is None and cols is None:
        cols = math.ceil(math.sqrt(count))
    if rows is None:
        rows = math.ceil(count / cols)
    elif cols is None:
        cols = math.ceil(count / rows)
    if rows * cols < count:
        raise ValueError(
            f"{name}={tuple(shape)!r} has room for {rows * cols}, but there are {count} {what}."
        )
    return [rows, cols]


def _border_rings(
    border,
    transforms,
    tolerance: float = 2.0,
    *,
    by_cat: bool = False,
    option: str = "tissue_border",
    dataset: int | None = None,
) -> list[dict]:
    """A Landscape's ``tissue_border`` or ``cluster_nbhd`` geometry as rings in
    image coordinates.

    Args:
        border: A GeoDataFrame, a GeoSeries, a shapely geometry, or an object
            exposing ``to_geodataframe()``: outlines in microns, as ``nbhd`` is.
            With several datasets, each outline is in its own dataset's microns:
            a ``dataset`` column gives each row's dataset as its position in
            ``base_url``, or ``border`` is a list with one entry per dataset.
            Outlines that do not say which dataset they are in are refused, so
            that one dataset's are never drawn over another.
        transforms: The Landscape's micron-to-image transforms.
        tolerance: How far, in image pixels, an outline is simplified.
        by_cat: Keep each row's category (its ``cat`` column, else its index):
            the outlines of clusters.
        option: The Landscape argument, for error messages.
        dataset: The dataset every row is in (an entry of a list).

    Returns:
        list of dict: ``[{"dataset": position, "rings": [[[x, y], ...], ...]}]``,
        a polygon's holes as rings of their own; with ``by_cat``, one per
        category of each dataset, with its ``"cat"``.
    """
    if isinstance(border, list | tuple):
        if len(border) != len(transforms):
            raise ValueError(
                f"{option} as a list needs one entry per dataset "
                f"({len(transforms)}), in the order of base_url; it has {len(border)}."
            )
        return [
            item
            for index, entry in enumerate(border)
            if entry is not None
            for item in _border_rings(
                entry, transforms, tolerance, by_cat=by_cat, option=option, dataset=index
            )
        ]
    if isinstance(border, gpd.GeoDataFrame):
        gdf = border
    elif isinstance(border, gpd.GeoSeries):
        gdf = gpd.GeoDataFrame(geometry=border)
    elif hasattr(border, "geom_type"):
        gdf = gpd.GeoDataFrame(geometry=[border])
    else:
        gdf = _nbhd_geometry(border)
    if gdf is None:
        raise TypeError(
            f"{option} must be outlines as a GeoDataFrame, a GeoSeries or a shapely geometry"
            + (", or True or False" if option == "tissue_border" else "")
        )

    def rings_of(geom) -> list:
        if geom is None or geom.is_empty:
            return []
        if hasattr(geom, "geoms"):
            return [ring for part in geom.geoms for ring in rings_of(part)]
        if geom.geom_type == "Polygon":
            lines = [geom.exterior, *geom.interiors]
        elif geom.geom_type in ("LinearRing", "LineString"):
            lines = [geom]
        else:
            return []
        rings = []
        for line in lines:
            coords = np.round(np.asarray(line.coords)[:, :2], 1)
            if len(coords) > 1 and (coords[0] == coords[-1]).all():
                coords = coords[:-1]
            if len(coords) >= 3:
                rings.append(coords.tolist())
        return rings

    if dataset is not None:
        datasets = np.full(len(gdf), dataset, dtype=int)
    elif len(transforms) > 1:
        if "dataset" not in gdf:
            raise ValueError(
                f"{option}: with several datasets, say which dataset each outline is in "
                "(a 'dataset' column with its position in base_url, or a list with one "
                "entry per dataset). Each dataset has its own physical space."
            )
        datasets = pd.to_numeric(gdf["dataset"], errors="raise").astype(int).to_numpy()
        if ((datasets < 0) | (datasets >= len(transforms))).any():
            raise ValueError(f"{option}: 'dataset' must be a position in base_url.")
    else:
        datasets = np.zeros(len(gdf), dtype=int)
    cats = [""] * len(gdf)
    if by_cat:
        cats = (gdf["cat"] if "cat" in gdf else gdf.index.to_series()).astype(str).to_list()
    grouped: dict[tuple[int, str], list] = {}
    for geom, index, cat in zip(gdf.geometry, datasets, cats, strict=True):
        if geom is None:
            continue
        a, b, tx = transforms.matrix(int(index))[0]
        c, d, ty = transforms.matrix(int(index))[1]
        placed = affine_transform(geom, [a, b, c, d, tx, ty]).simplify(tolerance)
        grouped.setdefault((int(index), cat), []).extend(rings_of(placed))
    return [
        {"dataset": index, "rings": rings, **({"cat": cat} if by_cat else {})}
        for (index, cat), rings in grouped.items()
        if rings
    ]


def _landscape_grid(grid, technology, n_datasets: int) -> list[int]:
    """A Landscape's ``grid`` of datasets as ``[rows, cols]``; ``[]`` when off.

    Raises:
        ValueError: For a point-cloud view, for one dataset (several attributes of
            one dataset are a Yearbook's portraits), or when the grid is too small.
    """
    if not grid:
        return []
    if _is_orbit_technology(technology):
        raise ValueError("grid lays out 2D datasets; a point-cloud view orbits one 3D camera.")
    if n_datasets < 2:
        raise ValueError(
            "grid lays out several datasets (a list of base_url) side by side. To compare "
            "cell_attr columns of one dataset, such as clusterings or domains, show them "
            "as a Yearbook's portraits: Yearbook(base_url=..., adata=adata, color=[...])."
        )
    return _grid_shape(grid, n_datasets, "datasets")


def _base_urls_option(raw, dataset_names=None) -> list[dict]:
    """Datasets as ``[{"url", "label", "short_label"}, ...]``.

    Args:
        raw: A ``base_url`` string, or a list of URLs or of ``{"url", "label",
            "short_label"}`` dicts.
        dataset_names: Short names, one per dataset: each sets the dataset's
            ``short_label``, and its ``label`` when that is the default.
    """
    if not isinstance(raw, list):
        return [{"url": raw, "label": "Dataset 1", "short_label": "DS-1"}] if raw else []
    datasets = []
    for i, item in enumerate(raw):
        if isinstance(item, dict):
            datasets.append(
                {
                    "url": item.get("url", ""),
                    "label": item.get("label", f"Dataset {i + 1}"),
                    "short_label": item.get("short_label", f"DS-{i + 1}"),
                }
            )
        else:
            datasets.append(
                {"url": str(item), "label": f"Dataset {i + 1}", "short_label": f"DS-{i + 1}"}
            )
    if dataset_names and isinstance(dataset_names, list):
        for i, name in enumerate(dataset_names):
            if i < len(datasets) and name:
                datasets[i]["short_label"] = str(name)
                if datasets[i]["label"] == f"Dataset {i + 1}":
                    datasets[i]["label"] = str(name)
    return datasets


def _dataset_urls(base_url, datasets) -> list[dict]:
    """Datasets named in one folder, as ``[{"url", "label", "short_label"}, ...]``.

    Each dataset's DegaFiles are in the folder ``base_url``, under the
    dataset's name (``f"{base_url}/{name}"``), or where its name replaces
    ``{dataset}`` in ``base_url``, for datasets kept deeper
    (``"https://host/cohort/{dataset}/degafiles"``). The names label the
    datasets.

    Raises:
        ValueError: If ``base_url`` is not one folder, or no dataset is named.
    """
    names = [datasets] if isinstance(datasets, str) else [str(name) for name in datasets]
    if not names:
        raise ValueError("datasets is empty: name the datasets in the folder base_url.")
    if isinstance(base_url, os.PathLike):
        base_url = os.fspath(base_url)
    if not isinstance(base_url, str) or not base_url:
        raise ValueError(
            "datasets names the datasets in one folder: give that folder as base_url "
            "(a URL or a path), not a list of datasets."
        )
    if "{dataset}" in base_url:
        urls = [base_url.replace("{dataset}", name) for name in names]
    else:
        urls = [f"{base_url.rstrip('/')}/{name.strip('/')}" for name in names]
    return [
        {"url": url, "label": name, "short_label": name}
        for url, name in zip(urls, names, strict=True)
    ]


#: What a Yearbook's portraits show (its ``entity``).
YEARBOOK_ENTITIES = ("cell", "dataset")


def _color_option(color) -> list[str]:
    """A Yearbook's ``color``, one attribute or several, as a list without repeats."""
    if color is None:
        return []
    if isinstance(color, str):
        return [color]
    return list(dict.fromkeys(str(name) for name in color))


def _multiverse_option(multiverse) -> tuple[list[str], dict[str, str]]:
    """A Yearbook's ``multiverse``: its attributes, and each one's title when a
    dict names them (``{title: attribute}``).

    Raises:
        ValueError: When two titles name the same attribute.
    """
    if isinstance(multiverse, Mapping):
        names = [str(attr) for attr in multiverse.values()]
        if len(set(names)) < len(names):
            raise ValueError("multiverse={title: attribute}: each attribute takes one title.")
        return names, {str(attr): str(title) for title, attr in multiverse.items()}
    return _color_option(multiverse), {}


def _check_yearbook_entity(entity, colors: list, datasets: list, kwargs: dict) -> None:
    """Check that a Yearbook's portraits show one thing at a time.

    Raises:
        ValueError: For an unknown entity, portraits of cells in several colors,
            several datasets in several colors, or cells chosen for portraits of
            datasets.
    """
    if entity not in YEARBOOK_ENTITIES:
        raise ValueError(f"entity takes 'cell' or 'dataset', not {entity!r}.")
    if entity == "cell":
        if len(colors) > 1:
            raise ValueError(
                "Portraits of cells take one color; several attributes make a "
                "multiverse Yearbook, a portrait each of the whole dataset "
                "(multiverse=[...], entity='dataset')."
            )
        return
    if len(datasets) > 1 and len(colors) > 1:
        raise ValueError(
            "A Yearbook shows several datasets in one color, or one dataset across "
            "a multiverse of attributes, not both."
        )
    chosen = [name for name in ("cells", "selection", "front_end_query") if kwargs.get(name)]
    if chosen:
        raise ValueError(
            f"{', '.join(chosen)} choose portraits of cells (entity='cell'); portraits "
            "of datasets, and a multiverse Yearbook, show whole datasets."
        )


# Column of the per-cell payloads (cell metadata, UMAP, centroids) holding each
# row's dataset when one AnnData covers several datasets (see _CellNames). The
# front end groups the rows by it (js/read_parquet/objects_from_parquet.js).
_DATASET_INDEX_COLUMN = "__dataset_index__"


def _dataset_label(base_urls, position: int) -> str:
    """A dataset's name as its menu and a Landscape's state give it: its
    ``base_urls`` entry's ``short_label``, else its ``label``."""
    entry = base_urls[position] if position < len(base_urls or ()) else {}
    entry = entry if isinstance(entry, dict) else {}
    return str(entry.get("short_label") or entry.get("label") or f"DS-{position + 1}")


def _dataset_position(base_urls, dataset) -> int:
    """The position of the dataset an ``apply_state`` ``dataset`` names.

    Args:
        base_urls: The widget's datasets (``base_urls`` entries).
        dataset: A position (from 0) or a name: a dataset's ``short_label`` or,
            where no short name matches, its ``label``.

    Returns:
        int: The dataset's position in ``base_urls``.

    Raises:
        ValueError: For a position or a name no dataset has, or a name several share.
    """
    entries = [entry if isinstance(entry, dict) else {} for entry in base_urls or ()]
    count = max(1, len(entries))
    names = [_dataset_label(entries, position) for position in range(len(entries))]
    listed = ", ".join(repr(name) for name in names) or "none named"
    if isinstance(dataset, numbers.Integral) and not isinstance(dataset, bool):
        if 0 <= dataset < count:
            return int(dataset)
        raise ValueError(
            f"dataset takes 0 to {count - 1}, a dataset's position in base_url, or its "
            f"name ({listed}); not {dataset}."
        )
    if not isinstance(dataset, str) or not dataset:
        raise ValueError("dataset must be a dataset's name or its position (from 0)")
    found = [position for position, name in enumerate(names) if name == dataset] or [
        position for position, entry in enumerate(entries) if entry.get("label") == dataset
    ]
    if len(found) == 1:
        return found[0]
    if found:
        raise ValueError(
            f"several datasets are named {dataset!r}; give its position in base_url (from 0)"
        )
    raise ValueError(f"no dataset is named {dataset!r}; the datasets are: {listed}")


def _dataset_names(base_urls, dataset_name: str = "") -> list[list[str]]:
    """Each dataset's names an obs name prefix may use: a ``base_urls`` entry's
    ``short_label`` (which ``dataset_names`` sets) and ``label``, and with a single
    dataset the widget's ``dataset_name``."""
    names = [
        [str(entry.get(key) or "") for key in ("short_label", "label")]
        if isinstance(entry, Mapping)
        else []
        for entry in base_urls or ()
    ]
    if len(names) <= 1 and dataset_name:
        names = [[*(names[0] if names else []), str(dataset_name)]]
    return [list(dict.fromkeys(name for name in each if name)) for each in names]


def _match_dataset_prefixes(
    names: pd.Series, candidates: list[list[str]]
) -> tuple[np.ndarray, np.ndarray, list[list[str]]]:
    """Match each name to the dataset whose name, followed by ``_``, starts it.

    Longer dataset names are tried first, so ``"a_b_cell1"`` belongs to a dataset
    named ``"a_b"`` rather than one named ``"a"``. A name two datasets share
    matches neither, and a prefix must be followed by a cell name.

    Args:
        names: The obs names, as strings.
        candidates: Each dataset's names (:func:`_dataset_names`).

    Returns:
        Each name's dataset index (-1 for none), the name without its prefix
        (None for none), and each dataset's prefixes found in the names, the
        most used first (empty for none).
    """
    owner: dict[str, int | None] = {}
    for index, prefixes in enumerate(candidates):
        for prefix in prefixes:
            owner[prefix] = index if owner.get(prefix, index) == index else None
    by_length: dict[int, dict[str, int]] = {}
    for prefix, index in owner.items():
        if index is not None:
            by_length.setdefault(len(prefix) + 1, {})[f"{prefix}_"] = index

    dataset = np.full(len(names), -1, dtype=np.int64)
    bare = np.full(len(names), None, dtype=object)
    used: dict[str, int] = {}  # rows per prefix
    for length in sorted(by_length, reverse=True):
        open_rows = np.flatnonzero(dataset < 0)
        heads = names.iloc[open_rows].str[:length].to_numpy(dtype=object)
        found = pd.Series(heads).map(by_length[length]).to_numpy()
        hit = ~pd.isna(found)
        rests = names.iloc[open_rows[hit]].str[length:].to_numpy(dtype=object)
        named = rests != ""
        rows = open_rows[hit][named]
        dataset[rows] = found[hit][named].astype(np.int64)
        bare[rows] = rests[named]
        for head, count in pd.Series(heads[hit][named]).value_counts().items():
            used[head[:-1]] = used.get(head[:-1], 0) + int(count)

    found: list[list[str]] = [[] for _ in candidates]
    for prefix, _count in sorted(used.items(), key=lambda item: -item[1]):
        index = owner[prefix]
        if index is not None:
            found[index].append(prefix)
    return dataset, bare, found


class _CellNames:
    """The cells an AnnData describes, named as its widget's datasets name them.

    With ``cell_name_prefix=True`` each obs name is ``"<dataset>_<cell>"``:
    ``<cell>`` is the cell's name in its dataset's DegaFiles and ``<dataset>`` is
    that dataset's name in the widget (a ``dataset_names`` entry, or a
    ``base_urls`` entry's ``short_label`` or ``label``; with one dataset, also
    ``dataset_name``). Known dataset names are matched, longest first, rather than
    cutting at the first ``_``, so dataset names may contain ``_`` and the rows of
    datasets not shown are left out. With several datasets each row keeps its
    dataset, since datasets may reuse cell names (IST DegaFiles name their cells
    ``cell1``, ``cell2``, ... in every section). When no obs name starts with a
    known dataset name, every name is cut at its first ``_`` as before; with
    several datasets that warns, since reused cell names then collide.

    Attributes:
        rows: Positions of the obs rows kept, or None for all of them.
        names: The kept rows' cell names in their DegaFiles.
        dataset: The kept rows' dataset indices with several datasets, else None.
        prefixes: Each dataset's prefix found in the obs names, the most used
            one (None for none).
        found: Each dataset's prefixes found in the obs names, the most used
            first: a dataset's cells may be named by its ``short_label`` and by
            its ``label``.
    """

    def __init__(self, obs_names, base_urls=(), dataset_name: str = "", enabled: bool = True):
        obs_names = pd.Index(obs_names)
        candidates = _dataset_names(base_urls, dataset_name)
        self.rows: np.ndarray | None = None
        self.dataset: np.ndarray | None = None
        self.prefixes: list[str | None] = [None] * len(candidates)
        self.found: list[list[str]] = [[] for _ in candidates]
        self.names = obs_names
        if not enabled:
            return

        values = pd.Series(obs_names.astype(str))
        several = len(candidates) > 1
        dataset, bare, found = _match_dataset_prefixes(values, candidates)
        prefixes = [each[0] if each else None for each in found]
        kept = np.flatnonzero(dataset >= 0)
        if len(kept):
            self.rows = kept
            self.names = pd.Index(bare[kept], name=obs_names.name)
            self.dataset = dataset[kept].astype(np.int32) if several else None
            self.prefixes = prefixes
            self.found = found
            missing = [index for index, prefix in enumerate(prefixes) if prefix is None]
            if several and missing:
                described = "; ".join(
                    f"dataset {index + 1}: {_quote_prefixes(candidates[index])}"
                    for index in missing
                )
                warnings.warn(
                    "cell_name_prefix=True: no adata.obs_names start with the name of "
                    f"{described}, so those cells show no AnnData metadata. Name each "
                    "dataset as its cells' prefix, e.g. with dataset_names=[...].",
                    stacklevel=3,
                )
            return

        parts = values.str.partition("_")
        self.names = pd.Index(np.where(parts[1] != "", parts[2], parts[0]), name=obs_names.name)
        if several and len(values):
            known = "; ".join(
                f"dataset {index + 1}: {_quote_prefixes(each)}"
                for index, each in enumerate(candidates)
            )
            warnings.warn(
                "cell_name_prefix=True: no adata.obs_names start with a dataset's name "
                f"followed by '_' ({known}; obs names such as {values.iloc[0]!r}), so "
                "every dataset finds its cells by the text after the first '_', and "
                "datasets that reuse cell names show each other's metadata. Name each "
                "dataset as its cells' prefix, e.g. with dataset_names=[...].",
                stacklevel=3,
            )

    def frame(self, df: pd.DataFrame) -> pd.DataFrame:
        """``df`` (one row per obs row, in obs order): the rows kept, indexed by
        their DegaFiles cell names."""
        out = df.iloc[self.rows] if self.rows is not None else df.copy(deep=False)
        out.index = pd.Index(self.names, name=df.index.name)
        return out

    def with_dataset(self, df: pd.DataFrame) -> pd.DataFrame:
        """``df`` (the rows kept, in order) with each row's dataset index, when the
        AnnData covers several datasets: the front end keeps them apart."""
        if self.dataset is None:
            return df
        return df.assign(**{_DATASET_INDEX_COLUMN: self.dataset})

    def counts(self, values: pd.Series) -> pd.Series:
        """Rows per value of ``values`` (an obs column), counting the rows kept.
        Every value of the whole column is listed, in its sorted order, so colors
        stored per category stay aligned."""
        counts = values.value_counts().sort_index()
        if self.rows is None:
            return counts
        return values.iloc[self.rows].value_counts().reindex(counts.index, fill_value=0)

    def record_prefixes(self, base_urls) -> None:
        """Note each dataset's prefix in its ``base_urls`` entry
        (``cell_name_prefix``, and ``cell_name_prefixes`` where its cells use
        several): the front end keeps the cells a linked widget names by obs name
        to those of the dataset on screen."""
        for entry, prefix, found in zip(base_urls or (), self.prefixes, self.found, strict=False):
            if prefix and isinstance(entry, dict):
                entry["cell_name_prefix"] = prefix
                if len(found) > 1:
                    entry["cell_name_prefixes"] = list(found)


def _record_prefix_candidates(base_urls, dataset_name: str = "") -> None:
    """Without an AnnData to find the datasets' prefixes in, note in each
    ``base_urls`` entry the names its cells' prefix may be
    (``cell_name_candidates``, see :func:`_dataset_names`).

    A linked widget may still name cells by obs name (``"<dataset>_<cell>"``, a
    Clustergram of single cells): the front end then finds a name's dataset by
    the longest of these names starting it, as :class:`_CellNames` does, rather
    than cutting the name at its first ``_``.
    """
    candidates = _dataset_names(base_urls, dataset_name)
    for entry, names in zip(base_urls or (), candidates, strict=False):
        if names and isinstance(entry, dict):
            entry["cell_name_candidates"] = list(names)


def _quote_prefixes(names: list[str]) -> str:
    """``'a_' or 'b_'``: the prefixes a dataset's names give, for messages."""
    return " or ".join(repr(f"{name}_") for name in names) or "no name"


def _describe_anndata(adata) -> str:
    from celldega.clerk import describe_anndata

    return describe_anndata(adata)


def _read_anndata_link(link: str):
    """Read an AnnData from a link: a local ``.h5ad`` (backed, so its matrix stays on
    disk), or a ``.zarr`` path or URL."""
    import anndata as ad

    remote = "://" in link
    if ".zarr" in link:
        if remote:
            import zarr

            return ad.read_zarr(zarr.storage.FsspecStore.from_url(link, read_only=True))
        return ad.read_zarr(link)
    if link.endswith(".h5ad"):
        if remote:
            raise ValueError(
                "a remote AnnData must be a .zarr URL; download the .h5ad and pass its path"
            )
        return ad.read_h5ad(link, backed="r")
    raise ValueError(f"an AnnData link must be an .h5ad or .zarr path or URL: {link}")


def _png_b64(image, size: int) -> str:
    """A PIL image, fit within ``size`` pixels, as a base64 PNG."""
    import base64
    import io

    image = image.copy()
    image.thumbnail((size, size))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode("ascii")


#: How a Snapshot's widget is named, from its source (``widget_source``).
_ATTACHED_WIDGETS = {"Landscape": "landscape", "Clustergram": "clustergram", "Yearbook": "yearbook"}


def _snapshot_attachment(snapshot, *, note=None, title=None, size: int = 1024) -> dict:
    """A Snapshot as Clerk is sent it (see ``Clerk.attach``): its image (fit within
    ``size``), a thumbnail, the state of each view in it as text, its saved views
    (to show them again) and its title, note and path."""
    import base64
    import io

    from PIL import Image

    from ..clerk.llm import (
        format_clustergram_state,
        format_dataset_portraits,
        format_landscape_state,
        format_yearbook_state,
    )
    from .screenshots import Screenshot, read_png_record
    from .snapshot_widget import Snapshot

    if isinstance(snapshot, Screenshot):
        if not snapshot.done or snapshot.error:
            raise ValueError(snapshot.error or "the Snapshot is still being saved")
        snapshot = snapshot.path
    record: dict = {}
    path = None
    if isinstance(snapshot, Snapshot):
        record = dict(snapshot.metadata or {})
        data = base64.b64decode(snapshot.image)
        title = snapshot.name if title is None else title
        note = snapshot.description if note is None else note
    elif isinstance(snapshot, dict):
        record = dict(snapshot)
        if not record.get("_path"):
            raise ValueError("a snap entry needs its saved file ('_path')")
        path = Path(record["_path"])
        data = path.read_bytes()
    elif isinstance(snapshot, str | Path):
        path = Path(snapshot).expanduser()
        if not path.is_file():
            raise FileNotFoundError(f"No Snapshot at {path}")
        data = path.read_bytes()
        record = read_png_record(path) or {}
    else:
        raise ValueError("send a Snapshot PNG's path, a Snapshot card or a snap entry")
    try:
        with Image.open(io.BytesIO(data)) as png:
            if png.format != "PNG":
                raise ValueError
            png.load()
            image = png.convert("RGBA") if png.mode not in ("RGB", "RGBA") else png.copy()
    except Exception:
        raise ValueError("a Snapshot must be a PNG image") from None

    formatters = {
        "landscape": format_landscape_state,
        "clustergram": format_clustergram_state,
        "yearbook": format_yearbook_state,
    }
    widgets, states, views = [], [], {}
    for panel in record.get("widgets") or []:
        if not isinstance(panel, dict):
            continue
        source = panel.get("source") if isinstance(panel.get("source"), dict) else {}
        kind = str(source.get("widget") or "")
        name = _ATTACHED_WIDGETS.get(kind, kind.lower() or "view")
        widgets.append(name)
        observed = panel.get("observed_state")
        saved = panel.get("snapshot") if isinstance(panel.get("snapshot"), dict) else {}
        # A Yearbook of datasets (also a multiverse Yearbook) is drawn as a
        # Landscape is: its state and its saved view are a Landscape's.
        of_datasets = name == "yearbook" and "landscape" in (
            (observed or {}).get("kind") if isinstance(observed, dict) else None,
            saved.get("kind"),
        )
        try:
            if of_datasets:
                browser = saved.get("source") if isinstance(saved.get("source"), dict) else {}
                options = {**(browser.get("options") or {}), **(source.get("options") or {})}
                text = "\n".join(
                    part
                    for part in (
                        format_dataset_portraits(options),
                        format_landscape_state(observed) if observed else "",
                    )
                    if part
                )
            else:
                text = formatters[name](observed) if name in formatters and observed else ""
        except Exception:  # an older or unusual record: the image still goes
            text = ""
        if text:
            states.append((name, text))
        # Clerk's Yearbook shows portraits of cells: it cannot show this view again.
        if panel.get("snapshot") and name in _EVIDENCE_VIEW_WIDGETS and not of_datasets:
            views[name] = panel["snapshot"]
    # Of several views, each state says whose it is (the first one's too).
    several = len(widgets) > 1
    return {
        "title": str((record.get("title") if title is None else title) or ""),
        "note": str((record.get("description") if note is None else note) or ""),
        "widget": " + ".join(dict.fromkeys(widgets)) or "view",
        "state": "\n".join(
            f"{name.title()}:\n{text}" if several else text for name, text in states
        ),
        "image_b64": _png_b64(image, size),
        "thumb": _png_b64(image, 200),
        "path": str(path) if path is not None else "",
        "snapshots": views,
    }


#: Widgets a sent Snapshot's saved views can be shown again in.
_EVIDENCE_VIEW_WIDGETS = ("landscape", "clustergram", "yearbook")


def _attachment_summary(item: dict) -> dict:
    """A sent Snapshot as the panel shows it (no full image or state)."""
    return {
        key: item[key]
        for key in ("id", "title", "note", "widget", "thumb", "path", "snapshots")
        if item.get(key)
    }


def _selection_to_payload(selection) -> dict:
    """Normalize a selector result into a JSON-ready payload with ordered ids."""
    if hasattr(selection, "to_json"):
        payload = selection.to_json()
    elif hasattr(selection, "to_dict"):
        payload = selection.to_dict()
    elif isinstance(selection, dict):
        payload = dict(selection)
    else:
        payload = {}

    if "ids" not in payload:
        if hasattr(selection, "names"):
            payload["ids"] = selection.names()
        elif isinstance(selection, Sequence) and not isinstance(selection, str):
            payload["ids"] = list(selection)
        else:
            raise TypeError(
                "`selection` must be an object with to_json()/to_dict() returning "
                "'ids', a selection dict with 'ids', or a sequence of cell ids."
            )

    ids = payload["ids"]
    if isinstance(ids, str) or not isinstance(ids, Sequence):
        raise TypeError("`selection` ids must be a sequence of cell ids.")

    payload["ids"] = [str(name) for name in ids]
    return payload


def _local_dir_for_url(url: str) -> "Path | None":
    """Filesystem directory backing a ``base_url`` served by
    ``celldega.viz.get_local_server()`` (rooted at the caller's cwd), or
    ``None`` if ``url`` isn't a localhost URL. Used to write a small sidecar
    file (e.g. centroid overrides) that the same local server can then serve
    back over HTTP, rather than syncing large per-cell data through the
    widget's comm channel (which doesn't scale to millions of rows).
    """
    if not url:
        return None
    parsed = urlparse(url)
    if parsed.hostname not in ("localhost", "127.0.0.1"):
        return None
    local_dir = Path(parsed.path.lstrip("/"))
    return local_dir if local_dir.is_dir() else None


_SHARED_LOCAL_SERVER_PORT: int | None = None


def _zarr_store_url(zarr_url: Any) -> str:
    """URL for an AnnData Zarr store: an http(s) URL as is, or a local path
    served by one shared ``celldega.viz.get_local_server()`` (rooted at cwd)."""
    global _SHARED_LOCAL_SERVER_PORT

    text = os.fspath(zarr_url)
    if urlparse(text).scheme in ("http", "https"):
        return text.rstrip("/")
    path = Path(text).expanduser().resolve()
    if not path.is_dir():
        raise FileNotFoundError(f"No Zarr store at {path}")
    cwd = Path.cwd().resolve()
    try:
        relative = path.relative_to(cwd)
    except ValueError:
        raise ValueError(
            f"zarr_url {path} is outside the working directory {cwd}, which the local "
            "server serves; move the store under it or pass an http(s) URL."
        ) from None
    if _SHARED_LOCAL_SERVER_PORT is None:
        from .local_server import get_local_server

        _SHARED_LOCAL_SERVER_PORT = get_local_server()
    return f"http://localhost:{_SHARED_LOCAL_SERVER_PORT}/{quote(relative.as_posix())}"


# Widget messages much larger than this can fail to reach the browser.
_SIGNATURE_WARN_BYTES = 30_000_000


def _signature_parquet(adata_sig: Any, groupby: str) -> bytes:
    """``adata_sig`` cell-type means as parquet for UMAP/XY viewport estimates.

    Genes are rows and cell types are columns (DegaFiles' df_sig layout), with
    ``groupby`` and ``units`` in the schema's ``viewport_signature`` metadata.
    Genes with no expression in any cell type are dropped.
    """
    import io

    import pyarrow as pa
    import pyarrow.parquet as pq
    from scipy import sparse

    meta = adata_sig.uns.get("viewport_signature") or {}
    if isinstance(meta, str):
        meta = json.loads(meta)
    # The estimate reads meta["layer"], else the mean counts in layers["counts"]
    # (a "log1p" layer is for z-scored views), else X, else sc.get.aggregate's
    # "mean" layer.
    layer = meta.get("layer") or ("counts" if "counts" in adata_sig.layers else None)
    if layer is not None and layer not in adata_sig.layers:
        raise ValueError(f"adata_sig has no layer {layer!r}.")
    values = adata_sig.layers[layer] if layer is not None else adata_sig.X
    if values is None and "mean" in adata_sig.layers:
        layer, values = "mean", adata_sig.layers["mean"]
    if values is None:
        raise ValueError(
            "adata_sig needs cell-type means in layers['counts'] or X, "
            "or the 'mean' layer of sc.get.aggregate."
        )
    values = np.asarray(values.toarray() if sparse.issparse(values) else values, dtype=np.float32)
    if not np.isfinite(values).all() or (values < 0).any():
        raise ValueError("adata_sig must hold finite, nonnegative means (before z-scoring).")
    groups = pd.Index(adata_sig.obs_names.astype(str))
    genes = pd.Index(adata_sig.var_names.astype(str))
    if not (groups.is_unique and genes.is_unique):
        raise ValueError("adata_sig needs unique cell types (obs_names) and genes (var_names).")

    meta = {
        "groupby": meta.get("groupby", groupby),
        "units": (meta.get("layers") or {}).get(layer)
        or meta.get("units", "mean expression per cell"),
    }
    expressed = (values > 0).any(axis=0)
    frame = pd.DataFrame(values[:, expressed].T, index=genes[expressed], columns=groups)
    table = pa.Table.from_pandas(frame.rename_axis("gene").reset_index(), preserve_index=False)
    table = table.replace_schema_metadata(
        {**(table.schema.metadata or {}), b"viewport_signature": json.dumps(meta).encode()}
    )
    buffer = io.BytesIO()
    pq.write_table(table, buffer, compression="zstd")
    data = buffer.getvalue()
    if len(data) > _SIGNATURE_WARN_BYTES:
        warnings.warn(
            f"adata_sig is {len(data) / 1e6:.0f} MB, which may be too large to send to "
            "the browser; save it as an AnnData Zarr store and pass gene_signature_url.",
            stacklevel=3,
        )
    return data


def _metadata_from_nbhd_like(nbhd_like: Any) -> pd.DataFrame | None:
    obs = getattr(nbhd_like, "obs", None)
    if isinstance(obs, pd.DataFrame):
        meta = obs.copy()
        meta.index = meta.index.astype(str)
        return meta
    return None


def _coerce_nbhd_for_landscape(
    nbhd_like: Any,
    meta_nbhd: pd.DataFrame | None = None,
) -> tuple[gpd.GeoDataFrame | None, pd.DataFrame | None]:
    """Coerce a GeoDataFrame or neighborhood-like object (e.g. a
    ``celldega.nbhd.NeighborhoodCollection``) into Landscape geometry."""
    if nbhd_like is None:
        return None, meta_nbhd

    if isinstance(nbhd_like, gpd.GeoDataFrame):
        gdf = nbhd_like.copy()
        inferred_meta = None
        prefer_meta_columns = False
    else:
        gdf = _nbhd_geometry(nbhd_like)
        inferred_meta = _metadata_from_nbhd_like(nbhd_like)
        prefer_meta_columns = True
        if gdf is None:
            raise TypeError("nbhd must be a GeoDataFrame or an object exposing to_geodataframe()")

    if meta_nbhd is None and inferred_meta is not None:
        meta_nbhd = inferred_meta

    gdf = gdf.copy()
    if gdf.index is not None:
        gdf.index = gdf.index.astype(str)

    if "name" not in gdf.columns:
        if "neighborhood_id" in gdf.columns:
            gdf["name"] = gdf["neighborhood_id"].astype(str)
        elif "nbhd_id" in gdf.columns:
            gdf["name"] = gdf["nbhd_id"].astype(str)
        else:
            gdf["name"] = gdf.index.astype(str)
    else:
        gdf["name"] = gdf["name"].astype(str)

    if isinstance(meta_nbhd, pd.DataFrame):
        meta_nbhd = meta_nbhd.copy()
        meta_nbhd.index = meta_nbhd.index.astype(str)
        meta_by_name = meta_nbhd.reindex(gdf["name"].astype(str))
        for col in meta_by_name.columns:
            if prefer_meta_columns or col not in gdf.columns:
                gdf[col] = meta_by_name[col].to_numpy()

    if "cat" not in gdf.columns:
        gdf["cat"] = gdf["name"]
    gdf["cat"] = gdf["cat"].fillna(gdf["name"]).astype(str)

    if "color" not in gdf.columns:
        gdf["color"] = _DEFAULT_NBHD_COLOR
    gdf["color"] = gdf["color"].fillna(_DEFAULT_NBHD_COLOR).astype(str)

    if "area" not in gdf.columns:
        gdf["area"] = gdf.geometry.area
    gdf["area"] = pd.to_numeric(gdf["area"], errors="coerce").fillna(0)

    return gdf, meta_nbhd


class _RasterCapture(traitlets.HasTraits):
    """Mixin: ask the browser for a screenshot of what a widget shows.

    ``request_raster()`` sends the browser a one-off message; its reply fills these
    Python-side traits. They are deliberately *not* synced, so captured images never
    end up in the notebook's saved widget state. Subclasses call
    :meth:`_listen_for_raster` from ``__init__``.
    """

    raster_png = traitlets.Unicode("")
    raster_thumb = traitlets.Unicode("")
    # The exact deck.gl view state (zoom/pan/rotation) at capture time, for
    # reproducibility -- pairs with ``raster_png`` (Landscape; empty for a Clustergram,
    # whose view is reproduced with apply_state).
    raster_view_state = traitlets.Dict(default_value={})
    raster_error = traitlets.Unicode("")
    # Id of the latest request the browser answered (successfully or not). Set last,
    # so observers of this trait see the finished capture.
    raster_capture_id = traitlets.Int(0)
    latest_snapshot = traitlets.Dict(default_value={})
    snapshot_error = traitlets.Unicode("")
    snapshot_capture_id = traitlets.Int(0)
    # Optional, producer-declared immutable revision of the data (a release tag, a
    # commit hash, or dega.viz.fingerprint_dataset(...)). Saved views record it, and
    # restoring compares it when both the view and the widget declare one.
    data_revision = traitlets.Unicode("").tag(sync=True)

    def request_snapshot(
        self,
        *,
        max_size=1024,
        thumb_size=192,
        description=None,
        author=None,
        background: str | None = "white",
        **state_options,
    ) -> int:
        """Capture image, observed state, replay settings and identity in one browser task.

        ``background`` is a CSS color behind the image where the visualization draws
        nothing (white by default); ``None`` keeps the canvas's transparency.

        The asynchronous reply sets ``latest_snapshot`` and ``snapshot_capture_id``.
        These traits are never synced or embedded in notebook widget state.
        """
        metadata = {
            key: value
            for key, value in {"description": description, "author": author}.items()
            if value is not None
        }
        if any(not isinstance(value, str) for value in metadata.values()):
            raise ValueError("description and author must be strings")
        if background is not None and not isinstance(background, str):
            raise ValueError("background must be a CSS color string or None")
        self._snapshot_request_id += 1
        self.send(
            {
                "event": "capture_snapshot",
                "id": self._snapshot_request_id,
                "options": {
                    "max_size": int(max_size),
                    "thumb_size": int(thumb_size),
                    "background": background,
                    "state": state_options,
                    **metadata,
                },
            }
        )
        return self._snapshot_request_id

    def _on_snapshot_msg(self, _widget, content, _buffers) -> None:
        if not isinstance(content, dict) or content.get("event") not in (
            "snapshot",
            "snapshot_error",
        ):
            return
        rid = content.get("id")
        if not isinstance(rid, int) or not 0 < rid <= self._snapshot_request_id:
            return
        self._snapshot_replies[rid] = deepcopy(content)
        while len(self._snapshot_replies) > 64:
            del self._snapshot_replies[next(iter(self._snapshot_replies))]
        if rid >= self._latest_snapshot_id:
            self._latest_snapshot_id = rid
            self.snapshot_error = str(content.get("error") or "")
            if content["event"] == "snapshot":
                snapshot = deepcopy(content.get("snapshot") or {})
                self.latest_snapshot = snapshot
                image = snapshot.get("image") or {}
                self.raster_view_state = dict(image.get("view_state") or {})
                self.raster_thumb = image.get("thumb") or ""
                self.raster_png = image.get("png") or ""
                if hasattr(self, "latest_state"):
                    self.latest_state = dict(snapshot.get("observed_state") or {})
        # Every reply wakes waiters; callers match the exact request id in the cache.
        self.snapshot_capture_id = rid

    def request_raster(self, max_size: int = 1024, thumb_size: int = 192) -> int:
        """Ask the browser to capture the current view.

        Capture is asynchronous. The reply sets ``raster_png`` (base64 PNG with no
        ``data:`` prefix, longest side at most ``max_size`` px), ``raster_thumb`` (a
        preview at most ``thumb_size`` px) and ``raster_view_state`` (the exact zoom/pan
        at capture time). ``observe`` those traits, or read them once the browser has
        replied; a failed capture sets ``raster_error`` instead. Nothing is written to
        disk.

        Args:
            max_size (int): Longest side of the captured image, in pixels.
            thumb_size (int): Longest side of the preview, in pixels.

        Returns:
            int: The id of this request.
        """
        self._raster_request_id += 1
        self.send(
            {
                "event": "capture_raster",
                "id": self._raster_request_id,
                "max_size": int(max_size),
                "thumb_size": int(thumb_size),
            }
        )
        return self._raster_request_id

    def _listen_for_raster(self) -> None:
        self._raster_request_id = 0
        self._snapshot_request_id = 0
        self._latest_snapshot_id = 0
        self._snapshot_replies = {}
        self.on_msg(self._on_custom_msg)
        self.on_msg(self._on_snapshot_msg)

    def _on_custom_msg(self, _widget, content, _buffers) -> None:
        """Handle a screenshot reply from the browser."""
        if not isinstance(content, dict):
            return
        event = content.get("event")
        if event not in ("raster", "raster_error"):
            return
        reply_id = content.get("id")
        reply_id = reply_id if isinstance(reply_id, int) else self.raster_capture_id
        # Ignore stale replies (e.g. a second view answering an older request).
        if reply_id < self.raster_capture_id:
            return
        if event == "raster_error":
            self.raster_error = str(content.get("error") or "Raster capture failed")
        else:
            self.raster_error = ""
            # View state and preview first, so observers of ``raster_png`` see a
            # consistent capture.
            self.raster_view_state = dict(content.get("view_state") or {})
            self.raster_thumb = content.get("thumb") or ""
            self.raster_png = content.get("png") or ""
        self.raster_capture_id = reply_id


class _StateGetter(traitlets.HasTraits):
    """Mixin: request bounded observations of what a widget shows (the getter).

    The widget's front end answers a ``{"event": "get_state", "id", "options"}``
    message with ``{"event": "state", "id", "state"}`` (or ``"state_error"``). The
    snapshot is kept Python-side only -- these traits are never synced, so snapshots
    are not saved into the notebook's widget state. Subclasses call
    :meth:`_listen_for_state` from ``__init__`` and expose a ``request_state`` method
    that builds the options.
    """

    latest_state = traitlets.Dict(default_value={})
    state_error = traitlets.Unicode("")
    # Id of the latest request the browser answered (successfully or not). Set last,
    # so observers of this trait see the finished snapshot.
    state_capture_id = traitlets.Int(0)

    def _listen_for_state(self) -> None:
        self._state_request_id = 0
        self.on_msg(self._on_state_msg)

    def _send_state_request(self, options: dict) -> int:
        self._state_request_id += 1
        self.send({"event": "get_state", "id": self._state_request_id, "options": options})
        return self._state_request_id

    def _on_state_msg(self, _widget, content, _buffers) -> None:
        if not isinstance(content, dict) or content.get("event") not in ("state", "state_error"):
            return
        reply_id = content.get("id")
        reply_id = reply_id if isinstance(reply_id, int) else self.state_capture_id
        if reply_id < self.state_capture_id:
            return  # stale reply (e.g. a second view answering an older request)
        if content["event"] == "state_error":
            self.state_error = str(content.get("error") or "State snapshot failed")
        else:
            self.state_error = ""
            self.latest_state = dict(content.get("state") or {})
        self.state_capture_id = reply_id


class _StateSnapshots(_StateGetter):
    """Mixin: the getter plus setters and saved-view restores, with acknowledgements.

    For widgets whose front end applies ``apply_state`` and ``restore_snapshot``
    (Landscape, Clustergram and the spatial clouds); subclasses define
    ``apply_state``.

    Python can't wait for the browser inside the cell that sent a request: the
    kernel handles the browser's reply only after the cell finishes. Check
    :meth:`get_apply_result` (or observe ``apply_capture_id``) from a later cell;
    :meth:`wait_for_apply` and :meth:`apply_state_async` are for code running
    outside a cell, such as a background task or an application.
    """

    apply_error = traitlets.Unicode("")
    apply_capture_id = traitlets.Int(0)
    # from_png constructs a widget before it has a browser view. A synced
    # one-shot request survives that gap; the renderer consumes and clears it.
    _initial_snapshot = traitlets.Dict(default_value={}).tag(sync=True)

    @property
    def apply_request_id(self) -> int:
        """ID of the last submitted setter; submission alone is not success."""
        return self._apply_request_id

    def get_apply_result(self, request_id: int) -> dict | None:
        """This request's acknowledgement (``None`` while pending), never a newer one's.

        In a notebook, call it from a cell after the one that made the request.
        """
        return deepcopy(self._apply_replies.get(request_id))

    async def wait_for_apply(self, request_id: int, *, timeout: float = 10) -> list[str]:
        """Await an exact browser acknowledgement; timeout does not cancel browser work.

        Not from the notebook cell that made the request: the reply can't arrive
        until that cell finishes, so the wait would time out. Use it from a
        background task (``asyncio.ensure_future``) or an application; in a
        notebook, check :meth:`get_apply_result` in a later cell instead.

        Browser failures may leave partial changes. A timed-out call raises rather
        than claiming success; recapture the view before using it as evidence.
        """
        if not isinstance(request_id, int) or request_id < 1:
            raise ValueError("request_id must be a positive integer")
        if not isinstance(timeout, int | float) or not np.isfinite(timeout) or timeout <= 0:
            raise ValueError("timeout must be positive and finite")
        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout
        while True:
            reply = self.get_apply_result(request_id)
            if reply is not None:
                if reply["event"] == "apply_error":
                    raise ValueError(reply.get("error") or "apply_state failed")
                return list(reply.get("done") or [])
            if loop.time() >= deadline:
                raise TimeoutError(
                    f"No browser acknowledgement for request {request_id} within "
                    f"{timeout:g} s. Awaited in the notebook cell that sent it? The "
                    "reply arrives only after the cell finishes: check "
                    f"get_apply_result({request_id}) in a later cell."
                )
            await asyncio.sleep(min(0.01, max(0, deadline - loop.time())))

    async def apply_state_async(self, changes: dict, *, timeout: float = 10) -> list[str]:
        """Submit settings and return after the browser confirms completion.

        Like :meth:`wait_for_apply`, not from the notebook cell that sends them.

        The browser is told how long the answer is waited for. A Landscape of
        several datasets shows newly selected genes once every dataset has loaded
        them; with little time left it colors the datasets that have, and its
        answer names the ones still loading (they show the genes when theirs
        arrive).
        """
        if not isinstance(timeout, int | float) or not np.isfinite(timeout) or timeout <= 0:
            raise ValueError("timeout must be positive and finite")
        self._apply_timeout = timeout
        try:
            self.apply_state(changes)
        finally:
            self._apply_timeout = None
        return await self.wait_for_apply(self.apply_request_id, timeout=timeout)

    def restore_snapshot(
        self,
        snapshot: dict,
        *,
        allow_resize: bool = False,
        allow_unverified: bool | None = None,  # accepted for earlier callers; not needed
    ) -> int:
        """Restore a saved view's supported settings, after the browser checks it fits.

        The browser compares the saved view's data identity (cell, gene and
        cluster-label names, or a Clustergram's row and column names, plus a declared
        ``data_revision``) and canvas size with what it shows, and changes nothing if
        either differs. ``allow_resize=True`` accepts a different canvas size.
        ``allow_unverified`` is accepted for earlier callers and ignored: saved views
        no longer need it.

        Returns a request id: check :meth:`get_apply_result` in a later cell, or
        observe ``apply_capture_id`` / ``apply_error``.
        """
        from .snapshots import validate_snapshot

        if not isinstance(allow_resize, bool):
            raise ValueError("allow_resize must be a boolean")
        validate_snapshot(snapshot)
        self._apply_request_id += 1
        self.send(
            {
                "event": "restore_snapshot",
                "id": self._apply_request_id,
                "snapshot": deepcopy(snapshot),
                "options": {"allow_resize": allow_resize},
            }
        )
        return self._apply_request_id

    def restore_png(self, path: str | Path, *, panel: int = 0, allow_resize: bool = False) -> int:
        """Restore a PNG's saved panel into this already displayed visualization.

        Use ``dega.viz.from_png`` to construct a fresh widget instead. Returns an
        acknowledgement request id, as :meth:`restore_snapshot` does.
        """
        from .reopen import _png_panel

        _saved, snapshot = _png_panel(path, panel)
        return self.restore_snapshot(snapshot, allow_resize=allow_resize)

    def _queue_initial_snapshot(self, snapshot: dict, *, allow_resize: bool = False) -> int:
        """Queue from_png's one-shot restore for the first browser render."""
        from .snapshots import validate_snapshot

        validate_snapshot(snapshot)
        if not isinstance(allow_resize, bool):
            raise ValueError("allow_resize must be a boolean")
        self._apply_request_id += 1
        self._initial_snapshot = {
            "event": "restore_snapshot",
            "id": self._apply_request_id,
            "snapshot": deepcopy(snapshot),
            "options": {"allow_resize": allow_resize},
        }
        return self._apply_request_id

    def _listen_for_state(self) -> None:
        super()._listen_for_state()
        self._apply_request_id = 0
        self._apply_replies = {}
        self._latest_apply_id = 0
        self.on_msg(self._on_apply_msg)

    # How long the caller waits for the browser's answer, in seconds, while
    # apply_state_async submits a request (None otherwise).
    _apply_timeout: float | None = None

    def _send_apply_request(self, changes: dict) -> int:
        self._apply_request_id += 1
        message = {"event": "apply_state", "id": self._apply_request_id, "changes": changes}
        if self._apply_timeout is not None:
            # A little less than the wait, for the answer's way back: the browser
            # ends what it waits on (genes loading in several datasets) in time
            # to show what has loaded and say so.
            message["timeout_ms"] = max(1, int(self._apply_timeout * 900))
        self.send(message)
        return self._apply_request_id

    def _on_apply_msg(self, _widget, content, _buffers) -> None:
        if not isinstance(content, dict) or content.get("event") not in ("applied", "apply_error"):
            return
        reply_id = content.get("id")
        if not isinstance(reply_id, int):
            return
        self._apply_replies[reply_id] = dict(content)
        while len(self._apply_replies) > 64:
            del self._apply_replies[next(iter(self._apply_replies))]
        if reply_id >= self._latest_apply_id:
            self._latest_apply_id = reply_id
            self.apply_error = (
                str(content.get("error") or "apply_state failed")
                if content["event"] == "apply_error"
                else ""
            )
        self.apply_capture_id = reply_id


class _CellAttributes(traitlets.HasTraits):
    """Mixin: what a spatial widget's cells are shown by (the menu under CELL).

    Their clusters, another per-cell ``cell_attr`` column, or a label set that
    names the clusters (Landscape and Yearbook).
    """

    #: ``{attribute: {category: hex}}`` for the other ``cell_attr`` columns (from
    #: AnnData's ``uns[f"{attr}_colors"]``); uncolored ones get evenly spaced hues.
    cell_attr_colors = traitlets.Dict({}).tag(sync=True)
    #: Named labelings of the clusters, ``{name: {"labels": {cluster: label},
    #: "colors": {label: hex}}}``, e.g. Clustergram cell types or Clerk's proposed
    #: ones (set with :meth:`set_labels`). The menu under CELL shows cells by one.
    label_sets = traitlets.Dict({}).tag(sync=True)
    #: What cells are shown by: ``""`` (their clusters), another ``cell_attr``
    #: column, or a label set's name. The menu under CELL sets it too.
    cell_attribute = traitlets.Unicode("").tag(sync=True)

    def set_labels(self, name: str, labels: dict | None, colors: dict | None = None) -> None:
        """Name the clusters, as a label set the menu under CELL can show cells by.

        For example ``landscape.set_labels("cell_type", {"4": "Goblet cells", "7":
        "Goblet cells"})``. Shown by it, each labeled cluster takes its label's color
        (from ``colors``, else that of its first cluster) and the bar graph has one
        bar per label; clicking one selects its clusters. Cells stay clusters, so
        cluster links and saved views keep working.

        A linked Clustergram's column categories and Clerk's proposed cell types
        (``clerk_cell_type``) arrive as label sets on their own.

        Args:
            name: The set's name, shown in the menu.
            labels: ``{cluster: label}``; empty labels are left out. ``None`` (or
                nothing left) removes the set.
            colors: Optional ``{label: hex}``.
        """
        name = str(name)
        if not name:
            raise ValueError("a label set needs a name")
        sets = dict(self.label_sets)
        labels = {str(k): str(v) for k, v in (labels or {}).items() if v not in (None, "")}
        if labels:
            entry: dict = {"labels": labels}
            if colors:
                entry["colors"] = {str(k): str(v) for k, v in colors.items()}
            sets[name] = entry
        else:
            sets.pop(name, None)
        if sets != self.label_sets:
            self.label_sets = sets


def _open_tour(tour, tour_dir, edit: bool) -> tuple[dict, Path | None]:
    """The tour a Landscape opens with, and its file.

    ``tour`` is a name (a file in ``tour_dir``), the path of a ``.json`` file, a tour
    record or None. A tour to give must have a file; one to make (``edit``) starts
    empty when it has none, and its file is written on the first Save.
    """
    from .tours import empty_tour, read_tour, tour_path, validate_tour

    if tour is None:
        return {}, None
    if isinstance(tour, dict):
        validate_tour(tour)
        return deepcopy(tour), None
    file = tour_path(tour, tour_dir)
    if file.exists():
        return read_tour(file), file
    if not edit:
        raise FileNotFoundError(
            f"There is no tour at {file}. Pass tour_edit=True to make it: its file is "
            "written when you press Save."
        )
    return empty_tour(file.stem), file


class Landscape(Screenshots, _RasterCapture, _StateSnapshots, _CellAttributes, CelldegaWidget):
    """
    Interactive spatial tissue and low dimensional embedding landscapes.

    Spatial datasets read image, cell-boundary, transcript, and expression
    DegaFiles through ``base_url``. Single-cell UMAP/XY views can instead read
    AnnData Zarr through ``zarr_url``. The browser loads the source files
    directly; optional ``adata`` supplies metadata, colors, and UMAP positions.
    See the Landscape guide and File Formats documentation for storage layouts.

    A Landscape is one view under one camera, of one dataset or, with ``grid``,
    of several side by side (a group landscape). A :class:`Yearbook` gives each
    dataset, or each analysis of one dataset (a multiverse Yearbook), a
    portrait of its own.

    Args:
        ini_x (float): The initial x-coordinate of the view.
        ini_y (float): The initial y-coordinate of the view.
        ini_zoom (float): The initial zoom level of the view.
        min_zoom (float, optional): Furthest zoom out. Default: one zoom level
            past the tissue-wide view.
        max_zoom (float, optional): Closest zoom in. Default: about 10 µm
            across the map's shorter side.
        max_tiles_to_view (int, optional): Tiles in view below which
            transcripts and cell boundaries load automatically (close-up).
            Default: 50.
        intermediate_zoom_limit (float, optional): How far out the TRX button
            can still load transcripts and cell boundaries on demand, as a
            multiple of ``max_tiles_to_view``. This counts tiles, so 9 allows a
            view 3 times wider than close-up. 1 turns this off. Default: 9.
        rotation_orbit (float, optional): Rotating angle around orbit axis for
            point-cloud views.
        rotation_x (float, optional): Rotating angle around X axis for
            point-cloud views.
        token (str): The token traitlet.
        base_url (str or list): DegaFiles URL(s), mutually exclusive with
            zarr_url. Can be a single string
            or a list of dicts with 'url' and 'label' keys for multiple datasets.
            Example: [{'url': 'http://...', 'label': 'Dataset1'}, ...]
            You can also pass a simple list of URL strings. With ``datasets``,
            the folder that holds the datasets.
        transform (array-like, str or list, optional): The micron-to-image
            transform, which puts neighborhoods given in microns on the image
            and returns drawn gates and neighborhoods (``nbhd``,
            ``nbhd_polygons``) in microns. By default each dataset's
            ``micron_to_image_transform.csv`` is read from its DegaFiles (with
            ``creds`` when they are in a private S3 bucket). Give it when Python
            cannot read ``base_url`` (e.g. a path only the browser resolves): a
            3x3 (or 2x3 affine) matrix or the path of the file, for every
            dataset, or a list with one per dataset. A transform that cannot
            be read is the identity, with a warning: shapes are then in pixels.
        creds (dict, optional): Temporary AWS credentials to read DegaFiles in
            a private S3 bucket (see ``dega.viz.aws_creds``).
        datasets (list[str], optional): Datasets by name, in the folder
            ``base_url``: each dataset's DegaFiles are at
            ``f"{base_url}/{name}"``, or where its name replaces ``{dataset}``
            in ``base_url`` (``"https://host/cohort/{dataset}/degafiles"``). The
            names label the datasets in the dataset menu and in ``grid``, and are the
            prefixes ``cell_name_prefix`` looks for.
        zarr_url (str or Path, optional): A single-cell AnnData Zarr store to read
            instead of DegaFiles (``technology="Chromium"``, the default with
            ``zarr_url``): an http(s) URL, e.g. on Hugging Face, or a local path
            under the working directory, served by a local server. Gene
            expression comes from a CSC matrix in the store, ``X`` or a layer
            such as ``adata.layers["counts_csc"] = adata.layers["counts"].tocsc()``.
            Optional ``var["mean"]`` and ``var["max"]`` hold the gene statistics
            DegaFiles keep in ``meta_gene.parquet``; cell attributes, cluster
            colors (``uns[f"{cluster_attr}_colors"]``), and ``obsm["X_umap"]`` come
            from the store unless ``adata`` is passed too. Consolidate the store's
            metadata (``zarr.consolidate_metadata``) so it opens in one request.
        zarr_layer (str, optional): The ``zarr_url`` layer to read expression
            from, or ``"X"``. By default, ``X`` if it is CSC, else the store's
            only CSC layer.
        gene_signature_url (str or Path, optional): Dense AnnData Zarr of cell-type
            mean expression for UMAP/XY viewport estimates. ``obs_names`` match
            the cell category labels and ``var_names`` are genes. The estimate
            reads nonnegative means from ``layers['counts']`` (mean counts per
            cell) when present, else ``X``; a ``layers['log1p']`` of mean log1p
            expression can sit alongside for z-scored views. ``uns['viewport_signature']``
            is a JSON string with ``groupby`` (the cell attribute) and
            ``units``, and optionally ``layer`` (the layer to read) and
            ``layers`` (units per layer).
        adata_sig (AnnData, optional): The same cell-type means as an in-memory
            AnnData, read the same way, e.g. ``sc.get.aggregate(adata,
            by="leiden", func="mean", layer="counts")`` (whose ``"mean"`` layer
            is used when there is neither ``layers['counts']`` nor ``X``). Sent
            with the widget, so keep it to tens of MB; save larger signatures to
            Zarr for ``gene_signature_url``. ``groupby`` defaults to
            ``cluster_attr`` and ``units`` to "mean expression per cell" unless
            ``uns['viewport_signature']`` sets them. Spatial DegaFiles fall back
            to their own ``df_sig.parquet`` for their clusters.
        dataset_names (list, optional): Short names for the datasets to display in
            the dataset menu (under the IMG row). Should match the length of base_urls.
            Example: ['Brain', 'Kidney'] for two datasets.
        rotate (float, optional): Degrees to rotate the 2D landscape visualization.
        adata (AnnData, optional): Cell metadata from ``obs``, cluster colors
            from ``uns``, and UMAP coordinates from ``obsm["X_umap"]``.
            Overrides source metadata; ``obs_names`` must match source cell IDs.
            Expression is read from DegaFiles or Zarr, not from this object.
        AnnData (AnnData, optional): Alias of adata.
        cluster_attr (str, optional): Cell attribute used for cluster colors and
            composition bars. Default: "leiden".
        cell_attr (list of str, optional): Cell attributes to expose. The
            cluster_attr is always included. Default: ["leiden"].
        grid (bool or tuple, optional): With several datasets (a list of
            ``base_url``), lay them out side by side in one view, a group
            landscape under one camera: zooming in on a dataset, or clicking
            one of its cells, brings it into focus, and only the dataset in
            focus loads transcripts and cell boundaries. ``True`` makes the
            grid as square as fits; ``(rows, cols)`` sets it, e.g. ``(2, 2)``
            or ``(1, 4)``, and
            ``None`` in one dimension means as many as needed, e.g.
            ``(None, 3)``. Not for point-cloud (3D) views. To compare several
            ``cell_attr`` columns of one dataset, or datasets each in a view of its
            own, use a :class:`Yearbook`. Default: False.
        landscape_state (str, optional): "spatial", "umap", or "xy", depending
            on the available data. Single-cell data defaults to UMAP when
            supplied, otherwise XY.
        xy_genes (list of str, optional): Genes for the X and Y expression axes.
            When empty at initialization, uses the two genes with the highest
            whole-dataset mean expression; ties/missing statistics use dataset
            gene order. Explicit axes and later saved-view restores take precedence.
        xy_scale (str, optional): "linear" or "log1p". Default: "log1p".
        nbhd (GeoDataFrame, optional): Neighborhood polygons, or an object
            exposing to_geodataframe(). Polygons retain their spatial/UMAP/XY
            coordinate-space metadata.
        nbhd_edit (bool, optional): Enable neighborhood editing. Default: False.
        mini_map (str, optional): The mini map above the scale bar: the tissue's
            outline (each dataset's, with ``grid``) and the field of view.
            ``"auto"`` shows it while the view is panned or zoomed, and a click
            on the scale bar keeps it; ``"on"`` keeps it from the start;
            ``"off"`` never shows it. Pinned, its field of view can be dragged.
            Default: ``"auto"``.
        tissue_border (bool or GeoDataFrame, optional): A thin outline of the
            tissue (of each dataset's, with ``grid``) over the cells of a
            filtered view: when clusters are selected, or cells are colored by a
            gene's expression. It shows where the tissue ends; white over the
            image background, dark otherwise. ``True`` computes a coarse outline
            from the cell centroids in the browser; ``False`` draws none. Or
            pass the outline itself, in microns as ``nbhd`` is (a GeoDataFrame,
            GeoSeries or shapely geometry, such as the first result of
            ``dega.nbhd.tissue_context``): holes are kept, and the mini map
            shows the same outline. With several datasets, a ``dataset`` column
            gives each row's position in ``base_url``. Default: True.
        cluster_nbhd (GeoDataFrame, optional): Each cluster's neighborhood (an
            alpha shape of its cells), in microns, with the cluster's name in a
            ``cat`` column (and a ``dataset`` column with several datasets): the
            second result of ``dega.nbhd.tissue_context``. A cluster's
            neighborhood is outlined in the cluster's color only while a gene's
            expression is shown within that cluster (a click on a Clustergram
            tile of a gene and a cluster), so that the expression is seen
            against the cluster's domain. Clusters selected on their own get
            none, and neither does a gene shown within several clusters. Names are matched to the categories of the attribute shown.
        dataset_name (str, optional): The name of the dataset to visualize. This
            will show up in the user interface bar.
        cell_name_prefix (bool, optional): If True, ``adata.obs_names`` are
            ``"<dataset>_<cell>"``: ``<cell>`` is the cell's name in its
            DegaFiles and ``<dataset>`` is its dataset's name (a
            ``dataset_names`` entry, a ``base_urls`` entry's ``short_label`` or
            ``label``, or with one dataset ``dataset_name``). One AnnData can then
            describe several datasets whose DegaFiles reuse cell names: each
            dataset in the dataset menu shows its own cells' metadata, UMAP
            positions and cluster counts. When no obs name starts with a
            dataset's name and ``_``, names are cut at their first ``_`` instead.
            Default: False.
        use_adata_3d_centroids (bool, optional): For ``technology="point-cloud"``
            views given an ``adata``, render that AnnData's
            ``obsm["spatial"]``/``obs[z_key]`` centroids instead of the geometry
            baked into ``cell_metadata.parquet`` — no DegaFiles rewrite needed to
            preview a candidate alignment. Has no effect on 2D (non point-cloud)
            views, which always use the on-disk x/y. Default: True.
        z_key (str, optional): ``adata.obs`` column holding the Z coordinate used
            for ``use_adata_3d_centroids`` (falls back to 0 if absent). Default:
            "Z".
        tour (str, Path or dict, optional): A tour of this Landscape: stops (saved
            views, each with a caption and optional details) that a play button
            over the view plays in order, the camera gliding from one to the
            next. A name (``"glomeruli"``, kept at ``<tour_dir>/glomeruli.json``),
            the path of a tour's ``.json`` file, or a tour record. It must be a
            tour of this Landscape's data. See :attr:`tour`.
        tour_edit (bool, optional): Make the tour instead of giving it: a bar
            along the bottom of the view adds a stop from the view as it is
            (**+**), edits each stop's caption and details where they show,
            deletes and reorders stops, previews the tour and saves it. With a
            ``tour`` that has no file yet, the tour starts empty and its file is
            written on the first Save. Set it later (``landscape.tour_edit =
            False``) to give the tour as it is, saved or not. Default: False.
        tour_dir (str or Path, optional): The folder of tours given by name.
            Default: ``celldega_files/tours``.

    ``use_adata_3d_centroids`` writes centroids to a small file next to
    ``base_url`` and fetches it over HTTP when ``base_url`` is a local
    ``celldega.viz.get_local_server()`` address (millions of per-cell
    centroids don't fit through the widget's comm channel); otherwise it
    falls back to syncing them directly through the widget state, which is
    fine for smaller datasets.

    A point-cloud (3D) view requires a real, pre-built DegaFiles ``base_url``
    like any other technology — build one with the ``celldega.pre`` module
    (e.g. :func:`celldega.pre.write_point_cloud_dataset` for a 3D ``AnnData``).
    ``adata`` here is only ever used for cell attributes/metadata, never for
    spatial positions.

    The AnnData input automatically extracts cell attributes (e.g., ``leiden``
    clusters), the corresponding colors (or derives them when missing), and any
    available UMAP coordinates.
    """

    _esm = _WIDGET_ESM
    #: What it shows; a Stack holds one kind (see celldega.viz.compose).
    view_kind = "spatial"
    component = traitlets.Unicode("Landscape").tag(sync=True)

    technology = traitlets.Unicode("Xenium").tag(sync=True)
    base_url = traitlets.Unicode("").tag(sync=True)
    # Single-cell data from an AnnData Zarr store instead of DegaFiles.
    zarr_url = traitlets.Unicode("").tag(sync=True)
    zarr_layer = traitlets.Unicode("").tag(sync=True)
    # List of dataset configurations: [{'url': str, 'label': str}, ...]
    base_urls = traitlets.List(trait=traitlets.Dict(), default_value=[]).tag(sync=True)
    cell_name_prefix = traitlets.Bool(False).tag(sync=True)
    token = traitlets.Unicode("").tag(sync=True)
    creds = traitlets.Dict({}).tag(sync=True)
    max_tiles_to_view = traitlets.Int(50).tag(sync=True)
    intermediate_zoom_limit = traitlets.Float(9.0).tag(sync=True)

    ini_x = traitlets.Float().tag(sync=True)
    ini_y = traitlets.Float().tag(sync=True)
    ini_z = traitlets.Float().tag(sync=True)
    ini_zoom = traitlets.Float(0).tag(sync=True)
    min_zoom = traitlets.Float(default_value=None, allow_none=True).tag(sync=True)
    max_zoom = traitlets.Float(default_value=None, allow_none=True).tag(sync=True)
    rotation_orbit = traitlets.Float(0).tag(sync=True)
    rotation_x = traitlets.Float(0).tag(sync=True)
    rotate = traitlets.Float(0).tag(sync=True)
    dataset_name = traitlets.Unicode("").tag(sync=True)
    region = traitlets.Dict({}).tag(sync=True)
    scale_bar_microns_per_pixel = traitlets.Float(default_value=None, allow_none=True).tag(
        sync=True
    )
    mini_map = traitlets.CaselessStrEnum(["auto", "on", "off"], default_value="auto").tag(sync=True)
    tissue_border = traitlets.Bool(True).tag(sync=True)
    # Outlines given as tissue_border: [{"dataset", "rings"}], in image coordinates.
    tissue_border_rings = traitlets.List([]).tag(sync=True)
    # Outlines given as cluster_nbhd: [{"dataset", "cat", "rings"}].
    cluster_nbhd_rings = traitlets.List([]).tag(sync=True)

    # All neighborhoods, with a `space` column and full coordinate_space metadata.
    nbhd = traitlets.Instance(gpd.GeoDataFrame, allow_none=True)
    nbhd_geojson = traitlets.Dict({}).tag(sync=True)

    # Enable editing of neighborhoods when True
    nbhd_edit = traitlets.Bool(False).tag(sync=True)

    meta_nbhd = traitlets.Instance(pd.DataFrame, allow_none=True)

    meta_cluster = traitlets.Dict({}).tag(sync=True)
    #: Pins shown with the PINS button (see :attr:`pins`): name, memo, position and
    #: saved view of each Snapshot.
    pin_data = traitlets.List(default_value=[]).tag(sync=True)
    #: Whether the pins are shown (the PINS button toggles it).
    show_pins = traitlets.Bool(False).tag(sync=True)
    #: The tour (see :attr:`tour`) as the browser has it: its name, what it records
    #: of the data and its stops. While a tour is made it holds the draft, so
    #: nothing is lost by turning ``tour_edit`` off before saving.
    tour_data = traitlets.Dict(default_value={}).tag(sync=True)
    #: Whether the tour is being made (a bar of controls along the view) instead of
    #: given (a play button over it). Change it at any time.
    tour_edit = traitlets.Bool(False).tag(sync=True)
    #: Whether the tour has edits that are not in its file yet (Save is then blue).
    tour_unsaved = traitlets.Bool(False).tag(sync=True)
    #: Folder for tours given by name (default ``celldega_files/tours``).
    tour_dir: str | Path | None = None
    #: A Snapshot card asks to open its view (``{"id", "snapshot"}``) and the browser
    #: answers in ``view_result``; linked in the browser, so cards work without a
    #: kernel too (see :class:`Snapshot`).
    view_request = traitlets.Dict({}).tag(sync=True)
    view_result = traitlets.Dict({}).tag(sync=True)
    _JS_VIEW_LINK = True
    selected_cells = traitlets.List(trait=traitlets.Unicode(), default_value=[]).tag(sync=True)
    #: Clusters highlighted in the browser while cells are colored by cluster (set by
    #: the front end; a linked Clustergram shows them as blue column labels).
    selected_clusters = traitlets.List(trait=traitlets.Unicode(), default_value=[]).tag(sync=True)
    landscape_state = traitlets.Unicode("spatial").tag(sync=True)
    xy_genes = traitlets.List(trait=traitlets.Unicode(), default_value=[], maxlen=2).tag(sync=True)
    xy_scale = traitlets.Enum(["linear", "log1p"], default_value="log1p").tag(sync=True)
    gene_signature_url = traitlets.Unicode("").tag(sync=True)
    # All drawn NBHDs keep their coordinate space. Only physical polygons
    # receive a tissue affine when exposed as a Python GeoDataFrame.
    gates = traitlets.Dict({"type": "FeatureCollection", "features": []}).tag(sync=True)
    view_space = traitlets.Dict({}).tag(sync=True)

    update_trigger = traitlets.Dict().tag(sync=True)
    # Browser-linked gene focus (e.g. a click in Enrich). The front end turns
    # this into the same gene-selection action as a Clustergram row click.
    focused_gene = traitlets.Unicode("").tag(sync=True)
    cell_clusters = traitlets.Dict({}).tag(sync=True)
    # AnnData obs columns (cell attributes)
    cell_attr = traitlets.List(
        trait=traitlets.Unicode(),
        default_value=["leiden"],
    ).tag(sync=True)

    # obs column driving the cluster color legend/meta_cluster_parquet key field
    cluster_attr = traitlets.Unicode("leiden").tag(sync=True)

    #: ``[rows, cols]`` of the grid of datasets set by ``grid``; empty without
    #: ``grid``.
    grid_shape = traitlets.List(trait=traitlets.Int(), default_value=[]).tag(sync=True)

    segmentation = traitlets.Unicode("default").tag(sync=True)

    # Named alignment variant for point-cloud technology. When set, cell
    # positions are read from cell_metadata_<alignment>.parquet (written by
    # celldega.pre.write_point_cloud_dataset(name=...)) while clusters/genes keep
    # loading from their normal (segmentation-driven) paths.
    alignment = traitlets.Unicode("").tag(sync=True)

    width = traitlets.Int(0).tag(sync=True)
    height = traitlets.Int(600).tag(sync=True)

    use_adata_3d_centroids = traitlets.Bool(True).tag(sync=True)
    centroids_url = traitlets.Unicode("").tag(sync=True)

    #: Keys :meth:`apply_state` understands.
    APPLY_STATE_KEYS = (
        "dataset",
        "clusters",
        "genes",
        "view",
        "zoom_to",
        "reset_view",
        "space",
        "layers",
        "channels",
        "sliders",
        "image_source",
        "selected_cells",
        "xy",
        "cell_attribute",
    )

    def request_state(self, max_bars: int = 25) -> int:
        """Ask the browser for a snapshot of what this Landscape shows.

        The snapshot holds the space (spatial / UMAP), the camera (target, zoom), how
        cells are colored (``"cluster"`` or genes), the selected clusters and genes,
        and the cluster and gene counts in the current field of view (as in the bar
        charts). Asynchronous: the reply sets :attr:`latest_state`. Drawn
        neighborhoods are already in Python: see :meth:`neighborhood_summary`.

        Args:
            max_bars: Cap on the clusters and genes listed for the field of view.

        Returns:
            int: The id of this request.
        """
        return self._send_state_request({"max_bars": int(max_bars)})

    def apply_state(self, changes: dict, *, dry_run: bool = False) -> list[str]:
        """Change what the Landscape shows, as its controls would.

        Input structure is validated here, so mistakes raise in the calling cell.
        Availability (names, layers, views) is checked in the browser, which then
        applies the changes; check :meth:`get_apply_result` with
        :attr:`apply_request_id` in a later cell, or observe ``apply_capture_id`` and
        ``apply_error``. Runtime failures may leave partial changes.

        Args:
            changes: Any of:

                - ``dataset``: with several datasets, the one to show: its name (as
                  the dataset menu gives it) or its position in ``base_url``, from
                  0. Like its dataset menu or, of datasets side by side
                  (``grid``), like bringing it into focus. It is shown before the
                  other changes apply; they are then about that dataset.
                - ``clusters``: cluster names to select / highlight (exactly; ``[]``
                  clears the selection), like clicking cluster bars.
                - ``genes``: genes to color cells by (up to 20; ``[]`` returns to
                  cluster colors), like the comma-separated gene search.
                - ``view``: ``{"target": [x, y], "zoom": z}`` camera position (orbit
                  views also take ``rotationOrbit`` and ``rotationX``).
                - ``zoom_to``: ``{"clusters": [...]}`` or ``{"cells": [...]}`` to frame
                  those cells (spatial view).
                - ``reset_view``: ``True`` to return to the starting view.
                - ``space``: ``"spatial"``, ``"umap"`` or ``"xy"``.
                - ``selected_cells``: cell names to select (``[]`` clears them).
                - ``xy``: ``{"genes": [x_gene, y_gene], "scale": "linear" | "log1p"}``
                  for the XY expression view (up to two genes).
                - ``layers``: booleans for image, cells, transcripts, neighborhoods.
                  At intermediate zoom, where TRX loads transcripts on demand,
                  ``transcripts`` loads them; ``transcripts_on_demand`` says
                  so apart from showing the layer (``False`` leaves them unloaded,
                  as a saved view records).
                - ``channels``: ``{name: {"visible": bool, "intensity": 0..100}}``.
                - ``sliders``: cell/nbhd values and ``trx: {"size": ..., "opacity": ...}``.
                - ``image_source``: ``"primary"`` or ``"he"`` (when available).
                - ``cell_attribute``: what cells are shown by: ``""`` (their
                  clusters), another ``cell_attr`` column, or a label set's name
                  (see :attr:`label_sets`). One that isn't available shows the
                  clusters.
            dry_run: Check ``changes`` and return what they would do, without
                changing anything (Clerk checks a whole request this way before
                applying any of it).

        Returns:
            list[str]: What was submitted; not confirmation that the browser applied it.

        Raises:
            ValueError: For an unknown key or an invalid value (nothing changes).
        """
        if not isinstance(changes, dict):
            raise ValueError("changes must be a dict")
        unknown = sorted(set(changes) - set(self.APPLY_STATE_KEYS))
        if unknown:
            raise ValueError(
                f"Unknown Landscape setting(s): {unknown}; supported: {list(self.APPLY_STATE_KEYS)}"
            )

        def _names(key):
            value = changes[key]
            if isinstance(value, str) or not isinstance(value, list | tuple):
                raise ValueError(f"{key} must be a list of names")
            return [str(v) for v in value]

        browser: dict[str, Any] = {}
        described: list[str] = []
        if "dataset" in changes:
            position = _dataset_position(self.base_urls, changes["dataset"])
            browser["dataset"] = position
            described.append(f"showed dataset {_dataset_label(self.base_urls, position)}")
        for key in ("layers", "channels", "sliders"):
            if key in changes:
                _validate_landscape_controls(key, changes[key])
                browser[key] = deepcopy(changes[key])
                described.append(f"updated {key}")
        if "image_source" in changes:
            if changes["image_source"] not in ("primary", "he"):
                raise ValueError("image_source must be 'primary' or 'he'")
            browser["image_source"] = changes["image_source"]
            described.append("updated image_source")
        if "cell_attribute" in changes:
            if not isinstance(changes["cell_attribute"], str):
                raise ValueError("cell_attribute must be a string ('' for the clusters)")
            browser["cell_attribute"] = changes["cell_attribute"]
            described.append(f"showed cells by {changes['cell_attribute'] or 'cluster'}")
        if "clusters" in changes:
            browser["clusters"] = _names("clusters")
            described.append(
                f"highlighted clusters {', '.join(browser['clusters'])}"
                if browser["clusters"]
                else "cleared the cluster selection"
            )
        if "genes" in changes:
            browser["genes"] = _names("genes")
            if len(browser["genes"]) > 20:
                raise ValueError("genes supports at most 20 names")
            described.append(
                f"colored cells by {', '.join(browser['genes'])}"
                if browser["genes"]
                else "returned to cluster colors"
            )
        if "selected_cells" in changes:
            browser["selected_cells"] = _names("selected_cells")
            described.append("updated selected cells")
        if "xy" in changes:
            xy = changes["xy"]
            if (
                not isinstance(xy, dict)
                or set(xy) != {"genes", "scale"}
                or not isinstance(xy["genes"], list | tuple)
                or len(xy["genes"]) > 2
                or any(not isinstance(g, str) or not g for g in xy["genes"])
                or xy["scale"] not in ("linear", "log1p")
            ):
                raise ValueError("xy requires up to two genes and a linear or log1p scale")
            browser["xy"] = deepcopy(xy)
            described.append("updated XY axes")
        if "reset_view" in changes and not isinstance(changes["reset_view"], bool):
            raise ValueError("reset_view must be a boolean")
        camera_keys = [
            key
            for key in ("view", "zoom_to", "reset_view")
            if key in changes and (key != "reset_view" or changes[key])
        ]
        if len(camera_keys) > 1:
            raise ValueError("pass only one of view, zoom_to or reset_view")
        if changes.get("reset_view"):
            browser["reset_view"] = True
            described.append("reset the view")
        elif "zoom_to" in changes:
            target = changes["zoom_to"]
            if (
                not isinstance(target, dict)
                or len(target) != 1
                or not (target.get("clusters") or target.get("cells"))
            ):
                raise ValueError("zoom_to must be {'clusters': [...]} or {'cells': [...]}")
            key = "clusters" if target.get("clusters") else "cells"
            names = target[key]
            if isinstance(names, str) or not isinstance(names, list | tuple):
                raise ValueError(f"zoom_to.{key} must be a list of names")
            browser["zoom_to"] = {key: [str(n) for n in names]}
            described.append(
                f"zoomed to {len(names)} cells"
                if key == "cells"
                else f"zoomed to clusters {', '.join(map(str, names[:10]))}"
            )
        elif "view" in changes:
            view = changes["view"]
            if (
                not isinstance(view, dict)
                or not view
                or set(view) - {"target", "zoom", "rotationOrbit", "rotationX"}
            ):
                raise ValueError("view must be {'target': [x, y], 'zoom': z}")
            if "target" in view and (
                not isinstance(view["target"], list | tuple) or len(view["target"]) not in (2, 3)
            ):
                raise ValueError("view.target must contain two or three finite numbers")
            try:
                browser["view"] = {
                    k: ([float(v) for v in view[k]] if k == "target" else float(view[k]))
                    for k in ("target", "zoom", "rotationOrbit", "rotationX")
                    if k in view
                }
                if not all(np.all(np.isfinite(v)) for v in browser["view"].values()):
                    raise ValueError
            except (TypeError, ValueError):
                raise ValueError("view coordinates and zoom must be finite numbers") from None
            described.append("moved the view")
        space = changes.get("space")
        if space is not None and space not in ("spatial", "umap", "xy"):
            raise ValueError("space must be 'spatial', 'umap' or 'xy'")
        if "zoom_to" in browser and (space or self.landscape_state) != "spatial":
            raise ValueError("zoom_to works in the spatial view; switch space first")

        if space is not None:
            browser["space"] = space
            described.append(f"switched to the {space} view")
        if not dry_run:
            self._send_apply_request(browser)
        return described

    def neighborhood_summary(self, max_clusters: int = 8) -> list[dict]:
        """Drawn neighborhoods, with each one's cell count and cluster mix.

        Reads :attr:`nbhd_polygons` (regions drawn in the Landscape, in any space) and
        this Landscape's per-cell clusters (``meta_cell[cluster_attr]``).

        Returns:
            list[dict]: ``{"name", "space", "n_cells", "clusters": [{"name", "count",
            "fraction"}, ...]}`` per neighborhood, largest clusters first.
        """
        frame = self.nbhd_polygons
        if frame.empty:
            return []
        clusters = None
        meta = self.meta_cell
        if isinstance(meta, pd.DataFrame) and self.cluster_attr in meta:
            clusters = meta[self.cluster_attr].astype(str)
            clusters.index = clusters.index.astype(str)
        summary = []
        for _, row in frame.iterrows():
            ids = row.get("cell_ids")
            ids = [str(i) for i in ids] if isinstance(ids, list | tuple | np.ndarray) else []
            entry: dict[str, Any] = {
                "name": str(row.get("name") or ""),
                "space": row.get("space"),
                "n_cells": len(ids),
                "clusters": [],
            }
            if clusters is not None and ids:
                counts = clusters.reindex(ids).dropna().value_counts()
                total = int(counts.sum())
                entry["clusters"] = [
                    {"name": str(name), "count": int(count), "fraction": round(count / total, 3)}
                    for name, count in counts.head(max_clusters).items()
                ]
            summary.append(entry)
        return summary

    def __init__(self, **kwargs):
        # Snapshots to pin on the tissue (``snapshots=``; ``pins=`` is an alias).
        pins = kwargs.pop("snapshots", None)
        pins = kwargs.pop("pins", None) if pins is None else pins
        # A tour to give, or with tour_edit to make (see the tour property).
        tour = kwargs.pop("tour", None)
        tour_dir = kwargs.pop("tour_dir", None)
        tour_data, tour_file = _open_tour(tour, tour_dir, bool(kwargs.get("tour_edit")))
        adata = kwargs.pop("adata", None) or kwargs.pop("AnnData", None)
        pq_meta_cell = kwargs.pop("meta_cell_parquet", None)
        pq_meta_cluster = kwargs.pop("meta_cluster_parquet", None)
        pq_umap = kwargs.pop("umap_parquet", None)
        pq_meta_nbhd = kwargs.pop("meta_nbhd_parquet", None)
        pq_centroids = kwargs.pop("centroids_parquet", None)
        centroids_url = kwargs.pop("centroids_url", "")

        meta_cell_df = kwargs.pop("meta_cell", None)
        meta_cluster = kwargs.pop("meta_cluster", None)
        umap_df = kwargs.pop("umap", None)
        nbhd_gdf = kwargs.pop("nbhd", None)
        meta_nbhd_df = kwargs.pop("meta_nbhd", None)
        transform = kwargs.pop("transform", None)
        image_scale = kwargs.pop("image_scale", None)
        nbhd_edit = kwargs.pop("nbhd_edit", False)
        tissue_border = kwargs.pop("tissue_border", True)
        cluster_nbhd = kwargs.pop("cluster_nbhd", None)
        use_adata_3d_centroids = kwargs.get("use_adata_3d_centroids", True)
        z_key = kwargs.pop("z_key", "Z")
        meta_cluster_df = None
        cell_attr = list(kwargs.pop("cell_attr", ["leiden"]))
        # (rows, cols), None in a dimension for as many as needed; None if off.
        grid = _grid_option(kwargs.pop("grid", False))
        # Attribute (obs column) that drives the cluster color legend. Defaults to
        # "leiden" for backward compatibility; set e.g. cluster_attr="cell_type" to
        # color by any categorical attribute.
        cluster_attr = kwargs.pop("cluster_attr", "leiden")
        if cluster_attr not in cell_attr:
            cell_attr.append(cluster_attr)
        cell_attr_colors: dict = {}

        nbhd_gdf, meta_nbhd_df = _coerce_nbhd_for_landscape(nbhd_gdf, meta_nbhd_df)

        if kwargs.get("zarr_url"):
            if kwargs.get("base_url") or kwargs.get("base_urls"):
                raise ValueError(
                    "Pass either base_url (DegaFiles) or zarr_url (AnnData Zarr), not both."
                )
            technology = kwargs.setdefault("technology", "Chromium")
            if technology != "Chromium":
                raise ValueError("zarr_url supports technology='Chromium' only.")
            kwargs["zarr_url"] = _zarr_store_url(kwargs["zarr_url"])
            if transform is None:
                transform = np.eye(3)

        if kwargs.get("gene_signature_url"):
            kwargs["gene_signature_url"] = _zarr_store_url(kwargs["gene_signature_url"])

        adata_sig = kwargs.pop("adata_sig", None)
        pq_signatures = None
        if adata_sig is not None:
            if kwargs.get("gene_signature_url"):
                raise ValueError("Pass either adata_sig or gene_signature_url, not both.")
            pq_signatures = _signature_parquet(adata_sig, cluster_attr)

        # nbhd_edit can now be True even when nbhd data is provided,
        # allowing users to edit pre-loaded neighborhood polygons

        # base_url can be a string, a list of strings or a list of dicts; base_urls
        # is accepted too. dataset_names are short names for the dataset menu, and
        # datasets names the datasets in the folder base_url.
        raw_base_url = kwargs.pop("base_urls", None) or kwargs.get("base_url", "")
        named = kwargs.pop("datasets", None)
        if named is not None:
            raw_base_url = _dataset_urls(raw_base_url, named)
        base_urls_list = _base_urls_option(raw_base_url, kwargs.pop("dataset_names", None))
        if isinstance(raw_base_url, list) and base_urls_list:
            # The first dataset is the one shown first.
            kwargs["base_url"] = base_urls_list[0]["url"]
        kwargs["base_urls"] = base_urls_list

        # Each dataset's micron-to-image transform: given (a matrix or a path,
        # for every dataset or one per dataset), else read from its DegaFiles,
        # with the widget's creds when the bucket is private. The first
        # dataset's is read now, the others when a shape drawn on them needs it.
        self._transforms = DatasetTransforms(
            [entry["url"] for entry in base_urls_list] or [kwargs.get("base_url") or ""],
            transform,
            creds=kwargs.get("creds"),
            scale=image_scale,
            labels=[entry.get("label", "") for entry in base_urls_list],
        )
        transformation_matrix = self._transforms.matrix(0)
        self._transformation_matrix = transformation_matrix
        self._inv_transform = self._transforms.inverse(0)

        def _df_to_bytes(df):
            import io

            import pyarrow as pa
            import pyarrow.parquet as pq

            df.columns = df.columns.map(str)
            buf = io.BytesIO()
            pq.write_table(pa.Table.from_pandas(df), buf, compression="zstd")
            return buf.getvalue()

        def _reset_index_for_parquet(df):
            index_name = df.index.name or "index"
            if index_name in df.columns:
                return df.reset_index(drop=True)
            return df.reset_index()

        # Get cell_name_prefix setting
        cell_name_prefix_setting = kwargs.get("cell_name_prefix", False)
        # The AnnData-derived rows sent, with each row's dataset when one AnnData
        # covers several datasets (_CellNames.with_dataset).
        meta_cell_sent = None
        umap_sent = None

        if adata is None and cell_name_prefix_setting:
            # A linked widget may name cells by obs name ("<dataset>_<cell>").
            _record_prefix_candidates(kwargs.get("base_urls"), kwargs.get("dataset_name") or "")

        if adata is not None:
            # Never mutate the caller's AnnData. Derive cell metadata from a
            # copy/view of obs, and never call scanpy plotting (sc.pl.umap
            # writes `<attr>_colors` back into adata.uns).
            #
            # Key cell metadata by adata.obs_names (the canonical AnnData cell
            # identifier) — that's what matches the DegaFiles cell_metadata
            # `name` column. A `cell_id` obs *column* is intentionally NOT used
            # as the key: when its values differ from obs_names (e.g. a
            # reordered "cell__slice" form) it silently mismatches every cell,
            # so cluster coloring resolves to "N.A." and point-cloud cells cull.
            obs = adata.obs
            # With cell_name_prefix, obs names are "<dataset>_<cell>": find each
            # cell's dataset and DegaFiles name.
            cell_names = _CellNames(
                obs.index,
                kwargs.get("base_urls"),
                kwargs.get("dataset_name") or "",
                enabled=cell_name_prefix_setting,
            )
            cell_names.record_prefixes(kwargs.get("base_urls"))

            if "color" in obs.columns and "color" not in cell_attr:
                cell_attr.append("color")

            cell_attr = [c for c in cell_attr if c in obs.columns]
            meta_cell_df = obs[cell_attr].copy()
            cell_attr_colors = _obs_category_colors(
                adata, [c for c in cell_attr if c not in (cluster_attr, "color")]
            )

            if meta_cell_df.index.name is None:
                meta_cell_df.index.name = "cell_id"

            # Keyed by DegaFiles cell name (the obs names without their dataset
            # prefix, with cell_name_prefix); rows of datasets not shown left out.
            meta_cell_df = cell_names.frame(meta_cell_df)
            meta_cell_sent = cell_names.with_dataset(meta_cell_df)

            if cluster_attr in obs.columns:
                # Cells per cluster among those shown (the front end recounts
                # the dataset on screen when the AnnData covers several).
                cluster_counts = cell_names.counts(obs[cluster_attr])
                # Use the caller's stored palette if present, else a
                # deterministic HSV fallback — no scanpy call, so adata is left
                # untouched.
                colors = adata.uns.get(f"{cluster_attr}_colors")
                if colors is None:
                    n = len(cluster_counts)
                    colors = [_hsv_to_hex(i / n) for i in range(n)]

                meta_cluster_df = pd.DataFrame(
                    {
                        "color": list(colors)[: len(cluster_counts)],
                        "count": cluster_counts.values,
                    },
                    index=cluster_counts.index,
                )

                pq_meta_cluster = _df_to_bytes(meta_cluster_df)

            if "X_umap" in adata.obsm:
                umap_df = cell_names.frame(pd.DataFrame(adata.obsm["X_umap"], index=obs.index))
                umap_df = umap_df.reset_index().rename(
                    columns={"index": "cell_id", 0: "umap_0", 1: "umap_1"}
                )
                umap_sent = cell_names.with_dataset(umap_df)

            if use_adata_3d_centroids and "spatial" in adata.obsm:
                spatial_xy = np.asarray(adata.obsm["spatial"])[:, :2]
                z_values = (
                    adata.obs[z_key].to_numpy(dtype=float)
                    if z_key in adata.obs.columns
                    else np.zeros(adata.n_obs)
                )
                centroid_df = cell_names.frame(
                    pd.DataFrame(
                        {"x": spatial_xy[:, 0], "y": spatial_xy[:, 1], "z": z_values},
                        index=adata.obs.index,
                    )
                )
                centroid_df = cell_names.with_dataset(
                    centroid_df.reset_index().rename(columns={"index": "cell_id"})
                )

                # Millions of per-cell centroids don't fit through the widget's
                # comm channel (it silently fails to open above roughly tens of
                # MB) — when base_url is a local dev server, write a small
                # sidecar file next to it instead and let the frontend fetch it
                # over HTTP, exactly like the base cell_metadata.parquet. Falls
                # back to the comm-synced bytes trait otherwise (fine for
                # smaller datasets or non-local base_urls).
                base_url_str = kwargs.get("base_url") or ""
                local_dir = _local_dir_for_url(base_url_str)
                if local_dir is not None:
                    cache_name = f".celldega_centroids_{uuid.uuid4().hex[:10]}.parquet"
                    centroid_df.to_parquet(local_dir / cache_name, index=False)
                    centroids_url = f"{base_url_str.rstrip('/')}/{cache_name}"
                else:
                    pq_centroids = _df_to_bytes(centroid_df)

        grid_shape = _landscape_grid(
            grid, kwargs.get("technology", self.technology), len(base_urls_list)
        )

        if isinstance(meta_cell_df, pd.DataFrame):
            sent = meta_cell_df if meta_cell_sent is None else meta_cell_sent
            pq_meta_cell = _df_to_bytes(_reset_index_for_parquet(sent))

        if isinstance(meta_cluster, pd.DataFrame):
            pq_meta_cluster = _df_to_bytes(_reset_index_for_parquet(meta_cluster))
            meta_cluster_df = meta_cluster

        if isinstance(umap_df, pd.DataFrame):
            pq_umap = _df_to_bytes(umap_df if umap_sent is None else umap_sent)

        if isinstance(meta_nbhd_df, pd.DataFrame):
            pq_meta_nbhd = _df_to_bytes(_reset_index_for_parquet(meta_nbhd_df))

        parquet_traits = {}
        if pq_meta_cell is not None:
            parquet_traits["meta_cell_parquet"] = traitlets.Bytes(pq_meta_cell).tag(sync=True)
        if pq_meta_cluster is not None:
            parquet_traits["meta_cluster_parquet"] = traitlets.Bytes(pq_meta_cluster).tag(sync=True)
        if pq_umap is not None:
            parquet_traits["umap_parquet"] = traitlets.Bytes(pq_umap).tag(sync=True)
        if pq_meta_nbhd is not None:
            parquet_traits["meta_nbhd_parquet"] = traitlets.Bytes(pq_meta_nbhd).tag(sync=True)
        if pq_centroids is not None:
            parquet_traits["centroids_parquet"] = traitlets.Bytes(pq_centroids).tag(sync=True)
        if pq_signatures is not None:
            parquet_traits["gene_signature_parquet"] = traitlets.Bytes(pq_signatures).tag(sync=True)

        if parquet_traits:
            self.add_traits(**parquet_traits)

        # A frame returned by another Landscape can contain multiple spaces.
        # Convert only native tissue geometry to image pixels; embedding
        # polygons already carry their displayed coordinates and axis metadata.
        # The tissue border: on or off, or the outline itself (in microns, as
        # nbhd), which is then drawn in place of the one computed in the browser.
        if tissue_border is None or isinstance(tissue_border, bool | np.bool_):
            kwargs["tissue_border"] = tissue_border is None or bool(tissue_border)
        else:
            kwargs["tissue_border_rings"] = _border_rings(tissue_border, self._transforms)
            kwargs["tissue_border"] = True
        if cluster_nbhd is not None:
            kwargs["cluster_nbhd_rings"] = _border_rings(
                cluster_nbhd, self._transforms, by_cat=True, option="cluster_nbhd"
            )

        nbhd_geojson = None
        gates = kwargs.get("gates") or {}
        if nbhd_gdf is not None:
            gdf_viz = nbhd_gdf.copy()
            spaces = [
                value if isinstance(value, dict) else {"kind": "spatial"}
                for value in gdf_viz.get("coordinate_space", [None] * len(gdf_viz))
            ]
            if "coordinate_space" in gdf_viz:
                gdf_viz["coordinate_space"] = spaces
            physical = np.array([space.get("kind") == "spatial" for space in spaces], dtype=bool)
            # Several datasets: a neighborhood is in its dataset's microns (the
            # "dataset" column, a position in base_url; the first by default),
            # and keeps that dataset when it comes back in nbhd_polygons.
            indices = np.zeros(len(gdf_viz), dtype=int)
            if len(self._transforms) > 1:
                if "dataset" in gdf_viz:
                    indices = (
                        pd.to_numeric(gdf_viz["dataset"], errors="coerce")
                        .fillna(0)
                        .astype(int)
                        .to_numpy()
                    )
                gdf_viz["dataset"] = indices
            for index in np.unique(indices[physical]):
                a, b, tx = self._transforms.matrix(index)[0]
                c, d, ty = self._transforms.matrix(index)[1]
                rows = physical & (indices == index)
                gdf_viz.loc[rows, "geometry"] = gdf_viz.loc[rows, "geometry"].map(
                    lambda geom, m=(a, b, c, d, tx, ty): affine_transform(geom, list(m))
                )
            if "geometry_pixel" in gdf_viz:
                has_pixels = physical & gdf_viz["geometry_pixel"].notna()
                gdf_viz.loc[has_pixels, "geometry"] = gdf_viz.loc[has_pixels, "geometry_pixel"]
                gdf_viz = gdf_viz.drop(columns="geometry_pixel")

            nbhd_geojson = json.loads(gdf_viz.loc[physical].to_json())
            embedded = json.loads(gdf_viz.loc[~physical].to_json())["features"]
            if embedded:
                gates = {
                    "type": "FeatureCollection",
                    "features": [*embedded, *gates.get("features", [])],
                }
        elif nbhd_edit:
            nbhd_geojson = {"type": "FeatureCollection", "features": []}

        # In the state the widget opens with, not in updates after it: the front
        # end reads these as it first draws, and may draw before later updates
        # arrive (JupyterLab with jupyter-server-documents, for one, sends a
        # cell's outputs apart from its widget messages).
        kwargs.update(
            cell_attr=cell_attr,
            cluster_attr=cluster_attr,
            grid_shape=grid_shape,
            centroids_url=centroids_url,
            nbhd_edit=nbhd_edit,
            tour_data=tour_data,
        )
        if cell_attr_colors:
            kwargs["cell_attr_colors"] = cell_attr_colors
        if nbhd_geojson is not None:
            kwargs["nbhd_geojson"] = nbhd_geojson
        if gates:
            kwargs["gates"] = gates
        super().__init__(**kwargs)

        self._listen_for_raster()
        self._listen_for_pics()
        self._listen_for_state()
        self.on_msg(self._on_tour_msg)
        self.tour_dir = tour_dir
        self._tour_file = tour_file
        if tour_data:
            try:
                self._check_tour_data(tour_data)
            except ValueError:
                # No widget is left behind for a tour that cannot be given.
                self.close()
                raise
        if pins is not None:
            self.pins = pins

        # store DataFrames locally without syncing to the frontend
        self.meta_cell = meta_cell_df
        self.meta_nbhd = meta_nbhd_df
        self.nbhd = nbhd_gdf
        self.umap = umap_df
        self._adata = adata
        if meta_cluster_df is not None:
            self.meta_cluster_df = meta_cluster_df

        # Restore gates supplied at construction after initializing the legacy
        # physical-neighborhood input. Every Landscape exposes the same frame.
        if self.gates.get("features"):
            self._on_gates_change({"old": {}, "new": self.gates})
        else:
            self.nbhd = self.nbhd_polygons

    def trigger_update(self, new_value):
        """Update the update_trigger traitlet with a new value."""
        self.update_trigger = new_value

    def update_cell_clusters(self, new_clusters):
        """Update cell clusters with new data."""
        self.cell_clusters = new_clusters

    def highlight_cells(self, cell_ids):
        """Highlight specific cells by their identifiers."""

        self.selected_cells = list(cell_ids)

    def set_xy(self, x_gene=None, y_gene=None, *, scale="log1p"):
        """Show source expression on X/Y, using linear or log1p scaling.

        Both genes may be omitted to start with all cells overlapping. A gene
        for Y requires a gene for X. No UMAP is required. Return with
        ``landscape_state = 'spatial'`` (or ``'umap'`` when available).
        """
        if y_gene and not x_gene:
            raise ValueError("Specify an X gene before a Y gene.")
        if scale not in ("linear", "log1p"):
            raise ValueError("scale must be 'linear' or 'log1p'.")
        genes = [gene for gene in (x_gene, y_gene) if gene]
        if self._adata is not None:
            missing = set(genes) - set(self._adata.var_names)
            if missing:
                raise ValueError(f"Unknown genes: {sorted(missing)}")
        with self.hold_trait_notifications():
            self.xy_scale = scale
            self.xy_genes = genes
            self.landscape_state = "xy"

    def get_selected_cells(self, adata=None):
        """Return selected IDs, or a copied AnnData subset when ``adata`` is supplied."""
        ids = list(self.selected_cells)
        if adata is None:
            return ids
        return adata[adata.obs_names.isin(ids)].copy()

    def save_gates(self, path):
        """Save named polygons, coordinate spaces and selected cell IDs as GeoJSON."""
        path = Path(path)
        path.write_text(json.dumps(self.gates, indent=2), encoding="utf-8")
        return path

    def load_gates(self, path):
        """Restore NBHDs; only polygons matching the current coordinate space are drawn."""
        gates = json.loads(Path(path).read_text(encoding="utf-8"))
        if gates.get("type") != "FeatureCollection" or not isinstance(gates.get("features"), list):
            raise ValueError("Expected a GeoJSON FeatureCollection.")
        for feature in gates["features"]:
            space = feature.get("properties", {}).get("coordinate_space", {})
            if space.get("kind") not in ("spatial", "umap", "xy") or feature.get(
                "geometry", {}
            ).get("type") not in ("Polygon", "MultiPolygon"):
                raise ValueError("Each NBHD needs polygon geometry and a physical/UMAP/XY space.")
        self.gates = gates

    def select_gate(self, name):
        """Restore a gate's view and select its saved cells (names must be unambiguous)."""
        matches = [
            feature
            for feature in self.gates.get("features", [])
            if feature.get("properties", {}).get("name") == name
        ]
        if len(matches) != 1:
            raise ValueError(f"Expected one gate named {name!r}; found {len(matches)}.")
        props = matches[0]["properties"]
        space = props["coordinate_space"]
        if space["kind"] == "xy":
            self.set_xy(*space.get("genes", []), scale=space["scale"])
        else:
            self.landscape_state = space["kind"]
        self.selected_cells = list(props.get("cell_ids", []))

    # NBHD is the umbrella for manually drawn gates in all three views.
    save_nbhds = save_gates
    load_nbhds = load_gates
    select_nbhd = select_gate

    @staticmethod
    def _polygon_vertices(geometry):
        polygons = [geometry] if geometry.geom_type == "Polygon" else list(geometry.geoms)
        rings = [ring for polygon in polygons for ring in [polygon.exterior, *polygon.interiors]]
        return (
            [list(ring.coords.xy[0]) for ring in rings],
            [list(ring.coords.xy[1]) for ring in rings],
        )

    @property
    def pins(self) -> list[dict]:
        """Points of interest on the tissue or the UMAP, one per Snapshot (**PINS**).

        Set it to Snapshots to annotate the Landscape: a :class:`Snapshots`
        collection, PNG paths, a folder of Snapshot PNGs, or a viewer's ``snap``.
        Each Landscape Snapshot of the tissue or the UMAP becomes a pin at the center
        of its view, shown while the Landscape shows that space; hovering shows its
        name and memo, and clicking opens its view::

            landscape.pins = dega.viz.Snapshots(landscape.snap)
            landscape.show_pins = True  # or press PINS

        Returns the pins (name, description, position and saved view).
        """
        return deepcopy(self.pin_data)

    @pins.setter
    def pins(self, snapshots) -> None:
        from .snapshot_widget import Snapshots

        if snapshots is None:
            self.pin_data = []
            return
        kept, other = [], []
        for pin in Snapshots(snapshots).pins():
            source = (pin.get("snapshot") or {}).get("source") or {}
            (kept if self._same_data(source) else other).append(pin)
        if other:
            warnings.warn(
                "Not pinned, Snapshots of other data than this Landscape: "
                + ", ".join(p["name"] for p in other),
                stacklevel=2,
            )
        self.pin_data = kept

    @property
    def tour(self) -> dict:
        """The tour of this Landscape: stops that a play button plays in order.

        A tour is a figure that explains itself. Each stop is a saved view (the
        space, the dataset of several, the camera, the clusters or genes shown and
        the layers), a short caption and optional longer details in Markdown. The
        large play button over the view, named after the tour, plays the stops in
        order: the camera glides from one to the next while each caption stays up.
        The viewer can pause at a stop to explore, resume, hide the captions, open
        a stop's details (which pauses the tour) and play from any stop of the bar
        along the bottom of the view.

        Make one with ``tour_edit``, and give it without::

            landscape = dega.viz.Landscape(base_url=..., tour="glomeruli", tour_edit=True)
            landscape.tour_edit = False   # play it, saved or not
            landscape.tour_edit = True    # back to making it

        Save writes ``celldega_files/tours/glomeruli.json`` (see ``tour_dir``); so
        does :meth:`save_tour`. Set ``tour`` to a name, the path of a ``.json``
        file, a tour record or ``None`` to show another tour, or none. A tour is
        of one Landscape's data: one of other data is refused. Snapshots are the
        postcards and a tour is the trip between them: a Snapshot's name, memo and
        saved state are a stop's caption, details and state.

        Returns the tour record (``name``, ``stops``, ...) as the browser has it,
        edits included.
        """
        return deepcopy(self.tour_data)

    @tour.setter
    def tour(self, tour) -> None:
        data, file = _open_tour(tour, self.tour_dir, self.tour_edit)
        if data:
            self._check_tour_data(data)
        self._tour_file = file
        with self.hold_sync():
            self.tour_data = data
            self.tour_unsaved = False

    def save_tour(self, path: str | Path | None = None) -> Path:
        """Write the tour, as it is now, to its JSON file (what **Save** does).

        Args:
            path: The ``.json`` file to write. Default: the tour's own file, which
                is ``<tour_dir>/<name>.json`` for a tour given by name.

        Returns:
            pathlib.Path: The file written.
        """
        return self._write_tour(self.tour_data, path)

    def _write_tour(self, tour, path=None) -> Path:
        from .tours import tour_path, validate_tour, write_tour

        validate_tour(tour)
        file = Path(path) if path is not None else self._tour_file
        if file is None:
            file = tour_path(tour.get("name") or "tour", self.tour_dir)
        written = write_tour(tour, file)
        if path is None:
            self._tour_file = written
        return written

    def _on_tour_msg(self, _widget, content, _buffers) -> None:
        """Save: the browser sends the tour, Python writes it and answers with its path."""
        if not isinstance(content, dict) or content.get("event") != "tour_save":
            return
        try:
            written = self._write_tour(content.get("tour"))
        except Exception as exc:
            self.send({"event": "tour_error", "id": content.get("id"), "error": str(exc)})
            return
        self.send({"event": "tour_saved", "id": content.get("id"), "path": str(written)})

    def _check_tour_data(self, tour: dict) -> None:
        """Refuse a tour whose ``source`` names other data than this Landscape's.

        The browser compares the data itself (its cell, gene and cluster names)
        before it plays a tour, as it does before it opens a Snapshot.
        """
        from .tours import dataset_urls, listed_urls, source_values

        source = source_values(tour.get("source") or {})
        if not source:
            return
        mine = {
            key: getattr(self, key, None)
            for key in ("base_url", "zarr_url", "base_urls", *self._DATA_KEYS)
            if self.has_trait(key)
        }
        ours, theirs = dataset_urls(mine), dataset_urls(source)
        listed = listed_urls(mine), listed_urls(source)
        other = ""
        if all(listed) and max(map(len, listed)) > 1:
            # Several datasets: a stop names one by its position among them.
            if listed[0] != listed[1]:
                other = "its datasets"
        elif ours and theirs and not ours & theirs:
            other = ", ".join(sorted(theirs))
        if not other:
            for key in self._DATA_KEYS:
                saved, shown = source.get(key), mine.get(key)
                if saved in (None, "", []) or shown in (None, "", []):
                    continue
                if str(saved) != str(shown):
                    other = f"{key} {saved!r}, not {shown!r}"
                    break
        if other:
            name = tour.get("name") or "tour"
            raise ValueError(
                f"The {name!r} tour is of other data than this Landscape shows "
                f"({other}), so it cannot be given here. Open it on the data it was "
                "made with, or make a tour of this data with tour_edit=True."
            )

    # Constructor options that say which data a Landscape shows (besides its URLs).
    _DATA_KEYS = (
        "zarr_layer",
        "technology",
        "segmentation",
        "alignment",
        "dataset_name",
        "cell_name_prefix",
        "data_revision",
    )

    def _same_data(self, source: dict) -> bool:
        """Whether a Snapshot's ``source`` is this Landscape's data, as far as both say.

        Opening a pin checks the data itself (its cell, gene and cluster names) too.
        """

        def urls(values) -> set[str]:
            out = {str(values(key) or "") for key in ("base_url", "zarr_url")}
            for entry in values("base_urls") or []:
                out.add(str(entry.get("url", "") if isinstance(entry, dict) else entry))
            return {url.rstrip("/") for url in out if url}

        # Where the data lives: DegaFiles (base_url) and an AnnData Zarr are different
        # data, even though neither side names the other's location.
        mine = urls(lambda k: getattr(self, k, None) if self.has_trait(k) else None)
        theirs = urls(source.get)
        if mine and theirs and not mine & theirs:
            return False
        for key in self._DATA_KEYS:
            theirs = source.get(key)
            mine = getattr(self, key, None) if self.has_trait(key) else None
            if theirs in (None, "", []) or mine in (None, "", []):
                continue
            if isinstance(mine, list | tuple) or isinstance(theirs, list | tuple):
                if list(mine) != list(theirs):
                    return False
            elif str(mine) != str(theirs):
                return False
        return True

    @property
    def nbhd_polygons(self):
        """All NBHDs with geometry, space, cell IDs and x/y vertex rings.

        Physical polygons use native tissue coordinates; UMAP and XY retain
        their displayed coordinates and their saved embedding/axis metadata.
        Display Y increases downward; UMAP's ``axes.y.reversed`` marks that
        increasing the raw embedding's second coordinate is drawn upward.
        Each element of x/y is a polygon ring, including any interior holes.
        ``nbhd`` exposes the same frame, updated when browser edits arrive.
        """
        features = deepcopy(self.nbhd_geojson.get("features", []))
        for feature in features:
            feature.setdefault("properties", {}).setdefault("coordinate_space", {"kind": "spatial"})
        features.extend(
            deepcopy(feature)
            for feature in self.gates.get("features", [])
            if feature.get("properties", {}).get("coordinate_space", {}).get("kind") != "spatial"
        )
        if not features:
            return gpd.GeoDataFrame(
                columns=["name", "space", "coordinate_space", "cell_ids", "x", "y", "geometry"],
                geometry="geometry",
            )
        frame = gpd.GeoDataFrame.from_features(features)
        frame["space"] = frame["coordinate_space"].map(lambda space: space["kind"])
        physical = frame["space"].eq("spatial")
        # Several datasets: a shape is in the pixels of the dataset it was drawn
        # on (its "dataset", a position in base_url), so it takes that dataset's
        # transform back to microns.
        transforms = getattr(self, "_transforms", None)
        if transforms is not None and len(transforms) > 1 and "dataset" in frame:
            indices = pd.to_numeric(frame["dataset"], errors="coerce").fillna(0).astype(int)
            inverses = {index: transforms.inverse(index) for index in indices[physical].unique()}
        else:
            indices = pd.Series(0, index=frame.index)
            inverses = {0: self._inv_transform}
        for index, inverse in inverses.items():
            a, b, tx = inverse[0]
            c, d, ty = inverse[1]
            rows = physical & indices.eq(index)
            frame.loc[rows, "geometry"] = frame.loc[rows, "geometry"].map(
                lambda geom, m=(a, b, c, d, tx, ty): affine_transform(geom, list(m))
            )
        vertices = frame.geometry.map(self._polygon_vertices)
        frame["x"] = vertices.map(lambda xy: xy[0])
        frame["y"] = vertices.map(lambda xy: xy[1])
        return frame

    @traitlets.observe("gates")
    def _on_gates_change(self, change):
        """Keep the physical renderer and the multi-space Python frame in sync."""

        def physical(collection):
            return [
                feature
                for feature in (collection or {}).get("features", [])
                if feature.get("properties", {}).get("coordinate_space", {}).get("kind")
                == "spatial"
            ]

        current = physical(change["new"])
        if current or physical(change["old"]):
            self.nbhd_geojson = {"type": "FeatureCollection", "features": deepcopy(current)}
        self.nbhd = self.nbhd_polygons

    @traitlets.observe("nbhd_geojson")
    def _on_nbhd_geojson_change(self, change):
        """Physical edits must preserve neighborhoods drawn in other spaces."""
        self.nbhd = self.nbhd_polygons


class ManualAttributeTrait(traitlets.Unicode):
    """Traitlet for configuring manual attribute names via bools or strings."""

    def __init__(self, *, default_name: str, **kwargs):
        self._default_name = default_name
        super().__init__(default_value="", **kwargs)

    def validate(self, obj, value):
        if value is None:
            return ""
        if isinstance(value, bool):
            return self._default_name if value else ""
        if isinstance(value, str):
            return super().validate(obj, value.strip())
        return super().validate(obj, str(value).strip())


class Enrich(_StateGetter, CelldegaWidget):
    """
    A widget for interactive enrichment analysis using the Enrichr API.

    Allows users to select a gene list, choose an enrichment library, and specify
    the number of terms to display. Automatically replaces older widgets with the
    same name to prevent notebook bloat.

    Example::

        enrich = dega.viz.Enrich(width=650, height=650)
        enrich.gene_list = ["INS", "GCG", "SST", "CHGA", "PCSK2"]
        enrich

    Link it to a Clustergram's rows with :func:`celldega.viz.clustergram_enrich`, or
    pass ``enrich=True`` to :func:`celldega.viz.spatial_clustergram`.
    """

    _esm = _WIDGET_ESM

    value = traitlets.Int(0).tag(sync=True)
    width = traitlets.Int(650).tag(sync=True)
    height = traitlets.Int(650).tag(sync=True)

    #: What it shows; a Stack holds one kind (see celldega.viz.compose).
    view_kind = "info"
    component = traitlets.Unicode("Enrich").tag(sync=True)

    gene_list = traitlets.List(default_value=[]).tag(sync=True)
    # Short provenance string shown above the Enrichr link (for example,
    # ``"Clustergram row crop"``). Empty means the gene list was supplied directly.
    source_label = traitlets.Unicode("").tag(sync=True)
    background_list = traitlets.List(allow_none=True, default_value=None).tag(sync=True)

    available_libs = traitlets.List(
        [
            "CellMarker_2024",
            "ARCHS4_Tissues",
            "GO_Biological_Process_2025",
            "GO_Cellular_Component_2025",
            "GO_Molecular_Function_2025",
            "GTEx_Tissue_Expression_Up",
            "KEGG_2019_Human",
            "ChEA_2022",
            "MGI_Mammalian_Phenotype_Level_4_2024",
            "Disease_Perturbations_from_GEO_up",
            "Ligand_Perturbations_from_GEO_up",
            "LINCS_L1000_Chem_Pert_down",
            "Ligand_Perturbations_from_GEO_down",
        ]
    ).tag(sync=True)

    inst_lib = traitlets.Unicode("CellMarker_2024").tag(sync=True)
    num_terms = traitlets.Int(50).tag(sync=True)

    term_genes = traitlets.List(default_value=[]).tag(sync=True)
    selected_term = traitlets.Unicode("Select Term").tag(sync=True)
    focused_gene = traitlets.Unicode("").tag(sync=True)

    def __init__(self, **kwargs):
        name = kwargs.pop("name", None)
        registry_key = kwargs.pop("registry_key", None)
        if name is None and registry_key is None:
            registry_key = "default"
        super().__init__(name=name, registry_key=registry_key, **kwargs)
        self._listen_for_state()

    def request_state(self, max_terms: int = 15) -> int:
        """Ask the browser for a snapshot of the enrichment results on screen.

        The snapshot holds the library, the input gene list and its source, the top
        terms with their statistics (combined score, p-value, adjusted p-value, odds
        ratio) and overlapping genes, the selected term and its genes, and a link to
        the full results on Enrichr. Asynchronous, like
        :meth:`Clustergram.request_state`: the reply sets :attr:`latest_state`.

        Args:
            max_terms: Cap on reported terms.

        Returns:
            int: The id of this request.
        """
        return self._send_state_request({"max_terms": int(max_terms)})


class Clerk(CelldegaWidget):
    """Clerk -- Celldega's AI tool for exploring and interpreting its visualizations.

    .. warning:: Experimental. Clerk is a proof of concept: its features, API and
       saved formats may change between releases, without deprecation.

    Works like :class:`Enrich`, but instead of the Enrichr API it talks to Claude via
    the local ``claude`` CLI (kernel-side, no API key). The scientist asks free-form
    questions in a chat box; Celldega bundles the available evidence -- the gene list,
    pre-fetched Enrichr terms, a captured Landscape raster, and any free-text context --
    into a single-shot prompt so Claude reasons only from what it is shown.

    Reads as both a *law clerk* (gathers evidence, drafts reasoning, the human decides)
    and a *bodega clerk* (fetches what you ask for).

    Clerk is standalone and wide by default. Link it to other widgets (which can live in
    other notebook cells) either from the constructor or via ``dega.viz.link_clerk``::

        clerk = dega.viz.Clerk(landscape=ls, clustergram=cgm, enrich=en)

    Or lay it out with them, linked: as a narrow sidecar column at the end of the row,
    like Enrich, or full width underneath::

        dega.viz.spatial_clustergram(ls, cgm, clerk=True)                     # sidecar
        dega.viz.spatial_clustergram(ls, cgm, clerk=True, clerk_layout="wide")

    Enrichr results Clerk gets are drawn in the conversation, like the Enrich panel: a
    bar graph of the top terms and a paragraph of the genes tested.

    Args:
        landscape (Landscape): Optional. Link a Landscape; its raster + zoom/pan flow in
            as image evidence.
        clustergram (Clustergram): Optional. Link a Clustergram; selected genes flow into
            ``gene_list``.
        enrich (Enrich): Optional. Remembered for enrichment-term evidence sharing
            (roadmap).
        gene_list (list): Marker / DE genes for the selection.
        context_info (str): Free-text context (dataset, cluster id, notes).
        model (str): Optional Claude model alias or id (e.g. ``"opus"``, ``"sonnet"``,
            ``"haiku"``). Empty inherits the CLI default. A smaller model is
            cheaper/faster for routine annotation.
        effort (str): Reasoning effort, ``"low"`` to ``"max"`` (``"xhigh"`` in between);
            empty inherits the CLI default. Higher effort is slower and uses more tokens.
        width (int): Widget width in px; 0 (default) means full container width.
        name (str): Registry key; creating a new Clerk with the same name closes the old.
    """

    _esm = _WIDGET_ESM

    #: What it shows; a Stack holds one kind (see celldega.viz.compose).
    view_kind = "info"
    component = traitlets.Unicode("Clerk").tag(sync=True)

    # Wide by default (0 -> 100% of the container, like Landscape). Clerk is meant to be
    # a standalone wide panel, linked to widgets that live elsewhere in the notebook.
    width = traitlets.Int(0).tag(sync=True)
    height = traitlets.Int(450).tag(sync=True)

    #: ``"conversation"`` (the default panel) or ``"caption"``: one Markdown paragraph
    #: under a figure, whose links show its genes, clusters and views in the linked
    #: widgets (see :func:`celldega.viz.caption`).
    mode = traitlets.Unicode("conversation").tag(sync=True)
    #: The caption's Markdown (caption mode). Gene names and "cluster N" become
    #: links; ``[text](view:ID)`` links a view in :attr:`caption_views`.
    caption = traitlets.Unicode("").tag(sync=True)
    #: The caption's views, ``{ID: {"caption", "landscape", "clustergram"}}`` with
    #: the same settings as Clerk's cited views, or ``{ID: {"snapshot": {kind:
    #: saved view}}}`` for Snapshots.
    caption_views = traitlets.Dict({}).tag(sync=True)
    #: Genes the caption names that the panel links (found by Python).
    caption_genes = traitlets.List(default_value=[]).tag(sync=True)

    @traitlets.validate("mode")
    def _validate_mode(self, proposal):
        if proposal["value"] not in ("conversation", "caption"):
            raise traitlets.TraitError("mode must be 'conversation' or 'caption'")
        return proposal["value"]

    @traitlets.observe("caption")
    def _on_caption(self, change) -> None:
        if getattr(self, "_linked_widgets", None) is not None:
            self.caption_genes = (self._links_for(change["new"] or "") or {}).get("genes", [])

    # Evidence
    gene_list = traitlets.List(default_value=[]).tag(sync=True)
    context_info = traitlets.Unicode("").tag(sync=True)
    # The full image sent to the model stays Python-side (not synced), so it is never
    # saved into the notebook's widget state; the panel only gets a small preview.
    image_b64 = traitlets.Unicode("")
    image_thumb_b64 = traitlets.Unicode("").tag(sync=True)
    has_image = traitlets.Bool(False).tag(sync=True)
    # View state (zoom/pan) paired with image_b64, captured from the linked Landscape.
    image_view_state = traitlets.Dict(default_value={}).tag(sync=True)

    # Model config
    model = traitlets.Unicode("").tag(sync=True)
    # Reasoning effort ("low", "medium", "high", "xhigh", "max"); "" = CLI default.
    effort = traitlets.Unicode("").tag(sync=True)
    timeout = traitlets.Int(180).tag(sync=True)

    # Chat state (kept in memory only)
    messages = traitlets.List(default_value=[]).tag(sync=True)
    pending = traitlets.Bool(False).tag(sync=True)
    error = traitlets.Unicode("").tag(sync=True)

    # JS sets this dict (with a unique ``id``) to trigger a single-shot call.
    request = traitlets.Dict(default_value={}).tag(sync=True)

    #: Snapshots sent to Clerk (SNAP's SEND TO CLERK, or :meth:`attach`) that go
    #: with the next question, shown above the question box: ``{"id", "title",
    #: "note", "widget", "thumb", "path"}`` each.
    attachments = traitlets.List(trait=traitlets.Dict(), default_value=[]).tag(sync=True)
    #: Most Snapshots one question carries.
    MAX_ATTACHMENTS = 6
    #: Longest side, in pixels, of a sent Snapshot's image as Clerk receives it.
    ATTACHMENT_IMAGE_SIZE = 1024

    # Whether the panel fetches its own Enrichr terms for the gene list. Turned off
    # when an Enrich widget is linked: Clerk then reads that panel's results instead.
    fetch_enrichr = traitlets.Bool(True).tag(sync=True)

    # Earlier work shared with Clerk (Markdown), sent with every question as clearly
    # labeled prior conclusions; see load_briefing. Python-side only; the panel shows
    # briefing_label so it's visible what Clerk was told.
    briefing = traitlets.Unicode("")
    briefing_label = traitlets.Unicode("").tag(sync=True)

    # Cluster names the panel links ("cluster 4" -> highlight it), and their labels
    # (Clerk's tentative cell types, or yours) for hover text.
    cluster_names = traitlets.List(default_value=[]).tag(sync=True)
    cluster_labels = traitlets.Dict(default_value={}).tag(sync=True)
    # True while the scientist's view is saved (evidence links were followed); the
    # panel then offers RETURN.
    can_restore = traitlets.Bool(False).tag(sync=True)
    # Evidence links followed without a kernel (a saved notebook, a docs page): the
    # panel writes ``{"id", "at", "changes"}`` (apply_state settings) or ``{"id",
    # "at", "snapshot"}`` (a saved view) here, and jslinks carry it to the linked
    # Landscape's and Clustergram's ``view_request`` in the browser (see link_clerk).
    # With a kernel, links go through Python instead (which also offers RETURN).
    landscape_request = traitlets.Dict(default_value={}).tag(sync=True)
    clustergram_request = traitlets.Dict(default_value={}).tag(sync=True)
    # Their answers (each widget's ``view_result``, linked back in the browser): the
    # panel sends a link's next request once the last is answered, the Clustergram
    # first, since its selection can change a linked Landscape.
    landscape_result = traitlets.Dict(default_value={}).tag(sync=True)
    clustergram_result = traitlets.Dict(default_value={}).tag(sync=True)

    def __init__(self, **kwargs):
        name = kwargs.pop("name", None)
        registry_key = kwargs.pop("registry_key", None)
        # A new Clerk replaces the notebook's last one (e.g. its cell run again). A
        # caption is one of many panels under figures: it replaces no Clerk (such as
        # the sidecar of the figure it describes) and no other caption.
        if name is None and registry_key is None and kwargs.get("mode") != "caption":
            registry_key = "default"
        # Widgets can be linked straight from the constructor:
        # ``Clerk(landscape=ls, clustergram=cgm, enrich=en)``. Pop them before
        # super().__init__ since they are not traits.
        link_targets = {
            key: kwargs.pop(key, None) for key in ("landscape", "clustergram", "enrich", "yearbook")
        }
        capture_on_select = kwargs.pop("capture_on_select", True)
        adata = kwargs.pop("adata", None)
        clerk_files = kwargs.pop("clerk_files", None)

        super().__init__(name=name, registry_key=registry_key, **kwargs)
        # Single-cell AnnData Clerk may select Yearbook cells from (celldega.select,
        # run here in the kernel from a JSON query Clerk writes; Clerk runs no code):
        # an AnnData, or a link to one (an .h5ad path, or a .zarr path or URL), read
        # when first needed. Without it, a linked Landscape's AnnData is used.
        self.adata = adata
        self._loaded_adata: tuple[str, Any] | None = None
        # The Claude session the conversation continues in, and what Clerk was last
        # sent (see continue_conversation).
        self._conversation: dict | None = None
        # The saved case this Clerk reopened (see open_case), if any.
        self._case: dict | None = None
        self._last_request_id = None
        self._linked_widgets = {}
        self._worker: threading.Thread | None = None
        # Cell types Clerk has proposed (see findings_df / write_cell_types).
        self.findings: list[dict] = []
        # One entry per question: steps, screenshots and the state behind them.
        self.record: list[dict] = []
        self._paused: dict | None = None
        # Problems shown to the scientist that Clerk hasn't been told of yet.
        self._untold: list[str] = []
        # Labels Clerk put on the Clustergram, per axis, so it never overwrites yours.
        self._clerk_marks: dict[str, dict] = {}
        # Regions Clerk found (lookup.regions), by name ("R1", ...), with the
        # Landscape's names of their cells; numbered on across lookups.
        self._regions: dict[str, dict] = {}
        self._region_count = 0
        # The regions a request's Landscape changes name, by setting.
        self._region_changes: dict[str, str] = {}
        # Sent Snapshots' images and states (see attach), by attachment id.
        self._attached: dict[str, dict] = {}
        # A reopened case's saved annotations, and the Clustergram they went on.
        self._case_annotations: dict | None = None
        self._annotated_clustergram = None
        self._saved_view: dict | None = None
        # What the stacks showed before the first evidence link Back undoes (links
        # bring forward the widgets they change); Back shows it again.
        self._saved_stacks: list | None = None
        # Screenshots Clerk saved (paths), newest last.
        self.screenshots: list[str] = []
        # Analysis notebooks Clerk drafted (see run_analysis), newest last.
        self.analyses: list[dict] = []
        # Where the data for analysis notebooks lives, e.g. {"adata": "data/x.h5ad"}.
        self.analysis_data: dict = {}
        if isinstance(adata, str | Path):
            self.analysis_data["adata"] = str(adata)
        # Messages change from Clerk's worker and from analysis runs, in other threads.
        self._messages_lock = threading.RLock()
        self._evidence_executor = None
        self._last_evidence: concurrent.futures.Future | None = None
        # Which Clustergram rows/columns to describe with each question: on screen by
        # default ("viewport"), or "ranked" / a list of names; see
        # Clustergram.request_state for the options.
        self.clustergram_options = {
            "rows": "viewport",
            "cols": "viewport",
            "max_rows": 40,
            "max_cols": 30,
        }
        self.has_image = bool(self.image_b64)
        self.observe(self._on_request, names="request")
        self.observe(self._on_image, names="image_b64")
        self.briefing_sources: list[str] = []
        self._briefing_from: list[str] = []
        self.observe(self._on_briefing, names="briefing")
        # The panel's OPEN button sends a saved conversation as a one-off message.
        self.on_msg(self._on_panel_msg)

        if any(w is not None for w in link_targets.values()):
            from . import link_clerk

            link_clerk(self, capture_on_select=capture_on_select, **link_targets)
        if self.caption:
            # Its genes, now that the linked widgets know their gene names.
            self.caption_genes = (self._links_for(self.caption) or {}).get("genes", [])
        if clerk_files is not None:
            self.open_case(clerk_files)

    def _on_image(self, change):
        self.has_image = bool(change["new"])
        if not change["new"]:
            self.image_thumb_b64 = ""

    def _on_briefing(self, change):
        text = change["new"] or ""
        # Sources come from load_briefing; text set directly has none.
        self.briefing_sources, self._briefing_from = self._briefing_from, []
        if not text.strip():
            self.briefing_sources = []
            self.briefing_label = ""
            return
        sources = f" from {', '.join(self.briefing_sources)}" if self.briefing_sources else ""
        self.briefing_label = f"Briefing: {len(text):,} characters of earlier work{sources}"

    def load_briefing(self, *sources, append: bool = False) -> str:
        """Give Clerk earlier work to start from, as a visible, labeled briefing.

        Each source is an exported report folder or its ``record.json`` (see
        :meth:`export`), a Markdown / text file, or another :class:`Clerk`. Records are
        summarized (questions, final answers, recorded cell types). The briefing goes
        with every question under "Earlier work", as conclusions to check rather than
        evidence, and the panel shows that one is loaded. Set :attr:`briefing` directly
        for free text, or to ``""`` to clear it.

        Args:
            append: Add to the current briefing instead of replacing it.

        Returns:
            str: The briefing text.
        """
        from ..clerk import report
        from . import screenshots as screenshot_module

        parts, names = [], []
        for source in sources:
            if isinstance(source, Clerk):
                parts.append(report.summarize(source.record, source.findings, "Earlier session"))
                names.append("another Clerk panel")
                continue
            path = Path(source)
            shots = None
            if path.is_dir() and not (path / "record.json").is_file():
                shots = screenshot_module.load_screenshots(path)
                if not shots:
                    raise FileNotFoundError(f"no Clerk record or screenshots in {source}")
            elif path.is_dir():
                path = path / "record.json"
            elif path.suffix == ".png" or (path.suffix == ".json" and _is_screenshot_record(path)):
                shots = [{**screenshot_module.load_screenshot(path), "_path": str(path)}]
            if shots is not None:
                parts.append(screenshot_module.summarize(shots))
                names.append(path.name)
                continue
            if not path.is_file():
                raise FileNotFoundError(f"no briefing source at {source}")
            if path.suffix == ".json":
                data = json.loads(path.read_text())
                parts.append(
                    report.summarize(
                        data.get("questions") or [],
                        data.get("findings") or [],
                        f"Earlier session ({path.parent.name}, exported "
                        f"{(data.get('meta') or {}).get('exported', 'unknown date')})",
                    )
                )
            else:
                parts.append(path.read_text())
            names.append(path.parent.name if path.name == "record.json" else path.name)
        text = "\n\n".join(parts)
        if append and self.briefing:
            text = f"{self.briefing}\n\n{text}"
            names = [*self.briefing_sources, *names]
        self.briefing = ""  # re-label even if the text is unchanged
        self._briefing_from = names
        self.briefing = text
        return text

    def _on_request(self, change):
        """Handle a question from the chat UI.

        The model call runs in a background thread so the kernel stays free while
        Claude thinks: other cells can run, and linked widgets keep updating.
        """
        req = change["new"] or {}
        req_id = req.get("id")
        if not req_id or req_id == self._last_request_id:
            return
        self._last_request_id = req_id

        if req.get("export"):
            self._export_from_panel(title=str(req.get("report_title") or ""))
            return
        if req.get("remove_attachment"):
            self.remove_attachment(str(req["remove_attachment"]))
            return
        if req.get("save_conversation"):
            self._save_from_panel()
            return

        # Evidence clicked in the conversation (works while Clerk is still answering):
        # genes, clusters and cited views, shown right away in the linked widgets.
        # The scientist's own view is saved first, so "Back" can restore it.
        # Only the views a link changes are saved: an unrelated widget can't block it.
        if req.get("show_genes") is not None:
            self._follow_evidence(
                self._show_genes,
                req["show_genes"],
                focus=req.get("focus"),
                changes=("landscape", "clustergram"),
            )
            return
        if req.get("show_clusters") is not None:
            self._follow_evidence(self._show_clusters, req["show_clusters"], changes=("landscape",))
            return
        for key, show in (("apply_view", self._apply_view), ("show_snapshot", self._show_snapshot)):
            value = req.get(key)
            if value is not None:
                # A cited view or a saved image changes the widgets it names.
                changes = [
                    n for n in self._EVIDENCE_WIDGETS if isinstance(value, dict) and value.get(n)
                ]
                self._follow_evidence(show, value, changes=changes)
                return
        if req.get("restore_view"):
            self._queue_evidence(self._restore_view)
            return

        if self._worker is not None and self._worker.is_alive():
            self.error = "Clerk is still answering the previous question."
            return

        if req.get("continue"):
            paused, self._paused = self._paused, None
            if not paused:
                return
            self.error = ""
            self.pending = True
            self._worker = threading.Thread(
                target=self._resume, args=(paused,), name="celldega-clerk", daemon=True
            )
            self._worker.start()
            return
        if self._paused is not None:  # a new question drops a paused one
            session = self._paused["call"].pop("session", None)
            if session is not None:
                session.close()
        self._paused = None

        question = req.get("question", "")
        call = {
            # Earlier turns, so follow-up questions keep their context.
            "history": [dict(m) for m in self.messages],
            "gene_list": req.get("gene_list") or list(self.gene_list),
            "enrichr_terms": req.get("enrichr_terms") or [],
            "enrichr_library": str(req.get("enrichr_library") or ""),
            "enrichr_short_id": str(req.get("enrichr_short_id") or ""),
            "info": self.context_info,
            "image_b64": self.image_b64 or None,
            "model": self.model,
            "effort": self.effort,
            "timeout": self.timeout,
            "briefing": self.briefing,
            "history_questions": self.history_questions,
            "history_chars": self.history_chars,
        }

        # Snapshots the scientist sent go with this question, and show under it.
        sent = self._take_attachments()
        if sent:
            call["attachments"] = sent
        message = {"role": "user", "content": question}
        if sent:
            message["attachments"] = [_attachment_summary(item) for item in sent]
        # Append the user's message so it renders immediately.
        self.messages = [*self.messages, message]
        self.error = ""
        self.pending = True
        self._worker = threading.Thread(
            target=self._answer, args=(question, call), name="celldega-clerk", daemon=True
        )
        self._worker.start()

    # Seconds to wait for a fresh Landscape snapshot before asking anyway.
    snapshot_timeout = 5.0
    # Screenshot the linked Clustergram with each capture, for the record and report
    # (Clerk itself reads the Clustergram's text snapshot, which is more precise).
    capture_clustergram = True

    def _request_and_wait(self, requests) -> list[bool]:
        """Send requests to the browser and wait for their replies (worker thread).

        ``requests`` is a list of ``(widget, id_trait, send)``: ``send()`` issues the
        request and returns its id, and the widget sets ``id_trait`` to that id once
        the browser has answered. All replies share one ``snapshot_timeout``. The
        kernel's main thread is free while this waits, so it can receive the replies.

        Returns:
            list[bool]: Whether each request was answered in time.
        """

        def received(widget, trait, rid):
            if trait in ("snapshot_capture_id", "apply_capture_id"):
                cache = (
                    widget._snapshot_replies
                    if trait == "snapshot_capture_id"
                    else widget._apply_replies
                )
                return rid in cache
            return getattr(widget, trait) >= rid

        pending = []
        for widget, id_trait, send in requests:
            done = threading.Event()
            target = {"id": None}

            def _on_reply(change, done=done, target=target, widget=widget, id_trait=id_trait):
                if target["id"] is not None and received(widget, id_trait, target["id"]):
                    done.set()

            widget.observe(_on_reply, names=id_trait)
            pending.append((widget, id_trait, send, _on_reply, done, target))
        try:
            for widget, id_trait, send, _cb, done, target in pending:
                target["id"] = send()
                if received(widget, id_trait, target["id"]):
                    done.set()
            deadline = time.monotonic() + self.snapshot_timeout
            for *_, done, _target in pending:
                done.wait(max(0.0, deadline - time.monotonic()))
            return [done.is_set() for *_, done, _target in pending]
        finally:
            for widget, id_trait, _send, callback, _done, _target in pending:
                widget.unobserve(callback, names=id_trait)

    _GENE_TOKEN = re.compile(r"[A-Za-z][A-Za-z0-9._-]+")

    def _mentioned_rows(self, texts, limit: int = 40) -> list[str]:
        """Clustergram row names (e.g. genes) mentioned in ``texts``, in order.

        Matches exactly, or case-insensitively when the word is written in capitals
        or contains a digit (``muc2`` won't match, ``MUC2`` / ``Muc2`` will), so plain
        English words that happen to be gene symbols aren't picked up.
        """
        cgm = self._linked_widgets.get("clustergram")
        names = [str(n) for n in (getattr(cgm, "row_names", None) or [])]
        return self._find_names(texts, names, limit)

    @staticmethod
    def _clustergram_names(cgm, axis: str) -> list[str]:
        """A linked Clustergram's row or column names, as drawn; before it has drawn
        (e.g. for a caption made in the same cell, or a notebook run without a
        browser), those of the matrix it shows."""
        names = getattr(cgm, f"{axis}_names", None) or []
        if not names:
            data = getattr(getattr(cgm, "_matrix", None), "data", None)
            if isinstance(data, pd.DataFrame):
                names = data.index if axis == "row" else data.columns
        return [str(n) for n in names]

    def _known_genes(self) -> list[str]:
        """Gene names Clerk can link: the Clustergram's rows, else the Landscape's genes."""
        cgm = self._linked_widgets.get("clustergram")
        names = self._clustergram_names(cgm, "row")
        if not names:
            landscape = self._linked_widgets.get("landscape")
            adata = getattr(landscape, "_adata", None)
            if adata is not None:
                names = [str(n) for n in adata.var_names]
        return names

    def _known_clusters(self) -> list[str]:
        """Cluster names Clerk can link: the Clustergram's columns, else the Landscape's."""
        cgm = self._linked_widgets.get("clustergram")
        names = self._clustergram_names(cgm, "col")
        if not names:
            landscape = self._linked_widgets.get("landscape")
            meta = getattr(landscape, "meta_cell", None)
            attr = getattr(landscape, "cluster_attr", "leiden")
            if isinstance(meta, pd.DataFrame) and attr in meta:
                names = [str(n) for n in pd.unique(meta[attr].astype(str))]
        return names

    def _cluster_labels(self) -> dict[str, str]:
        """``{cluster: label}`` for hover text: Clerk's latest proposals, then yours."""
        labels = {f["cluster"]: f"{f['label']} (Clerk, tentative)" for f in self.findings}
        cgm = self._linked_widgets.get("clustergram")
        if cgm is not None and hasattr(cgm, "_category_target"):
            try:
                _axis, attribute = cgm._category_target("col", None)
            except ValueError:
                attribute = None
            if attribute:
                values = ((cgm.manual_cat_dict or {}).get("col") or {}).get(attribute, {})
                for cluster, label in (values.get("values") or {}).items():
                    if label and label != self._clerk_marks.get("col", {}).get(cluster):
                        labels[str(cluster)] = str(label)
        return labels

    def _links_for(self, text: str, genes: Sequence[str] = ()) -> dict:
        """Genes in ``text`` the panel can make clickable (``{"genes": [...]}`` or ``{}``).

        Also refreshes :attr:`cluster_names` / :attr:`cluster_labels`, which the panel
        uses to link "cluster N" in any message.
        """
        found = self._find_names([text], self._known_genes(), limit=500)
        found += [str(g) for g in genes if str(g) not in found]
        self._refresh_cluster_links()
        return {"genes": found} if found else {}

    def _refresh_cluster_links(self) -> None:
        """Update :attr:`cluster_names` / :attr:`cluster_labels` from the linked views.

        The panel links these clusters in every message, so a reopened case's links
        appear once its Clustergram has drawn. Until the views know their clusters
        (e.g. a Clustergram not displayed yet), the names a case was saved with stay.
        """
        known = self._known_clusters()
        if not known:
            return
        if known != list(self.cluster_names):
            self.cluster_names = known
        labels = self._cluster_labels()
        labels = {c: labels[c] for c in known if c in labels}
        if labels != dict(self.cluster_labels):
            self.cluster_labels = labels

    # "[MYH11]" (brackets without a link target): Markdown leaves the brackets.
    _BRACKETED = re.compile(r"\[([A-Za-z0-9][A-Za-z0-9._/-]*)\](?!\()")

    def _unbracket_names(self, text: str, genes: Sequence[str] = ()) -> str:
        """Drop brackets Clerk put around gene or cluster names ("[MYH11]").

        The panel links those names by itself; in brackets they would show as
        "[MYH11]". Figure links ("[Clerk-Fig 1A](view:1A)") and other brackets are kept.
        """
        known = {str(g).upper() for g in genes} | {str(c).upper() for c in self.cluster_names}
        if not known or "[" not in (text or ""):
            return text

        def plain(match):
            name = match.group(1)
            return name if name.upper() in known else match.group(0)

        return self._BRACKETED.sub(plain, text)

    def _find_names(self, texts, names: list[str], limit: int) -> list[str]:
        """Names from ``names`` mentioned in ``texts`` (see :meth:`_mentioned_rows`)."""
        if not names:
            return []
        exact = set(names)
        by_upper = {}
        for name in names:
            by_upper.setdefault(name.upper(), name)
        found: list[str] = []
        for text in texts:
            for raw in self._GENE_TOKEN.findall(text or ""):
                # Dots and dashes occur inside symbols (HLA-DRA) but not at the end of
                # one: "...and PTPRC." -> PTPRC.
                token = raw.rstrip("._-")
                name = token if token in exact else None
                if name is None and (token.isupper() or any(c.isdigit() for c in token)):
                    name = by_upper.get(token.upper())
                if name and name not in found:
                    found.append(name)
        return found[:limit]

    def _summarize_matrices(
        self,
        cgm: "Clustergram",
        result: dict,
        question: str,
        extra_rows: Sequence[str],
        markers: dict | None,
    ) -> None:
        """For a Clustergram with several matrices: list them with their descriptions,
        and summarize those not on screen from their Matrix objects (with any of their
        rows named in the question or in Clerk's last answer). Marker lookups read the
        matrix that has ranked markers when the one on screen has none."""
        from ..clerk.llm import matrix_title
        from ..clerk.matrices import cluster_markers, has_markers, matrix_state

        matrices = cgm._matrices
        state = result.get("clustergram_state")
        # Which matrix the browser reported (the trait may still be switching).
        shown = (state or {}).get("matrix") or cgm.active_matrix

        def size(matrix, axis):
            data = getattr(matrix, "data", None)
            return None if data is None else int(data.shape[axis])

        result["matrices"] = [
            {
                "name": name,
                "description": str(getattr(matrix, "description", "") or ""),
                "on_screen": name == shown,
                "rows": size(matrix, 0),
                "cols": size(matrix, 1),
            }
            for name, matrix in matrices.items()
        ]
        last_answer = next(
            (m.get("content", "") for m in reversed(self.messages) if m.get("role") == "assistant"),
            "",
        )
        # Cell types and other labels of the first matrix's columns (e.g. clusters).
        labels = {
            str(attribute): {str(k): str(v) for k, v in (spec.get("values") or {}).items()}
            for attribute, spec in (cgm.manual_cat_dict.get("col") or {}).items()
            if isinstance(spec, dict)
        }
        for name, matrix in matrices.items():
            if name == shown or getattr(matrix, "data", None) is None:
                continue
            rows = [str(row) for row in matrix.data.index]
            known = set(rows)
            asked = [
                *(str(g) for g in extra_rows if str(g) in known),
                *self._find_names([question, last_answer], rows, 40),
            ]
            summary = matrix_state(matrix, name, extra_rows=asked, labels=labels)
            if summary:
                result["matrix_states"][name] = summary
                result["summary"].append(
                    f"{matrix_title(name)}: {len(rows)} rows x {matrix.data.shape[1]} columns "
                    "(not on screen)"
                )
        if markers and state is not None and not state.get("marker_ranking"):
            source = next((n for n, m in matrices.items() if has_markers(m)), None)
            if source:
                state["cluster_markers"] = cluster_markers(
                    matrices[source], markers.get("clusters"), int(markers.get("n", 10))
                )
                result["notes"].append(
                    f"The ranked markers come from the matrix '{source}' (not on screen)."
                )

    def _refresh_views(
        self,
        question: str = "",
        extra_rows: Sequence[str] = (),
        markers: dict | None = None,
    ) -> dict:
        """Capture the linked views as they are now, before a question is sent.

        The Landscape screenshot lands in ``image_b64`` (via the ``link_clerk``
        observers). The Clustergram snapshot covers what's on screen plus any of its
        rows named in the question or in Clerk's previous answer. Views that aren't
        linked or displayed time out; the question still goes ahead, with a note.

        Returns:
            dict: ``clustergram_state`` (or ``None``), ``image_fresh`` (bool),
            ``notes`` for the prompt, and ``summary`` lines for the panel.
        """
        result = {
            "clustergram_image": "",
            "clustergram_thumb": "",
            "yearbook_image": "",
            "yearbook_thumb": "",
            "yearbook_state": None,
            "snapshots": {},
            "clustergram_state": None,
            # A Clustergram with several matrices: what each is, and summaries of
            # those not on screen (from their Matrix objects).
            "matrices": None,
            "matrix_states": {},
            "enrich_state": None,
            "landscape_state": None,
            "landscape_available": None,
            "neighborhoods": None,
            "image_fresh": False,
            "notes": [],
            "summary": [],
        }
        requests = []
        labels = []
        snapshot_ids = {}

        def capture(name, widget, **options):
            def send():
                rid = widget.request_snapshot(**options)
                snapshot_ids[name] = rid
                return rid

            requests.append((widget, "snapshot_capture_id", send))
            labels.append(name)

        from .compose import is_hidden

        # A widget a stack is hiding has no canvas to capture: say so instead.
        hidden = [
            name
            for name in ("landscape", "clustergram", "yearbook", "enrich")
            if self._linked_widgets.get(name) is not None and is_hidden(self._linked_widgets[name])
        ]
        for name in hidden:
            result["notes"].append(
                f"The {name.title()} is hidden (the scientist is looking at another view in "
                "its place), so its view isn't included this time."
            )
            result["summary"].append(f"{name.title()}: hidden")
        landscape = self._linked_widgets.get("landscape")
        has_landscape = (
            landscape is not None
            and hasattr(landscape, "request_snapshot")
            and "landscape" not in hidden
        )
        if has_landscape:
            # With the names its setters can be given (see actions_help).
            capture("landscape", landscape, available=True)
        cgm = self._linked_widgets.get("clustergram")
        has_cgm = cgm is not None and hasattr(cgm, "request_state") and "clustergram" not in hidden
        if has_cgm:
            last_answer = next(
                (
                    m.get("content", "")
                    for m in reversed(self.messages)
                    if m.get("role") == "assistant"
                ),
                "",
            )
            options = dict(self.clustergram_options)
            mentioned = self._mentioned_rows([question, last_answer])
            options.setdefault(
                "extra_rows",
                list(dict.fromkeys([*(str(g) for g in extra_rows), *mentioned])),
            )
            if markers:
                options["markers"] = markers
            if self.capture_clustergram and hasattr(cgm, "request_snapshot"):
                capture("clustergram", cgm, **options)
            else:
                requests.append((cgm, "state_capture_id", lambda: cgm.request_state(**options)))
                labels.append("clustergram")
        yearbook = self._linked_widgets.get("yearbook")
        has_yearbook = (
            yearbook is not None
            and hasattr(yearbook, "request_snapshot")
            and "yearbook" not in hidden
        )
        if has_yearbook:
            capture("yearbook", yearbook)
        enrich = self._linked_widgets.get("enrich")
        # Enrich's results are state, not pixels: read even when hidden.
        has_enrich = enrich is not None and hasattr(enrich, "request_state")
        if has_enrich:
            requests.append((enrich, "state_capture_id", enrich.request_state))
            labels.append("enrich")
        result["hidden"] = hidden
        if not requests:
            if not hidden:
                result["notes"].append(
                    "No Landscape, Clustergram or Enrich panel is linked to Clerk; only the "
                    "text evidence below is available."
                )
            return result

        answered = dict(zip(labels, self._request_and_wait(requests), strict=True))
        captured = {}
        for name, rid in snapshot_ids.items():
            reply = self._linked_widgets[name]._snapshot_replies.get(rid, {})
            snapshot = reply.get("snapshot")
            answered[name] = bool(snapshot) and not reply.get("error")
            if answered[name]:
                captured[name] = snapshot
                result["snapshots"][name] = snapshot
        if has_landscape:
            if answered.get("landscape"):
                image = captured["landscape"]["image"]
                self.image_b64 = image.get("png") or ""
                self.image_thumb_b64 = image.get("thumb") or ""
                self.image_view_state = dict(image.get("view_state") or {})
                result["image_fresh"] = True
                result["summary"].append("Landscape view")
            else:
                result["notes"].append(
                    "The linked Landscape did not return a screenshot this time (it may "
                    "not be displayed); any image attached is from an earlier view."
                )
                result["summary"].append("Landscape: no new screenshot")
            if answered.get("landscape"):
                state = deepcopy(captured["landscape"]["observed_state"])
                # What the Landscape offers is guidance for Clerk's requests, not
                # part of what it shows: kept apart, so it isn't saved or compared
                # with every view.
                (captured["landscape"].get("observed_state") or {}).pop("available", None)
                result["landscape_available"] = state.pop("available", None)
                result["landscape_state"] = state
            if hasattr(landscape, "neighborhood_summary"):
                try:
                    neighborhoods = landscape.neighborhood_summary()
                except Exception:  # drawn regions are optional evidence
                    neighborhoods = []
                if neighborhoods:
                    result["neighborhoods"] = neighborhoods
                    result["summary"].append(f"{len(neighborhoods)} drawn neighborhoods")
        if has_cgm:
            if "clustergram" in captured:
                result["clustergram_image"] = captured["clustergram"]["image"].get("png", "")
                result["clustergram_thumb"] = captured["clustergram"]["image"].get("thumb", "")
            state = (
                captured["clustergram"]["observed_state"]
                if "clustergram" in captured
                else cgm.latest_state
                if "clustergram" not in snapshot_ids and not cgm.state_error
                else None
            )
            if answered.get("clustergram") and state:
                state = deepcopy(state)
                result["clustergram_state"] = state
                rows = state.get("rows") or {}
                cols = state.get("cols") or {}
                line = (
                    f"Clustergram: {len(rows.get('names') or [])} rows x "
                    f"{len(cols.get('names') or [])} columns"
                )
                if rows.get("added"):
                    line += f" (incl. {len(rows['added'])} asked about)"
                result["summary"].append(line)
            else:
                result["notes"].append(
                    "A Clustergram is linked but did not return a snapshot this time (it "
                    "may not be displayed, or the page needs reloading after an update)."
                )
                result["summary"].append("Clustergram: no snapshot")
        if has_cgm and getattr(cgm, "_matrices", None):
            self._summarize_matrices(cgm, result, question, extra_rows, markers)
        if has_yearbook:
            if "yearbook" in captured:
                shot = captured["yearbook"]
                result["yearbook_image"] = (shot.get("image") or {}).get("png", "")
                result["yearbook_thumb"] = (shot.get("image") or {}).get("thumb", "")
                state = deepcopy(shot.get("observed_state") or {})
                chosen = getattr(yearbook, "selection", None) or {}
                if (
                    not state.get("query")
                    and chosen.get("ids")
                    and [str(c) for c in state.get("cells") or []] == list(chosen["ids"])
                ):
                    state["selection"] = {
                        key: chosen.get(key)
                        for key in ("query", "sampler", "candidate_count")
                        if chosen.get(key) is not None
                    }
                result["yearbook_state"] = state
                query = state.get("query") or {}
                cluster = query.get("cluster") if isinstance(query.get("cluster"), dict) else {}
                what = " · ".join(
                    str(v)
                    for v in (
                        f"cluster {cluster['value']}" if (cluster or {}).get("value") else "",
                        query.get("gene") or "",
                    )
                    if v
                )
                result["summary"].append(
                    f"Yearbook: {len(state.get('cells') or [])} cells"
                    + (f" ({what})" if what else "")
                )
            else:
                result["notes"].append(
                    "A Yearbook is linked but did not return its portraits this time "
                    "(it may not be displayed)."
                )
                result["summary"].append("Yearbook: no snapshot")
        if has_enrich:
            if answered.get("enrich") and not enrich.state_error and enrich.latest_state:
                state = dict(enrich.latest_state)
                result["enrich_state"] = state
                if state.get("terms"):
                    result["summary"].append(
                        f"Enrich: {len(state['terms'])} {state.get('library') or ''} terms".replace(
                            "  ", " "
                        )
                    )
            else:
                result["notes"].append(
                    "An Enrich panel is linked but did not return its results this time "
                    "(it may not be displayed)."
                )
                result["summary"].append("Enrich: no snapshot")
        return result

    def _record_evidence(
        self,
        summary: list[str],
        image_fresh: bool,
        snapshots: dict | None = None,
        clustergram_thumb: str = "",
        yearbook_thumb: str = "",
        unchanged: list[str] | tuple = (),
    ) -> None:
        """Attach what was sent to the latest question: previews of the linked views'
        screenshots, the views to return to, and a summary line. Views Clerk wasn't
        sent again (``unchanged``: "Landscape", "Clustergram", ...) get no preview."""
        from .snapshots import restore_spec

        skip = {_summary_view(name).lower() for name in unchanged}
        landscape_thumb = self.image_thumb_b64 if image_fresh and "landscape" not in skip else ""
        clustergram_thumb = "" if "clustergram" in skip else clustergram_thumb
        yearbook_thumb = "" if "yearbook" in skip else yearbook_thumb
        snapshots = {k: v for k, v in (snapshots or {}).items() if k not in skip}
        if not summary and not (landscape_thumb or clustergram_thumb or yearbook_thumb):
            return
        messages = [dict(m) for m in self.messages]
        for message in reversed(messages):
            if message.get("role") == "user":
                if landscape_thumb:
                    message["image"] = landscape_thumb
                if clustergram_thumb:
                    message["clustergram_image"] = clustergram_thumb
                if yearbook_thumb:
                    message["yearbook_image"] = yearbook_thumb
                if landscape_thumb or clustergram_thumb or yearbook_thumb:
                    message["snapshots"] = {
                        name: restore_spec(snapshot) for name, snapshot in (snapshots or {}).items()
                    }
                message["evidence"] = list(summary)
                break
        self.messages = messages

    # Rounds of lookups / view changes Clerk may make for one question; each is another
    # model call. Checking carefully can take a few (markers -> Enrichr -> PubMed).
    max_action_rounds = 6

    # How much of this panel's conversation goes with each question: the last N
    # questions (with Clerk's replies and actions), within a character budget.
    history_questions = 10
    history_chars = 40_000

    @staticmethod
    def _markers_needed(reads: dict) -> dict | None:
        """One Clustergram markers request covering ``lookup.markers`` and any
        ``enrichr`` specs that name a cluster."""
        spec = reads.get("markers")
        clusters: list[str] = []
        n = 0
        every = False
        if spec:
            n = spec["n"]
            if spec["clusters"] is None:
                every = True
            else:
                clusters.extend(spec["clusters"])
        for entry in reads.get("enrichr") or []:
            if entry["cluster"]:
                clusters.append(entry["cluster"])
                n = max(n, entry["n"])
        if not every and not clusters:
            return None
        return {"clusters": None if every else list(dict.fromkeys(clusters)), "n": n or 25}

    def _record_findings(self, findings: dict, question: str) -> None:
        """Keep proposed cell types (``celldega-findings``) and note them in the chat."""
        recorded = []
        for item in findings.get("cell_types") or []:
            if not isinstance(item, dict) or item.get("cluster") is None or not item.get("label"):
                continue
            entry = {
                "cluster": str(item["cluster"]),
                "label": str(item["label"]),
                "confidence": str(item.get("confidence") or ""),
                "markers": [str(g) for g in item.get("markers") or []],
                "notes": str(item.get("notes") or ""),
                "question": question,
                "recorded": time.strftime("%Y-%m-%d %H:%M:%S"),
            }
            self.findings.append(entry)
            confidence = f" ({entry['confidence']})" if entry["confidence"] else ""
            recorded.append(f"{entry['cluster']} → {entry['label']}{confidence}")
        if not recorded:
            return
        self._share_cell_types()
        latest = self.findings[-len(recorded) :]
        n = len(recorded)
        # One short line in the chat; the per-cluster list is in its Evidence.
        message = {
            "role": "action",
            "content": f"Recorded tentative cell types for {n} cluster{'s' if n != 1 else ''}",
            "detail": "Recorded cell types: " + ", ".join(recorded),
        }
        cgm = self._linked_widgets.get("clustergram")
        can_label = hasattr(cgm, "set_categories") and self.label_clustergram is not False
        # Label right away when set to, or when the scientist asked Clerk to label
        # (Clerk then marks the block "label": true); otherwise offer to.
        label_now = can_label and (self.label_clustergram is True or findings.get("label") is True)
        if can_label and not label_now:
            try:
                _axis, attribute = cgm._category_target("col", None)
            except (AttributeError, ValueError):
                attribute = self.clustergram_label_attribute
            message["label_offer"] = {
                "id": uuid.uuid4().hex[:12],
                "status": "offered",
                # The manual column category the labels would go in.
                "attribute": attribute,
                "cell_types": [
                    {"cluster": e["cluster"], "label": e["label"], "markers": e["markers"]}
                    for e in latest
                ],
            }
        self._append(message)
        self._log_step("findings", ", ".join(recorded), cell_types=[dict(e) for e in latest])
        if label_now:
            labeled = self._label_clustergram(
                {e["cluster"]: e["label"] for e in latest},
                {e["cluster"]: e["markers"] for e in latest},
            )
            if labeled:
                self._append({"role": "action", "content": labeled[0], "detail": labeled[1]})

    # Recorded cell types label the linked Clustergram's columns (its manual
    # category, the same one the scientist edits, so the scientist's own labels win)
    # and mark the marker genes Clerk relied on (rows) with the same label. A linked
    # Landscape shows that category too (the menu under its CELL). True labels right
    # away; "ask" offers it as a button under the recorded types; False never labels.
    label_clustergram: "bool | Literal['ask']" = True
    # Attributes used when the Clustergram has no manual category set up on an axis.
    clustergram_label_attribute = "clerk_cell_type"
    clustergram_marker_attribute = "clerk_marker"

    def _label_from_offer(self, offer_id: str) -> None:
        """Apply the cell types a LABEL button offered (see :attr:`label_clustergram`)."""
        if self.pending:
            return
        messages = [dict(m) for m in self.messages]
        for message in messages:
            offer = message.get("label_offer")
            if isinstance(offer, dict) and offer.get("id") == offer_id:
                break
        else:
            return
        if offer.get("status") != "offered":
            return
        if not hasattr(self._linked_widgets.get("clustergram"), "set_categories"):
            self._append({"role": "error", "content": "Link a Clustergram to label it."})
            return
        cell_types = [c for c in offer.get("cell_types") or [] if isinstance(c, dict)]
        labeled = self._label_clustergram(
            {str(c.get("cluster")): str(c.get("label")) for c in cell_types},
            {str(c.get("cluster")): [str(g) for g in c.get("markers") or []] for c in cell_types},
        )
        offer = {**offer, "status": "done"}
        if labeled:
            offer["result"], offer["result_detail"] = labeled
        else:
            offer["result"] = "Nothing to label: the Clustergram already shows these labels"
        message["label_offer"] = offer
        self.messages = messages

    def _label_axis(self, cgm, axis: str, labels: dict, default_attribute: str):
        """Set Clerk's labels on one Clustergram axis, keeping the scientist's own.

        A name already labeled with something Clerk didn't put there is left alone;
        ``None`` clears a label Clerk set earlier. Returns ``(applied, kept, attribute)``.
        """
        try:
            _axis, attribute = cgm._category_target(axis, None)
        except ValueError:
            attribute = default_attribute
        current = ((cgm.manual_cat_dict or {}).get(axis) or {}).get(attribute, {}).get(
            "values"
        ) or {}
        mine = self._clerk_marks.setdefault(axis, {})
        apply, kept = {}, []
        for name, label in labels.items():
            existing = current.get(name)
            if existing and existing != mine.get(name):
                if label is not None:
                    kept.append(f"{name} ({existing})")
                continue
            if label is None and not existing:
                continue
            if existing != label:
                apply[name] = label
        if apply:
            cgm.set_categories(apply, axis=axis, attribute=attribute)
            for name, label in apply.items():
                if label is None:
                    mine.pop(name, None)
                else:
                    mine[name] = label
        return apply, kept, attribute

    def _label_clustergram(
        self, labels: dict[str, str], markers: dict | None = None
    ) -> tuple[str, str] | None:
        """Label Clustergram columns with Clerk's proposals and mark their marker genes.

        ``labels`` maps clusters to cell types; ``markers`` maps clusters to the genes
        Clerk cited, which are labeled (rows) with their cluster's cell type, in the
        same color. Labels the scientist set are never overwritten.

        Returns:
            ``(summary, detail)`` describing what changed (a short line and the
            per-cluster list), or ``None`` when nothing changed.
        """
        cgm = self._linked_widgets.get("clustergram")
        if cgm is None or not hasattr(cgm, "set_categories"):
            return None
        summary, detail = [], []
        previous = dict(self._clerk_marks.get("col") or {})
        try:
            applied, kept, attribute = self._label_axis(
                cgm, "col", labels, self.clustergram_label_attribute
            )
        except ValueError as exc:
            self._append({"role": "error", "content": f"Couldn't label the Clustergram: {exc}"})
            return None
        if applied:
            n = len(applied)
            summary.append(f"Labeled {n} Clustergram column{'s' if n != 1 else ''}")
            pairs = ", ".join(f"{k} → {v}" for k, v in applied.items())
            detail.append(f"Clustergram columns ({attribute}): {pairs}")
        if kept:
            summary.append(f"kept your labels for {len(kept)}")
            detail.append("Kept your labels for " + ", ".join(kept))

        rows = self._marker_rows(cgm, labels, markers or {}, previous)
        if rows:
            try:
                marked, _kept_rows, row_attribute = self._label_axis(
                    cgm, "row", rows, self.clustergram_marker_attribute
                )
            except ValueError as exc:
                marked, row_attribute = {}, ""
                summary.append("couldn't mark marker genes")
                detail.append(f"Couldn't mark marker genes: {exc}")
            shown = [g for g, label in marked.items() if label is not None]
            if shown:
                summary.append(f"marked {len(shown)} marker gene{'s' if len(shown) != 1 else ''}")
                detail.append(f"Marker genes ({row_attribute}): " + ", ".join(shown))
        if not summary:
            return None
        return "; ".join(summary), "\n".join(detail)

    def _marker_rows(self, cgm, labels: dict, markers: dict, previous: dict) -> dict:
        """``{gene: cell type}`` for cited marker genes that are Clustergram rows.

        A relabeled cluster's earlier marks are cleared (``None``) unless re-cited.
        """
        names = [str(n) for n in (getattr(cgm, "row_names", None) or [])]
        by_upper = {}
        for name in names:
            by_upper.setdefault(name.upper(), name)
        rows: dict[str, str | None] = {}
        mine = self._clerk_marks.get("row") or {}
        for cluster, label in labels.items():
            old = previous.get(cluster)
            if old and old != label:
                for gene, mark in mine.items():
                    if mark == old:
                        rows.setdefault(gene, None)
            for gene in markers.get(cluster) or []:
                name = by_upper.get(str(gene).strip().upper())
                if name:
                    rows[name] = label
        return rows

    # -- Analysis notebooks: drafted by Clerk, run by the scientist or Claude Code --

    def _analysis_sources(self) -> list[str]:
        """Where the data for an analysis notebook lives, as lines for the notebook
        and the prompt: the linked widgets' sources and :attr:`analysis_data`."""
        from .screenshots import widget_source

        lines = [f"{key}: {value}" for key, value in (self.analysis_data or {}).items()]
        for name, widget in self._linked_widgets.items():
            if name == "enrich":
                continue
            source = widget_source(widget)
            parts = [
                f"{key} {source[key]}"
                for key in ("dataset_name", "base_url", "zarr_url", "technology", "cluster_attr")
                if source.get(key)
            ]
            matrix = source.get("matrix")
            if isinstance(matrix, dict) and matrix.get("source"):
                parts.append(f"matrix source {matrix['source']}")
            adata = source.get("adata")
            if isinstance(adata, dict) and adata.get("filename"):
                parts.append(f"AnnData file {adata['filename']}")
            elif isinstance(adata, dict) and adata.get("n_obs") is not None:
                parts.append(
                    f"an in-memory AnnData ({adata['n_obs']} x {adata.get('n_vars')}, no "
                    "file path: ask the scientist for clerk.analysis_data)"
                )
            elif isinstance(adata, str) and adata:
                parts.append(f"AnnData {adata}")
            for key, value in (getattr(widget, "screenshot_metadata", None) or {}).items():
                parts.append(f"{key} {value}")
            if parts:
                lines.append(f"{source['widget']}: " + ", ".join(parts))
        return lines

    # Analysis notebooks are written only when the scientist asks for the analysis
    # (Clerk marks those "requested: yes"); a notebook Clerk suggests on its own waits
    # for a click on Draft notebook. True drafts every one; False none.
    draft_notebooks: "bool | Literal['ask']" = "ask"

    def _draft_notebook(self, notebook: dict, question: str) -> None:
        """Write a notebook Clerk drafted, or offer it first (never run here)."""
        from ..clerk.analysis import purpose

        title = str(notebook.get("title") or "Analysis")
        if self.draft_notebooks is False:
            self._append(
                {
                    "role": "note",
                    "content": f"Clerk suggested an analysis notebook ({title}); "
                    "drafting notebooks is turned off.",
                }
            )
            return
        if self.draft_notebooks is True or notebook.get("requested"):
            self._write_notebook(notebook, question)
            return
        self._append(
            {
                "role": "action",
                "content": f"Suggested an analysis notebook: {title}",
                "detail": purpose(notebook),
                "notebook_offer": {
                    "id": uuid.uuid4().hex[:12],
                    "status": "offered",
                    "title": title,
                    "purpose": purpose(notebook),
                    "question": question,
                    "notebook": deepcopy(notebook),
                },
            }
        )

    def draft_notebook(self, offer_id: str | None = None) -> Path | None:
        """Write a notebook Clerk suggested (as the panel's Draft notebook button does).

        ``offer_id`` picks the suggestion; by default the latest one not yet drafted.
        Returns the notebook's path, or ``None`` if there was nothing to draft.
        """
        with self._messages_lock:
            messages = [dict(m) for m in self.messages]
            offers = [
                m
                for m in messages
                if (m.get("notebook_offer") or {}).get("status") == "offered"
                and offer_id in (None, m["notebook_offer"]["id"])
            ]
            if not offers:
                return None
            message = offers[-1]
            offer = message["notebook_offer"]
            entry = self._write_notebook(offer["notebook"], offer["question"], append=False)
            if entry is None:
                return None
            # The suggestion's line becomes the drafted notebook's (path, Run button).
            message.pop("notebook_offer")
            message.update(
                content=f"Drafted an analysis notebook: {entry['title']}",
                detail=f"Analysis notebook: {entry['path']}",
                analysis=dict(entry),
            )
            self.messages = messages
        return Path(entry["path"])

    def _write_notebook(self, notebook: dict, question: str, *, append: bool = True):
        """Write a drafted notebook to disk and add it to :attr:`analyses`."""
        from ..clerk.analysis import write_notebook

        try:
            path = write_notebook(
                notebook,
                Path(self.output_dir) / "analyses",
                question=question,
                sources=self._analysis_sources(),
            )
        except Exception as exc:
            self._append({"role": "error", "content": f"Couldn't write the notebook: {exc}"})
            return None
        entry = {
            "id": uuid.uuid4().hex[:12],
            "title": str(notebook.get("title") or "Analysis"),
            "path": str(path),
            "status": "drafted",
            "summary": "",
            "question": question,
        }
        self.analyses.append(entry)
        if append:
            self._append(
                {
                    "role": "action",
                    "content": f"Drafted an analysis notebook: {entry['title']}",
                    "detail": f"Analysis notebook: {path}",
                    "analysis": dict(entry),
                }
            )
        self._log_step("notebook", str(path), title=entry["title"])
        return entry

    def _update_analysis(self, entry: dict) -> None:
        """Show an analysis notebook's new status on its line in the panel."""
        with self._messages_lock:
            messages = [dict(m) for m in self.messages]
            for message in messages:
                if (message.get("analysis") or {}).get("id") == entry["id"]:
                    message["analysis"] = dict(entry)
            self.messages = messages

    def run_analysis(self, which: str | int = -1, *, wait: bool = False):
        """Have Claude Code run an analysis notebook Clerk drafted, in a separate process.

        Claude Code may run the notebook (``jupyter nbconvert``) and fix small errors
        in it, and nothing else. Its summary appears in the conversation, so Clerk can
        interpret the results with the next question. Inspect the notebook first: its
        path is in :attr:`analyses` and on its line in the panel. You can also run it
        yourself instead.

        Args:
            which: An entry of :attr:`analyses` by id, path or index (default: the
                latest).
            wait: Block until the run finishes and return its result; otherwise the
                run continues in the background and its thread is returned.
        """
        from ..clerk.analysis import run_with_claude_code

        entry = None
        if isinstance(which, int) and self.analyses:
            entry = self.analyses[which]
        else:
            entry = next(
                (a for a in self.analyses if which in (a["id"], a["path"], Path(a["path"]).name)),
                None,
            )
        if entry is None:
            raise ValueError(f"No analysis notebook {which!r}; see clerk.analyses")
        if entry["status"] == "running":
            return None

        def task():
            entry.update(status="running", summary="")
            self._update_analysis(entry)
            result = run_with_claude_code(entry["path"])
            entry.update(
                status="done" if result["ok"] else "failed",
                summary=result["summary"],
                log=result["log"],
            )
            self._update_analysis(entry)
            verb = "ran" if result["ok"] else "couldn't run"
            # In the conversation, so Clerk reads the results with the next question.
            self._append(
                {
                    "role": "action",
                    "content": f"Claude Code {verb} the analysis notebook {entry['title']}",
                    "detail": f"{entry['path']}\n\n{result['summary']}",
                }
            )
            return result

        if wait:
            return task()
        thread = threading.Thread(target=task, name="celldega-clerk-analysis", daemon=True)
        thread.start()
        return thread

    @property
    def snapshots(self):
        """The views Clerk was shown in this conversation, as :class:`Snapshots`.

        One per widget per capture, named by question: ``"Q1 Landscape"``,
        ``"Q1 Clustergram"`` (a later capture for the same question is ``"Q1.2
        Landscape"``), with the question as the memo; plus the Snapshots Clerk saved
        with its screenshot action. They're kept in memory (and written as Snapshot
        PNGs when you export a report); ``clerk.snapshots.save(folder)`` writes them::

            clerk.snapshots.card("Q1 Landscape", landscape=landscape)
            landscape.pins = clerk.snapshots
        """
        from .snapshot_widget import Snapshots

        out = Snapshots()
        image_keys = ("image", "clustergram_image", "yearbook_image")
        # A saved conversation leaves out full-size captures; each question's message
        # keeps the previews of the views it was asked with (its first capture).
        questions = [m for m in self.messages if m.get("role") == "user"]
        previews = {
            number: message
            for number, (message, entry) in enumerate(
                zip(questions, self.record, strict=False), start=1
            )
            if message.get("content") == entry.get("question")
        }
        for number, entry in enumerate(self.record, start=1):
            captures = 0
            question = str(entry.get("question") or "")
            for step in entry.get("steps") or []:
                if step.get("kind") == "screenshot":
                    path = Path(str(step.get("text") or ""))
                    if path.suffix.lower() == ".png" and path.is_file():
                        # A PNG without a Snapshot record is skipped.
                        with contextlib.suppress(ValueError):
                            out.add(path)
                    continue
                if step.get("kind") != "capture":
                    continue
                images = {key: step.get(key) for key in image_keys}
                if not any(images.values()) and not captures and step.get("snapshots"):
                    preview = previews.get(number) or {}
                    images = {key: preview.get(key) for key in image_keys}
                if not any(images.values()):
                    continue
                captures += 1
                label = f"Q{number}" if captures == 1 else f"Q{number}.{captures}"
                for key, widget in zip(
                    image_keys, ("landscape", "clustergram", "yearbook"), strict=True
                ):
                    view = (step.get("snapshots") or {}).get(widget)
                    if not images[key] or not view:
                        continue
                    name = f"{label} {widget.title()}"
                    out.add(
                        {
                            **deepcopy(view),
                            "image": {"png": images[key]},
                            "title": name,
                            "description": question,
                        },
                        name=name,
                    )
        return out

    def findings_df(self) -> pd.DataFrame:
        """Cell types Clerk has proposed, one row per proposal (latest last).

        Columns: ``cluster``, ``label``, ``confidence``, ``markers`` (supporting genes),
        ``notes``, ``question`` (what was asked) and ``recorded`` (time).
        """
        columns = ["cluster", "label", "confidence", "markers", "notes", "question", "recorded"]
        return pd.DataFrame(
            [{**f, "markers": ", ".join(f["markers"])} for f in self.findings], columns=columns
        )

    def write_cell_types(
        self,
        adata,
        groupby: str,
        key: str = "clerk_cell_type",
        *,
        overwrite: bool = False,
        unassigned: str = "Unassigned",
    ) -> pd.Series:
        """Write Clerk's latest proposed cell type per cluster into ``adata.obs[key]``.

        Works for a cell-level AnnData (``obs[groupby]`` holds each cell's cluster) and
        for a cluster-level one such as the signature AnnData behind a Clustergram.
        Clusters without a proposal get ``unassigned``. Adds a column only: an existing
        ``key`` is left alone unless ``overwrite=True``. The labels used, and where they
        came from, are recorded in ``adata.uns["clerk_cell_types"][key]``.

        Returns:
            pd.Series: The new column.
        """
        if groupby not in adata.obs:
            raise KeyError(f"{groupby!r} is not a column of adata.obs")
        if key in adata.obs and not overwrite:
            raise ValueError(f"adata.obs already has {key!r}; pass overwrite=True to replace it")
        labels = self._latest_cell_types()
        values = adata.obs[groupby].astype(str).map(labels).fillna(unassigned)
        adata.obs[key] = pd.Categorical(values)
        adata.uns.setdefault("clerk_cell_types", {})[key] = {
            "groupby": groupby,
            "labels": labels,
            "written": time.strftime("%Y-%m-%d %H:%M:%S"),
        }
        return adata.obs[key]

    def _column_labels(self) -> dict[str, str]:
        """``{cluster: label}`` in the linked Clustergram's manual column category
        (yours and Clerk's), or a reopened case's until a Clustergram is linked."""
        cgm = self._linked_widgets.get("clustergram")
        manual = getattr(cgm, "manual_cat_dict", None) or {}
        if not manual.get("col"):
            manual = (self._case_annotations or {}).get("manual_cat") or {}
        columns = manual.get("col") or {}
        attribute = None
        if hasattr(cgm, "_category_target"):
            try:
                _axis, attribute = cgm._category_target("col", None)
            except ValueError:
                attribute = None
        if attribute not in columns:
            attribute = next(iter(columns), None)  # one manual category per axis
        values = ((columns.get(attribute) or {}).get("values") or {}) if attribute else {}
        return {
            str(name): str(label)
            for name, label in values.items()
            if label not in (None, "", _MANUAL_FILL_VALUE)
        }

    def cell_types(self) -> pd.DataFrame:
        """Cell types per cluster: the linked Clustergram's labels and Clerk's proposals.

        One row per cluster that is labeled on the Clustergram (its manual column
        category) or that Clerk proposed a cell type for:

        - ``label``: the Clustergram's label, and ``set_by``: ``"you"`` or ``"Clerk"``
          (labels you edited after Clerk set them count as yours);
        - ``clerk_proposal`` and ``confidence``: Clerk's latest proposal, whether or
          not it was put on the Clustergram.

        Both are saved with a case (:meth:`save_conversation`, :meth:`export`, which
        also writes this table as ``cluster_labels.csv``) and come back when it's
        reopened.
        """
        labels = self._column_labels()
        mine = self._clerk_marks.get("col") or {}
        latest = {f["cluster"]: f for f in self.findings}  # later proposals win
        order = {name: i for i, name in enumerate(self._known_clusters())}
        clusters = sorted(
            {*labels, *latest},
            key=lambda c: (
                order.get(c, len(order)),
                not c.isdigit(),
                int(c) if c.isdigit() else 0,
                c,
            ),
        )
        rows = []
        for cluster in clusters:
            label = labels.get(cluster, "")
            proposal = latest.get(cluster) or {}
            rows.append(
                {
                    "cluster": cluster,
                    "label": label,
                    "set_by": ("Clerk" if mine.get(cluster) == label else "you") if label else "",
                    "clerk_proposal": proposal.get("label", ""),
                    "confidence": proposal.get("confidence", ""),
                }
            )
        columns = ["cluster", "label", "set_by", "clerk_proposal", "confidence"]
        return pd.DataFrame(rows, columns=columns)

    def _latest_cell_types(self) -> dict[str, str]:
        """``{cluster: label}``: the latest cell type Clerk proposed for each cluster."""
        labels: dict[str, str] = {}
        for finding in self.findings:  # later proposals win
            labels[finding["cluster"]] = finding["label"]
        return labels

    def _share_cell_types(self) -> None:
        """Offer the proposed cell types to a linked Landscape and Yearbook when no
        Clustergram is linked, as a label set (the menu under their CELL can show
        cells by them).

        With a Clustergram they go into its manual column category instead (see
        :attr:`label_clustergram`), which those widgets show, with the scientist's
        own labels.
        """
        if hasattr(self._linked_widgets.get("clustergram"), "set_categories"):
            return
        for name in ("landscape", "yearbook"):
            widget = self._linked_widgets.get(name)
            if hasattr(widget, "set_labels"):
                widget.set_labels(self.clustergram_label_attribute, self._latest_cell_types())

    def _annotations(self) -> dict:
        """The linked Clustergram's manual categories (Clerk's cell types and the
        scientist's own labels) and which labels are Clerk's, to save with a case."""
        cgm = self._linked_widgets.get("clustergram")
        manual = {
            axis: spec
            for axis, spec in (getattr(cgm, "manual_cat_dict", None) or {}).items()
            if axis in ("row", "col") and spec
        }
        if not manual:
            return {}
        return {"manual_cat": manual, "clerk_marks": deepcopy(self._clerk_marks)}

    def _restore_annotations(self, annotations: dict | None = None) -> None:
        """Put a saved case's annotations back on the linked Clustergram (so on a
        linked Landscape too). A case saved without them (before 0.29.1) is labeled
        with its proposed cell types, as :attr:`label_clustergram` would."""
        if annotations is not None:
            self._case_annotations = annotations if isinstance(annotations, dict) else {}
        annotations = self._case_annotations
        if annotations is None:
            return  # no case loaded
        cgm = self._linked_widgets.get("clustergram")
        if not hasattr(cgm, "set_categories"):
            self._share_cell_types()
            return
        if self._annotated_clustergram is cgm:
            return  # already on this one
        self._annotated_clustergram = cgm
        self._clerk_marks = {
            axis: {str(k): str(v) for k, v in (marks or {}).items()}
            for axis, marks in (annotations.get("clerk_marks") or {}).items()
            if axis in ("row", "col") and isinstance(marks, dict)
        }
        restored = False
        for axis in ("col", "row"):
            saved = (annotations.get("manual_cat") or {}).get(axis) or {}
            if not saved:
                continue
            try:
                _axis, target = cgm._category_target(axis, None)
            except ValueError:
                target = next(iter(saved))
            # One manual category per axis: the saved one goes into this one.
            spec = saved.get(target) or next(iter(saved.values())) or {}
            values = {
                str(name): str(label)
                for name, label in (spec.get("values") or {}).items()
                if label not in (None, "", _MANUAL_FILL_VALUE)
            }
            if values:
                cgm.set_categories(
                    values, axis=axis, attribute=target, colors=spec.get("colors") or {}
                )
                restored = True
        if not restored and self.findings and self.label_clustergram is not False:
            with contextlib.suppress(ValueError):
                self._label_axis(
                    cgm, "col", self._latest_cell_types(), self.clustergram_label_attribute
                )

    def _append(self, message: dict) -> None:
        with self._messages_lock:
            self.messages = [*self.messages, message]
        if self.pending and message.get("role") in ("error", "pause"):
            self._log_step(message["role"], str(message.get("content", "")))

    #: Folder (under :attr:`output_dir`) keeping Enrichr and PubMed results between
    #: sessions, so the same lookup isn't sent again; ``None`` keeps them in memory only.
    lookup_cache: str | None = "lookup_cache"

    #: Terms per library in an inline Enrichr result; its chart scrolls, as in the
    #: Enrich panel. Clerk itself reads the top ``ENRICHMENT_PROMPT_TERMS``.
    ENRICHMENT_TERMS = 20
    ENRICHMENT_PROMPT_TERMS = 8

    def _append_enrichment(
        self,
        label: str,
        genes: list,
        results: dict,
        *,
        once: bool = False,
        url: str = "",
        title: str = "",
    ) -> None:
        """Show Enrichr results in the conversation, like the Enrich panel.

        The panel draws an ``enrichment`` message as a bar graph of the top terms per
        library and a paragraph of the genes tested, linked to the views, plus a link
        to the same results on the Enrichr website (``url``) when known. The
        results already reach the model as text, so these messages are left out of
        its history. ``once`` skips results identical to the last ones shown.
        """

        def number(value):
            try:
                return float(value)
            except (TypeError, ValueError):
                return None

        libraries = {}
        for library, terms in (results or {}).items():
            rows = []
            for term in list(terms or [])[: self.ENRICHMENT_TERMS]:
                row = {
                    "name": str(term.get("name", "")),
                    "score": number(term.get("score")) or 0.0,
                    "genes": [str(g) for g in term.get("genes") or []],
                }
                for key in ("adjusted_p", "odds_ratio"):
                    if number(term.get(key)) is not None:
                        row[key] = number(term.get(key))
                rows.append(row)
            if rows:
                libraries[str(library)] = rows
        if not libraries:
            return
        genes = [str(g) for g in dict.fromkeys(genes or []) if str(g)]
        if once:
            key = (tuple(genes), json.dumps(libraries, sort_keys=True))
            if key == getattr(self, "_last_enrichment", None):
                return
            self._last_enrichment = key
        message = {
            "role": "enrichment",
            "content": f"Enrichr results for {label}",
            # The panel folds the results under this title, e.g. "Cluster 4 upregulated".
            "title": title or label,
            "label": label,
            "genes": genes,
            "libraries": libraries,
        }
        if url:
            message["url"] = url
        self._append(message)

    # -- The case record: what was asked, what Clerk did, and how to reproduce it --

    def attach(self, snapshot, note: str | None = None, *, title: str | None = None) -> str:
        """Send a Snapshot to Clerk with your next question.

        Clerk receives its image, your note and the state of the view when it was
        taken, so you can show it several views (from different moments, or other
        widgets) and then ask about them together. The SNAP button of a widget
        linked to Clerk does this with SEND TO CLERK. Sent Snapshots wait above the
        question box (its x button removes one) and go with the next question, which shows
        them; at most :attr:`MAX_ATTACHMENTS` at a time.

        Args:
            snapshot: A Snapshot PNG's path (a plain PNG works too), a ``Snapshot``
                card, a finished ``widget.snapshot(...)``, or an entry of a widget's
                ``snap`` collection.
            note: What you are showing (default: the Snapshot's description).
            title: Its name (default: the Snapshot's title).

        Returns:
            str: The attachment's id (see :meth:`remove_attachment`).

        Raises:
            ValueError: When it isn't a PNG, or :attr:`MAX_ATTACHMENTS` are waiting.

        Example::

            clerk.attach("clerk_files/screenshots/border.png", "the border I mean")
            # then ask in the panel: "How do these two regions differ?"
        """
        if len(self.attachments) >= self.MAX_ATTACHMENTS:
            raise ValueError(
                f"{self.MAX_ATTACHMENTS} Snapshots are waiting for the next question; "
                "ask, or remove one"
            )
        item = _snapshot_attachment(
            snapshot, note=note, title=title, size=self.ATTACHMENT_IMAGE_SIZE
        )
        item["id"] = uuid.uuid4().hex[:12]
        self._attached[item["id"]] = item
        self.attachments = [*self.attachments, _attachment_summary(item)]
        return item["id"]

    def attach_from_browser(self, widget, content: dict) -> Path:
        """Save a Snapshot a linked widget's SNAP button sent to Clerk, in Clerk's
        screenshot folder (and the widget's ``snap`` collection), then
        :meth:`attach` it.

        Args:
            widget: The widget whose SNAP button sent it (a Landscape, Clustergram
                or Yearbook linked to this Clerk).
            content: The button's message: the Snapshot, with its title and note.

        Returns:
            Path: The saved Snapshot PNG.

        Raises:
            ValueError: When :attr:`MAX_ATTACHMENTS` are waiting, or it can't be saved.
        """
        from .screenshots import save_from_browser

        if len(self.attachments) >= self.MAX_ATTACHMENTS:
            raise ValueError(
                f"{self.MAX_ATTACHMENTS} Snapshots are waiting in Clerk; ask, or remove one"
            )
        target = save_from_browser(widget, content, folder=self._screenshot_folder())
        self.attach(target)
        return target

    def remove_attachment(self, attachment_id: str) -> None:
        """Take a sent Snapshot back before the next question (its file stays)."""
        self._attached.pop(attachment_id, None)
        self.attachments = [a for a in self.attachments if a.get("id") != attachment_id]

    def _take_attachments(self) -> list[dict]:
        """The sent Snapshots, for the question being asked; the tray empties."""
        taken = [self._attached.pop(a.get("id"), None) for a in self.attachments]
        self._attached.clear()
        self.attachments = []
        return [item for item in taken if item is not None]

    def _screenshot_folder(self) -> Path:
        """Where Clerk keeps screenshots: its own, and Snapshots sent to it."""
        return Path(self.screenshot_dir or Path(self.output_dir) / "screenshots")

    def _start_record(self, question: str, call: dict, question_index: int, summary) -> None:
        """Open the record for a new question (see :meth:`export`)."""
        self.record.append(
            {
                "question": question,
                "asked": time.strftime("%Y-%m-%d %H:%M:%S"),
                "model": call.get("model") or "",
                "effort": call.get("effort") or "",
                "message_index": question_index,
                "sent_with": list(summary),
                "context": call.get("info") or "",
                "gene_list": list(call.get("gene_list") or []),
                "briefing": bool(call.get("briefing")),
                "steps": [],
            }
        )

    def _log_step(self, kind: str, text: str, **extra) -> None:
        if self.record:
            self.record[-1]["steps"].append({"kind": kind, "text": text, **extra})

    def _view_sources(self) -> dict:
        """Where each linked view's data comes from (see ``widget_source``; a
        Clustergram with several matrices lists each one)."""
        from .screenshots import widget_source

        return {name: widget_source(widget) for name, widget in self._linked_widgets.items()}

    def _log_capture(self, views: dict, label: str) -> None:
        """Keep observed evidence separately from the subset of settings we can replay."""
        from .snapshots import restore_spec

        if not self.record:
            return
        observations = deepcopy(
            {
                key: views[key]
                for key in (
                    "landscape_state",
                    "clustergram_state",
                    "enrich_state",
                    "yearbook_state",
                    "neighborhoods",
                )
                if views.get(key) is not None
            }
        )
        if views.get("matrix_states"):
            observations["matrix_states"] = deepcopy(views["matrix_states"])
        sources = self._view_sources()
        landscape = _landscape_reproduction(views.get("landscape_state"))
        clustergram = _clustergram_reproduction(views.get("clustergram_state"))
        image = self.image_b64 if views.get("image_fresh") else ""
        clustergram_image = views.get("clustergram_image") or ""
        yearbook_image = views.get("yearbook_image") or ""
        if not (
            image or clustergram_image or yearbook_image or landscape or clustergram or observations
        ):
            return
        last = next(
            (st for st in reversed(self.record[-1]["steps"]) if st["kind"] == "capture"), None
        )
        snapshots = {
            name: restore_spec(value) for name, value in views.get("snapshots", {}).items()
        }

        def replay_contracts(saved):
            # A new capture time alone is redundant; changed data or replay settings
            # must survive even when the capped observations and pixels are identical.
            return {
                name: {key: value for key, value in snapshot.items() if key != "captured_at"}
                for name, snapshot in saved.items()
            }

        if (
            last
            and last.get("observations") == observations
            and last.get("sources") == sources
            and last.get("image") == image
            and last.get("clustergram_image") == clustergram_image
            and last.get("yearbook_image", "") == yearbook_image
            and replay_contracts(last.get("snapshots", {})) == replay_contracts(snapshots)
        ):
            return
        self._log_step(
            "capture",
            label,
            image=image,
            clustergram_image=clustergram_image,
            yearbook_image=yearbook_image,
            landscape=landscape,
            clustergram=clustergram,
            observations=observations,
            sources=sources,
            snapshots=snapshots,
            view_state=dict(self.image_view_state or {}) if image else {},
        )

    # Caps on what one lookup request can ask for.
    _MAX_LOOKUP_GENES = 200
    _MAX_ENRICHR_REQUESTS = 4
    _MAX_PUBMED_QUERIES = 3

    def _apply_actions(self, actions: dict, seen: dict | None = None) -> tuple[list[str], dict]:
        """Check a whole ``celldega-actions`` request, then apply its view changes.

        Every part is checked before anything changes, so a request with a part
        Clerk can't do changes nothing. What only the browser knows (whether a
        Landscape has a gene, say) is checked there once the request is sent: see
        :meth:`_wait_for_landscape_apply`, which reports what did change.

        ``lookup`` is read-only and nothing in it changes what the scientist sees:
        ``genes`` (rows added to the next Clustergram snapshot), ``markers`` (ranked
        markers per cluster, ``{"clusters": [...], "n": 25}``), ``enrichr`` (a spec or
        list of specs, each ``{"genes": [...]}`` or ``{"cluster": "4", "n": 25}``,
        plus optional ``libraries``), ``pubmed`` (a query or list of queries) and
        ``regions`` (where cells chosen by a query gather in the tissue: see
        :meth:`_find_regions`). ``clustergram`` settings go to
        ``Clustergram.apply_state`` (its legacy ``lookup_genes`` key is read as
        ``lookup.genes``, and ``dendrogram_group`` selects a dendrogram group by the
        name Clerk was shown it under). A Landscape's ``zoom_to`` and
        ``selected_cells`` may name a region found earlier (``{"region": "R1"}``).

        Args:
            actions: The request.
            seen: The evidence Clerk was last sent (a question's ``call``), which
                names in the request refer to: its dendrogram groups, and the
                Landscape's clusters as the browser listed them.

        Returns:
            tuple: ``(changes, reads)``; ``changes`` describes the view changes
            submitted, ``reads`` holds the validated lookups (run after the views are
            re-read).

        Raises:
            ValueError: For something Clerk can't do, or an invalid request. Nothing
                has changed.
        """
        if not isinstance(actions, dict):
            raise ValueError("the request must be an object of actions")
        unknown = sorted(
            set(actions) - {"clustergram", "landscape", "lookup", "snapshot", "yearbook"}
        )
        if unknown:
            raise ValueError(
                f"unknown action(s) {unknown}; use 'lookup', 'clustergram', 'landscape', "
                "'yearbook' and/or 'snapshot'"
            )
        for name in ("clustergram", "landscape"):
            if actions.get(name) is not None and not isinstance(actions[name], dict):
                raise ValueError(f"'{name}' must be an object of settings")
        snapshot = actions.get("snapshot")
        if snapshot is not None and not isinstance(snapshot, dict):
            raise ValueError("'snapshot' must be like {'title': ..., 'description': ...}")
        landscape_settings = actions.get("landscape")
        landscape = self._linked_widgets.get("landscape")
        if landscape_settings is not None and (
            landscape is None or not hasattr(landscape, "apply_state")
        ):
            raise ValueError("no Landscape is linked")
        lookup = actions.get("lookup") or {}
        settings = dict(actions.get("clustergram") or {})
        if not isinstance(lookup, dict):
            raise ValueError("'lookup' must be an object")

        def _names(value, what):
            if value is None:
                return []
            if isinstance(value, str) or not isinstance(value, list | tuple):
                raise ValueError(f"{what} must be a list of names")
            return [str(v) for v in value][: self._MAX_LOOKUP_GENES]

        def _count(value, what):
            if value is None:
                return 25
            try:
                if isinstance(value, bool) or not float(value).is_integer():
                    raise ValueError
                count = int(value)
            except (TypeError, ValueError):
                raise ValueError(f"{what} must be a whole number") from None
            if count <= 0:
                raise ValueError(f"{what} must be positive")
            return count

        reads: dict[str, Any] = {
            "genes": _names(settings.pop("lookup_genes", None), "lookup_genes")
            + _names(lookup.get("genes"), "lookup.genes"),
            "markers": None,
            "enrichr": [],
            "pubmed": [],
            "snapshot": dict(snapshot) if snapshot is not None else None,
        }
        markers = lookup.get("markers")
        if markers is not None:
            if not isinstance(markers, dict):
                raise ValueError("lookup.markers must be like {'clusters': ['4'], 'n': 25}")
            reads["markers"] = {
                "clusters": None
                if markers.get("clusters") is None
                else _names(markers["clusters"], "markers.clusters"),
                "n": _count(markers.get("n"), "lookup.markers.n"),
            }
        enrichr = lookup.get("enrichr")
        if enrichr is not None and not isinstance(enrichr, dict | list | tuple):
            raise ValueError("lookup.enrichr must be a spec or a list of specs")
        for spec in ([enrichr] if isinstance(enrichr, dict) else enrichr or [])[
            : self._MAX_ENRICHR_REQUESTS
        ]:
            if not isinstance(spec, dict) or not (spec.get("genes") or spec.get("cluster")):
                raise ValueError("each lookup.enrichr needs 'genes' or 'cluster'")
            reads["enrichr"].append(
                {
                    "genes": _names(spec.get("genes"), "enrichr.genes"),
                    "cluster": None if spec.get("cluster") is None else str(spec["cluster"]),
                    "n": _count(spec.get("n"), "lookup.enrichr.n"),
                    "libraries": _names(spec.get("libraries"), "enrichr.libraries") or None,
                }
            )
        pubmed = lookup.get("pubmed")
        if pubmed is not None and not isinstance(pubmed, str | list | tuple):
            raise ValueError("lookup.pubmed must be a query or a list of queries")
        queries = [pubmed] if isinstance(pubmed, str) else list(pubmed or [])
        reads["pubmed"] = [str(q) for q in queries if str(q).strip()][: self._MAX_PUBMED_QUERIES]
        regions = lookup.get("regions")
        if regions is not None and not isinstance(regions, dict | list | tuple):
            raise ValueError("lookup.regions must be a spec or a list of specs")
        region_specs = [regions] if isinstance(regions, dict) else list(regions or [])
        # Found now, so a query Clerk can't run is refused with the request; named
        # (and kept for later requests) when the results are sent.
        reads["regions"] = [
            self._find_regions(spec) for spec in region_specs[: self._MAX_REGION_LOOKUPS]
        ]

        cgm = self._linked_widgets.get("clustergram")
        needs_cgm = (
            settings
            or reads["genes"]
            or reads["markers"]
            or any(spec["cluster"] for spec in reads["enrichr"])
        )
        if needs_cgm and (cgm is None or not hasattr(cgm, "apply_state")):
            raise ValueError("no Clustergram is linked")
        # Only the settings Clerk is offered (see celldega.clerk.settings): the
        # widgets take others, e.g. to reopen a saved view, that aren't Clerk's.
        from ..clerk.settings import ACTION_KEYS

        for name, given in (("clustergram", settings), ("landscape", landscape_settings or {})):
            other = sorted(set(given) - set(ACTION_KEYS[name]))
            if other:
                raise ValueError(
                    f"unknown {name.title()} setting(s) {other}; "
                    f"its settings are {list(ACTION_KEYS[name])}"
                )
        if "dendrogram_group" in settings:
            settings = self._select_dendrogram_group(settings, seen)
        labels = self._check_scientist_labels(cgm, settings)
        self._region_changes = {}
        if landscape_settings:
            landscape_settings, self._region_changes = self._resolve_regions(
                landscape_settings, seen
            )
        # Dry runs: every widget's changes are checked before any is applied. The
        # Yearbook comes last, as checking a cell selection runs it.
        if settings:
            cgm.apply_state(settings, dry_run=True)
        if landscape_settings:
            landscape.apply_state(landscape_settings, dry_run=True)
            self._check_landscape_clusters(landscape, landscape_settings, seen)
        yearbook_change = (
            self._yearbook_change(actions["yearbook"]) if "yearbook" in actions else None
        )

        from .compose import bring_forward

        submitted: dict[str, list[str]] = {}
        self._pending_clustergram_apply = self._pending_landscape_apply = None
        for name, widget, changes in (
            ("clustergram", cgm, settings),
            ("landscape", landscape, landscape_settings),
        ):
            if not changes:
                continue
            before = getattr(widget, "_apply_request_id", 0)
            submitted[name] = self._name_region_changes(name, widget.apply_state(changes))
            if getattr(widget, "_apply_request_id", 0) != before:
                setattr(self, f"_pending_{name}_apply", widget._apply_request_id)
            bring_forward(widget)
        for axis, marks in labels.items():
            # Clerk's labels now, so later requests may change them (never yours).
            self._clerk_marks[axis] = marks
        if yearbook_change is not None:
            apply, description = yearbook_change
            apply()
            submitted["yearbook"] = [description]
            bring_forward(self._linked_widgets.get("yearbook"))
        self._submitted = submitted
        return self._describe_changes(submitted), reads

    def _check_scientist_labels(self, cgm, settings: dict) -> dict[str, dict]:
        """Refuse Clustergram label changes that would change or clear a label the
        scientist set (one Clerk didn't put there: see :meth:`_label_axis`).

        ``categories`` may label names that have no label, or a label of Clerk's;
        with ``replace`` the scientist's labels must be given unchanged. An
        ``annotations`` axis replaces every label on it, so it must keep the
        scientist's labels as they are, and clearing an axis (``None``) is refused
        while it holds any.

        Returns:
            dict: Per axis changed, Clerk's labels on it once the change is made.

        Raises:
            ValueError: Naming the scientist's labels that would change.
        """
        # (axis, attribute labeled, values, whether the axis's other labels go)
        changes: list[tuple[str, str | None, dict, bool]] = []
        categories = settings.get("categories")
        if isinstance(categories, dict) and isinstance(categories.get("values"), dict):
            axis = str(categories.get("axis") or "col")
            attribute = categories.get("attribute")
            if not attribute:
                try:
                    attribute = cgm._category_target(axis, None)[1]
                except (AttributeError, ValueError):
                    attribute = None  # the dry run says why
            changes.append((axis, attribute, categories["values"], bool(categories.get("replace"))))
        annotations = settings.get("annotations")
        if isinstance(annotations, dict):
            for axis, spec in annotations.items():
                if spec is None:
                    changes.append((str(axis), None, {}, True))
                elif isinstance(spec, dict) and isinstance(spec.get("values"), dict):
                    changes.append((str(axis), spec.get("attribute"), spec["values"], True))
        if not changes:
            return {}
        current = (getattr(cgm, "manual_cat_dict", None) or {}) if cgm is not None else {}
        marks: dict[str, dict] = {}
        for axis, attribute, values, replace in changes:
            mine = dict(self._clerk_marks.get(axis) or {})
            given = {str(k): (None if v in (None, "") else str(v)) for k, v in values.items()}
            # categories replace labels of one attribute; annotations an axis's all.
            whole_axis = replace and "annotations" in settings
            theirs: dict[str, str] = {}
            changed = []
            for name, spec in (current.get(axis) or {}).items():
                if name != attribute and not whole_axis:
                    continue
                for cell, label in ((spec or {}).get("values") or {}).items():
                    if not label or label == mine.get(cell):
                        continue
                    cell, label = str(cell), str(label)
                    if name == attribute:
                        theirs[cell] = label
                    kept = name == attribute and given.get(cell, None if replace else label)
                    if kept != label:
                        changed.append(f"{cell} ({label})")
            if changed:
                raise ValueError(
                    f"the scientist labeled {axis} {', '.join(changed[:10])}"
                    + (f" (+{len(changed) - 10} more)" if len(changed) > 10 else "")
                    + "; those labels stay as they are: label other names, or keep them"
                )
            labeled = {cell: label for cell, label in given.items() if cell not in theirs}
            if not replace:
                labeled = {**mine, **labeled}
            marks[axis] = {cell: label for cell, label in labeled.items() if label}
        return marks

    @staticmethod
    def _describe_changes(by_widget: dict[str, list[str]]) -> list[str]:
        """View changes as the conversation lists them: ``the Landscape: ...``."""
        return [
            f"the {name.title()}: {change}"
            for name in ("clustergram", "landscape", "yearbook")
            for change in by_widget.get(name) or []
        ]

    @staticmethod
    def _select_dendrogram_group(settings: dict, seen: dict | None) -> dict:
        """Clustergram settings with ``dendrogram_group`` (``{"axis", "name"}``, a
        group as Clerk was shown it) turned into the cut it was seen at and a
        selection of that group, as for a cited view."""
        from ..clerk.llm import resolve_dendrogram_groups

        # Refused as any other malformed setting (a ValueError), so Clerk is told.
        for key in ("selection", "dendrogram"):
            if settings.get(key) is not None and not isinstance(settings[key], dict):
                raise ValueError(f"{key} must be an object")
        if "dendrogram" in (settings.get("selection") or {}):
            raise ValueError("use dendrogram_group or selection.dendrogram, not both")
        resolved, problems = resolve_dendrogram_groups(
            {"request": {"clustergram": settings}},
            (seen or {}).get("clustergram_state"),
            (seen or {}).get("matrix_states"),
        )
        if problems:
            raise ValueError(
                problems[0].removeprefix("view request: ")
                + "; name a dendrogram group listed for the Clustergram"
            )
        return dict(resolved["request"]["clustergram"])

    #: Most names an error lists (e.g. the clusters a Landscape has).
    _MAX_NAMES_IN_ERROR = 60

    def _landscape_categories(self, landscape, attribute: str, seen: dict | None) -> list[str]:
        """The Landscape's cluster names (or another cell attribute's categories)
        when they are known for certain, else ``[]``.

        From the Landscape's own per-cell table, or the complete list its browser
        sent with the state Clerk last saw. A Clustergram's columns are no guide:
        it may show only some clusters, or something else.
        """
        meta = getattr(landscape, "meta_cell", None)
        base = getattr(landscape, "cluster_attr", "leiden")
        if attribute == base:
            attribute = ""  # the clusters' own attribute means the clusters
        column = attribute or base
        if isinstance(meta, pd.DataFrame) and column in meta:
            return [str(name) for name in pd.unique(meta[column].dropna())]
        clusters = ((seen or {}).get("landscape_available") or {}).get("clusters") or {}
        if (
            not isinstance(clusters, dict)
            or clusters.get("truncated")
            # The list is of what cells were shown by when Clerk last looked.
            or str(clusters.get("attribute") or "") != attribute
        ):
            return []
        return [str(name) for name in clusters.get("names") or []]

    def _check_landscape_clusters(self, landscape, settings: dict, seen: dict | None) -> None:
        """Refuse Landscape cluster names it doesn't have, where they are known
        (its browser highlights nothing for a name it doesn't know, without an
        error)."""
        zoom_to = settings.get("zoom_to")
        named = [
            *(settings.get("clusters") or []),
            *((zoom_to.get("clusters") or []) if isinstance(zoom_to, dict) else []),
        ]
        if not named:
            return
        attribute = str(settings.get("cell_attribute") or "")
        known = self._landscape_categories(landscape, attribute, seen)
        if not known:
            return
        unknown = [name for name in dict.fromkeys(map(str, named)) if name not in set(known)]
        if not unknown:
            return
        listed = ", ".join(known[: self._MAX_NAMES_IN_ERROR])
        more = len(known) - self._MAX_NAMES_IN_ERROR
        what = f"categories of {attribute}" if attribute else "clusters"
        # Names of what its cells are shown by now, sent without "cell_attribute"
        # (so read as clusters): say how to name them.
        shown = ((seen or {}).get("landscape_available") or {}).get("clusters")
        shown = shown if isinstance(shown, dict) else {}
        shown_by = str(shown.get("attribute") or "")
        hint = ""
        if (
            not attribute
            and shown_by
            and set(unknown) & {str(name) for name in shown.get("names") or []}
        ):
            hint = f' (to name categories of {shown_by}, add "cell_attribute": "{shown_by}")'
        raise ValueError(
            f"the Landscape has no cluster {', '.join(unknown[:10])}; its {what} are: "
            + listed
            + (f", +{more} more" if more > 0 else "")
            + hint
        )

    #: Most Yearbook portraits Clerk may ask for at once.
    _MAX_YEARBOOK_CELLS = 200
    _YEARBOOK_KEYS = frozenset({"cluster", "gene", "max_cells", "select"})

    def _selection_adata(self):
        """The AnnData Clerk selects Yearbook cells from: ``Clerk(adata=...)`` (read
        from its link the first time), else a linked Landscape's; ``None`` when there
        is neither.

        Raises:
            ValueError: When the link can't be read.
        """
        adata = self.adata
        if isinstance(adata, str | Path):
            link = str(adata)
            if self._loaded_adata is None or self._loaded_adata[0] != link:
                self._loaded_adata = (link, _read_anndata_link(link))
            return self._loaded_adata[1]
        if adata is not None:
            return adata
        return getattr(self._linked_widgets.get("landscape"), "_adata", None)

    def _describe_selectable(self) -> str:
        """The AnnData Clerk can select cells from, described for its prompt ("" when
        there is none or its link can't be read)."""
        try:
            return _describe_anndata(self._selection_adata())
        except Exception as exc:  # a broken link must not stop the question
            return f"(not available: {exc})" if self.adata is not None else ""

    def _can_find_regions(self) -> bool:
        """Whether the AnnData Clerk selects from has cell positions (``obsm["spatial"]``)."""
        try:
            adata = self._selection_adata()
        except Exception:
            return False
        return adata is not None and "spatial" in (getattr(adata, "obsm", None) or {})

    # Caps on region lookups: specs per request, regions listed per lookup and
    # kept for later requests, and the cell names a zoom or selection sends (a
    # zoom frames a region as well from an even sample of its cells).
    _MAX_REGION_LOOKUPS = 3
    _MAX_REGIONS_LISTED = 8
    _MAX_REGIONS_KEPT = 200
    _MAX_REGION_ZOOM_CELLS = 2000
    _MAX_REGION_SELECTION = 20_000
    _REGION_KEYS = frozenset({"query", "min_cells", "radius", "by", "n"})

    def _find_regions(self, spec) -> dict:
        """Run one ``lookup.regions`` spec: where the cells a query chooses gather.

        ``{"query": {...}, "min_cells": 20, "radius": r, "by": "<obs column>",
        "n": 8}``. The query (:mod:`celldega.select`, in its ``to_dict`` form, so
        nothing Clerk writes runs as code) chooses cells of the AnnData Clerk selects
        from (see :meth:`_selection_adata`), which needs cell positions in
        ``obsm["spatial"]``; :func:`celldega.nbhd.find_regions` groups those within
        ``radius`` of each other (default three times the typical cell spacing) into
        regions of at least ``min_cells`` (default 10), and ``by`` (default the
        Landscape's clusters) is counted inside each. With an AnnData covering
        several of a Landscape's datasets (``cell_name_prefix``), each dataset's
        cells are grouped apart, since their positions share one frame.

        Returns:
            dict: The spec as read, the regions (a GeoDataFrame per dataset), the
            number of cells matched and in all, and each region's cells named as
            the Landscape names them; named and kept by :meth:`_run_lookups`.

        Raises:
            ValueError: For an invalid spec, a query that fails, or no AnnData with
                cell positions.
        """
        from celldega.nbhd import cell_spacing, find_regions
        from celldega.select import Selector, query_from_dict

        if not isinstance(spec, dict) or not spec.get("query"):
            raise ValueError("each lookup.regions needs a 'query' choosing the cells")
        unknown = sorted(set(spec) - self._REGION_KEYS)
        if unknown:
            raise ValueError(
                f"unknown lookup.regions setting(s) {unknown}; use query, min_cells, "
                "radius, by and n"
            )
        try:
            adata = self._selection_adata()
        except Exception as exc:
            raise ValueError(f"couldn't read the AnnData ({exc})") from None
        if adata is None:
            raise ValueError(
                "no AnnData to find regions in (pass Clerk(adata=...) or link a Landscape "
                "made with one)"
            )
        if "spatial" not in (getattr(adata, "obsm", None) or {}):
            raise ValueError("the AnnData has no cell positions (obsm['spatial'])")

        def _number(key, default, kind):
            value = spec.get(key)
            if value is None:
                return default
            try:
                if isinstance(value, bool):
                    raise ValueError
                number = kind(value)
                if not math.isfinite(number) or number <= 0 or number != float(value):
                    raise ValueError
            except (TypeError, ValueError):
                raise ValueError(f"lookup.regions.{key} must be a positive number") from None
            return number

        min_cells = _number("min_cells", 10, int)
        radius = _number("radius", None, float)
        listed = min(_number("n", self._MAX_REGIONS_LISTED, int), self._MAX_REGIONS_LISTED)
        by = spec.get("by")
        if by is not None and str(by) not in adata.obs:
            raise ValueError(f"lookup.regions.by: the AnnData has no obs column {by!r}")
        by = str(by) if by is not None else self._region_groupby(adata)
        try:
            query = query_from_dict(spec["query"])
            ids = pd.Index(Selector(adata).select(query=query, sampler="all").ids).astype(str)
        except (KeyError, TypeError, ValueError) as exc:
            message = exc.args[0] if isinstance(exc, KeyError) and exc.args else exc
            raise ValueError(f"the regions query failed: {message}") from None

        # Each dataset's cells, named as the Landscape names them.
        obs_names = pd.Index(adata.obs_names).astype(str)
        landscape = self._linked_widgets.get("landscape")
        datasets = [(None, "", np.arange(len(obs_names)), obs_names)]
        if landscape is not None and getattr(landscape, "cell_name_prefix", False):
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                names = _CellNames(
                    obs_names,
                    getattr(landscape, "base_urls", None) or (),
                    getattr(landscape, "dataset_name", "") or "",
                )
            rows = names.rows if names.rows is not None else np.arange(len(obs_names))
            browser = np.asarray(names.names, dtype=object)
            if names.dataset is None:
                datasets = [(None, "", rows, browser)]
            else:
                labels = _dataset_names(getattr(landscape, "base_urls", None) or ())
                datasets = [
                    (
                        int(index),
                        (labels[index][0] if index < len(labels) and labels[index] else "")
                        or f"dataset {index + 1}",
                        rows[names.dataset == index],
                        browser[names.dataset == index],
                    )
                    for index in np.unique(names.dataset)
                ]
        matched = obs_names.isin(ids)
        found = []
        for index, label, rows, browser in datasets:
            part = adata if index is None and len(rows) == len(obs_names) else adata[rows]
            chosen = obs_names[rows][matched[rows]]
            spacing = cell_spacing(part)
            frame = find_regions(
                part,
                list(chosen),
                radius=radius or 3 * spacing or 1.0,  # (a single cell: any radius)
                min_cells=min_cells,
                # Only the regions listed are named and kept (_name_regions); the
                # frame's attrs still count all of them.
                max_regions=listed,
                groupby=by,
            )
            to_browser = dict(zip(obs_names[rows], map(str, browser), strict=True))
            found.append(
                {
                    "dataset": index,
                    "label": label,
                    "spacing": spacing,
                    "regions": frame,
                    "cells": [[to_browser[c] for c in cells] for cells in frame["cells"]],
                }
            )
        return {
            "query": spec["query"],
            "min_cells": min_cells,
            "listed": listed,
            "by": by,
            "matched": int(matched.sum()),
            "total": len(obs_names),
            "found": found,
        }

    def _region_groupby(self, adata) -> str | None:
        """The ``obs`` column a region's composition counts by default: the
        Landscape's clusters, else ``leiden``, else the first categorical column."""
        landscape = self._linked_widgets.get("landscape")
        for name in (getattr(landscape, "cluster_attr", None), "leiden"):
            if name and name in adata.obs:
                return str(name)
        for name in adata.obs.columns:
            if isinstance(adata.obs[name].dtype, pd.CategoricalDtype):
                return str(name)
        return None

    def _name_regions(self, result: dict) -> str:
        """Number a region lookup's regions on from earlier lookups, keep them for
        Landscape requests (``{"region": "R1"}``), and describe them for Clerk."""
        from ..clerk.llm import format_regions

        listed = []
        for part in result["found"]:
            frame = part["regions"]
            for position in range(min(len(frame), result["listed"])):
                self._region_count += 1
                name = f"R{self._region_count}"
                row = frame.iloc[position]
                self._regions[name] = {
                    "cells": part["cells"][position],
                    "dataset": part["label"],
                    "dataset_index": part["dataset"],
                }
                listed.append(
                    {
                        "name": name,
                        "dataset": part["label"],
                        **{
                            key: row[key]
                            for key in (
                                "n_cells",
                                "n_inside",
                                "x",
                                "y",
                                "width",
                                "height",
                                "area",
                                "elongation",
                            )
                        },
                        "composition": row.get("composition") or {},
                    }
                )
        while len(self._regions) > self._MAX_REGIONS_KEPT:
            self._regions.pop(next(iter(self._regions)))
        frames = [part["regions"] for part in result["found"]]
        return format_regions(
            query=result["query"],
            regions=listed,
            matched=result["matched"],
            total=result["total"],
            radius=[frame.attrs.get("radius") for frame in frames],
            spacing=[part["spacing"] for part in result["found"]],
            min_cells=result["min_cells"],
            found=sum(int(frame.attrs.get("n_regions") or 0) for frame in frames),
            by=result["by"],
        )

    def _region(self, name) -> dict:
        """A region found earlier, by name."""
        name = str(name).strip()
        region = self._regions.get(name)
        if region is not None:
            return region
        if not self._regions:
            raise ValueError(f"no region {name!r}: look up regions first (lookup.regions)")
        known = list(self._regions)[-self._MAX_NAMES_IN_ERROR :]
        raise ValueError(f"no region {name!r}; the regions found are: {', '.join(known)}")

    def _check_region_dataset(self, name, seen: dict | None) -> None:
        """Refuse a region of a dataset the Landscape isn't showing.

        A Landscape of several datasets finds cells by name in the dataset it shows
        (the one in focus, of datasets side by side), and datasets may reuse cell
        names, so the request would frame or select other cells.

        Args:
            name: The region's name.
            seen: The views Clerk last saw; its Landscape state names the dataset
                shown. Nothing is checked without one.

        Raises:
            ValueError: When the region is in another dataset.
        """
        region = self._region(name)
        shown = ((seen or {}).get("landscape_state") or {}).get("dataset")
        index = region.get("dataset_index")
        if index is None or not isinstance(shown, dict) or shown.get("index") is None:
            return
        if int(shown["index"]) != int(index):
            raise ValueError(
                f"region {str(name).strip()} is in dataset {region['dataset']}, and the "
                f"Landscape shows dataset {shown.get('name')}; it can be shown once the "
                f"scientist brings {region['dataset']} into view (the Landscape's dataset "
                "menu, or zooming in on that dataset)"
            )

    def _region_zoom(self, name) -> dict:
        """``zoom_to`` for a region: its cells, or an even sample of them."""
        cells = self._region(name)["cells"]
        step = max(1, math.ceil(len(cells) / self._MAX_REGION_ZOOM_CELLS))
        return {"cells": list(cells[::step])}

    def _resolve_regions(
        self, settings: dict, seen: dict | None = None
    ) -> tuple[dict, dict[str, str]]:
        """Landscape settings with each ``{"region": name}`` (``zoom_to``,
        ``selected_cells``) replaced by the region's cells.

        Args:
            settings: The Landscape settings Clerk asked for.
            seen: The views Clerk last saw: a region of a dataset the Landscape
                isn't showing is refused (see :meth:`_check_region_dataset`).

        Returns:
            tuple: ``(settings, named)``; ``named`` maps each setting to its region.

        Raises:
            ValueError: For a region that isn't known, is in another dataset, or
                has more cells than a selection holds.
        """
        out, named = dict(settings), {}
        for key in ("zoom_to", "selected_cells"):
            value = out.get(key)
            if not isinstance(value, dict) or "region" not in value:
                continue
            if len(value) != 1:
                raise ValueError(f'{key} takes {{"region": "<name>"}} alone')
            name = str(value["region"]).strip()
            self._check_region_dataset(name, seen)
            if key == "zoom_to":
                out[key] = self._region_zoom(name)
            else:
                cells = self._region(name)["cells"]
                if len(cells) > self._MAX_REGION_SELECTION:
                    raise ValueError(
                        f"region {name} has {len(cells)} cells, more than a selection "
                        f"holds ({self._MAX_REGION_SELECTION}); zoom to it instead"
                    )
                out[key] = list(cells)
            named[key] = name
        return out, named

    def _name_region_changes(self, widget: str, changes: list[str]) -> list[str]:
        """A Landscape's changes as the conversation reads them, naming the regions
        the request named rather than counting their cells."""
        named = self._region_changes if widget == "landscape" else {}
        if not named:
            return list(changes)
        out = []
        for change in changes:
            if "zoom_to" in named and re.fullmatch(r"zoomed to \d+ cells", change):
                change = f"zoomed to region {named['zoom_to']}"
            elif "selected_cells" in named and change == "updated selected cells":
                change = f"selected the cells of region {named['selected_cells']}"
            out.append(change)
        return out

    def _resolve_view_regions(self, views: dict | None) -> tuple[dict | None, list[str]]:
        """Cited views with each ``zoom_to`` region replaced by its cells, so the
        link works once the region is forgotten; unknown regions are dropped and
        reported."""
        if not views:
            return views, []
        problems, resolved = [], {}
        for view_id, view in views.items():
            settings = (view or {}).get("landscape")
            target = settings.get("zoom_to") if isinstance(settings, dict) else None
            if not isinstance(target, dict) or "region" not in target:
                resolved[view_id] = view
                continue
            settings = dict(settings)
            try:
                settings["zoom_to"] = self._region_zoom(target["region"])
            except ValueError as exc:
                settings.pop("zoom_to")
                problems.append(f"view {view_id}: {exc}")
            view = {**view, "landscape": settings}
            if not settings:
                view.pop("landscape")
            if view:
                resolved[view_id] = view
        return resolved or None, problems

    def _yearbook_change(self, spec) -> tuple:
        """Validate a ``yearbook`` action; return ``(apply, description)``.

        ``{"cluster": "4", "gene": "GENE1", "max_cells": 60}`` sets the Yearbook's
        query, which it evaluates in the browser (a cluster's cells, ranked by a gene's
        expression). ``{"select": {"query": {...}, "sampler": {...}}}`` selects cells
        from the AnnData with :mod:`celldega.select` (the query and sampler in their
        ``to_dict`` form, rebuilt by ``query_from_dict`` / ``sampler_from_dict``, so
        nothing Clerk writes is run as code) and shows those cells, in order.
        """
        yearbook = self._linked_widgets.get("yearbook")
        if yearbook is None or not hasattr(yearbook, "front_end_query"):
            raise ValueError("no Yearbook is linked")
        if not isinstance(spec, dict):
            raise ValueError("'yearbook' must be an object")
        unknown = sorted(set(spec) - self._YEARBOOK_KEYS)
        if unknown:
            raise ValueError(f"unknown Yearbook setting(s): {unknown}")
        try:
            limit = int(spec.get("max_cells") or 0)
        except (TypeError, ValueError):
            raise ValueError("yearbook.max_cells must be a number") from None
        limit = max(1, min(limit, self._MAX_YEARBOOK_CELLS)) if limit else 0

        if spec.get("select") is not None:
            if spec.get("cluster") is not None or spec.get("gene"):
                raise ValueError("use 'select' or 'cluster'/'gene' for the Yearbook, not both")
            return self._yearbook_selection(yearbook, spec["select"], limit)

        cluster, gene = spec.get("cluster"), spec.get("gene")
        if cluster in (None, "") and not gene:
            raise ValueError("the Yearbook needs a 'cluster', a 'gene' or a 'select'")
        query: dict = {}
        if cluster not in (None, ""):
            query["cluster"] = {
                "attr": self._yearbook_cluster_attr(yearbook),
                "value": str(cluster),
            }
        if gene:
            query["gene"] = str(gene)
        query["max_cells"] = limit or 60
        described = ", ".join(
            part
            for part in (
                f"cluster {cluster}" if "cluster" in query else "",
                f"ranked by {gene}" if gene else "",
            )
            if part
        )

        def apply():
            yearbook.front_end_query = query

        return apply, f"{described} (up to {query['max_cells']} cells)"

    def _yearbook_cluster_attr(self, yearbook) -> str:
        """The cluster column of the Yearbook's own query (remembered while a selection
        has cleared it), else its ``cluster_attr``."""
        current = (yearbook.front_end_query or {}).get("cluster")
        attr = current.get("attr") if isinstance(current, dict) else ""
        if attr:
            self._yearbook_attr = str(attr)
        return getattr(self, "_yearbook_attr", "") or (
            getattr(yearbook, "cluster_attr", "") or "leiden"
        )

    def _yearbook_selection(self, yearbook, select, limit: int) -> tuple:
        from celldega.select import Selector, query_from_dict, sampler_from_dict

        try:
            adata = self._selection_adata()
        except Exception as exc:
            raise ValueError(f"couldn't read the AnnData ({exc})") from None
        if adata is None:
            raise ValueError(
                "no AnnData to select cells from (pass Clerk(adata=...)); use "
                "'cluster'/'gene' instead"
            )
        if not isinstance(select, dict):
            raise ValueError("yearbook.select must be like {'query': {...}, 'sampler': {...}}")
        limit = limit or 60
        sampler_spec = select.get("sampler")
        if sampler_spec in (None, "all"):
            sampler_spec = {"type": "random", "n": limit, "seed": 0}
        try:
            query = query_from_dict(select["query"]) if select.get("query") else None
            sampler = sampler_from_dict(sampler_spec)
            selection = Selector(adata).select(query=query, sampler=sampler)
        except (KeyError, TypeError, ValueError) as exc:
            message = exc.args[0] if isinstance(exc, KeyError) and exc.args else exc
            raise ValueError(f"the cell selection failed: {message}") from None
        payload = _selection_to_payload(selection)
        payload["ids"] = payload["ids"][:limit]
        if not payload["ids"]:
            raise ValueError("the cell selection matched no cells")
        ids = payload["ids"]

        self._yearbook_cluster_attr(yearbook)  # remember it before the query is cleared

        def apply():
            with yearbook.hold_sync():
                # Clears the browser query (and its inputs), so the cells stay these.
                yearbook.front_end_query = {}
                yearbook.selection = payload
                yearbook.current_page = 0
                yearbook.cells = ids

        matched = payload.get("candidate_count")
        return apply, (
            f"{len(ids)} cells selected from the AnnData"
            + (f" (of {matched} matching)" if matched is not None else "")
        )

    #: Folder for everything Clerk writes: exported reports (named after their title) and
    #: its screenshots (``screenshots``), so one ignore rule covers them.
    output_dir = "clerk_files"
    #: Folder for screenshots Clerk takes (default: ``<output_dir>/screenshots``).
    screenshot_dir = None

    def _save_snapshot(self, views: dict, spec: dict, question: str) -> None:
        """Save the views just captured as a screenshot Clerk took (``snapshot`` action)."""
        from .screenshots import _in_view, widget_source, write_screenshot
        from .snapshots import restore_spec

        shots = []
        landscape = self._linked_widgets.get("landscape")
        if landscape is not None and views.get("image_fresh") and self.image_b64:
            shots.append(
                {
                    "image": self.image_b64,
                    "source": widget_source(landscape),
                    "state": _landscape_reproduction(views.get("landscape_state")),
                    "observed_state": deepcopy(views.get("landscape_state")),
                    "snapshot": restore_spec(views.get("snapshots", {}).get("landscape", {})),
                    "view_state": dict(self.image_view_state or {}),
                    "in_view": _in_view(views.get("landscape_state")),
                }
            )
        cgm = self._linked_widgets.get("clustergram")
        if cgm is not None and views.get("clustergram_image"):
            shots.append(
                {
                    "image": views["clustergram_image"],
                    "source": widget_source(cgm),
                    "state": _clustergram_reproduction(views.get("clustergram_state")),
                    "observed_state": deepcopy(views.get("clustergram_state")),
                    "snapshot": restore_spec(views.get("snapshots", {}).get("clustergram", {})),
                }
            )
        yearbook = self._linked_widgets.get("yearbook")
        if yearbook is not None and views.get("yearbook_image"):
            shots.append(
                {
                    "image": views["yearbook_image"],
                    "source": widget_source(yearbook),
                    "observed_state": deepcopy(views.get("yearbook_state")),
                    "snapshot": restore_spec(views.get("snapshots", {}).get("yearbook", {})),
                }
            )
        if not shots:
            self._append(
                {"role": "error", "content": "Couldn't take a screenshot: no view sent an image."}
            )
            return
        try:
            target = write_screenshot(
                self._screenshot_folder(),
                shots,
                description=str(spec.get("description") or ""),
                title=str(spec.get("title") or ""),
                author="Clerk",
                metadata={"question": question},
            )
        except Exception as exc:
            self._append({"role": "error", "content": f"Couldn't save the screenshot: {exc}"})
            return
        self.screenshots.append(str(target))
        self._append({"role": "action", "content": f"Saved a screenshot: {target}"})
        self._log_step("screenshot", str(target), description=str(spec.get("description") or ""))

    def _wait_for_landscape_apply(self) -> list[str]:
        """Wait for view changes to finish before claiming success or capturing evidence.

        Every widget is heard out before a failure is raised, so the failure is
        reported with what the others did change.

        Returns:
            list[str]: The view changes made, in each browser's own words where it
            reported them (it may say that a setting isn't available here, or
            leave out one that was already so), else as submitted.

        Raises:
            _ActionRefusedError: A browser reported an error, or didn't answer in time.
                ``applied`` lists the changes the other widgets made.
        """
        submitted = dict(getattr(self, "_submitted", None) or {})
        self._submitted = {}
        waiting = []
        for name in ("clustergram", "landscape"):
            pending = getattr(self, f"_pending_{name}_apply", None)
            widget = self._linked_widgets.get(name)
            setattr(self, f"_pending_{name}_apply", None)
            if pending is not None and widget is not None:
                waiting.append((name, widget, pending))
        answered = (
            self._request_and_wait(
                [
                    (widget, "apply_capture_id", lambda rid=pending: rid)
                    for _, widget, pending in waiting
                ]
            )
            if waiting
            else []
        )
        problems = []
        for (name, widget, pending), heard in zip(waiting, answered, strict=True):
            if not heard:
                problems.append(
                    f"{name.title()} did not confirm the view change before the timeout"
                )
                submitted.pop(name, None)
                continue
            reply = widget._apply_replies[pending]
            if reply["event"] == "apply_error":
                problems.append(
                    f"{name.title()} view change failed: {reply.get('error') or 'apply_state failed'}"
                )
                submitted.pop(name, None)
                continue
            done = reply.get("done")
            if isinstance(done, list) and done:
                done = [str(change) for change in done]
                # Python switches a Clustergram's matrix itself, so its browser
                # may already show it and not list the switch.
                switched = [
                    change
                    for change in submitted.get(name) or []
                    if change.startswith("matrix -> ") and change not in done
                ]
                submitted[name] = self._name_region_changes(name, [*switched, *done])
        changes = self._describe_changes(submitted)
        if problems:
            raise _ActionRefusedError("; ".join(problems), applied=changes)
        return changes

    @staticmethod
    def _describe_reads(reads: dict) -> list[str]:
        """Short descriptions of the lookups, for the conversation."""
        out = []
        genes = reads.get("genes") or []
        if genes:
            shown = ", ".join(genes) if len(genes) <= 8 else f"{len(genes)} genes"
            out.append(f"Looked up {shown} in the Clustergram (view unchanged)")
        markers = reads.get("markers")
        if markers:
            which = (
                "clusters " + ", ".join(markers["clusters"])
                if markers.get("clusters")
                else "all clusters"
            )
            out.append(f"Read the top {markers['n']} ranked markers of {which}")
        for spec in reads.get("enrichr") or []:
            source = (
                f"cluster {spec['cluster']}'s top {spec['n']} markers"
                if spec["cluster"]
                else f"{len(spec['genes'])} genes"
            )
            libraries = ", ".join(spec["libraries"] or ["default libraries"])
            out.append(f"Ran Enrichr ({libraries}) on {source}")
        out.extend(f"Searched PubMed: {query!r}" for query in reads.get("pubmed") or [])
        for result in reads.get("regions") or []:
            count = sum(
                int(part["regions"].attrs.get("n_regions") or 0) for part in result["found"]
            )
            out.append(f"Looked for regions of {result['matched']} matching cells: found {count}")
        if reads.get("snapshot") is not None:
            out.append("Took a screenshot")
        return out

    def _run_lookups(self, reads: dict, clustergram_state: dict | None) -> list[str]:
        """Run the Enrichr / PubMed lookups (worker thread); returns text for the prompt.

        Results are cached (in memory, and on disk in :attr:`lookup_cache`), so a
        repeated lookup doesn't ask Enrichr or PubMed again, and an Enrichr result
        already shown in the conversation isn't drawn again.
        """
        from ..clerk import lookups

        lookups.cache_dir = Path(self.output_dir) / self.lookup_cache if self.lookup_cache else None
        shown = {
            (tuple(m.get("genes") or []), tuple(sorted(m.get("libraries") or {})))
            for m in self.messages
            if m.get("role") == "enrichment"
        }
        results = []
        by_cluster = {
            str(entry.get("cluster")): [g["name"] for g in entry.get("genes") or []]
            for entry in (clustergram_state or {}).get("cluster_markers") or []
        }
        for spec in reads.get("enrichr") or []:
            if spec["cluster"]:
                genes = by_cluster.get(spec["cluster"], [])[: spec["n"]]
                label = f"cluster {spec['cluster']}'s top {len(genes)} markers"
                # Ranked markers (rank_genes_groups) are the cluster's upregulated genes.
                title = f"Cluster {spec['cluster']} upregulated"
            else:
                genes, label = spec["genes"], f"{len(spec['genes'])} genes"
                title = label[:1].upper() + label[1:]
            if not genes:
                results.append(f"Enrichr for {label}: no genes to test.")
                continue
            try:
                found = lookups.enrichr(
                    genes,
                    spec["libraries"] or lookups.DEFAULT_LIBRARIES,
                    top=self.ENRICHMENT_TERMS,
                )
                url = lookups.enrichr_link(genes)
                # Clerk reads the top few terms; the panel's chart scrolls through more.
                brief = {lib: terms[: self.ENRICHMENT_PROMPT_TERMS] for lib, terms in found.items()}
                results.append(lookups.format_enrichr(label, brief, url=url))
            except Exception as exc:  # network or service problems become a note
                results.append(f"Enrichr for {label} failed: {exc}")
                continue
            drawn = (
                tuple(str(g) for g in dict.fromkeys(genes)),
                tuple(sorted(lib for lib, terms in found.items() if terms)),
            )
            if drawn not in shown:
                self._append_enrichment(label, genes, found, url=url, title=title)
                shown.add(drawn)
        for query in reads.get("pubmed") or []:
            try:
                results.append(lookups.format_pubmed(query, lookups.pubmed(query)))
            except Exception as exc:
                results.append(f"PubMed search {query!r} failed: {exc}")
        results.extend(self._name_regions(result) for result in reads.get("regions") or [])
        return results

    def _use_views(self, call: dict, views: dict) -> None:
        call["clustergram_state"] = views["clustergram_state"]
        call["matrix_states"] = dict(views.get("matrix_states") or {}) or None
        call["matrices"] = views.get("matrices")
        call["enrich_state"] = views["enrich_state"]
        call["yearbook_state"] = views.get("yearbook_state")
        call["landscape_state"] = views.get("landscape_state")
        # Kept from the last reply while the Landscape is hidden or doesn't answer.
        call["landscape_available"] = views.get("landscape_available") or call.get(
            "landscape_available"
        )
        call["neighborhoods"] = views.get("neighborhoods")
        call["notes"] = list(views["notes"])
        # An earlier screenshot of a Landscape now hidden would mislead.
        hidden = "landscape" in (views.get("hidden") or ())
        call["image_b64"] = None if hidden else (self.image_b64 or None)
        # The Yearbook's portraits, when it is shown (a hidden Yearbook isn't captured).
        call["yearbook_image_b64"] = views.get("yearbook_image") or None

    def _answer(self, question, call):
        """Answer one question (worker thread), following any actions Clerk asks for."""
        from .. import clerk

        try:
            views = self._refresh_views(question)
            self._use_views(call, views)
            # What the panel told the scientist after Clerk's last reply (a request
            # it couldn't carry out, say), which Clerk has not heard.
            call["notes"] += self._take_untold()
            # Where a notebook Clerk drafts should load its data from.
            sources = self._analysis_sources()
            if sources:
                call["notes"].append("Data for analysis notebooks: " + "; ".join(sources))
            cgm = self._linked_widgets.get("clustergram")
            # Lookups (Enrichr, PubMed) work without widgets; Clustergram / Landscape
            # lookups and changes only when those are linked.
            landscape = self._linked_widgets.get("landscape")
            yearbook = self._linked_widgets.get("yearbook")
            has_yearbook = yearbook is not None and hasattr(yearbook, "front_end_query")
            has_landscape = landscape is not None and hasattr(landscape, "apply_state")
            # The AnnData's cells can be chosen for the Yearbook, and found in the
            # tissue for the Landscape (regions) when it has their positions.
            regions = has_landscape and self._can_find_regions()
            call["actions_help"] = clerk.actions_help(
                clustergram=cgm is not None and hasattr(cgm, "apply_state"),
                landscape=has_landscape,
                yearbook=has_yearbook,
                anndata=self._describe_selectable() if has_yearbook or regions else "",
                regions=regions,
                matrices=getattr(cgm, "matrix_names", None) or (),
                available=self._available_names(call),
            )
            # Continuing the conversation's session, Clerk is sent only what changed.
            conversation = self._take_conversation(call)
            unchanged = (
                _unchanged_views(conversation["sent"], call) if conversation is not None else []
            )
            summary = [
                f"{line} (unchanged)"
                if _summary_view(line) in {_summary_view(name) for name in unchanged}
                else line
                for line in views["summary"]
            ]
            if call.get("gene_list"):
                summary.append(f"{len(call['gene_list'])} selected genes")
            if call.get("enrichr_terms"):
                summary.append(f"{len(call['enrichr_terms'])} Enrichr terms")
            if call.get("info"):
                summary.append("context")
            self._record_evidence(
                summary,
                views["image_fresh"],
                views.get("snapshots"),
                views.get("clustergram_thumb", ""),
                views.get("yearbook_thumb", ""),
                unchanged=unchanged,
            )
            if call.get("enrichr_terms"):
                # The panel's own Enrichr results for the selected genes, shown once
                # per gene list rather than with every question about it.
                url = _enrichr_page(call.get("enrichr_short_id"))
                if url:
                    call["notes"].append(f"Enrichr page for the selected genes' results: {url}")
                n = len(call.get("gene_list") or [])
                self._append_enrichment(
                    f"{n} selected genes",
                    call.get("gene_list") or [],
                    {call.get("enrichr_library") or "CellMarker_2024": call["enrichr_terms"]},
                    once=True,
                    url=url,
                    title=f"{n} selected gene{'s' if n != 1 else ''}",
                )
                # The chart scrolls through them all; Clerk reads the top few.
                call["enrichr_terms"] = call["enrichr_terms"][: self.ENRICHMENT_PROMPT_TERMS]
            question_index = len(self.messages) - 1
            self._start_record(question, call, question_index, summary)
            for item in call.get("attachments") or []:
                self._log_step(
                    "attachment",
                    item.get("title") or Path(item.get("path") or "snapshot").stem,
                    path=item.get("path") or "",
                    description=item.get("note") or "",
                    widget=item.get("widget") or "",
                )
            self._log_capture(views, "When asked")
            # Follow-up rounds resume the question's CLI session and send only what is
            # new, so the evidence already sent is read from the API's cache; so do
            # later questions while the conversation continues in it.
            answer = None
            if conversation is not None:
                answer = self._ask_next(question, call, conversation, question_index)
            if answer is None:
                call["session"] = clerk.Session()
                call["session_questions"] = 1
                answer = _ask(question, call)
            self._work(question, call, question_index, answer=answer)
        except Exception as exc:  # surface every failure in the panel, not the log
            call["failed"] = True
            self._report_failure(exc)
        finally:
            self._finish_question(call)
            self.pending = False

    def _resume(self, paused: dict) -> None:
        """Continue a paused question (worker thread) with a fresh round budget."""
        try:
            self._work(
                paused["question"],
                paused["call"],
                paused["question_index"],
                pending_actions=paused["actions"],
            )
        except Exception as exc:
            paused["call"]["failed"] = True
            self._report_failure(exc)
        finally:
            self._finish_question(paused["call"])
            self.pending = False

    _VIEW_WIDGETS = ("landscape", "clustergram", "yearbook")

    def _append_view(self, views: dict, widgets: list[str], label: str) -> None:
        """Show the views Clerk just changed in the conversation, as Snapshots: their
        previews, each with a link back to it (``role: "view"``)."""
        from .snapshots import restore_spec

        thumbs = {
            "landscape": self.image_thumb_b64 if views.get("image_fresh") else "",
            "clustergram": views.get("clustergram_thumb", ""),
            "yearbook": views.get("yearbook_thumb", ""),
        }
        keys = {
            "landscape": "image",
            "clustergram": "clustergram_image",
            "yearbook": "yearbook_image",
        }
        message: dict = {"role": "view", "content": label}
        snapshots = {}
        for widget in widgets:
            if thumbs.get(widget):
                message[keys[widget]] = thumbs[widget]
                snapshot = (views.get("snapshots") or {}).get(widget)
                if snapshot:
                    snapshots[widget] = restore_spec(snapshot)
        if len(message) == 2:
            return  # no preview came back
        message["snapshots"] = snapshots
        self._append(message)

    #: Keep one Claude session across questions. A new question then sends only the
    #: views whose state changed since Clerk last saw them (the others are named as
    #: unchanged); everything earlier stays in the session, read from the API's cache
    #: at about a tenth of the price. ``False``: each question starts a new session
    #: with all the evidence and a text summary of the conversation so far.
    continue_conversation = True
    #: Start a new session (sending all the evidence again) after this many questions
    #: in one, since each question adds to what every later call re-reads.
    max_session_questions = 10

    def _available_names(self, call: dict) -> dict:
        """The names Clerk's requests may use, for its guide (see ``actions_help``):
        what the Landscape's browser offers, with its clusters from Python where
        Python has them all, and the Clustergram's columns."""
        landscape = self._linked_widgets.get("landscape")
        listed = dict(call.get("landscape_available") or {})
        attribute = str((listed.get("clusters") or {}).get("attribute") or "")
        names = self._landscape_categories(landscape, attribute, None)
        if names:
            from ..clerk.llm import _natural_key

            names = sorted(names, key=_natural_key)
            listed["clusters"] = {"attribute": attribute, "names": names, "total": len(names)}
        cgm = self._linked_widgets.get("clustergram")
        return {
            "landscape": listed,
            "clustergram": {"columns": self._clustergram_names(cgm, "col")},
        }

    def _take_conversation(self, call: dict) -> dict | None:
        """The conversation's session, if this question can continue it (else closed)."""
        conversation, self._conversation = self._conversation, None
        if conversation is None:
            return None
        sent = conversation["sent"]
        if (
            self.continue_conversation
            and conversation["session"].started
            and conversation["questions"] < max(1, int(self.max_session_questions or 1))
            # Context and briefings are part of a session's first message.
            and call.get("info") == sent.get("info")
            and call.get("briefing") == sent.get("briefing")
        ):
            return conversation
        conversation["session"].close()
        return None

    def _end_conversation(self) -> None:
        """Close the conversation's session: the next question starts a new one."""
        conversation, self._conversation = self._conversation, None
        if conversation is not None:
            conversation["session"].close()

    def _ask_next(self, question, call, conversation, question_index) -> str | None:
        """Ask in the conversation's session, sending only what changed since Clerk
        last saw it. ``None`` if the session can't be resumed (start a new one)."""
        from .. import clerk
        from ..clerk.llm import _format_history

        sent = conversation["sent"]
        session = conversation["session"]
        call["session"] = session
        call["usage_from"] = len(session.usage)
        call["session_questions"] = conversation["questions"] + 1
        # What happened in the panel between questions (labels applied, analyses run).
        between = [
            m
            for m in self.messages[conversation["messages"] : question_index]
            if m.get("role") in ("action", "enrichment", "assistant")
        ]
        evidence = _views_since(sent, call)
        try:
            return clerk.next_question(
                session,
                question,
                attachments=call.get("attachments"),
                since=_format_history(between, max_questions=50, max_chars=6000),
                unchanged=_unchanged_views(sent, call),
                model=call.get("model") or "",
                effort=call.get("effort") or "",
                timeout=call.get("timeout") or clerk.DEFAULT_TIMEOUT,
                **evidence,
            )
        except clerk.ClerkBackendError as exc:
            if str(exc) == clerk.LOGIN_HELP:
                raise
            session.close()
            call.pop("session", None)
            call.pop("usage_from", None)
            self._log_step("note", f"Session could not be resumed ({exc}); resent all evidence.")
            return None

    def _finish_question(self, call: dict) -> None:
        """Record the question's token use; keep its CLI session for the next question
        (see :attr:`continue_conversation`), or close it. Not while paused."""
        if self._paused is not None and self._paused["call"] is call:
            return  # Continue will resume the same session
        session = call.pop("session", None)
        if session is None:
            return
        if self.record and session.usage:
            self.record[-1]["usage"] = session.totals(since=call.get("usage_from", 0))
        if self.continue_conversation and session.started and not call.get("failed"):
            self._conversation = {
                "session": session,
                "sent": {key: deepcopy(call.get(key)) for key in _SENT_KEYS},
                "questions": call.get("session_questions", 1),
                "messages": len(self.messages),
            }
        else:
            session.close()

    def close(self):  # pragma: no cover - front-end cleanup depends on JS
        """Close the conversation's Claude session, then the widget."""
        self._end_conversation()
        super().close()

    def _report_failure(self, exc: Exception) -> None:
        from .. import clerk

        message = (
            str(exc) if isinstance(exc, clerk.ClerkBackendError) else f"Unexpected error: {exc}"
        )
        self.error = message
        self.messages = [*self.messages, {"role": "error", "content": message}]

    def _continue(
        self,
        question,
        call,
        changed: dict,
        found: list[str],
        notes: list[str],
        correction: str = "",
    ):
        """The next round: resume the question's session with only what's new.

        ``correction`` reports a request that was not carried out (see
        :meth:`_correct`). Falls back to a fresh call with all the evidence if the
        session can't be resumed.
        """
        from .. import clerk

        session = call.get("session")
        if session is not None and session.started:
            try:
                return clerk.follow_up(
                    session,
                    notes=notes,
                    lookups=found,
                    correction=correction,
                    model=call.get("model") or "",
                    effort=call.get("effort") or "",
                    timeout=call.get("timeout") or clerk.DEFAULT_TIMEOUT,
                    **changed,
                )
            except clerk.ClerkBackendError as exc:
                if str(exc) == clerk.LOGIN_HELP:
                    raise
                session.close()
                call["session"] = clerk.Session()
                self._log_step(
                    "note", f"Session could not be resumed ({exc}); resent all evidence."
                )
        return _ask(question, call)

    def _work(self, question, call, question_index, answer=None, pending_actions=None):
        """Notebook adapter for the transport-independent Clerk workflow."""
        from ..clerk.engine import run_turn

        workflow = run_turn(
            answer, max_rounds=self.max_action_rounds, pending_actions=pending_actions
        )
        response = None
        reread = False
        while True:
            try:
                event = workflow.send(response)
            except StopIteration:
                return
            response = None
            kind = event["kind"]
            if kind == "answer":
                from ..clerk.llm import resolve_dendrogram_groups

                text = event["text"]
                views, problems = resolve_dendrogram_groups(
                    event["views"], call.get("clustergram_state"), call.get("matrix_states")
                )
                views, more = self._resolve_view_regions(views)
                problems += more
                if problems:
                    self._append(
                        {
                            "role": "error",
                            "content": "Some cited views were changed: " + "; ".join(problems),
                        }
                    )
                links = self._links_for(text)
                text = self._unbracket_names(text, links.get("genes", ()))
                message = {"role": "assistant", "content": text, **links}
                if views:
                    message["views"] = views
                self._append(message)
                self._log_step("answer", text, views=views)
            elif kind == "findings":
                self._record_findings(event["findings"], question)
            elif kind == "notebook":
                self._draft_notebook(event["notebook"], question)
            elif kind == "error":
                self._append({"role": "error", "content": event["text"]})
                # Clerk hasn't been told: its next message carries it.
                self._untold.append(event["text"])
                if not self.pending:
                    self._log_step("error", event["text"])
            elif kind == "pause":
                self._paused = {
                    "question": question,
                    "call": call,
                    "question_index": question_index,
                    "actions": event["actions"],
                }
                self._append(
                    {
                        "role": "pause",
                        "content": f"Clerk has made {event['rounds']} "
                        "lookups or view changes for this question and paused. Continue?",
                    }
                )
            elif kind == "apply":
                # A request refused when checked changed nothing; one a browser
                # refused may have changed part of a view, so the views are re-read
                # before Clerk is told (see _correct).
                reread = False
                try:
                    _submitted, reads = self._apply_actions(event["actions"], seen=call)
                    reread = True
                    changes = self._wait_for_landscape_apply()
                    response = {"changes": changes, "reads": reads}
                except ValueError as exc:
                    applied = list(getattr(exc, "applied", None) or [])
                    if applied:
                        # Part of the request went through: the conversation says so.
                        label = "Changed " + "; ".join(applied)
                        self._append({"role": "action", "content": label, **self._links_for(label)})
                        self._log_step("action", label, actions=event["actions"])
                        call.setdefault("done", []).append(label[0].lower() + label[1:])
                    response = {"error": str(exc), "applied": applied}
            elif kind == "correct":
                response = self._correct(question, call, question_index, event, reread)
            elif kind == "observe":
                changes, reads = event["changes"], event["reads"]
                did = (["Changed " + "; ".join(changes)] if changes else []) + self._describe_reads(
                    reads
                )
                involved = list(reads.get("genes") or [])
                for spec in reads.get("enrichr") or []:
                    involved += [g for g in spec["genes"] if g not in involved]
                label = ". ".join(did)
                self._append(
                    {"role": "action", "content": label, **self._links_for(label, involved)}
                )
                self._log_step("action", label, actions=event["actions"])
                options = (
                    {"extra_rows": reads["genes"], "markers": self._markers_needed(reads)}
                    if event["continue"]
                    else {}
                )
                views = self._refresh_views(question, **options)
                self._log_capture(views, label)
                shown = [w for w in self._VIEW_WIDGETS if (event["actions"] or {}).get(w)]
                if changes and shown:
                    self._append_view(views, shown, "; ".join(changes))
                if reads.get("snapshot") is not None:
                    self._save_snapshot(views, reads["snapshot"], question)
                if event["continue"]:
                    found = self._run_lookups(reads, views["clustergram_state"])
                    if found:
                        self._log_step("lookups", "\n\n".join(found))
                    response = {"views": views, "found": found, "did": did}
            elif kind == "follow_up":
                views, found, did = (event["evidence"][key] for key in ("views", "found", "did"))
                changed = _changed_views(call, views, self.image_b64)
                self._use_views(call, views)
                call["lookups"] = _keep_recent([*(call.get("lookups") or []), *found])
                call.setdefault("done", []).extend(d[0].lower() + d[1:] for d in did)
                note = self._done_note(call)
                call["notes"].append(note)
                untold = self._take_untold()
                call["notes"] += untold
                call["history"] = [
                    dict(m) for i, m in enumerate(self.messages) if i != question_index
                ]
                response = self._continue(
                    question, call, changed, found, [*views["notes"], note, *untold]
                )

    @staticmethod
    def _done_note(call: dict) -> str:
        """What Clerk has done for the question so far, as a note for its next round."""
        return (
            "For this question you have so far: " + "; ".join(call["done"]) + ". The "
            "evidence and lookup results reflect this. Continue answering the "
            "scientist's question without repeating what you already said or "
            "requesting any of these again."
        )

    def _take_untold(self) -> list[str]:
        """Problems the panel showed the scientist that Clerk hasn't been told of
        (a malformed block, a request it repeated), as one note for its next
        message; then they count as told."""
        untold, self._untold = self._untold, []
        if not untold:
            return []
        return [
            "The panel reported to the scientist, about your earlier reply: " + " | ".join(untold)
        ]

    def _correct(self, question, call, question_index, event, reread: bool) -> str | None:
        """Tell Clerk that a request was not carried out, and return its next reply.

        Clerk is told what went wrong and what did change, so it can send a
        corrected request or say what couldn't be done, rather than the turn
        ending with a view it believes it changed. When a browser refused the
        request (``reread``), the views are read again and those that differ from
        what Clerk last saw are sent too: a refused change may be partly made.

        Args:
            question: The scientist's question.
            call: The question's call settings and the evidence Clerk has seen.
            question_index: The question's place in :attr:`messages`.
            event: The engine's ``correct`` request: ``actions``, ``error`` and
                ``applied`` (changes other widgets made for the same request).
            reread: Whether the request reached a browser.

        Returns:
            str | None: Clerk's reply.
        """
        applied = list(event.get("applied") or [])
        error = str(event["error"])
        # The engine has shown this one, and the correction tells Clerk.
        self._untold = [text for text in self._untold if text != f"Couldn't do that: {error}"]
        correction = f"Not carried out: {error.rstrip('.')}."
        if applied:
            correction += " Carried out from the same request: " + "; ".join(applied) + "."
        changed: dict = {}
        notes: list[str] = []
        if reread:
            views = self._refresh_views(question)
            self._log_capture(views, "After a request that was not carried out")
            changed = _changed_views(call, views, self.image_b64)
            self._use_views(call, views)  # the notes start again from the views'
            notes = list(views["notes"])
            correction += (
                " A view named in the error may be partly changed: the views are as "
                "described in this message, or as you last saw them."
            )
            if call.get("done"):
                call["notes"].append(self._done_note(call))
                notes.append(call["notes"][-1])
        elif not applied:
            correction += " Nothing was changed."
        if (event.get("actions") or {}).get("lookup"):
            # A request is carried out whole or refused whole: its lookups' results
            # were never sent, and Clerk must not take them as run.
            correction += (
                " The lookups in the same request were not run either: ask for them "
                "again, in a request of their own when a change depends on what they find."
            )
        untold = self._take_untold()
        notes += untold
        # For a call that starts over with all the evidence (see _continue).
        call["notes"] = [*(call.get("notes") or []), *untold, correction]
        call["history"] = [dict(m) for i, m in enumerate(self.messages) if i != question_index]
        self._log_step("correction", correction, actions=event.get("actions"))
        return self._continue(question, call, changed, [], notes, correction=correction)

    def export(
        self,
        folder: str | Path | None = None,
        *,
        title: str = "",
        adata=None,
        groupby: str | None = None,
        key: str = "clerk_cell_type",
        write_h5ad: bool = False,
        names: dict | None = None,
        html: bool = True,
    ) -> dict[str, Path]:
        """Save a record of this conversation that you can take with you.

        Writes into ``folder`` (default ``<output_dir>/<title>``, e.g.
        ``clerk_files/kidney-exploration``, or ``clerk_files/report`` untitled; a name
        already taken gets ``-2``, ``-3``..., and the panel says so; the date is in
        ``record.json``):

        - ``report.html``: the whole conversation as one page. Each screenshot sits
          under the code that recreates that view (``landscape.apply_state(...)``,
          ``cgm.apply_state(...)``); Clerk's work and evidence are collapsed.
        - ``report.ipynb``: the same as a notebook, to re-run the code.
        - ``record.json``: everything, machine-readable.
        - ``screenshots/``: each capture as a Celldega screenshot (a PNG carrying the
          record to reopen its view with ``dega.viz.from_png``).
        - ``findings.csv``: the cell types Clerk proposed.
        - ``cluster_labels.csv``: the cell types per cluster (:meth:`cell_types`): the
          Clustergram's labels, yours and Clerk's, and Clerk's latest proposals.

        With ``adata`` and ``groupby``, the latest cell types are also written into
        ``adata.obs[key]`` (see :meth:`write_cell_types`; a column Clerk wrote before
        is replaced) and saved as ``cell_types.csv``, plus ``adata.h5ad`` with
        ``write_h5ad=True``.

        Args:
            title: Optional report name, shown as its heading and used in the
                default folder name.
            names: Variable names for the reproduction code, default
                ``{"landscape": "landscape", "clustergram": "cgm"}``.
            html: Also render ``report.html`` (needs ``nbconvert``).

        Returns:
            dict: Paths written, by kind.
        """
        from ..clerk import report

        title = " ".join(title.split())
        stem = re.sub(r"[^A-Za-z0-9]+", "-", title).strip("-").lower()[:50] or "report"
        if folder:
            folder = Path(folder)
        else:
            # Named after its title; the date is in record.json. An earlier report
            # of that name is kept: this one gets the next free name.
            default = Path(self.output_dir) / stem
            folder = _unused_path(default)
            if folder != default:
                self._say_renamed("report", default, folder)
        try:
            celldega_version = importlib.metadata.version("celldega")
        except importlib.metadata.PackageNotFoundError:
            celldega_version = ""
        meta = {
            "title": title,
            "context": self.context_info,
            "widgets": sorted(self._linked_widgets),
            "celldega": celldega_version,
            "models": sorted({e["model"] or "default" for e in self.record}),
            "briefing": self.briefing,
            "briefing_sources": list(self.briefing_sources),
            # The clusters the panel links, so a reopened report links them at once.
            "cluster_names": list(self.cluster_names),
            "cluster_labels": dict(self.cluster_labels),
            # The Clustergram's cell types and other manual labels (Clerk's and
            # yours), restored when the report is reopened.
            "annotations": self._annotations(),
        }
        written = report.write_report(
            folder,
            self.record,
            self.findings,
            meta,
            names=names,
            html_report=html,
            messages=[dict(m) for m in self.messages],
        )
        written["cluster_labels"] = folder / "cluster_labels.csv"
        self.cell_types().to_csv(written["cluster_labels"], index=False)
        if adata is not None:
            if not groupby:
                raise ValueError("pass groupby= (the cluster column) to annotate adata")
            mine = key in (adata.uns.get("clerk_cell_types") or {})
            column = self.write_cell_types(adata, groupby, key, overwrite=mine)
            written["cell_types"] = folder / "cell_types.csv"
            pd.DataFrame({groupby: adata.obs[groupby].astype(str), key: column}).to_csv(
                written["cell_types"]
            )
            if write_h5ad:
                written["adata"] = folder / "adata.h5ad"
                adata.write_h5ad(written["adata"])
        return written

    # Most genes one click can show (the Landscape's gene search allows 20).
    _MAX_SHOWN_GENES = 20

    def _queue_evidence(self, task, *args, **kwargs) -> concurrent.futures.Future:
        """Run evidence clicks in order on one background thread (saving the view
        waits for the browser, which the kernel's main thread must stay free for)."""
        if self._evidence_executor is None:
            self._evidence_executor = concurrent.futures.ThreadPoolExecutor(
                max_workers=1, thread_name_prefix="celldega-clerk-evidence"
            )
        self._last_evidence = self._evidence_executor.submit(task, *args, **kwargs)
        return self._last_evidence

    # Widgets an evidence link can change, in restore order.
    _EVIDENCE_WIDGETS = ("yearbook", "clustergram", "landscape")

    def _follow_evidence(
        self, show, *args, changes: Sequence[str] = (), **kwargs
    ) -> concurrent.futures.Future:
        """Show the widgets ``changes`` names, save their views (for Back), then run
        ``show``. A stack may be showing another widget in a changed one's place
        (e.g. the Yearbook where a gene link changes the Landscape): the link
        brings the changed one forward, and Back shows what the stacks showed."""

        def task():
            from .compose import bring_forward, remember_shown, show_again

            shown = remember_shown(self._linked_widgets.values())
            if self._saved_view is None:
                self._saved_stacks = shown  # before the first link Back undoes
            # In restore order: where a Landscape and a Yearbook share a stack and a
            # link changes both, the Landscape (restored last) stays in front.
            for name in self._EVIDENCE_WIDGETS:
                if name in changes:
                    bring_forward(self._linked_widgets.get(name))
            if not self._save_view(changes):
                show_again(shown)  # the link isn't followed
                self._append({"role": "error", "content": self.error})
                return
            show(*args, **kwargs)

        return self._queue_evidence(task)

    def _save_view(self, changes: Sequence[str]) -> bool:
        """Remember the views an evidence link will change, so Back can restore them.

        Only those views are saved: a linked widget the link leaves alone (e.g. a
        Yearbook that isn't displayed) never blocks it, nor does one a stack hides
        (e.g. a Landscape behind the Yearbook the link shows), which has no canvas
        to save. A view is saved once, before the first link that changes it, until
        Back. Returns False (with ``error`` set) when a view the link would change
        can't be saved; the link then isn't followed, so nothing is lost.
        """
        from .compose import is_hidden
        from .snapshots import restore_spec

        names = set(changes)
        # Each of a linked Landscape and Clustergram can change the other.
        if names & {"landscape", "clustergram"}:
            names |= {"landscape", "clustergram"}
        saved = self._saved_view or {"snapshots": {}}
        todo = [
            name
            for name in self._EVIDENCE_WIDGETS
            if name in names
            and name not in saved["snapshots"]
            and hasattr(self._linked_widgets.get(name), "request_snapshot")
            and not is_hidden(self._linked_widgets[name])
        ]
        if not todo:
            return True

        requests, ids = [], {}
        for name in todo:
            widget = self._linked_widgets[name]

            def send(widget=widget, name=name):
                options = (
                    {"max_rows": 1, "max_cols": 1, "include_values": False}
                    if name == "clustergram"
                    else {}
                )
                ids[name] = widget.request_snapshot(**options)
                return ids[name]

            requests.append((widget, "snapshot_capture_id", send))
        self._request_and_wait(requests)
        new = {}
        for name in todo:
            reply = self._linked_widgets[name]._snapshot_replies.get(ids.get(name), {})
            snapshot = reply.get("snapshot")
            if not snapshot or reply.get("error"):
                reason = reply.get("error") or (
                    f"no reply within {self.snapshot_timeout:g} s (is it displayed?)"
                )
                self.error = (
                    f"Couldn't save your {name.title()} view before following the "
                    f"evidence link: {reason}"
                )
                return False
            new[name] = snapshot
        saved = deepcopy(saved)
        for name, snapshot in new.items():
            saved[name] = deepcopy(snapshot["state"])
            saved["snapshots"][name] = restore_spec(snapshot)
        if "clustergram" in new:
            saved["highlighted_genes"] = list(self._linked_widgets["clustergram"].highlighted_genes)
        self._saved_view = saved
        self.can_restore = True
        return True

    def _restore_captured_widget(self, name: str, snapshot: dict) -> None:
        """Restore one identified capture and wait for its exact browser reply.

        The widget comes forward first (a widget a stack hides has no canvas). The
        view restores into the widget as it is now, as the kernel-free links do: a
        canvas of another size (e.g. a narrower Landscape) shows the same place,
        and a Yearbook of another portrait grid the same cells, paged for its grid.
        """
        from .compose import bring_forward

        widget = self._linked_widgets.get(name)
        if not hasattr(widget, "restore_snapshot"):
            raise ValueError(f"no {name.title()} is linked")
        bring_forward(widget)
        rid = widget.restore_snapshot(snapshot, allow_resize=True)
        answered = self._request_and_wait([(widget, "apply_capture_id", lambda: rid)])[0]
        reply = widget._apply_replies.get(rid, {})
        if not answered or reply.get("event") == "apply_error":
            raise ValueError(reply.get("error") or "browser did not confirm restoration")

    def _show_snapshot(self, snapshots) -> None:
        """Revisit the views a question was sent with (one or both widgets), keeping
        the pre-click view for Back."""
        if not isinstance(snapshots, dict) or not (
            snapshots.get("landscape") or snapshots.get("clustergram") or snapshots.get("yearbook")
        ):
            self.error = "This image has no saved view."
            self._append({"role": "error", "content": self.error})
            return
        # Clustergram focus can change the Landscape; restore the image's view last.
        for name in ("yearbook", "clustergram", "landscape"):
            if name not in snapshots:
                continue
            try:
                self._restore_captured_widget(name, snapshots[name])
            except ValueError as exc:
                self.error = f"Couldn't show the captured view: {name}: {exc}"
                self._append({"role": "error", "content": self.error})
                return
        self.error = ""

    def _restore_view(self) -> None:
        """Back: verify saved data and acknowledge restoration before clearing history."""
        saved = self._saved_view
        if not saved:
            return
        # Linked Clustergram focus can change Landscape; restore Landscape last.
        for name in ("yearbook", "clustergram", "landscape"):
            widget = self._linked_widgets.get(name)
            snapshot = saved.get("snapshots", {}).get(name)
            if not snapshot:
                continue
            try:
                # Same-session undo: the restore still checks the saved view matches
                # the loaded data (e.g. after a dataset switch).
                self._restore_captured_widget(name, snapshot)
                if name == "clustergram":
                    widget.highlighted_genes = saved.get("highlighted_genes") or []
            except ValueError as exc:
                self.error = f"Couldn't fully restore your view: {name}: {exc}"
                self._append({"role": "error", "content": self.error})
                return  # keep the saved view available to retry
        from .compose import show_again

        show_again(self._saved_stacks or [])
        self._saved_stacks = None
        self._saved_view = None
        self.can_restore = False
        self.error = ""

    def _show_genes(self, genes, focus: str | None = None) -> None:
        """Show genes clicked in the conversation on the linked views.

        The Landscape colors cells by them (like its gene search); the Clustergram
        marks them as blue row labels and zooms to ``focus`` (the gene just clicked).
        An empty list returns the Landscape to cluster colors.
        """
        if not isinstance(genes, list | tuple):
            return
        genes = [str(g) for g in genes][: self._MAX_SHOWN_GENES]
        landscape = self._linked_widgets.get("landscape")
        cgm = self._linked_widgets.get("clustergram")
        if not hasattr(landscape, "apply_state") and not hasattr(cgm, "apply_state"):
            self.error = "Link a Landscape or Clustergram to show genes."
            return
        problems = []
        if hasattr(landscape, "apply_state"):
            try:
                landscape.apply_state({"genes": genes})
            except ValueError as exc:
                problems.append(f"Landscape: {exc}")
        if hasattr(cgm, "apply_state"):
            rows = set(map(str, cgm.row_names or []))
            cgm.highlighted_genes = [g for g in genes if g in rows]
            # Zoom the Clustergram to a single gene shown. Its focus also reaches a
            # Landscape linked through Enrich, as that one gene, so for several genes
            # leave the focus alone (it would replace them with one).
            if len(genes) == 1 and str(focus or "") in rows and focus in genes:
                focus_gene = str(focus)
            elif not genes:
                focus_gene = ""
            else:
                focus_gene = None
            if focus_gene is not None:
                try:
                    cgm.apply_state({"focus_gene": focus_gene})
                except ValueError as exc:
                    problems.append(f"Clustergram: {exc}")
        if problems:
            self.error = f"Couldn't show {', '.join(genes) or 'the genes'}: " + "; ".join(problems)

    def _show_clusters(self, clusters) -> None:
        """Highlight clusters clicked in the conversation in the linked Landscape."""
        landscape = self._linked_widgets.get("landscape")
        if not hasattr(landscape, "apply_state"):
            self.error = "Link a Landscape to show clusters."
            return
        if not isinstance(clusters, list | tuple):
            return
        try:
            landscape.apply_state({"clusters": [str(c) for c in clusters]})
        except ValueError as exc:
            self.error = f"Couldn't show clusters: {exc}"

    def _apply_view(self, view) -> None:
        """Show a view Clerk cited (``[Clerk-Fig 1A](view:1A)``) in the linked widgets."""
        from ..clerk.llm import RESOLVED_VIEW_KEYS, VIEW_KEYS

        if not isinstance(view, dict):
            return
        problems = []
        for widget_name, keys in VIEW_KEYS.items():
            settings = view.get(widget_name)
            if not settings:
                continue
            widget = self._linked_widgets.get(widget_name)
            if not hasattr(widget, "apply_state"):
                problems.append(f"no {widget_name.title()} is linked")
                continue
            allowed = (*keys, *RESOLVED_VIEW_KEYS.get(widget_name, ()))
            settings = {k: v for k, v in settings.items() if k in allowed}
            # A group the view names is resolved when the answer arrives (by then
            # the cut and members are known); an unresolved one can't be shown.
            settings.pop("dendrogram_group", None)
            try:
                widget.apply_state(settings)
            except ValueError as exc:
                problems.append(f"{widget_name.title()}: {exc}")
        if problems:
            self.error = "Couldn't show that view: " + "; ".join(problems)

    def _export_from_panel(self, *, title: str = "") -> None:
        """The panel's Write report button: write a report and say where it went."""
        try:
            written = self.export(title=title)
        except Exception as exc:
            self._append({"role": "error", "content": f"Couldn't write the report: {exc}"})
            return
        main = written.get("html") or written.get("notebook") or written["record"]
        self._append(
            {
                "role": "note",
                "content": f"Saved this conversation to {main} "
                f"(with {', '.join(p.name for k, p in written.items() if p != main)}).",
            }
        )

    # -- Saved conversations: SAVE / OPEN, save_conversation / load_conversation --

    #: Format version of a saved conversation file.
    CONVERSATION_VERSION = 1

    def save_conversation(self, path: str | Path | None = None, *, title: str = "") -> Path:
        """Save the conversation to reopen later with :meth:`load_conversation`.

        Writes one JSON file: the panel's messages (with their gene, cluster and view
        links and Enrichr results), the record of each question with the replay settings
        of its captures, Clerk's proposed cell types, the context, and links to the data
        the linked widgets show. Each question's screenshot preview is kept; full-size
        captures are left out to keep the file light (:meth:`export` keeps those).

        Reading a saved conversation needs no Claude. Its links change the linked
        widgets, so they need the same data loaded.

        Args:
            path: A ``.json`` file, or a folder for an auto-named one (default
                ``<output_dir>/conversations``, i.e. ``clerk_files/conversations``).
            title: Optional name, also used in the file name.

        Returns:
            Path: The file written.
        """

        location = Path(path) if path else Path(self.output_dir) / "conversations"
        if location.suffix.lower() == ".json":
            target = location
        else:
            stem = re.sub(r"[^A-Za-z0-9]+", "-", title).strip("-").lower()[:50] or "conversation"
            default = location / f"{stem}.json"
            target = _unused_path(default)
            if target != default:
                self._say_renamed("conversation", default, target)
        target.parent.mkdir(parents=True, exist_ok=True)
        try:
            celldega_version = importlib.metadata.version("celldega")
        except importlib.metadata.PackageNotFoundError:
            celldega_version = ""
        record = [
            {
                **entry,
                "steps": [
                    {
                        k: v
                        for k, v in step.items()
                        if k not in ("image", "clustergram_image", "yearbook_image")
                    }
                    for step in entry.get("steps") or []
                ],
            }
            for entry in deepcopy(self.record)
        ]
        payload = {
            "celldega_clerk_conversation": self.CONVERSATION_VERSION,
            "title": title,
            "saved": time.strftime("%Y-%m-%d %H:%M:%S"),
            "celldega": celldega_version,
            "context_info": self.context_info,
            "model": self.model,
            "effort": self.effort,
            "cluster_names": list(self.cluster_names),
            "cluster_labels": dict(self.cluster_labels),
            # The Clustergram's cell types and other manual labels (Clerk's and yours).
            "annotations": self._annotations(),
            "sources": self._view_sources(),
            "messages": [dict(m) for m in self.messages],
            "record": record,
            "findings": [dict(f) for f in self.findings],
        }
        target.write_text(json.dumps(payload, default=str), encoding="utf-8")
        return target

    def _say_renamed(self, what: str, default: Path, used: Path) -> None:
        """Tell the scientist an earlier save kept its name, so this one has another."""
        message = f"A {what} named {default.name} already exists, so this one is {used.name}."
        warnings.warn(message, stacklevel=3)
        self._append({"role": "note", "content": message})

    def open_case(self, clerk_files: str | Path | None = None) -> dict:
        """Reopen a saved Clerk case, to explore it or keep working on it.

        ``clerk_files`` is a report folder (from :meth:`export` or the panel's Report
        button), a saved conversation (``.json``), or a folder of them such as
        ``clerk_files`` (the default, :attr:`output_dir`), which opens the most
        recent. Same as ``Clerk(clerk_files=...)``.

        It can also be an ``http(s)`` URL, for a case shared online (for example on
        Hugging Face): a saved conversation's ``.json``, or a case folder holding
        ``conversations/conversation.json``. New saves then go to the local
        :attr:`output_dir`.

        The panel shows the conversation as it was: its findings and evidence, with
        genes, clusters and cited views that change the linked widgets (which need
        the same data loaded). Its views become pins on a linked Landscape that has
        none yet (**PINS**). None of this needs Claude; a new question continues the
        case (that needs Claude), and new reports are saved beside it.

        Returns:
            dict: What was saved (see :meth:`load_conversation`), plus ``path``.
        """
        if _is_url(clerk_files):
            data, url = _read_case_url(str(clerk_files))
            info = self._load_conversation_data(data, None)
            info["path"] = url
            name = info.get("title") or url.rstrip("/").rsplit("/", 1)[-1]
        else:
            found = _case_file(Path(clerk_files) if clerk_files else Path(self.output_dir))
            info = self.load_conversation(found)
            info["path"] = str(found)
            # Keep working beside it: the clerk_files folder holding the case.
            parent = found.parent
            self.output_dir = str(
                parent.parent
                if found.name == "record.json" or parent.name == "conversations"
                else parent
            )
            name = info.get("title") or (
                found.parent.name if found.name == "record.json" else found.stem
            )
        self._case = info
        pinned = self._pin_case()
        saved = f" (saved {info['saved']})" if info.get("saved") else ""
        self._append(
            {
                "role": "note",
                "content": f"Reopened {name}{saved}. Click its genes, clusters and views "
                "to see them"
                + ("; its views are pins on the Landscape (PINS)" if pinned else "")
                + ". Ask a question to keep working on it (that needs Claude).",
            }
        )
        return info

    def _pin_case(self) -> bool:
        """Pin a reopened case's Landscape views on the linked Landscape (if it has no
        pins yet). Returns whether any were pinned."""
        landscape = self._linked_widgets.get("landscape")
        if self._case is None or landscape is None or not hasattr(landscape, "pin_data"):
            return False
        if not landscape.pin_data:
            landscape.pins = self.snapshots
        return bool(landscape.pin_data)

    def load_conversation(self, path: str | Path | None = None) -> dict:
        """Reopen a saved conversation in the panel, without Claude.

        Opens a file from :meth:`save_conversation` (or the panel's SAVE button), or a
        report folder from :meth:`export` (or its ``record.json``). The panel shows the
        conversation as it was: its genes, clusters and cited views stay clickable and
        change the linked widgets, which need the same data loaded. A new question
        continues the conversation, with the loaded one as its history.

        Replaces the current conversation, record and proposed cell types.

        Args:
            path: The conversation ``.json``, or an export folder or its ``record.json``;
                a folder of them (default :attr:`output_dir`) opens the most recent.
                An ``http(s)`` URL to a saved conversation, or to a case folder
                holding ``conversations/conversation.json``, reads it online.
                To also pin its views on the Landscape, use :meth:`open_case`.

        The saved context, model and effort apply where this Clerk has none of its own.

        Returns:
            dict: What was saved: ``title``, ``saved``, ``celldega``, ``context_info``
            and ``sources`` (the data the original widgets showed).
        """
        if _is_url(path):
            data, _url = _read_case_url(str(path))
            return self._load_conversation_data(data, None)
        path = _case_file(Path(path) if path else Path(self.output_dir))
        data = json.loads(path.read_text(encoding="utf-8"))
        return self._load_conversation_data(data, path.parent)

    def _load_conversation_data(self, data, folder: Path | None) -> dict:
        from ..clerk import report
        from .snapshots import restore_spec

        if not isinstance(data, dict):
            raise ValueError("Not a saved Clerk conversation or exported report")
        if "celldega_clerk_conversation" in data:
            if data["celldega_clerk_conversation"] != self.CONVERSATION_VERSION:
                raise ValueError(
                    "Unsupported saved conversation version "
                    f"{data['celldega_clerk_conversation']!r}"
                )
            saved = data
        elif isinstance(data.get("questions"), list):  # an export's record.json
            meta = data.get("meta") or {}
            record = report.record_with_images(data["questions"], folder)
            saved = {
                "title": meta.get("title", ""),
                "saved": meta.get("exported", ""),
                "celldega": meta.get("celldega", ""),
                "context_info": meta.get("context", ""),
                "messages": data.get("messages") or self._messages_from_record(record),
                "record": record,
                "findings": data.get("findings") or [],
                "cluster_names": meta.get("cluster_names") or [],
                "cluster_labels": meta.get("cluster_labels") or {},
                "annotations": meta.get("annotations") or {},
            }
        else:
            raise ValueError("Not a saved Clerk conversation or exported report")
        if self.pending:
            raise RuntimeError("Clerk is answering; open the conversation once it's done")
        if not isinstance(saved.get("messages"), list):
            raise ValueError("The saved conversation has no messages")

        if self._paused is not None:  # a loaded conversation replaces a paused question
            session = self._paused["call"].pop("session", None)
            if session is not None:
                session.close()
            self._paused = None
        # The loaded conversation reaches Clerk as text with the next question.
        self._end_conversation()
        self._untold = []
        self.record = list(saved.get("record") or [])
        self.findings = list(saved.get("findings") or [])
        self._annotated_clustergram = None
        annotations = saved.get("annotations") or {}
        if not annotations and data.get("clustergram_categories"):
            # Saved with the labels as clustergram_categories + clerk_marks.
            annotations = {
                "manual_cat": data["clustergram_categories"],
                "clerk_marks": data.get("clerk_marks") or {},
            }
        self._restore_annotations(annotations)
        # Keep what this session already knows; fill in what it doesn't.
        if saved.get("context_info") and not self.context_info:
            self.context_info = saved["context_info"]
        if saved.get("cluster_names") and not self.cluster_names:
            self.cluster_names = list(saved["cluster_names"])
        if saved.get("cluster_labels") and not self.cluster_labels:
            self.cluster_labels = dict(saved["cluster_labels"])
        # The model and effort it was asked with, for the next question (unless this
        # Clerk was given its own).
        for key in ("model", "effort"):
            if saved.get(key) and not getattr(self, key):
                setattr(self, key, str(saved[key]))
        self._last_enrichment = None
        self.error = ""
        messages = [dict(m) for m in saved["messages"] if isinstance(m, dict)]
        # Earlier conversations kept replay state only in the record. Recover it
        # from the initial capture, never from a view Clerk changed to later.
        questions = (m for m in messages if m.get("role") == "user")
        for message, entry in zip(questions, self.record, strict=False):
            if (
                not message.get("image")
                or message.get("snapshots")
                or message.get("content") != entry.get("question")
            ):
                continue
            capture = next(
                (
                    step
                    for step in entry.get("steps") or []
                    if step.get("kind") == "capture" and step.get("text") == "When asked"
                ),
                {},
            )
            if (capture.get("snapshots") or {}).get("landscape"):
                message["snapshots"] = {
                    name: restore_spec(snapshot) for name, snapshot in capture["snapshots"].items()
                }
        self.messages = messages
        return {
            key: saved.get(key) for key in ("title", "saved", "celldega", "context_info", "sources")
        }

    def _messages_from_record(self, record: list[dict]) -> list[dict]:
        """The panel's messages, rebuilt from a record (reports exported before 0.29)."""
        messages = []
        for entry in record:
            messages.append(
                {
                    "role": "user",
                    "content": entry.get("question", ""),
                    "evidence": list(entry.get("sent_with") or []),
                }
            )
            for step in entry.get("steps") or []:
                kind, text = step.get("kind"), str(step.get("text") or "")
                if kind == "answer":
                    message = {"role": "assistant", "content": text, **self._links_for(text)}
                    if step.get("views"):
                        message["views"] = step["views"]
                    messages.append(message)
                elif kind in ("action", "findings", "screenshot") and text:
                    messages.append({"role": "action", "content": text})
                elif kind == "error" and text:
                    messages.append({"role": "error", "content": text})
        return messages

    def _save_from_panel(self) -> None:
        """The panel's SAVE button: save the conversation and say where it went."""
        try:
            target = self.save_conversation()
        except Exception as exc:
            self._append({"role": "error", "content": f"Couldn't save the conversation: {exc}"})
            return
        self._append(
            {
                "role": "note",
                "content": f"Saved this conversation to {target}. Reopen it with OPEN or "
                f"clerk.load_conversation({str(target)!r}).",
            }
        )

    def _on_panel_msg(self, _widget, content, _buffers) -> None:
        """One-off panel messages: a LABEL offer accepted, or OPEN's saved conversation."""
        if not isinstance(content, dict):
            return
        if content.get("event") == "ping":
            # The panel checks for a kernel: without one (a saved notebook, a docs
            # page) it follows evidence links in the browser.
            self.send({"event": "pong"})
            return
        if content.get("event") == "label_clustergram":
            self._label_from_offer(str(content.get("id") or ""))
            return
        if content.get("event") == "run_analysis":
            self.run_analysis(str(content.get("id") or ""))
            return
        if content.get("event") == "draft_notebook":
            self.draft_notebook(str(content.get("id") or "") or None)
            return
        if content.get("event") != "load_conversation":
            return
        name = str(content.get("name") or "the file")
        try:
            self._load_conversation_data(json.loads(content.get("text") or ""), None)
        except Exception as exc:
            self._append({"role": "error", "content": f"Couldn't open {name}: {exc}"})
            return
        self._append({"role": "note", "content": f"Opened the conversation saved in {name}."})

    def wait(self, timeout: float | None = None) -> bool:
        """Block until the question in flight (if any) has been answered.

        Args:
            timeout (float | None): Seconds to wait; ``None`` waits indefinitely.

        Returns:
            bool: ``True`` if Clerk is idle afterwards.
        """
        worker = self._worker
        if worker is not None:
            worker.join(timeout)
        return worker is None or not worker.is_alive()

    def ask(self, question, **kwargs):
        """Ask a question from Python (bypasses the chat UI). Returns the answer text.

        Unlike the chat box, this blocks until the answer arrives. A cell can't wait
        for the browser, so this uses the views' latest snapshots (e.g. the last
        Landscape capture and ``Clustergram.latest_state``) rather than fresh ones.
        """
        from .. import clerk

        self.wait()
        genes = kwargs.pop("gene_list", None) or list(self.gene_list)
        history = [dict(m) for m in self.messages]
        cgm = self._linked_widgets.get("clustergram")
        latest = dict(getattr(cgm, "latest_state", None) or {}) or None
        self.messages = [*self.messages, {"role": "user", "content": question}]
        self.pending = True
        self.error = ""
        try:
            answer = clerk.ask(
                question,
                history=history,
                clustergram_state=kwargs.pop("clustergram_state", None) or latest,
                gene_list=genes,
                enrichr_terms=kwargs.pop("enrichr_terms", None) or [],
                info=kwargs.pop("info", None) or self.context_info,
                image_b64=kwargs.pop("image_b64", None) or self.image_b64 or None,
                yearbook_image_b64=kwargs.pop("yearbook_image_b64", None),
                model=kwargs.pop("model", None) or self.model,
                effort=kwargs.pop("effort", None) or self.effort,
                timeout=kwargs.pop("timeout", None) or self.timeout,
            )
            self.messages = [*self.messages, {"role": "assistant", "content": answer}]
            return answer
        except clerk.ClerkBackendError as exc:
            self.error = str(exc)
            raise
        finally:
            self.pending = False


def _is_screenshot_record(path: Path) -> bool:
    try:
        return bool(json.loads(path.read_text()).get("celldega_screenshot"))
    except (OSError, ValueError, AttributeError):
        return False


class _ActionRefusedError(ValueError):
    """A view change a browser did not carry out, with what did change.

    Args:
        message: What went wrong.
        applied: The changes other widgets made for the same request.
    """

    def __init__(self, message: str, applied: Sequence[str] = ()) -> None:
        super().__init__(message)
        self.applied = [str(change) for change in applied]


#: A question's call fields that are Clerk's own bookkeeping, not ``clerk.ask`` options.
_CLERK_CALL_ONLY = frozenset(
    {
        "done",
        "enrichr_library",
        "enrichr_short_id",
        "session_questions",
        "usage_from",
        "failed",
        "landscape_available",
    }
)

_ENRICHR_SHORT_ID = re.compile(r"^[A-Za-z0-9]{1,64}$")


def _enrichr_page(short_id) -> str:
    """The Enrichr web page for a gene list the panel uploaded, or ``""``."""
    from ..clerk import lookups

    short_id = str(short_id or "")
    return lookups.enrichr_app_url(short_id) if _ENRICHR_SHORT_ID.match(short_id) else ""


def _ask(question: str, call: dict) -> str:
    """``clerk.ask`` with a question's call settings (minus Clerk's own bookkeeping)."""
    from .. import clerk

    return clerk.ask(question, **{k: v for k, v in call.items() if k not in _CLERK_CALL_ONLY})


def _unused_path(path: Path) -> Path:
    """``path``, or the first of ``name-2``, ``name-3``... not taken yet."""
    candidate, n = path, 2
    while candidate.exists():
        candidate = path.with_name(f"{path.stem}-{n}{path.suffix}")
        n += 1
    return candidate


def _is_url(value) -> bool:
    return isinstance(value, str) and value.startswith(("http://", "https://"))


def _read_case_url(url: str) -> tuple[dict, str]:
    """A saved Clerk case read from a URL, and the URL it was read from.

    ``url`` is a saved conversation's ``.json`` (or an export's ``record.json``),
    or a case folder: there is no folder listing over HTTP, so a folder is read
    from its ``conversations/conversation.json``, then its ``record.json``.
    """
    import urllib.error
    import urllib.request

    base = url.split("?", 1)[0]
    if base.endswith(".json"):
        candidates = [url]
    else:
        folder = url.rstrip("/")
        candidates = [f"{folder}/conversations/conversation.json", f"{folder}/record.json"]
    tried = []
    for candidate in candidates:
        try:
            with urllib.request.urlopen(candidate, timeout=60) as response:
                return json.loads(response.read().decode("utf-8")), candidate
        except urllib.error.HTTPError as error:
            if error.code not in (403, 404):
                raise
            tried.append(f"{candidate} ({error.code})")
    raise FileNotFoundError(f"No saved Clerk case at {url}; tried " + ", ".join(tried))


def _case_file(path: Path) -> Path:
    """The saved Clerk case at ``path``: a conversation ``.json`` or ``record.json``
    as given, a report folder's ``record.json``, or in a folder of them (such as
    ``clerk_files``) the most recently saved."""
    path = Path(path).expanduser()
    if path.is_file():
        return path
    if (path / "record.json").is_file():
        return path / "record.json"
    if path.is_dir():
        found = [*path.glob("*/record.json"), *path.glob("conversations/*.json")]
        if found:
            return max(found, key=lambda p: p.stat().st_mtime)
        raise FileNotFoundError(
            f"No saved Clerk case in {path}: no report folders (with a record.json) "
            "or saved conversations (conversations/*.json)"
        )
    raise FileNotFoundError(f"No saved Clerk case at {path}")


def _summary_view(text) -> str:
    """The view a summary line or view name is about: ``Clustergram matrix 'name'``
    for a matrix not on screen, else the first word (``Landscape view`` ->
    ``Landscape``)."""
    text = str(text)
    prefix = "Clustergram matrix '"
    if text.startswith(prefix):
        end = text.find("'", len(prefix))
        if end > 0:
            return text[: end + 1]
    return text.split(" ")[0].rstrip(":")


def _matrix_changes(sent: dict | None, call: dict | None) -> tuple[list, dict]:
    """Summaries of matrices not on screen (``matrix_states``) as Clerk was last
    sent them (titles) and those that differ (``{name: state}``)."""
    from ..clerk.llm import matrix_title

    before = (sent or {}).get("matrix_states") or {}
    unchanged, changed = [], {}
    for name, state in ((call or {}).get("matrix_states") or {}).items():
        if not state:
            continue
        if state == before.get(name):
            unchanged.append(matrix_title(name))
        else:
            changed[name] = state
    return unchanged, changed


# What a question sent Clerk, compared with the next question's (see _views_since).
_SENT_KEYS = (
    "clustergram_state",
    "matrix_states",
    "matrices",
    "landscape_state",
    "neighborhoods",
    "enrich_state",
    "yearbook_state",
    "image_b64",
    "yearbook_image_b64",
    "gene_list",
    "enrichr_terms",
    "info",
    "briefing",
    "actions_help",
    "notes",
)


def _unchanged_views(sent: dict, call: dict) -> list[str]:
    """Names of the views whose state is what Clerk was last sent."""
    from ..clerk.llm import VIEW_NAMES

    out = []
    for key, name in VIEW_NAMES.items():
        if not call.get(key) or call.get(key) != sent.get(key):
            continue
        if key == "landscape_state" and call.get("neighborhoods") != sent.get("neighborhoods"):
            continue
        out.append(name)
    return out + _matrix_changes(sent, call)[0]


def _views_since(sent: dict, call: dict) -> dict:
    """The evidence for a new question in a continuing session: only what differs
    from what Clerk was last sent (``sent``), as ``next_question`` takes it.

    A view's state is sent when it changed; the Landscape's screenshot only with a
    changed Landscape (its state holds the camera, selection and layers), since a
    re-captured image of the same view can differ by a few pixels.
    """
    from ..clerk.llm import VIEW_NAMES

    out: dict = {}
    unchanged = set(_unchanged_views(sent, call))
    for key, name in VIEW_NAMES.items():
        if call.get(key) and name not in unchanged:
            out[key] = call[key]
    named = _matrix_changes(sent, call)[1]
    if named:
        out["matrix_states"] = named
    if call.get("matrices") and call.get("matrices") != sent.get("matrices"):
        out["matrices"] = call["matrices"]
    if "landscape_state" in out and call.get("neighborhoods"):
        out["neighborhoods"] = call["neighborhoods"]
    if call.get("image_b64") and ("landscape_state" in out or not sent.get("image_b64")):
        out["image_b64"] = call["image_b64"]
    # Likewise the Yearbook's portraits only with a changed Yearbook.
    if call.get("yearbook_image_b64") and (
        "yearbook_state" in out or not sent.get("yearbook_image_b64")
    ):
        out["yearbook_image_b64"] = call["yearbook_image_b64"]
    for key in ("gene_list", "enrichr_terms", "actions_help"):
        if call.get(key) and call.get(key) != sent.get(key):
            out[key] = call[key]
    seen = set(sent.get("notes") or [])
    out["notes"] = [note for note in call.get("notes") or [] if note not in seen]
    return out


def _changed_views(call: dict, views: dict, image_b64: str) -> dict:
    """The views (and screenshot) that differ from what was last sent to Clerk."""
    changed = {
        key: views.get(key)
        for key in (
            "clustergram_state",
            "landscape_state",
            "neighborhoods",
            "enrich_state",
            "yearbook_state",
        )
        if views.get(key) and views.get(key) != call.get(key)
    }
    named = _matrix_changes(call, views)[1]
    if named:
        changed["matrix_states"] = named
    if views.get("image_fresh") and image_b64 and image_b64 != call.get("image_b64"):
        changed["image_b64"] = image_b64
    # The Yearbook's portraits go with its state (a re-capture of the same cells can
    # differ by a few pixels).
    if "yearbook_state" in changed and views.get("yearbook_image"):
        changed["yearbook_image_b64"] = views["yearbook_image"]
    return changed


# Cap on lookup results carried into one prompt (characters, newest kept).
MAX_LOOKUP_CHARS = 24_000


def _keep_recent(results: list[str], limit: int = MAX_LOOKUP_CHARS) -> list[str]:
    """The newest lookup results that fit in ``limit`` characters, in order."""
    kept: list[str] = []
    total = 0
    for text in reversed(results):
        if kept and total + len(text) > limit:
            break
        kept.append(text)
        total += len(text)
    return kept[::-1]


def _validate_replay_controls(widget, changes, *, row_names=None, col_names=None):
    """Validate a Clustergram's dendrogram, annotation and selection changes.

    Selections name rows and columns of the matrix the changes are for
    (``row_names``/``col_names``; without them, the first matrix's, where manual
    annotations are always kept).
    """
    axes = {"row", "col"}

    def check_names(axis, names):
        known = row_names if axis == "row" else col_names
        if known is None:
            widget._check_category_names(axis, dict.fromkeys(names))
            return
        known = set(map(str, known))
        unknown = [str(name) for name in names if known and str(name) not in known]
        if unknown:
            raise ValueError(f"not {axis} names of this Clustergram: {unknown[:10]}")

    if "categories" in changes and "annotations" in changes:
        raise ValueError("Use categories or annotations, not both")
    for key in ("dendrogram", "annotations"):
        if key in changes and (not isinstance(changes[key], dict) or set(changes[key]) - axes):
            raise ValueError(f"{key} must contain row and/or col")
    for value in changes.get("dendrogram", {}).values():
        if (
            isinstance(value, bool)
            or not isinstance(value, int | float)
            or not np.isfinite(value)
            or not 0 <= value <= 100
        ):
            raise ValueError("dendrogram cuts must be percentages from 0 to 100")
    for axis, spec in changes.get("annotations", {}).items():
        if spec is None:
            continue
        if (
            not isinstance(spec, dict)
            or set(spec) != {"attribute", "values", "colors"}
            or not isinstance(spec["attribute"], str)
            or not spec["attribute"]
            or not isinstance(spec["values"], dict)
            or not isinstance(spec["colors"], dict)
        ):
            raise ValueError("annotations require attribute, values and colors")
        widget._check_category_names(axis, spec["values"])
        if any(not isinstance(v, str) or not v for v in spec["values"].values()):
            raise ValueError("Annotation values must be nonempty strings")
        if any(
            not isinstance(v, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", v)
            for v in spec["colors"].values()
        ):
            raise ValueError("Annotation colors must be six-digit hex colors")
    if "selection" in changes:
        selection = changes["selection"]
        if not isinstance(selection, dict) or set(selection) - {
            "rows",
            "cols",
            "genes",
            "highlighted_genes",
            "dendrogram",
        }:
            raise ValueError("Invalid Clustergram selection")
        for key in ("rows", "cols", "genes", "highlighted_genes"):
            if key not in selection:
                continue
            value = selection[key]
            if (
                not isinstance(value, list)
                or any(not isinstance(v, str) for v in value)
                or len(set(value)) != len(value)
            ):
                raise ValueError(f"selection.{key} must be a list of unique names")
            if key in ("rows", "cols"):
                check_names(key[:-1], value)
        group = selection.get("dendrogram")
        if group is not None:
            # A group at the current cut: by its members, or by the name the
            # Clustergram snapshot lists it under.
            by_name = (
                isinstance(group, dict)
                and set(group) == {"axis", "name"}
                and group["axis"] in axes
                and isinstance(group["name"], str)
                and bool(group["name"])
            )
            if not by_name:
                if (
                    not isinstance(group, dict)
                    or set(group) != {"axis", "members"}
                    or group["axis"] not in axes
                    or not isinstance(group["members"], list)
                    or not group["members"]
                    or any(not isinstance(v, str) for v in group["members"])
                    or len(set(group["members"])) != len(group["members"])
                ):
                    raise ValueError(
                        "selection.dendrogram requires axis and unique members (or name)"
                    )
                check_names(group["axis"], group["members"])


def _named_matrices(matrices: Mapping) -> dict[str, Any]:
    """``{name: Matrix}`` for a Clustergram with several matrices, checked."""
    if not matrices:
        raise ValueError("matrix={...} needs at least one Matrix")
    named: dict[str, Any] = {}
    for key, matrix in matrices.items():
        name = str(key).strip()
        if not name:
            raise ValueError("each matrix needs a name")
        if name in named:
            raise ValueError(f"two matrices are named {name!r}")
        if not hasattr(matrix, "export_viz_parquet"):
            raise TypeError(f"matrix {name!r} is not a celldega.clust.Matrix")
        named[name] = matrix
    return named


def _matrix_entry(name: str, matrix: Any, payload: dict) -> dict:
    """One matrix of a Clustergram with several, as the browser reads it: its name,
    description and default display, plus the data :meth:`Matrix.export_viz_parquet`
    exports (bytes, sent as binary buffers)."""

    def entity_json(value, default):
        value = value if value is not None else default
        return json.dumps(value) if isinstance(value, dict) else str(value)

    return {
        "name": name,
        "description": str(getattr(matrix, "description", "") or ""),
        "viz_mode": "dotplot" if payload.get("dot_mat") else "heatmap",
        "meta": payload.get("meta", {}),
        "row_entity": entity_json(payload.get("row_entity"), {"entity": "gene", "attr": "name"}),
        "col_entity": entity_json(payload.get("col_entity"), {"entity": "cell", "attr": "leiden"}),
        **{
            key: payload.get(key, b"") or b""
            for key in ("mat", "dot_mat", "row_nodes", "col_nodes", "row_linkage", "col_linkage")
        },
    }


def _validate_clustergram_controls(
    widget, changes: dict, *, row_names: Sequence[str] | None = None, col_names=None
) -> dict:
    """Validate a Clustergram's navigation changes against the names of the matrix
    they apply to (``row_names``/``col_names``; the widget's own by default)."""
    _validate_replay_controls(widget, changes, row_names=row_names, col_names=col_names)
    if row_names is None:
        row_names = widget.row_names
    if col_names is None:
        col_names = widget.col_names
    out = {
        key: deepcopy(changes[key])
        for key in ("order", "crop", "view", "dendrogram", "annotations", "selection")
        if key in changes
    }
    for key in ("order", "crop"):
        if key not in out:
            continue
        value = out[key]
        if not isinstance(value, dict) or set(value) - {"row", "col"}:
            raise ValueError(f"{key} must contain row and/or col")
        for axis, spec in value.items():
            if key == "crop" and spec is None:
                continue
            if key == "order" and isinstance(spec, str):
                if spec not in ("clust", "rank", "rankvar", "ini", "alpha"):
                    raise ValueError(f"unknown order: {spec}")
                continue
            if not isinstance(spec, list) or not spec or len(set(map(str, spec))) != len(spec):
                raise ValueError(f"{key}.{axis} must be a nonempty list of unique names")
            known = list(map(str, row_names if axis == "row" else col_names))
            if known and (
                set(map(str, spec)) - set(known) or (key == "order" and len(spec) != len(known))
            ):
                raise ValueError(f"{key}.{axis} must use this Clustergram's {axis} names")
            value[axis] = list(map(str, spec))
    if "view" in out:
        view = out["view"]
        if not isinstance(view, dict) or not view or set(view) - {"target", "zoom"}:
            raise ValueError("view must contain target and/or zoom")
        for key, values in view.items():
            if (
                not isinstance(values, list | tuple)
                or len(values) != 2
                or any(
                    isinstance(v, bool)
                    or not isinstance(v, int | float)
                    or not np.isfinite(v)
                    or (key == "zoom" and v < 0)
                    for v in values
                )
            ):
                raise ValueError(f"view.{key} must contain two finite numbers (zoom >= 0)")
            view[key] = list(values)
    return out


def _validate_landscape_controls(key: str, value: dict) -> None:
    if not isinstance(value, dict):
        raise ValueError(f"{key} must be a dict")

    def bounded(v, maximum):
        return (
            not isinstance(v, bool)
            and isinstance(v, int | float)
            and np.isfinite(v)
            and 0 <= v <= maximum
        )

    if key == "layers":
        if set(value) - {
            "image",
            "cells",
            "transcripts",
            "neighborhoods",
            "transcripts_on_demand",
        } or any(not isinstance(v, bool) for v in value.values()):
            raise ValueError(
                "layers accepts image/cells/transcripts/neighborhoods (and "
                "transcripts_on_demand) booleans"
            )
        if value.get("transcripts_on_demand") and value.get("transcripts") is False:
            raise ValueError("transcripts_on_demand needs transcripts shown")
    elif key == "channels":
        for settings in value.values():
            if (
                not isinstance(settings, dict)
                or set(settings) - {"visible", "intensity"}
                or ("visible" in settings and not isinstance(settings["visible"], bool))
                or ("intensity" in settings and not bounded(settings["intensity"], 100))
            ):
                raise ValueError("channels accepts visible (bool) and intensity (0..100)")
    elif key == "sliders":
        if set(value) - {"cell", "trx", "nbhd"}:
            raise ValueError("sliders accepts cell, trx and nbhd")
        for name, setting in value.items():
            if name == "trx":
                if (
                    not isinstance(setting, dict)
                    or set(setting) - {"size", "opacity", "value"}
                    or any(
                        # The size limit depends on the dataset's transcript scale,
                        # which only the browser knows; it checks that bound.
                        not bounded(
                            v, 150 if k == "opacity" else float("inf") if k == "size" else 100
                        )
                        for k, v in setting.items()
                    )
                ):
                    raise ValueError("trx accepts size, opacity (0..150) or value (0..100)")
            elif not bounded(setting, 100):
                raise ValueError(f"{name} must be between 0 and 100")


def _landscape_reproduction(state: dict | None) -> dict:
    """The supported subset of a captured Landscape's settings (not a full restore)."""
    if not state:
        return {}
    out: dict[str, Any] = {}
    if state.get("space"):
        out["space"] = state["space"]
    view = state.get("view_state") or {}
    if view.get("target") is not None and view.get("zoom") is not None:
        out["view"] = {"target": list(view["target"]), "zoom": view["zoom"]}
    if state.get("selected_genes"):
        out["genes"] = list(state["selected_genes"])
    elif state.get("color_by") == "cluster":
        out["clusters"] = list(state.get("selected_clusters") or [])
    for key in ("layers", "channels", "sliders", "image_source"):
        if key in state:
            out[key] = deepcopy(state[key])
    return out


def _clustergram_reproduction(state: dict | None) -> dict:
    """The supported subset of a captured Clustergram's settings (not a full restore)."""
    if not state:
        return {}
    out: dict[str, Any] = {}
    level = state.get("marker_level") or {}
    if level:
        out["marker_level"] = "all" if level.get("current") is None else level["current"]
    display = state.get("display") or {}
    if display.get("mode"):
        out["mode"] = display["mode"]
    if display.get("size"):
        out["size"] = display["size"]
    if "focused_row" in display:
        out["focus_gene"] = display["focused_row"] or ""
    # Observations list named orders and small crops only (see request_state); the
    # complete settings are in a saved view's ``state``.
    for key in ("view", "order", "crop"):
        if state.get(key):
            out[key] = deepcopy(state[key])
    return out


def _colors_from_adata(
    adata: Any,
    category: str | None,
    categories: list[str],
) -> dict[str, str]:
    """Map populations to colors from ``adata.uns[f"{category}_colors"]``.

    Colors are aligned to the categorical's ``categories`` order (scanpy
    convention) so they stay correct even for >9 categories where a string sort
    would not. Returns ``{}`` when no palette is available.
    """
    if adata is None or not category:
        return {}
    uns = getattr(adata, "uns", None)
    obs = getattr(adata, "obs", None)
    if uns is None or obs is None:
        return {}
    palette = uns.get(f"{category}_colors")
    if palette is None or category not in obs:
        return {}
    series = obs[category]
    source = (
        list(series.cat.categories.astype(str))
        if hasattr(series, "cat")
        else list(pd.unique(series.astype(str)))
    )
    mapping = {str(cat): palette[i] for i, cat in enumerate(source) if i < len(palette)}
    return {cat: mapping[cat] for cat in categories if cat in mapping}


def _composition_from_cells(
    data: Any,
    groupby: str,
    category: str | None,
    group_attrs: list[str] | None,
    color_adata: Any = None,
) -> dict[str, Any]:
    """Composition inputs from a cell-level AnnData/MuData: crosstab ``groupby`` x ``category``."""
    if category is None:
        raise ValueError("`category` is required with `groupby`")
    obs = getattr(data, "obs", None)
    if not isinstance(obs, pd.DataFrame):
        raise TypeError("`groupby` requires a cell-level AnnData or MuData")
    missing = [col for col in (groupby, category, *(group_attrs or [])) if col not in obs]
    if missing:
        raise KeyError(f"columns not found on obs: {missing}")

    counts = obs.groupby([groupby, category], observed=True).size().unstack(fill_value=0)
    counts.index = counts.index.astype(str)
    counts.columns = counts.columns.astype(str)
    group_sizes = counts.sum(axis=1)
    groups_x_pops = counts.div(group_sizes.where(group_sizes > 0, 1), axis=0)

    df = groups_x_pops.T.copy()
    meta_col = None
    if group_attrs:
        meta_col = obs.groupby(groupby, observed=True)[list(group_attrs)].first()
        meta_col.index = meta_col.index.astype(str)
        meta_col = meta_col.reindex(df.columns)
        categorical = [
            c for c in meta_col.columns if isinstance(meta_col[c].dtype, pd.CategoricalDtype)
        ]
        meta_col = meta_col.astype(dict.fromkeys(categorical, str))

    categories = list(counts.columns)
    return {
        "df": df,
        "meta_col": meta_col,
        "col_attr": list(group_attrs) if group_attrs else [],
        "colors": _colors_from_adata(data, category, categories)
        or _colors_from_adata(color_adata, category, categories),
        "normalized": True,
        "category": category,
        "col_weights": {str(name): float(n) for name, n in group_sizes.items()},
    }


def _composition_matrix_inputs(
    data: Any,
    modality: str = "population",
    category: str | None = None,
    color_adata: Any = None,
    group_attrs: list[str] | None = None,
    groupby: str | None = None,
) -> dict[str, Any]:
    """Build Matrix inputs for a composition Clustergram.

    Accepts a cell-level ``AnnData``/``MuData`` with ``groupby`` (cells are
    cross-tabulated into groups x ``category``), a ``MuData`` or any object
    exposing ``mod`` (reads ``modality``), an ``AnnData`` (obs = groups, var =
    populations), or a ``DataFrame`` (rows = groups, columns = populations).
    Returns a dict with:

    * ``df`` - populations x groups DataFrame (Clustergram row/col orientation)
    * ``meta_col`` - optional group (column) attribute table
    * ``colors`` - ``{population: hex}`` palette
    * ``normalized`` - default for ``composition_normalized``
    * ``category`` - resolved population category name
    * ``col_weights`` - optional ``{group: n_cells}`` true per-group magnitude,
      used to scale bar height in non-normalized ("counts") mode even when
      the displayed matrix itself holds proportions
    """
    if groupby is not None:
        return _composition_from_cells(data, groupby, category, group_attrs, color_adata)

    meta_col: pd.DataFrame | None = None
    collection_obs: pd.DataFrame | None = None
    col_weights: dict[str, float] = {}

    if isinstance(data, pd.DataFrame):
        groups_x_pops = data.copy()
        groups_x_pops.index = groups_x_pops.index.astype(str)
        groups_x_pops.columns = groups_x_pops.columns.astype(str)
        categories = list(groups_x_pops.columns)
        colors = _colors_from_adata(color_adata, category, categories)
        output = "proportion"
        resolved_category = category
    else:
        if hasattr(data, "mod"):  # MuData, or any object exposing modalities
            available = list(data.mod)
            if modality not in available:
                raise KeyError(
                    f"modality '{modality}' not found; available modalities: {available}"
                )
            adata = data.mod[modality]
            collection_obs = getattr(data, "obs", None)
        elif hasattr(data, "X") and hasattr(data, "var_names"):  # AnnData
            adata = data
        else:
            raise TypeError("data must be a MuData, AnnData, or DataFrame")

        matrix = adata.X.toarray() if hasattr(adata.X, "toarray") else np.asarray(adata.X)
        groups_x_pops = pd.DataFrame(
            np.nan_to_num(matrix.astype(float), nan=0.0),
            index=pd.Index(adata.obs_names.astype(str), name=adata.obs.index.name),
            columns=pd.Index(adata.var_names.astype(str), name=adata.var.index.name),
        )
        categories = list(groups_x_pops.columns)
        resolved_category = category or adata.uns.get("category")

        colors: dict[str, str] = {}
        if "color" in adata.var.columns:
            colors = {
                cat: str(col)
                for cat, col in zip(categories, adata.var["color"].astype(str), strict=False)
            }
        else:
            color_key = f"{resolved_category}_colors" if resolved_category else None
            if color_key and color_key in adata.uns:
                colors = {
                    cat: str(col)
                    for cat, col in zip(categories, list(adata.uns[color_key]), strict=False)
                }
        if not colors:
            colors = _colors_from_adata(color_adata, resolved_category, categories)
        output = str(adata.uns.get("output", "proportion"))

        # True per-group cell count, independent of `output`: population
        # matrices (e.g. `calc_nbhd_by_pop`) store it in obs["n_cells"], so
        # "counts" mode can scale bar height correctly even when `df` itself
        # holds proportions (every group's proportions sum to ~1.0 otherwise,
        # making non-normalized mode indistinguishable from normalized mode).
        n_cells_source = None
        if "n_cells" in adata.obs.columns:
            n_cells_source = adata.obs["n_cells"]
        elif collection_obs is not None and "n_cells" in collection_obs.columns:
            n_cells_source = collection_obs.reindex(adata.obs_names)["n_cells"]
        if n_cells_source is not None:
            col_weights = {
                str(name): float(n)
                for name, n in zip(adata.obs_names.astype(str), n_cells_source, strict=False)
                if pd.notna(n)
            }

    # Clustergram composition body: rows = populations, cols = groups.
    df = groups_x_pops.T.copy()
    df.index = df.index.astype(str)
    df.columns = df.columns.astype(str)

    if group_attrs:
        # Prefer the MuData's group-level obs (richer metadata) over the
        # modality's obs, which is usually just n_cells.
        source_obs = collection_obs if collection_obs is not None else None
        if source_obs is None and not isinstance(data, pd.DataFrame):
            source_obs = getattr(adata, "obs", None)  # type: ignore[name-defined]
        if source_obs is not None:
            missing = [c for c in group_attrs if c not in source_obs.columns]
            if missing:
                raise KeyError(f"group_attrs not found on obs: {missing}")
            meta_col = source_obs.loc[df.columns, list(group_attrs)].copy()
            meta_col.index = meta_col.index.astype(str)

    return {
        "df": df,
        "meta_col": meta_col,
        "col_attr": list(group_attrs) if group_attrs else [],
        "colors": colors,
        "normalized": output != "counts",
        "category": resolved_category,
        "col_weights": col_weights,
    }


class Yearbook(Screenshots, _RasterCapture, _StateSnapshots, _CellAttributes, CelldegaWidget):
    """
    Parallel views in a grid: portraits of cells, or of whole datasets.

    Where a :class:`Landscape` is one view under one camera, a Yearbook is a
    page of portraits, a view each. What they show is the Yearbook's
    ``entity``:

    - ``"cell"`` (the default): portraits of cells, zoomed-in views centered on
      the cells of ``cells``, ``selection`` or ``front_end_query``, paged by
      the grid. The portraits share their zoom but show different places. With
      several datasets (and ``entity="cell"``), the cells come from one dataset
      at a time, chosen in the dataset menu under IMG or by ``dataset_index``.
    - ``"dataset"``: portraits of whole datasets. A **multiverse Yearbook**
      (``multiverse=[...]``) shows one dataset across a multiverse of analysis
      approaches, a portrait per cell attribute, such as clusterings at several
      resolutions or the domains of several methods. Several datasets
      (``base_url``) make a portrait each, such as the sections of a cohort.
      The portraits share one camera: pan or zoom one and they all follow,
      each on its own dataset. A dataset portrait works like a Landscape, and
      links to a Clustergram as one does
      (:func:`celldega.viz.spatial_clustergram`).

    A Yearbook shows one of them at a time: several datasets in one color, or
    one dataset across a multiverse of attributes.

    The control panel works similarly to Landscape, showing gene and cell bars
    based on visible content.

    Args:
        base_url (str or list): The dataset's DegaFiles URL. A list of URLs, or
            of ``{"url", "label"}`` dicts, makes a portrait per dataset
            (``entity="dataset"``), titled by its label, or with
            ``entity="cell"`` portraits of cells from one dataset at a time.
            With ``datasets``, the folder that holds the datasets.
        datasets (list[str], optional): Datasets by name, in the folder
            ``base_url``: each dataset's DegaFiles are at
            ``f"{base_url}/{name}"``, or where its name replaces ``{dataset}``
            in ``base_url``. Several make a portrait each, titled by its name.
        entity (str, optional): What each portrait shows: ``"cell"`` or
            ``"dataset"``. Default: ``"dataset"`` with several datasets or with
            ``multiverse``, else ``"cell"``.
        multiverse (list[str] or dict, optional): The cell attributes
            (``adata.obs`` columns) of a multiverse Yearbook: one dataset, a
            portrait per attribute, each the result of a different algorithm or
            parameter setting. Each portrait is titled by its attribute and
            number of categories, and hovering a cell lists its category in
            every portrait. A dict, ``{title: attribute}``, titles the portraits,
            e.g. ``{"Leiden 0.5": "leiden_0.5"}``. Categories of different
            attributes are unrelated unless their colors are matched first
            (:func:`celldega.set.match_colors` writes
            ``adata.uns[f"{attr}_colors"]``). Transcripts and cell boundaries
            are drawn in every portrait, so the portraits share half the tiles
            one Landscape loads at a time (50): three portraits load them under
            8 tiles in view each, further in than a Landscape does. Not with
            ``cells``, ``selection`` or ``front_end_query``, which choose
            portraits of cells.
        color (str or list[str], optional): The cell attribute (``adata.obs``
            column) the cells are colored by. A list of several is a
            ``multiverse``. Default: ``cluster_attr``.
        dataset_index (int, optional): With portraits of cells from several
            datasets, the position in ``base_url`` of the dataset shown.
            Assign another to switch datasets from Python. ``selected_cells``
            then holds the marks of the dataset shown. Default: 0.
        dataset_names (list[str], optional): Short names for the datasets of a
            ``base_url`` list.
        cells (list, optional): List of cell identifiers to display as portraits.
            If not provided and no query is given, random cells will be selected.
            With several datasets and ``cell_name_prefix``, obs names of any
            dataset: each dataset shows its own cells of the list.
        selected_cells (list[str], optional): IDs checked in the portrait grid.
            Independent of the portrait candidates in ``cells`` and the input
            ``selection``. Checked IDs persist across page and query changes.
            Assign a new list to update the checked portraits from Python.
        selection (Selection or dict or list, optional): Ordered selection of
            cells to display as portraits. Accepts a selection object exposing
            ``to_json()``/``to_dict()`` (e.g. a ``celldega.select``
            selection), a JSON-ready selection dict with ``ids``, or a plain
            list of cell ids. Yearbook uses its ids as the
            portrait cell order and stores the JSON-ready payload for provenance.
            Pass either ``selection`` or ``cells``, not both.
        genes (list[str], optional): Genes to highlight: their transcripts are
            shown in every portrait, each gene in its own color, as if typed
            into the gene search box (up to 20 genes). Use it to show a cell's
            own marker beside an unexpected gene, e.g. ``["EMCN", "NPHS2"]``.
            Assign a new list to change the highlighted genes from Python.
        front_end_query (dict, optional): Stateless query evaluated in the browser
            against DegaFiles (no Python/AnnData required). Supports the
            following formats:

            - Cluster only: ``{"cluster": {"attr": "leiden", "value": "8"}}``
              Returns random cells from the specified cluster.
            - Gene only: ``{"gene": "BRCA1"}``
              Returns cells ranked by gene expression (highest first).
            - Cluster + Gene: ``{"cluster": {"attr": "leiden", "value": "8"}, "gene": "BRCA1"}``
              Returns cells from the cluster ranked by gene expression.
            - Max cells: ``{"max_cells": 100}``
              Limits the number of cells returned (default: num_rows * num_cols * 10).

            (The former ``query`` argument is deprecated; it now maps to
            ``front_end_query``.)
        num_rows (int): Number of rows in the portrait grid. Alias: ``rows``.
        num_cols (int): Number of columns in the portrait grid. Alias: ``cols``.
        portrait_size_um (float): Size of each portrait in micrometers.
        portrait_gap (int): Gap between portraits in pixels. Default is 4.
        pixel_width (float, optional): Pixel width for scale bar calculation.
            If provided, a scale bar will be displayed.
        token (str, optional): Authentication token for data access.
        dataset_name (str, optional): Name to display in the UI.
        width (int): Widget width in pixels. 0 means 100%.
        height (int): Widget height in pixels.
        segmentation (str): Segmentation version to use. Default is "default".
        adata (AnnData, optional): AnnData object for cell metadata.
        cluster_attr (str, optional): The cell attribute whose categories are the
            clusters: the legend, the cell bars and a linked Clustergram's columns.
            Default: the first ``color``, else ``"leiden"``.
        cell_attr (list): List of cell attributes to extract from adata. Default:
            the ``color`` attributes, else ``["leiden"]``; ``color`` and
            ``cluster_attr`` are always included.
        cell_name_prefix (bool, optional): ``adata.obs_names`` are
            ``"<dataset>_<cell>"``, so one AnnData can describe several datasets
            whose cells share names (see :class:`Landscape`). Default: False.

    With ``entity="dataset"``, ``rows`` and ``cols`` default to a grid as square
    as fits the portraits, and one given alone gets as many of the other as
    needed. The portraits are not paged: the grid must have room for them all.

    Example::

        # Using an explicit list of cell ids
        yb = Yearbook(
            base_url="https://path-to-dataset",
            cells=["cell_1", "cell_2", "cell_3", "cell_4"],
            rows=2,
            cols=2,
            portrait_size_um=100,
        )

        # Using an ordered selection of cell ids from an AnnData
        selection = adata.obs_names[adata.obs["leiden"] == "5"][:4].tolist()
        yb = Yearbook(
            base_url="https://path-to-dataset",
            selection=selection,
            rows=2,
            cols=2,
        )

        # Using a stateless front-end query (no AnnData needed)
        yb = Yearbook(
            base_url="https://path-to-dataset",
            front_end_query={"gene": "BRCA1", "max_cells": 50},
            rows=2,
            cols=2,
            portrait_size_um=100,
        )

        # A multiverse Yearbook: one dataset, a portrait per clustering
        yb = Yearbook(
            base_url="https://path-to-dataset",
            adata=adata,
            multiverse=["leiden_0.5", "leiden_1", "leiden_2"],
        )

        # Portraits of cells from a cohort, one section at a time (the dataset
        # menu under IMG, or yb.dataset_index = 1)
        yb = Yearbook(
            base_url=cohort_url,
            datasets=["section_1", "section_2", "section_3"],
            entity="cell",
            front_end_query={"gene": "EPCAM"},
        )

        # Several datasets in one color: a portrait per section, each in a
        # folder of cohort_url named after it
        yb = Yearbook(
            base_url=cohort_url,
            datasets=["section_1", "section_2", "section_3"],
            adata=adata,
            color="cell_type",
            cell_name_prefix=True,
        )
    """

    _esm = _WIDGET_ESM
    #: What it shows; a Stack holds one kind (see celldega.viz.compose).
    view_kind = "spatial"
    component = traitlets.Unicode("Yearbook").tag(sync=True)

    base_url = traitlets.Unicode("").tag(sync=True)
    #: The datasets, ``[{"url", "label", "short_label"}, ...]``. Several make a
    #: portrait each (``entity="dataset"``), or portraits of cells from one at a
    #: time (``entity="cell"``, see ``dataset_index``).
    base_urls = traitlets.List(trait=traitlets.Dict(), default_value=[]).tag(sync=True)
    token = traitlets.Unicode("").tag(sync=True)
    creds = traitlets.Dict({}).tag(sync=True)

    #: What each portrait shows: ``"cell"`` or ``"dataset"`` (read-only after
    #: construction: the two draw differently).
    entity = traitlets.Enum(YEARBOOK_ENTITIES, default_value="cell").tag(sync=True)
    #: The cell attributes the cells are colored by: a portrait each when there are
    #: several (a multiverse Yearbook: ``entity="dataset"``, one dataset).
    color = traitlets.List(trait=traitlets.Unicode(), default_value=[]).tag(sync=True)
    #: Titles for the portraits of a multiverse Yearbook, by attribute
    #: (``multiverse={title: attribute}``).
    color_labels = traitlets.Dict({}).tag(sync=True)
    #: The dataset shown, by its position in ``base_urls``, when portraits of
    #: cells come from several datasets (one at a time; also chosen in the
    #: dataset menu under IMG). Assign another to switch.
    dataset_index = traitlets.Int(0).tag(sync=True)

    # Portraits of datasets link as a Landscape does (spatial_clustergram): a
    # Clustergram click, the clusters highlighted, a gene focused in Enrich.
    update_trigger = traitlets.Dict().tag(sync=True)
    selected_clusters = traitlets.List(trait=traitlets.Unicode(), default_value=[]).tag(sync=True)
    focused_gene = traitlets.Unicode("").tag(sync=True)

    # Cell list to display as portraits
    cells = traitlets.List(trait=traitlets.Unicode(), default_value=[]).tag(sync=True)

    # Checked portrait IDs, kept independently of the current candidates/page.
    selected_cells = traitlets.List(trait=traitlets.Unicode(), default_value=[]).tag(sync=True)

    # JSON-ready selector output used to populate cells and preserve provenance.
    selection = traitlets.Dict({}).tag(sync=True)

    # Genes whose transcripts every portrait highlights (as typed in the search box).
    genes = traitlets.List(trait=traitlets.Unicode(), default_value=[]).tag(sync=True)

    # Grid configuration
    num_rows = traitlets.Int(2).tag(sync=True)
    num_cols = traitlets.Int(3).tag(sync=True)

    # Portrait size in micrometers
    portrait_size_um = traitlets.Float(50.0).tag(sync=True)

    # For scale bar calculation
    pixel_width = traitlets.Float(default_value=None, allow_none=True).tag(sync=True)
    scale_bar_microns_per_pixel = traitlets.Float(default_value=None, allow_none=True).tag(
        sync=True
    )

    # Pagination
    current_page = traitlets.Int(0).tag(sync=True)

    # Display options
    dataset_name = traitlets.Unicode("").tag(sync=True)
    width = traitlets.Int(0).tag(sync=True)
    height = traitlets.Int(800).tag(sync=True)

    # Gap between portraits in pixels
    portrait_gap = traitlets.Int(4).tag(sync=True)

    # Segmentation version
    segmentation = traitlets.Unicode("default").tag(sync=True)

    # Zoom state (synced across all portraits)
    zoom_level = traitlets.Float(0).tag(sync=True)

    # Cell name prefix handling (same as Landscape)
    cell_name_prefix = traitlets.Bool(False).tag(sync=True)

    # Cell metadata (similar to Landscape)
    meta_cluster = traitlets.Dict({}).tag(sync=True)
    cell_attr = traitlets.List(
        trait=traitlets.Unicode(),
        default_value=["leiden"],
    ).tag(sync=True)

    # obs column driving the cluster color legend/meta_cluster_parquet key field
    cluster_attr = traitlets.Unicode("leiden").tag(sync=True)

    # Stateless front-end query, evaluated in the browser against DegaFiles
    # (no Python/AnnData required). Supports:
    #   {"cluster": {"attr": "leiden", "value": "8"}} - cells from cluster
    #   {"gene": "BRCA1"} - cells ranked by gene expression
    #   {"cluster": {"attr": "leiden", "value": "8"}, "gene": "BRCA1"} - cluster cells ranked by gene
    #   {"max_cells": 100} - limit number of cells returned (default: num_rows * num_cols * 10)
    front_end_query = traitlets.Dict({}).tag(sync=True)

    def __init__(self, **kwargs):
        # Support 'rows' and 'cols' as aliases for 'num_rows' and 'num_cols'
        if "rows" in kwargs and "num_rows" not in kwargs:
            kwargs["num_rows"] = kwargs.pop("rows")
        elif "rows" in kwargs:
            kwargs.pop("rows")  # Remove duplicate

        if "cols" in kwargs and "num_cols" not in kwargs:
            kwargs["num_cols"] = kwargs.pop("cols")
        elif "cols" in kwargs:
            kwargs.pop("cols")  # Remove duplicate
        # The grid asked for: portraits of datasets fill in what is not given.
        shape = (kwargs.get("num_rows"), kwargs.get("num_cols"))

        # `query` was renamed to `front_end_query` to disambiguate the stateless
        # browser query from Python-side cell selections.
        if "query" in kwargs:
            if "front_end_query" not in kwargs:
                warnings.warn(
                    "`query` is deprecated and was renamed to `front_end_query`.",
                    DeprecationWarning,
                    stacklevel=2,
                )
                kwargs["front_end_query"] = kwargs.pop("query")
            else:
                kwargs.pop("query")

        raw_base_url = kwargs.pop("base_urls", None) or kwargs.get("base_url", "")
        named = kwargs.pop("datasets", None)
        if named is not None:
            raw_base_url = _dataset_urls(raw_base_url, named)
        datasets = _base_urls_option(raw_base_url, kwargs.pop("dataset_names", None))
        if datasets:
            kwargs["base_url"] = datasets[0]["url"]
        kwargs["base_urls"] = datasets
        multiverse = kwargs.pop("multiverse", None)
        entity = kwargs.pop("entity", None)
        if multiverse is not None:
            if kwargs.get("color") is not None:
                raise ValueError(
                    "Pass multiverse or color, not both: multiverse names the "
                    "attributes shown, a portrait each."
                )
            kwargs["color"], kwargs["color_labels"] = _multiverse_option(multiverse)
            # One attribute is still a portrait of the whole dataset.
            entity = entity or "dataset"
        colors = _color_option(kwargs.pop("color", None))
        if entity is None:
            entity = "dataset" if len(datasets) > 1 or len(colors) > 1 else "cell"
        _check_yearbook_entity(entity, colors, datasets, kwargs)
        if not 0 <= kwargs.get("dataset_index", 0) < max(1, len(datasets)):
            raise ValueError(
                f"dataset_index takes 0 to {max(1, len(datasets)) - 1}, the position "
                "of a dataset in base_url."
            )

        selection = kwargs.pop("selection", None)
        if selection is not None:
            if kwargs.get("cells"):
                raise ValueError("Pass either `selection` or `cells`, not both.")

            selection_payload = _selection_to_payload(selection)
            kwargs["cells"] = [str(name) for name in selection_payload["ids"]]
            kwargs["selection"] = selection_payload
            kwargs["current_page"] = 0

        if kwargs.get("genes") is not None:
            kwargs["genes"] = [str(gene) for gene in kwargs["genes"]]

        adata = kwargs.pop("adata", None) or kwargs.pop("AnnData", None)
        pq_meta_cell = kwargs.pop("meta_cell_parquet", None)
        pq_meta_cluster = kwargs.pop("meta_cluster_parquet", None)

        meta_cell_df = kwargs.pop("meta_cell", None)
        meta_cluster = kwargs.pop("meta_cluster", None)
        meta_cluster_df = None

        if adata is not None:
            known = list(adata.obs.columns)
        elif isinstance(meta_cell_df, pd.DataFrame):
            known = list(meta_cell_df.columns)
        else:
            known = None
        given = "color" if multiverse is None else "multiverse"
        if colors and known is not None:
            missing = [name for name in colors if name not in known]
            colors = [name for name in colors if name in known]
            if not colors:
                raise ValueError(
                    f"Yearbook({given}=...) colors cells by adata.obs (or meta_cell) "
                    f"columns: {missing} not found."
                )
            if missing:
                warnings.warn(
                    f"Yearbook: {given} {missing} not found in adata.obs; showing the others.",
                    stacklevel=2,
                )

        # Attribute (obs column) driving the cluster legend: the first color,
        # else "leiden".
        cluster_attr = kwargs.pop("cluster_attr", None) or (colors[0] if colors else "leiden")
        cell_attr = kwargs.pop("cell_attr", None)
        cell_attr = list(colors or ["leiden"]) if cell_attr is None else list(cell_attr)
        for name in [*colors, cluster_attr]:
            if name not in cell_attr:
                cell_attr.append(name)
        cell_attr_colors: dict = {}

        if entity == "dataset":
            portraits = len(datasets) if len(datasets) > 1 else max(1, len(colors))
            for n in shape:
                if n is not None and not (
                    isinstance(n, numbers.Integral) and not isinstance(n, bool) and n > 0
                ):
                    raise ValueError(f"rows and cols take positive integers, not {n!r}.")
            kwargs["num_rows"], kwargs["num_cols"] = _grid_shape(
                shape, portraits, "portraits", name="(rows, cols)"
            )
        kwargs["entity"] = entity
        kwargs["color"] = colors

        # Get cell_name_prefix setting (same as Landscape)
        cell_name_prefix_setting = kwargs.get("cell_name_prefix", False)
        # The AnnData's rows sent, with each row's dataset when it covers several.
        meta_cell_sent = None

        def _df_to_bytes(df):
            import io

            import pyarrow as pa
            import pyarrow.parquet as pq

            df.columns = df.columns.map(str)
            buf = io.BytesIO()
            pq.write_table(pa.Table.from_pandas(df), buf, compression="zstd")
            return buf.getvalue()

        if adata is not None:
            # Never mutate the caller's AnnData, and key cell metadata by
            # obs_names (not a `cell_id` column) so it matches the DegaFiles
            # cell_metadata `name` column — see Landscape for the full rationale.
            obs = adata.obs

            cell_attr = [c for c in cell_attr if c in obs.columns]
            meta_cell_df = obs[cell_attr].copy()
            cell_attr_colors = _obs_category_colors(
                adata, [c for c in cell_attr if c not in (cluster_attr, "color")]
            )

            if meta_cell_df.index.name is None:
                meta_cell_df.index.name = "cell_id"

            # Keyed by DegaFiles cell name. With cell_name_prefix, obs names are
            # "<dataset>_<cell>": portraits of cells from one dataset keep its rows
            # (prefix dataset_name); several datasets (portraits of datasets, or
            # of cells from one dataset at a time) find each row's dataset as a
            # Landscape does.
            several = entity == "dataset" or len(datasets) > 1
            cell_names = _CellNames(
                obs.index,
                datasets if several else (),
                kwargs.get("dataset_name") or "",
                enabled=cell_name_prefix_setting,
            )
            if several:
                cell_names.record_prefixes(datasets)
            meta_cell_df = cell_names.frame(meta_cell_df)
            meta_cell_sent = cell_names.with_dataset(meta_cell_df)

            if cluster_attr in obs.columns:
                cluster_counts = cell_names.counts(obs[cluster_attr])
                colors = adata.uns.get(f"{cluster_attr}_colors")

                # backup color definition (deterministic HSV; no scanpy call)
                if colors is None:
                    n = len(cluster_counts)
                    colors = [_hsv_to_hex(i / n) for i in range(n)]

                meta_cluster_df = pd.DataFrame(
                    {
                        "color": list(colors)[: len(cluster_counts)],
                        "count": cluster_counts.values,
                    },
                    index=cluster_counts.index,
                )

                pq_meta_cluster = _df_to_bytes(meta_cluster_df)

        if isinstance(meta_cell_df, pd.DataFrame):
            sent = meta_cell_df if meta_cell_sent is None else meta_cell_sent
            pq_meta_cell = _df_to_bytes(sent.reset_index())

        if isinstance(meta_cluster, pd.DataFrame):
            pq_meta_cluster = _df_to_bytes(meta_cluster.reset_index())
            kwargs.pop("meta_cluster", None)
            meta_cluster_df = meta_cluster

        parquet_traits = {}
        if pq_meta_cell is not None:
            parquet_traits["meta_cell_parquet"] = traitlets.Bytes(pq_meta_cell).tag(sync=True)
        if pq_meta_cluster is not None:
            parquet_traits["meta_cluster_parquet"] = traitlets.Bytes(pq_meta_cluster).tag(sync=True)

        if parquet_traits:
            self.add_traits(**parquet_traits)

        # In the state the widget opens with (see Landscape.__init__).
        kwargs.update(cell_attr=cell_attr, cluster_attr=cluster_attr)
        if cell_attr_colors:
            kwargs["cell_attr_colors"] = cell_attr_colors
        super().__init__(**kwargs)

        # store DataFrames locally without syncing to the frontend
        self.meta_cell = meta_cell_df
        if meta_cluster_df is not None:
            self.meta_cluster_df = meta_cluster_df

        self._listen_for_raster()
        self._listen_for_state()
        self._listen_for_pics()

    @traitlets.validate("dataset_index")
    def _valid_dataset_index(self, proposal):
        """The dataset shown is one of ``base_urls``."""
        value = proposal["value"]
        count = max(1, len(self.base_urls))
        if not 0 <= value < count:
            raise traitlets.TraitError(
                f"dataset_index takes 0 to {count - 1}, the position of a dataset in base_url."
            )
        return value

    def get_selected_cells(self, adata=None):
        """Return checked IDs, or a copied AnnData subset in its original row order."""
        ids = list(self.selected_cells)
        if adata is None:
            return ids
        return adata[adata.obs_names.isin(ids)].copy()

    @property
    def total_pages(self):
        """Calculate total number of pages based on cells and grid size."""
        portraits_per_page = self.num_rows * self.num_cols
        return max(1, -(-len(self.cells) // portraits_per_page))  # Ceiling division

    def next_page(self):
        """Navigate to next page."""
        if self.current_page < self.total_pages - 1:
            self.current_page += 1

    def prev_page(self):
        """Navigate to previous page."""
        if self.current_page > 0:
            self.current_page -= 1

    def go_to_page(self, page):
        """Navigate to a specific page."""
        self.current_page = max(0, min(page, self.total_pages - 1))


class Clustergram(Screenshots, _RasterCapture, _StateSnapshots, CelldegaWidget):
    """Interactive clustered heatmap of a :class:`celldega.clust.Matrix`.

    Shows the matrix with its row and column dendrograms, category tracks and
    controls to reorder, zoom, crop and re-cluster in the browser. Clicking a row
    (such as a gene) or a column (such as a cluster) reports it in
    ``click_info``, which linked widgets follow: a Landscape colors cells by the
    clicked gene or highlights the clicked cluster. Cutting a dendrogram selects
    a group of rows or columns. With ``manual_col_cat`` / ``manual_row_cat``,
    columns and rows can be labeled by hand (for example with cell types); the
    labels sync back to Python in ``manual_cat``.

    Example::

        mat = dega.clust.Matrix(adata, groupby="leiden")
        mat.cluster()
        cgm = dega.viz.Clustergram(matrix=mat, width=500, height=500)
        dega.viz.spatial_clustergram(landscape, cgm)  # link it to a Landscape

    Matrix slices (browser is source of truth for ``net_mat``)
        On row/column label and matrix-cell clicks, the front-end first updates
        ``click_info`` (interaction only), then emits :attr:`matrix_slice_request` so
        the handler fills :attr:`matrix_slice_result` with axis or cell data
        (``slice_kind``, ``entries``, ``matrix_convention``, etc.). Link another
        widget's trait with ``jslink((cgm, "matrix_slice_result"), ...)`` to consume
        slices without a Python round-trip.

        Use :meth:`request_matrix_slice` to dispatch a non-blocking request, or
        ``await`` :meth:`request_matrix_slice_async` when you need the response in
        Python (both require a **live kernel**).

        **jslink:** Only traits sync between models. For linked custom widgets, mirror
        ``matrix_slice_result``; Python does not run in standalone exported HTML.

    Python access to the same matrix
        If constructed with ``matrix=``, use :meth:`matrix_dataframe` for the underlying
        ``pandas.DataFrame``.

    Several matrices
        Pass ``matrix={"Gene expression": expression, "Neighborhood enrichment":
        enrichment}`` to show different matrices about the same objects (for
        example clusters by genes, and clusters by clusters) in one Clustergram.
        A small dropdown switches between them in the browser, with no kernel
        needed, and each matrix keeps its own zoom, order and marker level. Set
        :attr:`active_matrix` (or ``apply_state({"matrix": name})``) to switch from
        Python. Each Matrix's ``description`` shows when hovering its name, and
        Clerk reads it. Manual categories (e.g. cell types of clusters) follow the
        objects across matrices: labels of the first matrix's clusters also show
        on any other axis of clusters, and :attr:`manual_cat` stays in the first
        matrix's rows and columns.

        Example::

            cgm = dega.viz.Clustergram(
                matrix={"Gene expression": expression, "Neighborhood enrichment": enrichment},
                manual_col_cat="cell_type",
            )
            cgm.active_matrix = "Neighborhood enrichment"
    """

    _esm = _WIDGET_ESM
    _registry_namespace = "matrix"

    #: One entry per matrix when the Clustergram holds several (``matrix={name:
    #: Matrix}``): its name, description and data, as sent to the browser, which
    #: switches between them without the kernel. Empty for a single matrix.
    matrices = traitlets.List(default_value=[]).tag(sync=True)
    #: The matrix on screen, by name, when there are several (``""`` otherwise).
    #: Set it to switch, as the dropdown does.
    active_matrix = traitlets.Unicode("").tag(sync=True)

    # --- core traits used by JS -------------------------------------------------
    value = traitlets.Int(0).tag(sync=True)
    #: What it shows; a Stack holds one kind (see celldega.viz.compose).
    view_kind = "data"
    component = traitlets.Unicode("Matrix").tag(sync=True)

    network = traitlets.Dict({}).tag(sync=True)
    network_meta = traitlets.Dict({}).tag(sync=True)

    width = traitlets.Int(500).tag(sync=True)
    height = traitlets.Int(500).tag(sync=True)

    # Multipliers for the row/column label text. Column labels default a
    # little smaller so longer category names remain readable when zoomed in.
    row_label_scale = traitlets.Float(1.0).tag(sync=True)
    col_label_scale = traitlets.Float(0.8).tag(sync=True)

    click_info = traitlets.Dict({}).tag(sync=True)

    #: Set by Python (or another front-end) to request ``{req_id, op, ...}``:
    #: ``row``/``col`` use ``index``; ``cell`` uses ``row``/``col``; ``row_col``
    #: uses ``row_index``/``col_index`` and optional ``max_entries``. The Matrix
    #: front-end writes the slice into :attr:`matrix_slice_result`.
    matrix_slice_request = traitlets.Dict(default_value={}).tag(sync=True)

    #: Populated by the Matrix front-end in response to :attr:`matrix_slice_request`.
    matrix_slice_result = traitlets.Dict(default_value={}).tag(sync=True)

    def request_state(
        self,
        rows: str | Sequence[str] = "viewport",
        cols: str | Sequence[str] = "viewport",
        *,
        max_rows: int = 50,
        max_cols: int = 50,
        extra_rows: Sequence[str] = (),
        extra_cols: Sequence[str] = (),
        include_values: bool = True,
        markers: dict | None = None,
    ) -> int:
        """Ask the browser for bounded scientific observations of this Clustergram.

        The snapshot reports, by name and in display order: the chosen rows and
        columns, each axis's order, the marker level (DIM slider), the dendrogram
        groups at the current cut, row/column attributes for the chosen items, the
        selection (clicked label, selected genes, dendrogram group, Enrich term
        genes, crop), and the values (and dot sizes) for the chosen rows x columns.
        Everything is bounded: an explicit (custom or attribute) order is labeled
        rather than listed, and a crop of more than 100 names is counted. Complete
        replay settings come with a saved view (:meth:`request_snapshot`).

        Capture is asynchronous: the reply sets :attr:`latest_state`, or
        :attr:`state_error` on failure. ``observe`` :attr:`latest_state` or read it
        in a later cell; a cell that requests a snapshot can't wait for it.

        Args:
            rows: ``"viewport"`` (rows on screen), ``"ranked"`` (the top of the
                current order, after any crop or marker-level filter), or a list of
                row names.
            cols: Same for columns.
            max_rows: Cap on reported rows.
            max_cols: Cap on reported columns.
            extra_rows: Row names to add after the main selection (e.g. genes asked
                about that aren't on screen); listed in ``rows["added"]``.
            extra_cols: Same for columns.
            include_values: Include the value and dot-size block.
            markers: Also report ranked markers (``rank_genes_groups``) per cluster,
                read from the front end without changing the view:
                ``{"clusters": ["4", "5"], "n": 25}`` (``clusters`` defaults to all).
                Lands in ``latest_state["cluster_markers"]``.

        Returns:
            int: The id of this request.
        """

        def _axis(spec):
            if isinstance(spec, str):
                if spec not in ("viewport", "ranked"):
                    raise ValueError("rows/cols must be 'viewport', 'ranked', or a list of names")
                return spec
            return [str(name) for name in spec]

        def _markers(spec):
            if not spec:
                return None
            if not isinstance(spec, dict):
                raise ValueError("markers must be a dict like {'clusters': ['<cluster>'], 'n': 25}")
            clusters = spec.get("clusters")
            return {
                "clusters": None if clusters is None else [str(c) for c in clusters],
                "n": int(spec.get("n", 10)),
            }

        return self._send_state_request(
            {
                "rows": _axis(rows),
                "cols": _axis(cols),
                "max_rows": int(max_rows),
                "max_cols": int(max_cols),
                "extra_rows": [str(name) for name in extra_rows],
                "extra_cols": [str(name) for name in extra_cols],
                "include_values": bool(include_values),
                "markers": _markers(markers),
            }
        )

    #: Keys :meth:`apply_state` understands (the setter half of the Clustergram's API).
    APPLY_STATE_KEYS = (
        "matrix",
        "marker_level",
        "mode",
        "size",
        "focus_gene",
        "categories",
        "annotations",
        "dendrogram",
        "selection",
        "view",
        "order",
        "crop",
    )

    def apply_state(self, changes: dict, *, dry_run: bool = False) -> list[str]:
        """Change what the Clustergram shows, as its controls would.

        Input structure is validated here, so mistakes raise in the calling cell.
        Availability (names, orders, controls) is checked in the browser, which then
        applies the changes; check :meth:`get_apply_result` with
        :attr:`apply_request_id` in a later cell, or observe ``apply_capture_id`` and
        ``apply_error``. Runtime failures may leave partial changes.

        Args:
            changes: Any of:

                - ``matrix``: for a Clustergram with several matrices, the one to
                  show (by name), switched to before the other changes apply; they
                  then refer to that matrix's rows and columns.
                - ``marker_level``: marker genes per cluster (the DIM slider), snapped
                  to the nearest precomputed level, or ``"all"`` for every row.
                - ``mode``: ``"heatmap"`` or ``"dotplot"``.
                - ``size``: ``"prop"`` (dot size by e.g. fraction expressing) or
                  ``"unit"`` (full-size marks), like the PROP / UNIT buttons.
                - ``focus_gene``: a row name to zoom to and bold, like the search
                  box; ``""`` clears it.
                - ``categories``: manual categories, as for :meth:`set_categories`:
                  ``{"values": {"<name>": "<category>"}, "axis": "col", "attribute":
                  "cell_type", "colors": {...}, "replace": False}``. Only the names
                  given change.
                - ``annotations``: ``{"row": spec, "col": spec}`` replacing each
                  given axis's manual annotations, where spec is ``{"attribute",
                  "values", "colors"}`` or ``None`` (clears the axis). Not with
                  ``categories``.
                - ``dendrogram``: ``{"row": 35, "col": 65}`` cut percentages (0-100).
                - ``selection``: any of ``rows``, ``cols``, ``genes``,
                  ``highlighted_genes`` (lists of names) and ``dendrogram``
                  (``{"axis", "members"}``, a group that exists at the current cut,
                  or ``{"axis", "name"}`` with the name ``get_state`` lists it under).
                - ``view``: ``{"target": [x, y], "zoom": [x_zoom, y_zoom]}``.
                - ``crop``: ``{"row": [...names], "col": None}``; None clears an axis.
                - ``order``: per axis, a named order (``"clust"``, ``"rank"``,
                  ``"rankvar"``, ``"ini"``, ``"alpha"``) or every name in display order.
            dry_run: Check ``changes`` and return what they would do, without
                changing anything (not even the matrix shown).

        Returns:
            list[str]: What was submitted, e.g. ``"DIM -> 10 markers per cluster"``;
            not confirmation that the browser applied it.

        Raises:
            ValueError: For an unknown key or an invalid value (nothing changes).
        """
        if not isinstance(changes, dict):
            raise ValueError("changes must be a dict")
        unknown = sorted(set(changes) - set(self.APPLY_STATE_KEYS))
        if unknown:
            raise ValueError(
                f"Unknown Clustergram setting(s): {unknown}; supported: {list(self.APPLY_STATE_KEYS)}"
            )

        target = self._target_matrix(changes.get("matrix"))
        target_rows, target_cols = self._matrix_axis_names(target)
        navigation = _validate_clustergram_controls(
            self, changes, row_names=target_rows, col_names=target_cols
        )
        updates: list[tuple[str, Any, str]] = []
        if "matrix" in changes and target != self.active_matrix:
            updates.append(("active_matrix", target, f"matrix -> {target}"))
        if "marker_level" in changes:
            level = changes["marker_level"]
            if level is None or str(level).lower() == "all":
                updates.append(("rank_dim", 0, "DIM -> all rows"))
            else:
                try:
                    n = int(level)
                except (TypeError, ValueError):
                    raise ValueError(
                        f"marker_level must be a number or 'all', not {level!r}"
                    ) from None
                if n <= 0:
                    raise ValueError("marker_level must be positive (or 'all')")
                updates.append(("rank_dim", n, f"DIM -> {n} markers per cluster"))
        if "mode" in changes:
            mode = changes["mode"]
            if mode not in ("heatmap", "dotplot"):
                raise ValueError("mode must be 'heatmap' or 'dotplot'")
            updates.append(("viz_mode", mode, f"mode -> {mode}"))
        if "size" in changes:
            size = str(changes["size"]).lower()
            if size not in ("prop", "unit"):
                raise ValueError("size must be 'prop' or 'unit'")
            updates.append(("dot_size_encoded", size == "prop", f"dot size -> {size.upper()}"))
        if "focus_gene" in changes:
            gene = str(changes["focus_gene"] or "")
            if gene and target_rows and gene not in target_rows:
                raise ValueError(f"{gene!r} is not a row of this Clustergram")
            updates.append(("focused_gene", gene, f"zoomed to {gene}" if gene else "cleared focus"))

        categories = changes.get("categories")
        if categories is not None:
            if not isinstance(categories, dict) or not isinstance(categories.get("values"), dict):
                raise ValueError(
                    "categories must be like {'values': {'<name>': '<category>'}, 'axis': 'col'}"
                )
            category_kwargs = {
                key: categories[key]
                for key in ("axis", "attribute", "colors", "replace")
                if key in categories
            }
            category_axis, category_attribute = self._category_target(
                category_kwargs.get("axis", "col"), category_kwargs.get("attribute")
            )
            self._check_category_names(category_axis, categories["values"])

        described = [description for *_, description in updates]
        browser = deepcopy(changes)
        if categories is not None:
            browser["categories"] = {**categories, "attribute": category_attribute}
            described.append(f"submitted {category_axis} categories ({category_attribute})")
        described.extend(f"updated {key}" for key in navigation)
        if dry_run:
            return described
        if target != self.active_matrix:
            # Switch here too, so Python (to_cluster, Clerk) follows at once; the
            # browser switches before applying the other changes.
            self.active_matrix = target
        self._send_apply_request(browser)
        return described

    # Manual-category setter replies (see set_categories), Python-side only.
    categories_error = traitlets.Unicode("")

    def _category_target(self, axis: str, attribute: str | None) -> tuple[str, str]:
        """The axis and manual attribute a category assignment goes to."""
        if axis not in ("row", "col"):
            raise ValueError("axis must be 'row' or 'col'")
        if attribute:
            return axis, str(attribute)
        try:
            config = json.loads(self.manual_cat_config or "{}")
        except json.JSONDecodeError:
            config = {}
        configured = (config.get(axis) or {}).get("attribute")
        if configured and configured not in ("True", "False"):
            return axis, str(configured)
        flag = self.manual_col_cat if axis == "col" else self.manual_row_cat
        if flag and flag not in ("True", "False"):
            return axis, str(flag)
        raise ValueError(
            f"no manual {axis} category is set up; pass attribute=... (e.g. 'cell_type')"
        )

    def _check_category_names(self, axis: str, values: dict) -> None:
        # Manual categories are kept in the first matrix's rows and columns.
        rows, cols = self._matrix_axis_names(self._primary_matrix_name())
        known = cols if axis == "col" else rows
        unknown = [str(name) for name in values if known and str(name) not in known]
        if unknown:
            raise ValueError(f"not {axis} names of this Clustergram: {unknown[:10]}")

    def set_categories(
        self,
        values: dict,
        *,
        axis: str = "col",
        attribute: str | None = None,
        colors: dict | None = None,
        replace: bool = False,
    ) -> int:
        """Assign manual categories, as the category editor would.

        For example ``cgm.set_categories({"4": "Goblet cells", "5": "Plasma cells"})``
        labels clusters 4 and 5 in the Clustergram's manual column category. The
        browser updates the category strips, bars and labels, and syncs the result back
        to :attr:`manual_cat` (and so to ``col_manual_df`` / ``row_manual_df``).

        Args:
            values: ``{row or column name: category}``; an empty category removes the
                assignment.
            axis: ``"col"`` (default) or ``"row"``.
            attribute: The manual attribute, e.g. ``"cell_type"``. Defaults to the one
                set up with ``manual_col_cat`` / ``manual_row_cat``; passing one turns
                manual categories on for that axis.
            colors: Optional ``{category: hex}``. New categories otherwise get the
                editor's next distinct color.
            replace: Clear the axis's other assignments first.

        Returns:
            int: The id of this request.
        """
        axis, attribute = self._category_target(axis, attribute)
        self._check_category_names(axis, values)
        values = {str(k): (None if v in (None, "") else str(v)) for k, v in values.items()}
        colors = {str(k): str(v) for k, v in (colors or {}).items()}
        self._category_request_id = getattr(self, "_category_request_id", 0) + 1
        self.send(
            {
                "event": "set_categories",
                "id": self._category_request_id,
                "axis": axis,
                "attribute": attribute,
                "values": values,
                "colors": colors,
                "replace": bool(replace),
            }
        )
        # Also in the synced state, so they show when a Clustergram not displayed yet
        # is (e.g. a reopened Clerk case); a displayed one syncs its own back.
        self._seed_categories(axis, attribute, values, colors, replace=replace)
        return self._category_request_id

    def _seed_categories(
        self, axis: str, attribute: str, values: dict, colors: dict, *, replace: bool
    ) -> None:
        """Write category assignments into :attr:`manual_cat` (and switch the axis's
        manual category on), as the browser would after applying them."""
        flag = f"manual_{axis}_cat"
        if not getattr(self, flag):
            setattr(self, flag, attribute)
        try:
            config = json.loads(self.manual_cat_config or "{}") or {}
        except json.JSONDecodeError:
            config = {}
        if (config.get(axis) or {}).get("attribute") != attribute:
            config[axis] = {
                **(config.get(axis) or {"preferred": [], "locked": True}),
                "attribute": attribute,
            }
            config.setdefault("row" if axis == "col" else "col", None)
            self.manual_cat_config = json.dumps(config)
        payload = self.manual_cat_dict
        axis_payload = payload.get(axis) or {}
        # One manual attribute per axis, as in the browser.
        spec = axis_payload.get(attribute) or {}
        current = {} if replace else dict(spec.get("values") or {})
        for name, value in values.items():
            if value is None:
                current.pop(name, None)
            else:
                current[name] = value
        payload[axis] = {
            attribute: {"values": current, "colors": {**(spec.get("colors") or {}), **colors}}
        }
        payload.setdefault("row" if axis == "col" else "col", {})
        self.manual_cat = json.dumps(payload)

    def _on_categories_msg(self, _widget, content, _buffers) -> None:
        if not isinstance(content, dict):
            return
        if content.get("event") == "categories_error":
            self.categories_error = str(content.get("error") or "set_categories failed")
        elif content.get("event") == "categories_set":
            self.categories_error = ""

    # Dendrogram-cut state driven by the front-end slider, keyed by axis, e.g.
    # {"row": {"n_clusters": 5}} or {"col": {"threshold": 0.42}}. Read by
    # `to_cluster` to turn the interactive slider position into flat labels.
    dendro_cut = traitlets.Dict({}).tag(sync=True)

    # Generic row/col selection traitlets
    selected_rows = traitlets.List(default_value=[]).tag(sync=True)
    selected_cols = traitlets.List(default_value=[]).tag(sync=True)

    # Legacy traitlet for gene selection (copied from selected_rows when row entity is 'gene')
    selected_genes = traitlets.List(default_value=[]).tag(sync=True)
    # Gene set intended for enrichment. Unlike selected_genes, a single row
    # label click does not overwrite this value. Keeping the two concerns
    # separate makes browser-only widget links match live Python behavior.
    enrichment_genes = traitlets.List(default_value=[]).tag(sync=True)
    enrichment_source_label = traitlets.Unicode("").tag(sync=True)
    row_enrich_enabled = traitlets.Bool(True).tag(sync=True)
    col_enrich_enabled = traitlets.Bool(False).tag(sync=True)
    # A gene selected in Enrich. The Clustergram front-end centers its matching
    # row without replacing the current enrichment gene set.
    focused_gene = traitlets.Unicode("").tag(sync=True)
    # Genes to visually highlight (blue row labels), e.g. the members of an
    # enriched term selected in a linked Enrich widget. Matched
    # case-insensitively against row names. Deliberately separate from
    # ``selected_genes``, which *feeds* enrichment input — reusing it would
    # loop the linkage.
    highlighted_genes = traitlets.List(default_value=[]).tag(sync=True)
    #: Columns drawn with blue labels: e.g. the clusters highlighted in a linked
    #: Landscape (see `spatial_clustergram`), or columns shift-clicked here.
    highlighted_cols = traitlets.List(default_value=[]).tag(sync=True)
    #: Snapshot cards open their view through these, in the browser (see Landscape).
    view_request = traitlets.Dict({}).tag(sync=True)
    view_result = traitlets.Dict({}).tag(sync=True)
    _JS_VIEW_LINK = True
    #: Upper bound on the gene set a column click sends to enrichment.
    top_n_genes = traitlets.Int(50).tag(sync=True)

    #: Share of the *visible* rows a column click sends to enrichment, as a
    #: percentage, capped by :attr:`top_n_genes`. Percentage rather than a flat
    #: count because under a reduced :attr:`rank_dim` view a fixed "top 50"
    #: can be the entire view, which enriches a gene set against itself. A
    #: floor of 5 genes applies so very narrow views still say something.
    top_gene_percent = traitlets.Float(10.0).tag(sync=True)

    #: Column-click marker candidates must be strictly above this matrix value.
    #: ``0`` is a natural default after row z-scoring: only genes enriched in
    #: the clicked column are sent to Enrich. Set to ``None`` to disable.
    top_gene_min_value = traitlets.Float(0.0, allow_none=True).tag(sync=True)

    #: Active precomputed level: markers per group, or total rows for metric views.
    #: ``0`` (default) means the full matrix. Set to one of the levels
    #: precomputed by ``Matrix.cluster(view=...)`` to open already reduced; the
    #: front end snaps to the nearest available level and writes the applied
    #: value back. Has no effect when the matrix carries no views.
    rank_dim = traitlets.Int(0).tag(sync=True)

    row_names = traitlets.List(default_value=[]).tag(sync=True)
    col_names = traitlets.List(default_value=[]).tag(sync=True)

    # backend-only DataFrames derived from `manual_cat`
    row_manual_df = traitlets.Instance(pd.DataFrame, allow_none=True)
    col_manual_df = traitlets.Instance(pd.DataFrame, allow_none=True)
    row_manual_colors_df = traitlets.Instance(pd.DataFrame, allow_none=True)
    col_manual_colors_df = traitlets.Instance(pd.DataFrame, allow_none=True)

    # Flags that control whether manual categories are shown in the UI.
    manual_row_cat = ManualAttributeTrait(default_name=_DEFAULT_MANUAL_ATTRIBUTE_TITLES["row"]).tag(
        sync=True
    )
    manual_col_cat = ManualAttributeTrait(default_name=_DEFAULT_MANUAL_ATTRIBUTE_TITLES["col"]).tag(
        sync=True
    )

    # Global color registry (JS may write here; Python can also seed it)
    category_colors = traitlets.Dict(default_value={}).tag(sync=True)

    # Colors for value (numeric) attributes: {"positive": "#color", "negative": "#color"}
    # Default: gray for positive, orange for negative
    value_colors = traitlets.Dict(default_value={"positive": "#a9a9a9", "negative": "#ffa500"}).tag(
        sync=True
    )

    # Canonical manual category payload as JSON string.
    manual_cat = traitlets.Unicode("{}").tag(sync=True)

    # Small JSON object describing default attribute names, preferred
    # categories, etc.
    manual_cat_config = traitlets.Unicode("{}").tag(sync=True)

    # How each matrix cell encodes its value / how the body is drawn:
    #   "heatmap"     - color + opacity by value (classic; default)
    #   "dotplot"     - color/opacity by the main matrix (e.g. mean expression),
    #                   square/dot size by the secondary `dot_mat` (e.g. fraction of
    #                   cells expressing). Falls back to "heatmap" if no dot matrix.
    #   "composition" - column-wise stacked bars (rows = populations, cols = groups).
    #                   Only settable on a `Composition` instance; see
    #                   `_validate_viz_mode` below.
    # Changing this trait live re-encodes / rebuilds the body with a transition.
    viz_mode = traitlets.Unicode("heatmap").tag(sync=True)

    # Dotplot-only: whether dot size encodes the secondary `dot_mat` (True,
    # default) or is forced to a full tile, independent of color/opacity.
    dot_size_encoded = traitlets.Bool(True).tag(sync=True)

    # Composition body options (used when viz_mode == "composition").
    # Normalize each column to 100% (True) or keep raw counts (False).
    composition_normalized = traitlets.Bool(True).tag(sync=True)
    # Optional {population_name: hex} palette for stacked segments.
    composition_colors = traitlets.Dict(default_value={}).tag(sync=True)
    # Optional {group_name: n_cells} true per-group magnitude. Scales bar
    # height in non-normalized ("counts") mode even when the displayed matrix
    # holds proportions (e.g. `Composition(adata, groupby=...)`, which
    # normalizes each group to sum to 1).
    composition_col_weights = traitlets.Dict(default_value={}).tag(sync=True)

    #: Supported `viz_mode` values. "size" (square size ∝ value alone, full
    #: opacity) isn't supported — use "dotplot" instead, which covers the
    #: same "size encodes a value" idea via a proper secondary matrix.
    _VALID_VIZ_MODES = ("heatmap", "dotplot", "composition")

    @traitlets.validate("viz_mode")
    def _validate_viz_mode(self, proposal):
        """Composition mode is only supported through :class:`Composition`.

        The composition-specific traits above still have to live on
        `Clustergram` (the front end has no notion of a Python subclass, it
        only reads whatever traits are synced), but a plain `Clustergram`
        instance isn't a supported way to reach that body — use
        :class:`Composition`, which handles building the right `Matrix` shape
        and reorder semantics for it.
        """
        value = proposal["value"]
        if value not in self._VALID_VIZ_MODES:
            raise traitlets.TraitError(
                f"viz_mode={value!r} is not supported; use one of {self._VALID_VIZ_MODES}."
            )
        if value == "composition" and not isinstance(self, Composition):
            raise traitlets.TraitError(
                "viz_mode='composition' is only supported via celldega.viz.Composition, "
                "not a plain Clustergram."
            )
        return value

    def __init__(self, **kwargs):
        """
        Parameters
        ----------
        parquet_data : dict, optional
            Pre-exported parquet payload from your matrix object.
        matrix : object, optional
            If provided and has .export_viz_parquet(), we'll call that. Or
            ``{name: Matrix}``: several matrices about the same objects, switched
            with a dropdown (the first is shown unless ``active_matrix`` names
            another).
        active_matrix : str, optional
            With several matrices, the one shown first.
        network : dict, optional
            Deprecated path, kept only for backwards-compatibility.
        """
        pq_data = kwargs.pop("parquet_data", None)
        explicit_name = kwargs.pop("name", None)
        explicit_registry_key = kwargs.pop("registry_key", None)

        if "network" in kwargs:
            warnings.warn(
                "`network` argument is deprecated. Use `matrix` or `parquet_data` instead.",
                DeprecationWarning,
                stacklevel=2,
            )

        manual_row_flag = kwargs.pop("manual_row_cat", "")
        manual_col_flag = kwargs.pop("manual_col_cat", "")

        # Store matrix reference for later use (e.g., multi-gene expression calculations)
        self._matrix = None
        # Several matrices (matrix={name: Matrix}): name -> Matrix, in dropdown order.
        # Set before the traits so validating active_matrix can read it.
        self._matrices: dict[str, Any] = {}
        initial_matrix = kwargs.pop("active_matrix", None)
        entries: list[dict] = []

        if pq_data is None:
            matrix = kwargs.pop("matrix", None)
            if isinstance(matrix, Mapping):
                named = _named_matrices(matrix)
                if len(named) == 1:
                    matrix = next(iter(named.values()))
                else:
                    active = str(initial_matrix) if initial_matrix else next(iter(named))
                    if active not in named:
                        raise ValueError(
                            f"active_matrix {active!r} is not one of the matrices: {list(named)}"
                        )
                    self._matrices = named
                    payloads = {key: m.export_viz_parquet() for key, m in named.items()}
                    entries = [_matrix_entry(key, named[key], payloads[key]) for key in named]
                    matrix = named[active]
                    pq_data = payloads[active]
                    initial_matrix = active
            if initial_matrix and not entries:
                raise ValueError("active_matrix needs several matrices: matrix={name: Matrix}")
            if matrix is not None:
                self._matrix = matrix  # Store reference for multi-gene calculations
                if pq_data is None:
                    pq_data = matrix.export_viz_parquet()
            elif "network" not in kwargs:
                raise ValueError(
                    "You must pass either `network`, `parquet_data`, or `matrix` (for fallback). "
                    "If both `network` and `matrix` are provided, `matrix` will be prioritized."
                )

        # Infer name from pq_data or network
        name = kwargs.get("network", {}).get("name", None)
        if pq_data is not None:
            meta = pq_data.get("meta", {})
            name = meta.get("name", name)
            kwargs.setdefault("network_meta", meta)

            # Entity info can be dict or string - serialize to JSON for frontend
            row_entity = pq_data.get("row_entity", {"entity": "gene", "attr": "name"})
            col_entity = pq_data.get("col_entity", {"entity": "cell", "attr": "leiden"})

            # Convert to JSON strings for syncing with JS
            row_entity_json = json.dumps(row_entity) if isinstance(row_entity, dict) else row_entity
            col_entity_json = json.dumps(col_entity) if isinstance(col_entity, dict) else col_entity

            # With several matrices the browser reads each one's data from
            # `matrices`, so the data traits stay empty rather than hold a copy.
            data = {} if entries else pq_data
            parquet_traits = {
                "mat_parquet": traitlets.Bytes(data.get("mat", b"")).tag(sync=True),
                # Optional secondary matrix for dot-plot size encoding (may be empty)
                "dot_mat_parquet": traitlets.Bytes(data.get("dot_mat", b"")).tag(sync=True),
                "row_nodes_parquet": traitlets.Bytes(data.get("row_nodes", b"")).tag(sync=True),
                "col_nodes_parquet": traitlets.Bytes(data.get("col_nodes", b"")).tag(sync=True),
                "row_linkage_parquet": traitlets.Bytes(data.get("row_linkage", b"")).tag(sync=True),
                "col_linkage_parquet": traitlets.Bytes(data.get("col_linkage", b"")).tag(sync=True),
                # Entity info as JSON strings
                "row_entity": traitlets.Unicode(row_entity_json).tag(sync=True),
                "col_entity": traitlets.Unicode(col_entity_json).tag(sync=True),
            }
            self.add_traits(**parquet_traits)

        if entries:
            kwargs["matrices"] = entries
            kwargs["active_matrix"] = initial_matrix
            # One registry key for the set, so it replaces only an identical set.
            name = "|".join(str((entry["meta"] or {}).get("name", "")) for entry in entries)

        if explicit_registry_key is not None:
            name = explicit_registry_key
        elif explicit_name is not None:
            name = explicit_name
        kwargs["manual_row_cat"] = manual_row_flag
        kwargs["manual_col_cat"] = manual_col_flag

        # A simple manual_cat_config from the flags, unless the caller passed one.
        # In the state the widget opens with (see Landscape.__init__): the front
        # end reads it once, as it first draws.
        config = {"row": None, "col": None}
        for axis, flag in (("row", manual_row_flag), ("col", manual_col_flag)):
            # The trait's name, not the flag: ``True`` means the default name
            # (``manual_cat``), not an attribute called "True".
            attribute = getattr(type(self), f"manual_{axis}_cat").validate(self, flag)
            if flag and attribute:
                config[axis] = {"attribute": attribute, "preferred": [], "locked": True}
        if (config["row"] is not None or config["col"] is not None) and kwargs.get(
            "manual_cat_config", "{}"
        ) in ("", "{}"):
            kwargs["manual_cat_config"] = json.dumps(config)

        # If a dot-size matrix came through and the caller didn't pick a mode,
        # default to the dot-plot encoding so the extra channel is shown.
        if pq_data is not None and pq_data.get("dot_mat") and "viz_mode" not in kwargs:
            kwargs["viz_mode"] = "dotplot"

        super().__init__(name=name, **kwargs)

        self._listen_for_state()
        self._listen_for_raster()
        self._listen_for_pics()
        self.on_msg(self._on_categories_msg)

        # Seed category_colors from network_meta (every matrix's, with several)
        base_colors = {}
        for entry in self.matrices:
            base_colors.update((entry.get("meta") or {}).get("global_cat_colors", {}))
        base_colors.update(self.network_meta.get("global_cat_colors", {}))
        if getattr(self, "category_colors", None):
            base_colors.update(self.category_colors)
        self._category_colors = base_colors
        self.category_colors = deepcopy(self._category_colors)

    # ------------------------------------------------------------------
    # Several matrices (matrix={name: Matrix})
    # ------------------------------------------------------------------
    @property
    def matrix_names(self) -> list[str]:
        """The names of this Clustergram's matrices, in dropdown order (empty for one)."""
        return list(self._matrices)

    def get_matrix(self, name: str | None = None):
        """The :class:`~celldega.clust.Matrix` shown under ``name``, by default the one
        on screen (``None`` for a Clustergram built from parquet data or a network)."""
        if name in (None, ""):
            return self._matrix
        return self._matrices[self._target_matrix(name)]

    @traitlets.validate("active_matrix")
    def _validate_active_matrix(self, proposal):
        value = str(proposal["value"] or "")
        names = list(getattr(self, "_matrices", None) or {})
        if not names:
            if value:
                raise traitlets.TraitError("this Clustergram has one matrix")
            return ""
        if value not in names:
            raise traitlets.TraitError(f"unknown matrix {value!r}; choose one of {names}")
        return value

    @traitlets.observe("active_matrix")
    def _on_active_matrix(self, change) -> None:
        """Follow the matrix on screen: its Matrix, entities and metadata."""
        matrices = getattr(self, "_matrices", None) or {}
        if change["new"] not in matrices:
            return
        # row_names and col_names are still those of the matrix the browser drew
        # last, until it has drawn this one (see _matrix_axis_names).
        self._axis_names_drawn = False
        self._matrix = matrices[change["new"]]
        entry = next((e for e in self.matrices if e.get("name") == change["new"]), None)
        if entry is None:
            return
        for key in ("row_entity", "col_entity"):
            if self.has_trait(key) and getattr(self, key) != entry[key]:
                setattr(self, key, entry[key])
        self.network_meta = entry.get("meta") or {}

    @traitlets.observe("row_names", "col_names")
    def _on_axis_names(self, change) -> None:
        """The browser drew a matrix and reported its row and column names."""
        self._axis_names_drawn = True

    def _primary_matrix_name(self) -> str:
        """The first matrix: manual categories are kept in its rows and columns."""
        return next(iter(self._matrices), "")

    def _target_matrix(self, name: Any) -> str:
        """The matrix a change refers to: ``name``, or the one on screen."""
        if name in (None, ""):
            return self.active_matrix
        name = str(name)
        if not self._matrices:
            raise ValueError("this Clustergram has one matrix; 'matrix' applies to several")
        if name not in self._matrices:
            raise ValueError(f"unknown matrix {name!r}; choose one of {list(self._matrices)}")
        return name

    def _matrix_axis_names(self, name: str) -> tuple[list[str], list[str]]:
        """Row and column names of a matrix: from the browser for the one on screen
        (or a single matrix), else from its Matrix.

        After a switch (``active_matrix``) the browser's names are the last
        matrix's until it has drawn the new one, so the new one's come from its
        Matrix meanwhile: changes applied right after a switch are checked
        against the matrix they are for.
        """
        drawn = getattr(self, "_axis_names_drawn", True)
        if not self._matrices or (name == self.active_matrix and drawn):
            return list(map(str, self.row_names)), list(map(str, self.col_names))
        data = getattr(self._matrices[name], "data", None)
        if data is None:
            return [], []
        return list(map(str, data.index)), list(map(str, data.columns))

    def to_cluster(
        self,
        axis: str = "row",
        n_clusters: int | None = None,
        threshold: float | None = None,
        criterion: str | None = None,
    ) -> pd.Series:
        """Cut the dendrogram into flat cluster labels via the underlying Matrix.

        Thin wrapper over :meth:`celldega.clust.Matrix.cut_tree`. When neither
        ``n_clusters`` nor ``threshold`` is passed, the cut is read from the
        front-end dendrogram slider state in ``dendro_cut[axis]`` — a dict of
        ``{"n_clusters": int}`` or ``{"threshold": float}`` that the JS widget
        writes as the user drags the slider. Passing an explicit value overrides
        the slider.

        Args:
            axis: ``"row"`` or ``"col"`` — which dendrogram to cut.
            n_clusters: Target number of flat clusters (overrides the slider).
            threshold: Linkage-distance cutoff (overrides the slider).
            criterion: Explicit ``scipy`` ``fcluster`` criterion.

        Returns:
            A ``pd.Series`` of cluster labels indexed by the axis names.

        Raises:
            ValueError: If no Matrix is attached, or no cut is available from
                either the arguments or the front-end slider.
        """
        if self._matrix is None:
            raise ValueError("Clustergram has no Matrix reference; construct with matrix=...")
        if n_clusters is None and threshold is None:
            cut = (self.dendro_cut or {}).get(axis, {})
            n_clusters = cut.get("n_clusters")
            threshold = cut.get("threshold")
            if n_clusters is None and threshold is None:
                raise ValueError(
                    f"no cut for axis '{axis}': move the dendrogram slider or pass "
                    "n_clusters / threshold explicitly"
                )
        return self._matrix.cut_tree(
            axis=axis, n_clusters=n_clusters, threshold=threshold, criterion=criterion
        )

    @property
    def manual_cat_dict(self) -> dict:
        """Convenience accessor: parsed JSON from manual_cat."""
        try:
            return json.loads(self.manual_cat or "{}")
        except json.JSONDecodeError:
            return {}

    # ------------------------------------------------------------------
    # PY-only DataFrames derived from manual_cat JSON
    # ------------------------------------------------------------------
    @traitlets.observe("manual_cat")
    def _on_manual_cat(self, change) -> None:
        """Rebuild backend DataFrames when manual_cat JSON changes."""
        raw = change.get("new") or "{}"
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            payload = {}

        self._update_manual_cat_frames(payload)

    def _update_manual_cat_frames(self, payload: dict) -> None:
        """
        Build four DataFrames from the manual_cat payload:

        - row_manual_df: index=row_id, columns=attributes, values=category strings
        - col_manual_df: index=col_id, columns=attributes, values=category strings
        - row_manual_colors_df: index=category, columns=attributes, values=hex colors
        - col_manual_colors_df: index=category, columns=attributes, values=hex colors
        """
        for axis in ("row", "col"):
            axis_payload = payload.get(axis) or {}
            if not axis_payload:
                setattr(self, f"{axis}_manual_df", None)
                setattr(self, f"{axis}_manual_colors_df", None)
                continue

            # union of all indices for this axis
            index_labels = sorted(
                {str(name) for attr in axis_payload.values() for name in (attr.get("values") or {})}
            )

            if index_labels:
                idx = pd.Index(index_labels, name=f"{axis}_id")
                data = {}
                for attr_name, spec in axis_payload.items():
                    values = spec.get("values") or {}
                    series = pd.Series(
                        [values.get(label, _MANUAL_FILL_VALUE) for label in index_labels],
                        index=idx,
                        dtype=object,
                    )
                    data[str(attr_name)] = series
                manual_df = pd.DataFrame(data, index=idx)
            else:
                manual_df = None

            # colors: category -> hex per attribute
            cat_labels = sorted(
                {str(cat) for attr in axis_payload.values() for cat in (attr.get("colors") or {})}
            )

            if cat_labels:
                cat_idx = pd.Index(cat_labels, name="category")
                color_data = {}
                for attr_name, spec in axis_payload.items():
                    cmap = spec.get("colors") or {}
                    series = pd.Series(
                        [cmap.get(cat, None) for cat in cat_labels],
                        index=cat_idx,
                        dtype=object,
                    )
                    color_data[str(attr_name)] = series
                colors_df = pd.DataFrame(color_data, index=cat_idx)
            else:
                colors_df = None

            setattr(self, f"{axis}_manual_df", manual_df)
            setattr(self, f"{axis}_manual_colors_df", colors_df)

    def request_matrix_slice(
        self,
        op: Literal["row", "col", "cell", "row_col"],
        *,
        index: int | None = None,
        row: int | None = None,
        col: int | None = None,
        row_index: int | None = None,
        col_index: int | None = None,
        max_entries: int | None = None,
    ) -> str:
        """
        Request a slice from the browser Matrix and return its request ID.

        This method deliberately does not wait for ``matrix_slice_result``: blocking
        the executing kernel thread prevents inbound widget comm messages from being
        processed. Observe ``matrix_slice_result`` using the returned ID, or use
        ``await request_matrix_slice_async(...)`` in an async notebook cell.

        Parameters
        ----------
        op
            ``row`` or ``col``: pass ``index`` (matrix axis index). ``cell``: pass
            ``row`` and ``col`` matrix indices. ``row_col``: pass ``row_index`` and
            ``col_index`` to get both axis slices in one result; optional
            ``max_entries`` (negative means all, subject to a browser-side cap).

        Returns
        -------
        str
            Request ID that will be included in :attr:`matrix_slice_result`.
        """
        if op not in ("row", "col", "cell", "row_col"):
            raise ValueError("op must be 'row', 'col', 'cell', or 'row_col'")

        req_id = str(uuid.uuid4())
        payload: dict[str, Any] = {"req_id": req_id, "op": op}
        if op in ("row", "col"):
            if index is None:
                raise ValueError("index is required when op is 'row' or 'col'")
            payload["index"] = int(index)
        elif op == "cell":
            if row is None or col is None:
                raise ValueError("row and col are required when op is 'cell'")
            payload["row"] = int(row)
            payload["col"] = int(col)
        else:
            if row_index is None or col_index is None:
                raise ValueError("row_index and col_index are required when op is 'row_col'")
            payload["row_index"] = int(row_index)
            payload["col_index"] = int(col_index)
        if max_entries is not None:
            payload["max_entries"] = int(max_entries)

        # Deliberately do not blank matrix_slice_result here: it is a shared
        # mailbox that click-driven front-end slices also write, and clearing
        # it would destroy a concurrent caller's not-yet-read response. The
        # per-request UUID makes stale reads impossible for req_id-checking
        # consumers.
        self.matrix_slice_request = {}
        self.matrix_slice_request = payload
        return req_id

    async def request_matrix_slice_async(
        self,
        op: Literal["row", "col", "cell", "row_col"],
        *,
        index: int | None = None,
        row: int | None = None,
        col: int | None = None,
        row_index: int | None = None,
        col_index: int | None = None,
        max_entries: int | None = None,
        timeout: float = 5.0,
    ) -> dict | None:
        """Request a browser matrix slice and asynchronously wait for its result.

        ``await`` this method from an async notebook cell (awaiting yields to the
        kernel event loop so it can process the front-end comm message). Resolution
        is observer-driven: a temporary ``matrix_slice_result`` observer fulfills
        the wait the moment the response with this request's ID arrives, so the
        response cannot be missed even if a click-driven slice overwrites the
        shared ``matrix_slice_result`` mailbox immediately afterwards.
        """
        loop = asyncio.get_running_loop()
        future: asyncio.Future = loop.create_future()
        expected: dict[str, str] = {}

        def _on_result(change: dict) -> None:
            res = dict(change["new"] or {})
            if res.get("req_id") == expected.get("req_id") and not future.done():
                future.set_result(res)

        self.observe(_on_result, names="matrix_slice_result")
        try:
            expected["req_id"] = self.request_matrix_slice(
                op,
                index=index,
                row=row,
                col=col,
                row_index=row_index,
                col_index=col_index,
                max_entries=max_entries,
            )
            # A synchronous in-process responder can fill the result during
            # request_matrix_slice, before `expected` was populated — check once.
            res = dict(self.matrix_slice_result or {})
            if res.get("req_id") == expected["req_id"]:
                return res
            return await asyncio.wait_for(future, timeout)
        except TimeoutError:
            return None
        finally:
            self.unobserve(_on_result, names="matrix_slice_result")

    def matrix_dataframe(self) -> pd.DataFrame | None:
        """Return a copy of the Matrix ``data`` when this widget was created with ``matrix=``."""
        m = getattr(self, "_matrix", None)
        if m is None:
            return None
        data = getattr(m, "data", None)
        return data.copy() if data is not None else None


class Composition(Clustergram):
    """Composition view: count/proportion of categories compared across groups.

    A `Clustergram` subclass with ``viz_mode="composition"``. The body draws
    each group (dataset/sample) as a stacked bar whose segments are
    populations (cell types), reusing the Clustergram's column-attribute
    tracks, reorder buttons (``ini`` / ``sum`` / ``clust``), and the
    control-panel ``PROP``/``COUNTS`` normalization toggle.

    "Composition shows the count or relative proportion of categories within
    each group, and compares those compositions across groups."

    Example::

        # Cell-level AnnData: cells are cross-tabulated into samples x cell types
        dega.viz.Composition(
            adata, groupby="sample_id", category="cell_type", group_attrs=["condition"]
        )

    Colors come from ``adata.uns[f"{category}_colors"]``. A precomputed
    population matrix (``AnnData`` with groups as obs and populations as var,
    a ``MuData`` modality, or a ``DataFrame``) works too.
    """

    def __init__(
        self,
        data: Any,
        modality: str = "population",
        *,
        groupby: str | None = None,
        category: str | None = None,
        colors: dict[str, str] | None = None,
        adata: Any = None,
        group_attrs: list[str] | None = None,
        normalized: bool | None = None,
        col_weights: dict[str, float] | None = None,
        cluster: bool = True,
        row_entity: str | dict[str, str] | None = None,
        col_entity: str | dict[str, str] | None = None,
        name: str = "composition",
        width: int = 700,
        height: int = 450,
        **kwargs: Any,
    ) -> None:
        """
        Args:
            data: A cell-level ``AnnData``/``MuData`` with ``groupby``, or a
                precomputed population matrix: a ``MuData`` (or any object
                exposing ``mod``), an ``AnnData`` (obs = groups, var =
                populations), or a ``DataFrame`` (rows = groups, columns =
                populations).
            modality: Modality key on a MuData (default ``"population"``).
            groupby: With cell-level ``data``, the ``obs`` column defining the
                groups (e.g. a sample column); cells are cross-tabulated against
                ``category``.
            category: Population ``obs`` column name (required with
                ``groupby``); also used to resolve colors from
                ``uns[f"{category}_colors"]`` when the matrix has none.
            colors: Optional ``{population: hex}`` overrides.
            adata: Optional source cell-level ``AnnData`` to fall back to for
                its color palette, e.g. for a plain ``DataFrame`` input.
            group_attrs: Group-level ``obs`` columns to show as Clustergram column
                attribute tracks (e.g. ``["condition", "timepoint"]``). With
                ``groupby`` the first value per group is used.
            normalized: Column-normalize each bar to 100%. Defaults to ``True`` for
                proportion matrices and ``False`` for count matrices.
            col_weights: Optional ``{group: n_cells}`` true per-group magnitude,
                used to scale bar height in non-normalized ("counts") mode.
                Defaults to the group sizes (``groupby``) or the matrix's own
                ``n_cells`` obs column when available — pass explicitly to
                override, e.g. for a plain ``DataFrame`` input.
            cluster: Run hierarchical clustering before display (default ``True``).
            row_entity: Population selection identity. Defaults to
                ``{"entity": "cell_population", "attr": "name"}``. To link
                cell types to a Landscape, use ``{"entity": "cell",
                "attr": "cell_type"}`` with the Landscape's cluster attribute.
            col_entity: Group selection identity. Defaults to
                ``{"entity": "dataset", "attr": "name"}``. Use ``"nbhd"``
                to link band names to a Landscape's neighborhood geometries.
            name: Clustergram registry name.
            width / height: Widget size in pixels.
            **kwargs: Forwarded to :class:`Clustergram`.
        """
        from celldega.clust.matrix import Matrix

        payload = _composition_matrix_inputs(
            data,
            modality=modality,
            category=category,
            color_adata=adata,
            group_attrs=group_attrs,
            groupby=groupby,
        )
        merged_colors = dict(payload["colors"])
        if colors:
            merged_colors.update(colors)

        resolved_col_weights = col_weights if col_weights is not None else payload["col_weights"]

        mat = Matrix(
            payload["df"],
            meta_col=payload["meta_col"],
            col_attr=payload["col_attr"] or None,
            row_entity=row_entity
            if row_entity is not None
            else {"entity": "cell_population", "attr": "name"},
            col_entity=col_entity
            if col_entity is not None
            else {"entity": "dataset", "attr": "name"},
            global_colors=merged_colors or None,
            name=name,
        )
        if cluster:
            mat.cluster()
        else:
            # Build viz nodes/ranks without hierarchical clustering so export works.
            mat.make_viz()
            mat._clustered = True

        if normalized is None:
            normalized = payload["normalized"]

        kwargs.setdefault("viz_mode", "composition")
        kwargs.setdefault("composition_normalized", bool(normalized))
        if resolved_col_weights:
            kwargs.setdefault("composition_col_weights", resolved_col_weights)
        if merged_colors:
            kwargs.setdefault("composition_colors", merged_colors)
            kwargs.setdefault("category_colors", merged_colors)
        kwargs.setdefault("width", width)
        kwargs.setdefault("height", height)
        kwargs.setdefault("name", name)
        super().__init__(matrix=mat, **kwargs)
