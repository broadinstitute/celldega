"""Check the points and shapes elements of a SpatialData store against RFC 3 (tiled points) and RFC 4 (tiled shapes).

This checker does not use the writer's code. It reads the store with json, numpy, pyarrow, zarr, geopandas and
anndata, and checks the rules of the RFC text (December 2 revision):

- MUST rules are errors. The checks scan every row of every table: the band of each point from its priority, the
  tile of each point from its coordinates, the order of the rows, the offsets, the feature index, and the same points
  in both orders.
- SHOULD rules are warnings: row-group sizes and starts, compact dictionaries, column order, chunking, consolidated
  metadata, the shapes rule of thumb, and the order of the table rows.
- With several indexed points elements (variants of the same points), ``--compare`` checks that they hold the same
  points, with the same priorities, in the same bands and tiles.

Usage::

    uv run python check_rfc_store.py <store.zarr> [--compare] [--json report.json] [--workers 8]
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import threading
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import zarr

RFC3_URL = "https://spatialdata-spec.scverse.org/rfcs/0003-tiled-points.html"
RFC4_URL = "https://spatialdata-spec.scverse.org/rfcs/0004-tiled-shapes.html"
P_COLUMN = "__spatialdata_p__"
P_SCALE = 2**16
ROW_GROUP_MIN, ROW_GROUP_MAX = 100_000, 1_000_000  # RFC 3, "Points as a tall table"
SHAPES_ROW_GROUP = 5_000  # RFC 4, "File layout"
OFFSETS_CHUNK = 65_536  # RFC 3, "Tile index"


# --- report ---------------------------------------------------------------------------------------------------------


@dataclass
class Finding:
    element: str
    level: str  # MUST, SHOULD or INFO
    ok: bool
    rule: str
    detail: str = ""


@dataclass
class Report:
    findings: list[Finding] = field(default_factory=list)

    def must(self, el: str, ok: bool, rule: str, detail: str = "") -> bool:
        self.findings.append(Finding(el, "MUST", bool(ok), rule, detail))
        return bool(ok)

    def should(self, el: str, ok: bool, rule: str, detail: str = "") -> bool:
        self.findings.append(Finding(el, "SHOULD", bool(ok), rule, detail))
        return bool(ok)

    def info(self, el: str, rule: str, detail: str) -> None:
        self.findings.append(Finding(el, "INFO", True, rule, detail))

    def print(self) -> None:
        elements = list(dict.fromkeys(f.element for f in self.findings))
        for el in elements:
            fs = [f for f in self.findings if f.element == el]
            n_must = sum(f.level == "MUST" for f in fs)
            bad = sum(f.level == "MUST" and not f.ok for f in fs)
            warn = sum(f.level == "SHOULD" and not f.ok for f in fs)
            print(f"\n## {el}: {n_must - bad}/{n_must} MUST passed, {warn} SHOULD warnings")
            for f in fs:
                mark = {"MUST": "FAIL" if not f.ok else "ok  ", "SHOULD": "WARN" if not f.ok else "ok  "}.get(
                    f.level, "info"
                )
                print(f"  [{mark}] {f.level:6s} {f.rule}" + (f"  -- {f.detail}" if f.detail else ""))

    @property
    def n_fail(self) -> int:
        return sum(f.level == "MUST" and not f.ok for f in self.findings)

    @property
    def n_warn(self) -> int:
        return sum(f.level == "SHOULD" and not f.ok for f in self.findings)


def log(msg: str) -> None:
    print(f"# {time.strftime('%H:%M:%S')} {msg}", file=sys.stderr, flush=True)


def read_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text())


def array_meta(path: Path) -> dict[str, Any]:
    """The zarr.json of an array, read as JSON (the checker relies on the files, not on a Zarr library cache)."""
    return read_json(path / "zarr.json")


def open_array(path: Path) -> Any:
    return zarr.open_array(str(path), mode="r")


def chunk_length(meta: dict[str, Any]) -> tuple[int, int | None]:
    """(chunk length, shard length or None) of a 1-D Zarr v3 array."""
    outer = meta["chunk_grid"]["configuration"]["chunk_shape"][0]
    for c in meta.get("codecs", []):
        if c["name"] == "sharding_indexed":
            return c["configuration"]["chunk_shape"][0], outer
    return outer, None


# --- tables of points -----------------------------------------------------------------------------------------------


class ParquetTable:
    """A table of points split into part files, read one row group at a time."""

    def __init__(self, element: Path, entry: dict[str, Any]) -> None:
        self.files = [element / f for f in entry["files"]]
        self.first_row = [int(v) for v in entry["first_row"]]
        self.row_groups: list[tuple[int, int, int, int]] = []  # (file, row group, first row, rows)
        self.footer_bytes: list[int] = []
        self.file_rows: list[int] = []
        for i, f in enumerate(self.files):
            md = pq.ParquetFile(f).metadata
            self.footer_bytes.append(md.serialized_size)
            self.file_rows.append(md.num_rows)
            start = self.first_row[i] if i < len(self.first_row) else 0
            for j in range(md.num_row_groups):
                n = md.row_group(j).num_rows
                self.row_groups.append((i, j, start, n))
                start += n
        self.schema = pq.ParquetFile(self.files[0]).schema_arrow if self.files else pa.schema([])
        self._local = threading.local()

    @property
    def n_rows(self) -> int:
        return self.first_row[-1]

    @property
    def columns(self) -> list[str]:
        return list(self.schema.names)

    def blocks(self) -> list[tuple[int, int, int, int]]:
        return self.row_groups

    def _file(self, i: int) -> pq.ParquetFile:
        cache = getattr(self._local, "files", None)
        if cache is None:
            cache = self._local.files = {}
        if i not in cache:
            cache[i] = pq.ParquetFile(self.files[i])
        return cache[i]

    def read(self, block: tuple[int, int, int, int], columns: Sequence[str]) -> tuple[int, int, dict[str, Any]]:
        i, j, start, n = block
        t = self._file(i).read_row_group(j, columns=list(columns))
        out: dict[str, Any] = {}
        for c in columns:
            col = t.column(c).combine_chunks()
            if pa.types.is_dictionary(col.type):
                # codes local to the row group, and the dictionary of the row group
                out[c] = (col.indices.to_numpy(zero_copy_only=False).astype(np.int64), col.dictionary.to_pylist())
            else:
                out[c] = col.to_numpy(zero_copy_only=False)
        return start, n, out


class ZarrTable:
    """A table of points stored as a ``df:`` Zarr group, read in blocks of rows."""

    def __init__(self, group: Path, block_rows: int = 2_000_000) -> None:
        self.path = group
        attrs = read_json(group / "zarr.json").get("attributes", {})
        self.attrs = attrs
        self.shape = attrs.get("df:shape")
        self.names = [str(v) for v in open_array(group / "columns")[:]]
        self.block_rows = block_rows
        self.enum_values: dict[str, list[str]] = {}
        self.nodes: dict[str, Any] = {}
        for i, name in enumerate(self.names):
            node_path = group / f"column_{i}"
            meta = read_json(node_path / "zarr.json")
            if meta["node_type"] == "group":
                codes_name = meta["attributes"]["enum:codes"][0]
                self.nodes[name] = open_array(node_path / codes_name)
                self.enum_values[name] = [str(v) for v in open_array(node_path / "enum_values")[:]]
            else:
                self.nodes[name] = open_array(node_path)

    @property
    def n_rows(self) -> int:
        return int(self.shape[0])

    @property
    def columns(self) -> list[str]:
        return list(self.names)

    def blocks(self) -> list[tuple[int, int]]:
        return [(a, min(self.n_rows, a + self.block_rows) - a) for a in range(0, self.n_rows, self.block_rows)]

    def read(self, block: tuple[int, int], columns: Sequence[str]) -> tuple[int, int, dict[str, Any]]:
        a, n = block
        out: dict[str, Any] = {}
        for c in columns:
            v = self.nodes[c][a : a + n]
            out[c] = (np.asarray(v).astype(np.int64), self.enum_values[c]) if c in self.enum_values else np.asarray(v)
        return a, n, out


# --- grids ----------------------------------------------------------------------------------------------------------


@dataclass
class Grid:
    origin: np.ndarray
    tile_size: np.ndarray
    shape: np.ndarray

    @classmethod
    def from_level(cls, lv: dict[str, Any]) -> Grid:
        return cls(
            np.asarray(lv["origin"], np.float64),
            np.asarray(lv["tile_size"], np.float64),
            np.asarray(lv["grid_shape"], np.int64),
        )

    @property
    def n_tiles(self) -> int:
        return int(np.prod(self.shape))

    def tiles(self, coords: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """RFC 3, "Tiles ordering": t_a = floor((p_a - o_a) / s_a), C order. Returns (ids, covered)."""
        t = np.floor((coords.astype(np.float64) - self.origin) / self.tile_size).astype(np.int64)
        covered = np.all((t >= 0) & (t < self.shape), axis=1)
        tc = np.clip(t, 0, self.shape - 1)
        ids = np.ravel_multi_index(tuple(tc.T), tuple(self.shape)) if len(t) else np.empty(0, np.int64)
        return ids.astype(np.int64), covered


# --- per-feature checksums, to compare orders and variants ----------------------------------------------------------


def feature_sums(codes: np.ndarray, n: int, band: np.ndarray, n_bands: int, k: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Exact per-code sums: counts per band, sum of k, and of the float32 bit patterns of x and y (in 16-bit halves).

    np.bincount sums in float64; each half is below 2**16, so the sums stay exact below 2**37 rows.
    """
    out = np.zeros((n, n_bands + 5), dtype=np.int64)
    out[:, :n_bands] = np.bincount(codes * n_bands + band, minlength=n * n_bands).reshape(n, n_bands)
    out[:, n_bands] = np.bincount(codes, weights=k.astype(np.float64), minlength=n).astype(np.int64)
    for j, v in enumerate((x, y)):
        bits = np.ascontiguousarray(v, dtype=np.float32).view(np.uint32)
        out[:, n_bands + 1 + 2 * j] = np.bincount(codes, weights=(bits >> 16).astype(np.float64), minlength=n).astype(
            np.int64
        )
        out[:, n_bands + 2 + 2 * j] = np.bincount(
            codes, weights=(bits & 0xFFFF).astype(np.float64), minlength=n
        ).astype(np.int64)
    return out


class NameSums:
    """Per-feature sums keyed by feature name, filled from blocks with local or global codes."""

    def __init__(self, width: int) -> None:
        self.index: dict[str, int] = {}
        self.rows: list[np.ndarray] = []
        self.width = width

    def add(self, names: Sequence[str], sums: np.ndarray) -> None:
        for i, name in enumerate(names):
            if not sums[i].any():
                continue
            j = self.index.get(name)
            if j is None:
                self.index[name] = len(self.rows)
                self.rows.append(sums[i].copy())
            else:
                self.rows[j] += sums[i]

    def as_dict(self) -> dict[str, np.ndarray]:
        return {name: self.rows[j] for name, j in self.index.items()}


def starts_ok(starts: np.ndarray, unit_bounds: np.ndarray) -> np.ndarray:
    """Row-group (or file) starts that are at the start of a unit, or inside a unit larger than a row group.

    RFC 3: row groups hold "several consecutive tiles, or part of a large tile". ``unit_bounds`` are the sorted
    starts of the non-empty units (tiles, or features in a band) followed by the number of rows.
    """
    at_start = np.isin(starts, unit_bounds[:-1])
    unit = np.searchsorted(unit_bounds, starts, side="right") - 1
    unit = np.clip(unit, 0, len(unit_bounds) - 2)
    large = (unit_bounds[unit + 1] - unit_bounds[unit]) > ROW_GROUP_MAX
    return at_start | large


def bad_row(row: int | None) -> str:
    if row is None:
        return ""
    return "at a block boundary" if row < 0 else f"first bad row {row:,}"


def first_violation(mask: np.ndarray, start: int) -> int | None:
    bad = np.flatnonzero(~mask)
    return int(start + bad[0]) if len(bad) else None


# --- points (RFC 3) -------------------------------------------------------------------------------------------------


@dataclass
class PointsResult:
    name: str
    storage: str | None = None
    levels: list[dict[str, Any]] | None = None
    n_rows: int = 0
    tile_offsets: list[np.ndarray] | None = None
    feature_offsets: list[np.ndarray] | None = None
    categories: list[str] | None = None
    sums_spatial: dict[str, np.ndarray] | None = None
    sums_feature: dict[str, np.ndarray] | None = None


def check_points(store: Path, name: str, rep: Report, workers: int, scan: bool) -> PointsResult | None:
    el = f"points/{name}"
    path = store / "points" / name
    res = PointsResult(name)
    zj = read_json(path / "zarr.json")
    attrs = zj.get("attributes", {})
    si = attrs.get("spatial_index")
    if si is None:
        rep.info(el, "no spatial_index", "an element without a spatial index is stored as before RFC 3")
        return None
    rep.must(el, True, "metadata: spatial_index in the attributes of the element (zarr.json)")

    # -- metadata ----------------------------------------------------------------------------------------------------
    conv = [c for c in attrs.get("zarr_conventions", []) if c.get("name") == "spatial_index"]
    rep.must(el, len(conv) == 1, "metadata: spatial_index registered in zarr_conventions", f"{len(conv)} entries")
    if conv:
        rep.must(el, conv[0].get("spec_url") == RFC3_URL, "metadata: zarr_conventions spec_url is RFC 3", conv[0].get("spec_url", ""))
    version = si.get("version")
    rep.must(el, isinstance(version, str), "metadata: version given", str(version))
    storage = version.rsplit("+", 1)[1] if isinstance(version, str) and "+" in version else None
    res.storage = storage
    rep.must(el, storage in ("parquet", "zarr"), "metadata: version ends with +parquet or +zarr", str(version))
    rep.must(
        el, isinstance(version, str) and version.split("+")[0].endswith("-draft"), "metadata: draft version carries -draft", str(version)
    )
    axes = si.get("axes")
    el_axes = attrs.get("axes")
    rep.must(
        el,
        isinstance(axes, list) and el_axes is not None and sorted(axes) == sorted(el_axes),
        "metadata: axes lists all the spatial axes of the element",
        f"spatial_index {axes}, element {el_axes}",
    )
    levels = si.get("levels") or []
    res.levels = levels
    rep.must(el, len(levels) >= 1, "metadata: levels given, level 0 first", f"{len(levels)} levels")
    if not levels or not axes:
        return res
    d = len(axes)
    per_axis = all(len(lv.get("origin", [])) == d and len(lv.get("tile_size", [])) == d and len(lv.get("grid_shape", [])) == d for lv in levels)
    rep.must(el, per_axis, "metadata: origin, tile_size and grid_shape of every level, one entry per axis")
    rep.must(
        el,
        all(all(s > 0 for s in lv["tile_size"]) and all(int(n) >= 1 for n in lv["grid_shape"]) for lv in levels),
        "metadata: positive tile sizes and numbers of tiles",
    )
    Ps = [lv.get("P") for lv in levels]
    rep.must(el, all(isinstance(P, (int, float)) for P in Ps), "metadata: P of every level", str(Ps))
    if not all(isinstance(P, (int, float)) for P in Ps):
        return res
    rep.must(el, Ps[0] == 1.0, "metadata: P of level 0 is 1", str(Ps[0]))
    rep.must(el, all(a > b for a, b in zip(Ps, Ps[1:])), "data model: P strictly decreases with the level", str(Ps))
    rep.must(el, Ps[-1] * P_SCALE >= 1, "data model: P of the coarsest level holds at least one value of k", str(Ps[-1]))
    vols = [float(np.prod(lv["tile_size"])) for lv in levels]
    rep.should(el, all(b >= a for a, b in zip(vols, vols[1:])), "data model: the grids get coarser with the level")
    default_rates = all(math.isclose(P, vols[0] / v, rel_tol=1e-12) for P, v in zip(Ps, vols))
    nested = all(
        np.all(np.asarray(b["tile_size"]) % np.asarray(a["tile_size"]) == 0) and a["origin"] == b["origin"]
        for a, b in zip(levels, levels[1:])
    )
    rep.info(
        el,
        "levels",
        f"L = {len(levels) - 1}; tile size of level 0 {levels[0]['tile_size']}, grid {levels[0]['grid_shape']}; "
        f"P = {[round(P, 8) for P in Ps]} ({'default rates V(0)/V(l)' if default_rates else 'rates chosen by the writer'}"
        f"{', nested grids' if nested else ''})",
    )
    fk = si.get("feature_key")
    rep.must(
        el,
        (fk is not None) == (path / "feature").exists(),
        "metadata: feature_key present exactly when there is a feature-major table",
        f"feature_key={fk!r}, feature/ {'present' if (path / 'feature').exists() else 'absent'}",
    )
    sidecar = None
    if storage == "parquet":
        rep.must(el, isinstance(si.get("parquet"), str), "metadata: parquet names the Parquet sidecar (Parquet format)")
        sc_path = path / si.get("parquet", "")
        if rep.must(el, sc_path.is_file(), "metadata: the Parquet sidecar exists", str(si.get("parquet"))):
            sidecar = read_json(sc_path)
    else:
        rep.must(el, "parquet" not in si, "metadata: no Parquet sidecar in the Zarr format")
    sd_attrs = attrs.get("spatialdata_attrs", {})
    rep.info(el, "element", f"spatialdata_attrs {sd_attrs}, version {version}")

    # -- storage: one format for every table -------------------------------------------------------------------------
    orders = ["spatial"] + (["feature"] if fk is not None else [])
    tables: dict[str, ParquetTable | ZarrTable] = {}
    for order in orders:
        pq_dir, zarr_dir = path / order / "points.parquet", path / order / "points"
        if storage == "parquet":
            rep.must(
                el,
                pq_dir.is_dir() and not zarr_dir.exists(),
                f"storage: the {order} table is Parquet only ({order}/points.parquet)",
            )
            if sidecar is None or order not in sidecar.get("tables", {}):
                rep.must(el, False, f"Parquet sidecar: entry of the {order} table")
                continue
            entry = sidecar["tables"][order]
            files, first_row = entry.get("files", []), entry.get("first_row", [])
            rep.must(
                el,
                len(first_row) == len(files) + 1 and first_row[:1] == [0] and all(b > a for a, b in zip(first_row, first_row[1:])),
                f"Parquet sidecar: {order} first_row has len(files) + 1 increasing entries from 0",
                f"{len(files)} files, {len(first_row)} first rows",
            )
            missing = [f for f in files if not (path / f).is_file()]
            rep.must(el, not missing, f"Parquet sidecar: the {order} part files exist", f"missing {missing[:3]}")
            on_disk = sorted(str(p.relative_to(path)) for p in pq_dir.glob("*.parquet"))
            rep.should(el, sorted(files) == on_disk, f"Parquet sidecar: lists every {order} part file on disk")
            rep.should(el, files == sorted(files), f"Parquet sidecar: {order} part files zero-padded (listing order = table order)")
            if missing:
                continue
            t = ParquetTable(path, entry)
            ok = all(t.file_rows[i] == first_row[i + 1] - first_row[i] for i in range(len(files)))
            rep.must(el, ok, f"Parquet sidecar: {order} first_row matches the row counts of the footers")
            if order == "feature":
                rep.must(el, isinstance(entry.get("categories"), list), "Parquet sidecar: categories of the feature-major table")
            tables[order] = t
        else:
            rep.must(
                el,
                zarr_dir.is_dir() and not pq_dir.exists(),
                f"storage: the {order} table is Zarr only ({order}/points, df: convention)",
            )
            if not zarr_dir.is_dir():
                continue
            t = ZarrTable(zarr_dir)
            dfconv = [c for c in t.attrs.get("zarr_conventions", []) if c.get("name") == "df:"]
            rep.must(el, len(dfconv) == 1 and t.shape is not None, f"storage: {order}/points follows the df: convention")
            lens = {c: int(n.shape[0]) for c, n in t.nodes.items()}
            rep.must(el, set(lens.values()) == {t.n_rows}, f"storage: all the {order} columns have df:shape[0] rows", str(set(lens.values())))
            shard_info = {c: chunk_length(array_meta(Path(str(n.store_path.store.root)) / n.path)) for c, n in t.nodes.items()}
            chunks = {v[0] for v in shard_info.values()}
            sharded = all(v[1] is not None for v in shard_info.values())
            rep.should(el, sharded, f"storage (Zarr): the {order} columns are sharded", str(set(shard_info.values())))
            rep.info(el, f"{order} Zarr chunks", f"chunk length {chunks}, shards {set(v[1] for v in shard_info.values())}")
            tables[order] = t

    if "spatial" not in tables:
        return res
    sp = tables["spatial"]
    res.n_rows = sp.n_rows

    # -- columns -----------------------------------------------------------------------------------------------------
    cols = sp.columns
    feat_col = fk or sd_attrs.get("feature_key")
    if isinstance(sp, ParquetTable):
        types = {f.name: f.type for f in sp.schema}
        for a in axes:
            rep.must(el, a in types and types[a] == pa.float32(), f"columns: {a} is float32", str(types.get(a)))
        rep.must(el, types.get(P_COLUMN) == pa.uint16(), f"columns: {P_COLUMN} is uint16", str(types.get(P_COLUMN)))
        if feat_col is not None:
            rep.must(
                el,
                feat_col in types and pa.types.is_dictionary(types[feat_col]),
                f"columns: the feature column {feat_col!r} is dictionary-encoded",
                str(types.get(feat_col)),
            )
    else:
        for a in axes:
            dt = sp.nodes[a].dtype if a in sp.nodes else None
            rep.must(el, dt == np.float32, f"columns: {a} is float32", str(dt))
        dt = sp.nodes[P_COLUMN].dtype if P_COLUMN in sp.nodes else None
        rep.must(el, dt == np.uint16, f"columns: {P_COLUMN} is uint16", str(dt))
        if feat_col is not None:
            rep.must(el, feat_col in sp.enum_values, f"columns: the feature column {feat_col!r} follows the enum: convention")
    expected_first = list(axes) + ([feat_col] if feat_col else []) + [P_COLUMN]
    rep.should(
        el,
        cols[: len(expected_first)] == expected_first,
        "columns: coordinates in the order of axes, then the feature column and __spatialdata_p__, come first",
        f"columns {cols[: len(expected_first) + 1]}",
    )

    # -- tile index ----------------------------------------------------------------------------------------------------
    L = len(levels) - 1
    grids = [Grid.from_level(lv) for lv in levels]
    O: list[np.ndarray] = []
    for lvl in range(L + 1):
        p = path / "spatial" / "tile_offsets" / str(lvl)
        if not rep.must(el, (p / "zarr.json").is_file(), f"tile index: tile_offsets/{lvl} exists"):
            return res
        arr = open_array(p)
        meta = array_meta(p)
        rep.must(el, np.issubdtype(arr.dtype, np.integer), f"tile index: tile_offsets/{lvl} is an integer array", str(arr.dtype))
        rep.must(
            el,
            arr.shape == (grids[lvl].n_tiles + 1,),
            f"tile index: tile_offsets/{lvl} has one entry per tile plus one",
            f"{arr.shape} for {grids[lvl].n_tiles} tiles",
        )
        c, _ = chunk_length(meta)
        rep.should(el, c <= OFFSETS_CHUNK, f"tile index: tile_offsets/{lvl} chunked for small reads", f"chunks of {c}")
        O.append(np.asarray(arr[:], dtype=np.int64))
    res.tile_offsets = O
    rep.must(
        el,
        all(np.all(np.diff(o) >= 0) for o in O),
        "tile index: offsets non-decreasing (an empty tile repeats the next offset)",
    )
    contiguous = O[L][0] == 0 and all(O[lvl - 1][0] == O[lvl][-1] for lvl in range(L, 0, -1)) and O[0][-1] == sp.n_rows
    rep.must(
        el,
        contiguous,
        "tile index: bands sorted coarsest first, each starting where the previous ends, band 0 ending at the last row",
        f"band starts {[int(O[lvl][0]) for lvl in range(L, -1, -1)]}, end {int(O[0][-1])}, rows {sp.n_rows}",
    )
    rep.must(
        el,
        all(o.dtype == np.int64 for o in O) or sp.n_rows < 2**31,
        "tile index: int32 only below 2**31 rows",
    )
    dtypes = {str(open_array(path / "spatial" / "tile_offsets" / str(lvl)).dtype) for lvl in range(L + 1)}
    nonempty0 = np.diff(O[0])[np.diff(O[0]) > 0]
    rep.info(
        el,
        "tiles",
        f"{sp.n_rows:,} rows; offsets {dtypes}; level 0: {len(nonempty0):,} non-empty tiles of {grids[0].n_tiles:,}, "
        f"median {np.median(nonempty0):,.0f} points, max {nonempty0.max():,} points",
    )
    rep.should(
        el,
        5_000 <= float(np.median(nonempty0)) <= 20_000,
        "tile size: median points per non-empty tile of level 0 between 5,000 and 20,000",
        f"median {np.median(nonempty0):,.0f}",
    )

    # -- Parquet row groups and part files (tile-major) ----------------------------------------------------------------
    tile_starts = np.unique(np.concatenate([o[:-1][np.diff(o) > 0] for o in O]))
    if isinstance(sp, ParquetTable):
        sizes = np.asarray([b[3] for b in sp.row_groups])
        starts = np.asarray([b[2] for b in sp.row_groups])
        in_range = (sizes >= ROW_GROUP_MIN) & (sizes <= ROW_GROUP_MAX)
        rep.should(
            el,
            in_range.mean() >= 0.9,
            "row groups (spatial): about 100,000 to 1,000,000 rows",
            f"{len(sizes):,} row groups, median {np.median(sizes):,.0f} rows, {in_range.mean():.0%} in range",
        )
        tile_bounds_ = np.append(tile_starts, sp.n_rows)
        ok_starts = starts_ok(starts, tile_bounds_)
        rep.should(
            el,
            ok_starts.all(),
            "row groups (spatial): start at the start of a tile, or inside a tile larger than a row group",
            f"{ok_starts.mean():.2%} do",
        )
        file_starts = np.asarray(sp.first_row[:-1])
        rep.should(el, starts_ok(file_starts, tile_bounds_).all(), "part files (spatial): start where a row group may start")
        rep.info(
            el,
            "Parquet (spatial)",
            f"{len(sp.files)} part files, {len(sizes):,} row groups, footers {sum(sp.footer_bytes) / 1e6:.2f} MB "
            f"(largest {max(sp.footer_bytes) / 1e6:.2f} MB)",
        )

    # -- feature index ---------------------------------------------------------------------------------------------------
    ft = tables.get("feature")
    F_E: list[np.ndarray] | None = None
    categories: list[str] | None = None
    if fk is not None and ft is not None:
        if isinstance(ft, ParquetTable):
            categories = sidecar["tables"]["feature"].get("categories") if sidecar else None
        else:
            categories = ft.enum_values.get(fk)
            if isinstance(sp, ZarrTable) and fk in sp.enum_values:
                rep.must(el, sp.enum_values[fk] == categories, "columns (Zarr): same enum_values in both tables")
        res.categories = categories
        n_feat = len(categories or [])
        F_E = []
        for lvl in range(L + 1):
            p = path / "feature" / "feature_offsets" / str(lvl)
            if not rep.must(el, (p / "zarr.json").is_file(), f"feature index: feature_offsets/{lvl} exists"):
                F_E = None
                break
            arr = open_array(p)
            want = n_feat + 1 if lvl == 0 else n_feat
            rep.must(
                el,
                np.issubdtype(arr.dtype, np.integer) and arr.shape == (want,),
                f"feature index: feature_offsets/{lvl} is an integer array of {'n_features + 1' if lvl == 0 else 'n_features'} entries",
                f"{arr.dtype} {arr.shape}, {n_feat} features",
            )
            F_E.append(np.asarray(arr[:], dtype=np.int64))
        if F_E is not None:
            F = F_E[0]
            rep.must(el, F[0] == 0 and F[-1] == ft.n_rows and np.all(np.diff(F) >= 0), "feature index: F from 0 to the number of rows, non-decreasing")
            rep.must(el, ft.n_rows == sp.n_rows, "orders: the feature-major table has the rows of the tile-major table", f"{ft.n_rows} vs {sp.n_rows}")
            # F_g <= E(L)_g <= ... <= E(1)_g <= F_{g+1}
            chain = [F[:-1]] + [F_E[lvl] for lvl in range(L, 0, -1)] + [F[1:]]
            rep.must(
                el,
                all(np.all(b >= a) for a, b in zip(chain, chain[1:])),
                "feature index: F_g <= E(L)_g <= ... <= E(1)_g <= F_(g+1)",
            )
            res.feature_offsets = F_E
        if isinstance(ft, ParquetTable):
            sizes = np.asarray([b[3] for b in ft.row_groups])
            starts = np.asarray([b[2] for b in ft.row_groups])
            in_range = (sizes >= ROW_GROUP_MIN) & (sizes <= ROW_GROUP_MAX)
            rep.should(
                el,
                in_range.mean() >= 0.9,
                "row groups (feature): about 100,000 to 1,000,000 rows",
                f"{len(sizes):,} row groups, median {np.median(sizes):,.0f} rows, {in_range.mean():.0%} in range",
            )
            if F_E is not None:
                unit_bounds = np.unique(np.concatenate([F_E[0]] + F_E[1:]))
                ok_starts = starts_ok(starts, unit_bounds)
                rep.should(
                    el,
                    ok_starts.all(),
                    "row groups (feature): start at the start of a feature in a band, or inside a larger one",
                    f"{ok_starts.mean():.2%} do",
                )
                rep.should(
                    el,
                    starts_ok(np.asarray(ft.first_row[:-1]), unit_bounds).all(),
                    "part files (feature): start where a row group may start",
                )
            rep.info(
                el,
                "Parquet (feature)",
                f"{len(ft.files)} part files, {len(sizes):,} row groups, footers {sum(ft.footer_bytes) / 1e6:.2f} MB",
            )

    # -- consolidated metadata of the element ---------------------------------------------------------------------------
    cm = (zj.get("consolidated_metadata") or {}).get("metadata", {})
    want_keys = [f"spatial/tile_offsets/{lvl}" for lvl in range(L + 1)]
    rep.should(el, all(k in cm for k in want_keys), "reading: Zarr metadata of the element consolidated", f"{len(cm)} entries")

    if not scan:
        return res

    # -- scan the tile-major table ---------------------------------------------------------------------------------------
    thresholds = np.asarray(Ps, np.float64) * P_SCALE
    band_start = np.asarray([O[lvl][0] for lvl in range(L, -1, -1)])  # rank 0 = band L
    n_bands = L + 1
    read_cols = list(axes) + [P_COLUMN] + ([feat_col] if feat_col else [])
    global_index = {c: i for i, c in enumerate(categories)} if categories else None

    def band_of_k(k: np.ndarray) -> np.ndarray:
        # largest l with k < P(l) * 2**16
        return (np.sum(k[:, None].astype(np.float64) < thresholds[None, :], axis=1) - 1).astype(np.int64)

    def scan_spatial(block: Any) -> dict[str, Any]:
        a, n, cols = sp.read(block, read_cols)
        rows = np.arange(a, a + n)
        k = np.asarray(cols[P_COLUMN]).astype(np.int64)
        coords = np.stack([np.asarray(cols[ax]) for ax in axes], axis=1)
        band_rows = L - (np.searchsorted(band_start, rows, side="right") - 1)
        band_p = band_of_k(k)
        ok_band = band_rows == band_p
        tile_rows = np.empty(n, np.int64)
        ok_tile = np.ones(n, bool)
        covered = np.ones(n, bool)
        for lvl in np.unique(band_rows):
            m = band_rows == lvl
            tile_rows[m] = np.searchsorted(O[lvl], rows[m], side="right") - 1
            ids, cov = grids[lvl].tiles(coords[m])
            ok_tile[m] = ids == tile_rows[m]
            covered[m] = cov
        key = band_rows * (1 << 40) + tile_rows
        same = key[1:] == key[:-1]
        ok_sorted = ~same | (k[1:] >= k[:-1])
        out: dict[str, Any] = {
            "n": n,
            "bad_band": first_violation(ok_band, a),
            "bad_tile": first_violation(ok_tile, a),
            "bad_cover": first_violation(covered, a),
            "bad_sorted": first_violation(np.r_[True, ok_sorted], a),
            "first": (int(key[0]), int(k[0])) if n else None,
            "last": (int(key[-1]), int(k[-1])) if n else None,
        }
        if feat_col:
            codes, names = cols[feat_col]
            if isinstance(sp, ParquetTable):
                out["dict_compact"] = len(names) == len(np.unique(codes))
            out["names"] = names
            out["sums"] = feature_sums(codes, len(names), band_p, n_bands, k, cols["x"], cols["y"])
        return out

    log(f"{el}: scanning the tile-major table ({len(sp.blocks()):,} blocks)")
    sums_sp = NameSums(n_bands + 5)
    agg = {"bad_band": None, "bad_tile": None, "bad_cover": None, "bad_sorted": None}
    n_seen, prev_last, dict_ok, n_blocks = 0, None, 0, 0
    with ThreadPoolExecutor(workers) as ex:
        for r in ex.map(scan_spatial, sp.blocks()):
            n_seen += r["n"]
            n_blocks += 1
            for key_ in agg:
                if agg[key_] is None and r[key_] is not None:
                    agg[key_] = r[key_]
            if prev_last is not None and r["first"] is not None and prev_last[0] == r["first"][0] and r["first"][1] < prev_last[1]:
                agg["bad_sorted"] = agg["bad_sorted"] or -1
            if r["last"] is not None:
                prev_last = r["last"]
            if "sums" in r:
                sums_sp.add(r["names"], r["sums"])
                dict_ok += int(r.get("dict_compact", True))
    rep.must(el, n_seen == sp.n_rows, "tile-major table: all rows read", f"{n_seen:,} of {sp.n_rows:,}")
    rep.must(el, agg["bad_band"] is None, "levels and bands: each row is in the band of its p (P(l+1) <= p < P(l))", bad_row(agg["bad_band"]))
    rep.must(el, agg["bad_tile"] is None, "tile index: each row is in the tile of its coordinates on the grid of its band (C order)", bad_row(agg["bad_tile"]))
    rep.must(el, agg["bad_cover"] is None, "grid: the tiles cover all the points", bad_row(agg["bad_cover"]))
    rep.must(el, agg["bad_sorted"] is None, "tile-major order: rows sorted by p within each tile of each band", bad_row(agg["bad_sorted"]))
    if isinstance(sp, ParquetTable) and feat_col:
        rep.should(el, dict_ok == n_blocks, "columns (Parquet, spatial): dictionary of each row group holds only its categories", f"{dict_ok}/{n_blocks} row groups")
    res.sums_spatial = sums_sp.as_dict()

    # -- scan the feature-major table ------------------------------------------------------------------------------------
    if ft is None or F_E is None or categories is None or global_index is None:
        return res
    F = F_E[0]
    E = np.stack(F_E[1:], axis=0) if L >= 1 else np.zeros((0, len(categories)), np.int64)  # E[l - 1] = E(l)

    def scan_feature(block: Any) -> dict[str, Any]:
        a, n, cols = ft.read(block, read_cols)
        rows = np.arange(a, a + n)
        codes_local, names = cols[feat_col]
        lut = np.asarray([global_index.get(v, -1) for v in names], np.int64)
        codes = lut[codes_local] if len(lut) else codes_local
        k = np.asarray(cols[P_COLUMN]).astype(np.int64)
        g_rows = np.searchsorted(F, rows, side="right") - 1
        ok_feat = codes == g_rows
        band_expected = (rows[None, :] < E[:, g_rows]).sum(axis=0) if L >= 1 else np.zeros(n, np.int64)
        band_p = band_of_k(k)
        ok_band = band_expected == band_p
        same = g_rows[1:] == g_rows[:-1]
        ok_sorted = ~same | (k[1:] >= k[:-1])
        out = {
            "n": n,
            "bad_feature": first_violation(ok_feat, a),
            "bad_level": first_violation(ok_band, a),
            "bad_sorted": first_violation(np.r_[True, ok_sorted], a),
            "unknown": int((codes < 0).sum()),
            "first": (int(g_rows[0]), int(k[0])) if n else None,
            "last": (int(g_rows[-1]), int(k[-1])) if n else None,
            "sums": feature_sums(np.clip(codes, 0, None), len(categories), band_p, n_bands, k, cols["x"], cols["y"]),
        }
        if isinstance(ft, ParquetTable):
            out["dict_compact"] = len(names) == len(np.unique(codes_local))
        return out

    log(f"{el}: scanning the feature-major table ({len(ft.blocks()):,} blocks)")
    sums_ft = np.zeros((len(categories), n_bands + 5), np.int64)
    agg2 = {"bad_feature": None, "bad_level": None, "bad_sorted": None}
    n_seen, prev_last, unknown, dict_ok, n_blocks = 0, None, 0, 0, 0
    with ThreadPoolExecutor(workers) as ex:
        for r in ex.map(scan_feature, ft.blocks()):
            n_seen += r["n"]
            n_blocks += 1
            unknown += r["unknown"]
            for key_ in agg2:
                if agg2[key_] is None and r[key_] is not None:
                    agg2[key_] = r[key_]
            if prev_last is not None and r["first"] is not None and prev_last[0] == r["first"][0] and r["first"][1] < prev_last[1]:
                agg2["bad_sorted"] = agg2["bad_sorted"] or -1
            if r["last"] is not None:
                prev_last = r["last"]
            sums_ft += r["sums"]
            dict_ok += int(r.get("dict_compact", True))
    rep.must(el, n_seen == ft.n_rows, "feature-major table: all rows read", f"{n_seen:,} of {ft.n_rows:,}")
    rep.must(el, unknown == 0, "feature index: every feature value is in the global category list", f"{unknown} unknown")
    rep.must(el, agg2["bad_feature"] is None, "feature-major order: rows of feature g are [F_g, F_(g+1)) (codes of the global list)", bad_row(agg2["bad_feature"]))
    rep.must(el, agg2["bad_sorted"] is None, "feature-major order: rows sorted by p within each feature", bad_row(agg2["bad_sorted"]))
    rep.must(el, agg2["bad_level"] is None, "feature index: rows [F_g, E(l)_g) are the points of g with p < P(l)", bad_row(agg2["bad_level"]))
    if isinstance(ft, ParquetTable):
        rep.should(el, dict_ok == n_blocks, "columns (Parquet, feature): dictionary of each row group holds only its categories", f"{dict_ok}/{n_blocks} row groups")
    # band counts of the feature index = band counts of the points
    bounds = [F[:-1]] + [F_E[lvl] for lvl in range(L, 0, -1)] + [F[1:]]
    idx_counts = np.stack([b - a for a, b in zip(bounds, bounds[1:])], axis=1)[:, ::-1]  # column = band 0 .. L
    rep.must(el, np.array_equal(idx_counts, sums_ft[:, :n_bands]), "feature index: counts per feature and band match the points")
    res.sums_feature = {categories[i]: sums_ft[i] for i in range(len(categories)) if sums_ft[i].any()}
    same_points = set(res.sums_feature) == set(res.sums_spatial) and all(
        np.array_equal(res.sums_feature[n], res.sums_spatial[n]) for n in res.sums_feature
    )
    rep.must(
        el,
        same_points,
        "orders: both tables hold the same points at every level (counts per feature and band, sums of p, x, y)",
    )
    return res


# --- shapes (RFC 4) and the table annotating them -----------------------------------------------------------------


def check_shapes(store: Path, name: str, rep: Report) -> None:
    import geopandas as gpd
    import shapely

    el = f"shapes/{name}"
    path = store / "shapes" / name
    zj = read_json(path / "zarr.json")
    attrs = zj.get("attributes", {})
    si = attrs.get("spatial_index")
    if si is None:
        rep.info(el, "no spatial_index", "an element without a spatial index is stored as before RFC 4")
        return
    rep.must(el, True, "metadata: spatial_index in the attributes of the element")
    conv = [c for c in attrs.get("zarr_conventions", []) if c.get("name") == "spatial_index"]
    rep.must(el, len(conv) == 1, "metadata: spatial_index registered in zarr_conventions")
    if conv:
        rep.should(el, conv[0].get("spec_url") == RFC4_URL, "metadata: zarr_conventions spec_url is RFC 4", conv[0].get("spec_url", ""))
    version = si.get("version", "")
    storage = version.rsplit("+", 1)[1] if "+" in version else None
    rep.must(el, storage in ("parquet", "zarr"), "metadata: version ends with +parquet or +zarr", version)
    axes = si.get("axes") or []
    rep.must(el, sorted(axes) == sorted(attrs.get("axes", [])), "metadata: axes are the axes of the element", f"{axes} vs {attrs.get('axes')}")
    levels = si.get("levels") or []
    rep.must(el, len(levels) == 1, "metadata: a single level", f"{len(levels)} levels")
    if not levels:
        return
    rep.should(el, "P" not in levels[0], "metadata: the level has no fraction P (shapes are not sampled)")
    grid = Grid.from_level(levels[0])
    rep.info(el, "grid", f"tile size {levels[0]['tile_size']}, grid {levels[0]['grid_shape']}, version {version}, table {si.get('table')!r}")

    files = sorted((path / "spatial").glob("*.parquet"))
    pq_file = path / "spatial" / "shapes.parquet"
    if storage == "parquet":
        rep.must(el, pq_file.is_file() and files == [pq_file], "file layout: the shapes are a single file, spatial/shapes.parquet", str([f.name for f in files]))
    if not pq_file.is_file():
        return
    pf = pq.ParquetFile(pq_file)
    schema = pf.schema_arrow
    geo = json.loads(schema.metadata[b"geo"]) if schema.metadata and b"geo" in schema.metadata else {}
    gcol = geo.get("primary_column", "geometry")
    enc = geo.get("columns", {}).get(gcol, {}).get("encoding", "?")
    rep.should(el, enc.lower() != "wkb", "geometry: GeoArrow instead of WKB", f"encoding {enc!r}")
    gdf = gpd.read_parquet(pq_file)
    types = set(gdf.geom_type.unique())
    rep.must(
        el,
        not ({"Polygon", "MultiPolygon"} <= types),
        "geometry: Polygon and MultiPolygon mixed are written as MultiPolygon",
        f"types {sorted(types)}, encoding {enc}",
    )
    names = schema.names
    index_cols = []
    if schema.metadata and b"pandas" in schema.metadata:
        index_cols = [c for c in json.loads(schema.metadata[b"pandas"]).get("index_columns", []) if isinstance(c, str)]
    rep.should(el, names[0] == gcol, "geometry: the geometry column first", str(names[:3]))
    if index_cols:
        rep.should(el, len(names) > 1 and names[1] == index_cols[0], "geometry: then the instance id", str(names[:3]))

    n = len(gdf)
    off_p = path / "spatial" / "tile_offsets" / "0"
    bnd_p = path / "spatial" / "tile_bounds" / "0"
    if not rep.must(el, (off_p / "zarr.json").is_file() and (bnd_p / "zarr.json").is_file(), "spatial order: tile_offsets/0 and tile_bounds/0 exist"):
        return
    O = np.asarray(open_array(off_p)[:], np.int64)
    rep.must(el, np.issubdtype(open_array(off_p).dtype, np.integer) and O.shape == (grid.n_tiles + 1,), "tile_offsets/0: integer, one entry per tile plus one")
    rep.must(el, O[0] == 0 and O[-1] == n and np.all(np.diff(O) >= 0), "tile_offsets/0: from 0 to the number of rows, non-decreasing", f"{O[0]}..{O[-1]} for {n} rows")
    geoms = gdf.geometry.to_numpy()
    if "radius" in gdf.columns:
        c = shapely.get_coordinates(geoms)
        r = gdf["radius"].to_numpy(np.float64)[:, None]
        bmin, bmax = c - r, c + r
    else:
        b = shapely.bounds(geoms)
        c = shapely.get_coordinates(shapely.centroid(geoms))
        bmin, bmax = b[:, :2], b[:, 2:]
    ids, covered = grid.tiles(c)
    rows = np.arange(n)
    tile_rows = np.searchsorted(O, rows, side="right") - 1
    rep.must(el, covered.all(), "grid: the tiles cover the centroids", f"{(~covered).sum()} outside")
    rep.must(el, np.array_equal(ids, tile_rows), "spatial order: rows sorted by the tile of their centroid (C order)", f"{(ids != tile_rows).sum()} rows elsewhere")
    B = np.asarray(open_array(bnd_p)[:], np.float64)
    rep.must(el, B.shape == (grid.n_tiles, 2, len(axes)), "tile_bounds/0: shape (number of tiles, 2, number of axes)", str(B.shape))
    exp = np.full((grid.n_tiles, 2, len(axes)), np.nan)
    if n:
        starts = np.flatnonzero(np.diff(tile_rows, prepend=-1))
        tiles = tile_rows[starts]
        exp[tiles, 0] = np.minimum.reduceat(bmin, starts, axis=0)
        exp[tiles, 1] = np.maximum.reduceat(bmax, starts, axis=0)
    rep.must(el, B.shape == exp.shape and np.array_equal(B, exp, equal_nan=True), "tile_bounds/0: the bounding box of the shapes of each tile, NaN if empty")
    t = np.stack(np.unravel_index(ids, tuple(grid.shape)), axis=1)
    lo = grid.origin + t * grid.tile_size
    within = np.all((bmin >= lo) & (bmax <= lo + grid.tile_size), axis=1).mean() if n else 1.0
    rep.should(el, within > 0.5, "when to use it: more than 50% of the shapes within the tile of their centroid", f"{within:.1%}")
    sizes = np.asarray([pf.metadata.row_group(i).num_rows for i in range(pf.num_row_groups)])
    rg_starts = np.concatenate([[0], np.cumsum(sizes)[:-1]])
    rep.should(
        el,
        0.5 * SHAPES_ROW_GROUP <= np.median(sizes) <= 2 * SHAPES_ROW_GROUP,
        "file layout: row groups of about 5,000 shapes",
        f"{len(sizes)} row groups, median {np.median(sizes):,.0f}",
    )
    tile_starts = np.unique(O[:-1][np.diff(O) > 0])
    rep.should(el, np.isin(rg_starts, tile_starts).all(), "file layout: row groups start at the start of a tile", f"{np.isin(rg_starts, tile_starts).mean():.0%}")
    cm = (zj.get("consolidated_metadata") or {}).get("metadata", {})
    rep.should(el, "spatial/tile_offsets/0" in cm and "spatial/tile_bounds/0" in cm, "reading: Zarr metadata of the element consolidated")
    rep.info(el, "shapes", f"{n:,} shapes, {int((np.diff(O) > 0).sum()):,} non-empty tiles of {grid.n_tiles:,}, footer {pf.metadata.serialized_size / 1e3:.0f} kB")

    if si.get("table"):
        check_table(store, si["table"], name, gdf.index, rep)


def check_table(store: Path, table: str, shapes_name: str, shapes_index: Any, rep: Report) -> None:
    import anndata

    el = f"tables/{table}"
    path = store / "tables" / table
    if not rep.must(el, (path / "zarr.json").is_file(), f"table: the table named by shapes/{shapes_name} exists"):
        return
    g = zarr.open_group(str(path), mode="r")
    obs = anndata.io.read_elem(g["obs"])
    uns = anndata.io.read_elem(g["uns"]) if "uns" in g else {}
    sd_attrs = uns.get("spatialdata_attrs", {})
    region = sd_attrs.get("region")
    regions = [region] if isinstance(region, str) else list(region or [])
    rep.must(el, shapes_name in regions, f"table: region is the shapes element {shapes_name!r}", str(region))
    ik = sd_attrs.get("instance_key")
    rk = sd_attrs.get("region_key")
    if not rep.must(el, ik in obs.columns, "table: instance_key is a column of obs", str(ik)):
        return
    rows = obs[rk].astype(str).to_numpy() == shapes_name if rk in obs.columns else np.ones(len(obs), bool)
    ids = obs[ik].to_numpy()[rows]
    sidx = np.asarray(shapes_index)
    rep.must(el, np.isin(ids, sidx).all(), "table: its instance ids are the index of the shapes", f"{(~np.isin(ids, sidx)).sum()} not in the shapes")
    rep.should(el, len(ids) == len(sidx) and np.array_equal(ids, sidx), "table: rows in the order of the shapes")
    X = g["X"]
    rep.must(el, X.attrs.get("encoding-type") == "csr_matrix", "table: X is CSR", str(X.attrs.get("encoding-type")))
    layers = g["layers"] if "layers" in g else None
    has_csc = layers is not None and "X_csc" in layers
    rep.should(el, has_csc, "table: the CSC copy is layers['X_csc']")
    if not has_csc:
        return
    C = layers["X_csc"]
    rep.must(el, C.attrs.get("encoding-type") == "csc_matrix", "table: layers['X_csc'] is CSC", str(C.attrs.get("encoding-type")))
    shape = tuple(X.attrs["shape"])
    rep.must(el, tuple(C.attrs["shape"]) == shape, "table: X and X_csc have the same shape")
    x_indptr, c_indptr = np.asarray(X["indptr"][:], np.int64), np.asarray(C["indptr"][:], np.int64)
    nnz = int(x_indptr[-1])
    if not rep.must(el, nnz == int(c_indptr[-1]), "table: X and X_csc have the same number of stored values", f"{nnz} vs {int(c_indptr[-1])}"):
        return
    from scipy import sparse

    xd, xi = np.asarray(X["data"][:]), np.asarray(X["indices"][:])
    cd, ci = np.asarray(C["data"][:]), np.asarray(C["indices"][:])
    csr = sparse.csr_matrix((xd, xi, x_indptr), shape=shape)
    csc = sparse.csc_matrix((cd, ci, c_indptr), shape=shape)
    same = abs(csr - csc).max() == 0 if nnz else True
    rep.must(el, same, "table: X and X_csc hold the same values")
    rep.info(el, "table", f"{shape[0]:,} x {shape[1]:,}, {nnz:,} stored values")


# --- cross-variant comparison -------------------------------------------------------------------------------------


def compare_variants(results: list[PointsResult], rep: Report) -> None:
    if len(results) < 2:
        return
    ref = results[0]
    for r in results[1:]:
        el = f"points/{r.name} vs points/{ref.name}"
        rep.must(el, r.levels == ref.levels, "variants: same grids and fractions P")
        rep.must(el, r.n_rows == ref.n_rows, "variants: same number of points", f"{r.n_rows} vs {ref.n_rows}")
        if r.tile_offsets is not None and ref.tile_offsets is not None and len(r.tile_offsets) == len(ref.tile_offsets):
            rep.must(el, all(np.array_equal(a, b) for a, b in zip(r.tile_offsets, ref.tile_offsets)), "variants: same tile offsets in every band")
        if r.feature_offsets is not None and ref.feature_offsets is not None:
            if r.categories == ref.categories:
                rep.must(el, all(np.array_equal(a, b) for a, b in zip(r.feature_offsets, ref.feature_offsets)), "variants: same feature offsets")
            else:
                rep.info(el, "variants: feature offsets", "category lists differ in order; compared by name below")
        if r.sums_spatial is not None and ref.sums_spatial is not None:
            same = set(r.sums_spatial) == set(ref.sums_spatial) and all(
                np.array_equal(r.sums_spatial[n], ref.sums_spatial[n]) for n in ref.sums_spatial
            )
            rep.must(el, same, "variants: same points, priorities and bands per feature (counts, sums of p, x, y)")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("store", type=Path)
    ap.add_argument("--points", nargs="*", help="points elements to check (default: all)")
    ap.add_argument("--shapes", nargs="*", help="shapes elements to check (default: all)")
    ap.add_argument("--no-scan", action="store_true", help="metadata, offsets and layout only, without reading the rows")
    ap.add_argument("--compare", action="store_true", help="compare the indexed points elements with each other")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--json", type=Path, help="write the findings as JSON")
    args = ap.parse_args()

    rep = Report()
    store: Path = args.store
    results: list[PointsResult] = []
    pts = args.points if args.points is not None else sorted(p.name for p in (store / "points").glob("*") if (p / "zarr.json").is_file())
    for name in pts:
        log(f"checking points/{name}")
        r = check_points(store, name, rep, args.workers, scan=not args.no_scan)
        if r is not None:
            results.append(r)
    shp = args.shapes if args.shapes is not None else sorted(p.name for p in (store / "shapes").glob("*") if (p / "zarr.json").is_file())
    for name in shp:
        log(f"checking shapes/{name}")
        check_shapes(store, name, rep)
    if args.compare:
        compare_variants(results, rep)
    rep.print()
    print(f"\n{rep.n_fail} MUST failures, {rep.n_warn} SHOULD warnings")
    if args.json:
        args.json.write_text(json.dumps([asdict(f) for f in rep.findings], indent=1) + "\n")
    sys.exit(1 if rep.n_fail else 0)


if __name__ == "__main__":
    main()
