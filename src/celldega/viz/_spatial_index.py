"""The micron-to-image transform of a SpatialData store with a spatial index.

A SpatialData store whose points (RFC 3) or shapes (RFC 4) carry a ``spatial_index`` needs no
DegaFiles ``micron_to_image_transform.csv``. The browser derives its view from the store's
consolidated metadata (``js/spatialdata/rfc/landscape.js``), and the Landscape takes its
transform the same way: the coordinate transformation of the shapes element (else the points
element) to the ``global`` coordinate system, in which the image is shown.

Options for the browser ride on the URL fragment (``store.zarr#cluster=leiden``) and are split
off before any file of the store is read.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any
import urllib.error
from urllib.parse import parse_qsl, urlparse
import urllib.request

import numpy as np


RFC3_SPEC_URL = "https://spatialdata-spec.scverse.org/rfcs/0003-tiled-points.html"
RFC4_SPEC_URL = "https://spatialdata-spec.scverse.org/rfcs/0004-tiled-shapes.html"


def split_store_options(url: str) -> tuple[str, dict[str, str]]:
    """Split ``url#key=value&...`` into the URL and its options."""
    base, sep, fragment = url.partition("#")
    return base, (dict(parse_qsl(fragment)) if sep else {})


def _root_metadata(url: str) -> dict[str, Any] | None:
    """The root ``zarr.json`` of a store at a local path or an http(s) URL, or None."""
    if urlparse(url).scheme in ("http", "https"):
        try:
            with urllib.request.urlopen(url.rstrip("/") + "/zarr.json", timeout=30) as response:
                return json.loads(response.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, ValueError):
            return None
    path = Path(url).expanduser() / "zarr.json"
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text())
    except ValueError:
        return None


def _axis_names(axes: Any) -> list[str]:
    return [a["name"] if isinstance(a, dict) else str(a) for a in axes or []]


def affine_from_transform(transform: dict[str, Any] | None, axes: list[str]) -> np.ndarray:
    """A 3x3 matrix over (x, y) of an NGFF coordinate transformation.

    Args:
        transform: ``identity``, ``scale``, ``translation``, ``affine`` or ``sequence``.
        axes: the element's axes, the order of the transformation's vectors when it does
            not name its own input axes.

    Returns:
        The homogeneous matrix taking (x, y, 1) of the element to the output system.
    """
    if not transform or transform.get("type") == "identity":
        return np.eye(3)
    names = _axis_names((transform.get("input") or {}).get("axes")) or axes
    xi, yi = names.index("x"), names.index("y")
    kind = transform.get("type")
    if kind == "scale":
        scale = transform["scale"]
        return np.diag([float(scale[xi]), float(scale[yi]), 1.0])
    if kind == "translation":
        shift = transform["translation"]
        matrix = np.eye(3)
        matrix[0, 2], matrix[1, 2] = float(shift[xi]), float(shift[yi])
        return matrix
    if kind == "affine":
        # (n + 1) x (n + 1) row-major, or n x (n + 1) without the last row
        rows = np.asarray(transform["affine"], dtype=float)
        out = _axis_names((transform.get("output") or {}).get("axes")) or names
        xo, yo = out.index("x"), out.index("y")
        n = len(names)
        matrix = np.eye(3)
        matrix[0] = [rows[xo][xi], rows[xo][yi], rows[xo][n]]
        matrix[1] = [rows[yo][xi], rows[yo][yi], rows[yo][n]]
        return matrix
    if kind == "sequence":
        matrix = np.eye(3)
        for step in transform.get("transformations", []):
            matrix = affine_from_transform(step, names) @ matrix
        return matrix
    raise ValueError(f"coordinate transformation {kind!r} is not supported")


def _pick(wanted: str | None, names: list[str], preferred: str) -> str:
    if wanted:
        if wanted not in names:
            raise ValueError(f"no element {wanted!r} with a spatial index; found {names}")
        return wanted
    return preferred if preferred in names else names[0]


def spatial_index_transform(base_url: str) -> np.ndarray | None:
    """The micron-to-image transform of a SpatialData store with a spatial index.

    Args:
        base_url: the store, as a local path or an http(s) URL, with the browser's options
            in its fragment (``shapes=`` and ``points=`` choose the elements).

    Returns:
        The 3x3 transform of the shapes element (else the points element) to the ``global``
        coordinate system, as the Landscape displays it; None when ``base_url`` is not a
        store whose shapes or points carry a spatial index.
    """
    url, options = split_store_options(base_url)
    if ".zarr" not in url:
        return None
    nodes = ((_root_metadata(url) or {}).get("consolidated_metadata") or {}).get("metadata") or {}

    def indexed(kind: str, spec_url: str) -> list[str]:
        found = []
        for key, meta in nodes.items():
            parts = key.split("/")
            conventions = ((meta or {}).get("attributes") or {}).get("zarr_conventions") or []
            if (
                len(parts) == 2
                and parts[0] == kind
                and any(isinstance(c, dict) and c.get("spec_url") == spec_url for c in conventions)
            ):
                found.append(parts[1])
        return sorted(found)

    shapes, points = indexed("shapes", RFC4_SPEC_URL), indexed("points", RFC3_SPEC_URL)
    if shapes:
        key = f"shapes/{_pick(options.get('shapes'), shapes, 'cell_boundaries')}"
    elif points:
        key = f"points/{_pick(options.get('points'), points, 'transcripts')}"
    else:
        return None
    attrs = nodes[key].get("attributes") or {}
    transforms = attrs.get("coordinateTransformations") or []
    chosen = next(
        (t for t in transforms if (t.get("output") or {}).get("name") == "global"),
        transforms[0] if transforms else None,
    )
    return affine_from_transform(chosen, _axis_names(attrs.get("axes")) or ["x", "y"])
