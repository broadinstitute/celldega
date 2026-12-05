"""Build a SpatialData store with tiled transcripts (RFC 3) and tiled cells (RFC 4) for the Celldega demo.

Luca Marconato's implementation of the two RFCs writes the spatial index: the spatialdata branch
``tiled-points-spatial-index``, pinned in ``pyproject.toml``. The script calls it unchanged and only chooses the
inputs and the variants to compare:

- ``points/transcripts``: RFC 3 in Parquet, the default format, with the writer's defaults. Row groups hold 250,000
  to 1,048,576 rows, part files about 20 million rows, and there is a feature-major table by gene.
- ``points/transcripts_zarr``: the same points in the Zarr format (experimental in RFC 3), with the same grid, levels
  and priorities, and also a feature-major table.
- ``points/transcripts_tile_rg``: the same points in Parquet with one row group per tile (``row_group_min_rows=1``),
  the writer's only setting changed. This breaks the RFC's recommendation (SHOULD) on row-group size on purpose, to
  measure what that recommendation costs or saves a browser.
- ``shapes/cell_boundaries``: RFC 4, one GeoArrow Parquet file sorted by tile, with ``tile_offsets/0`` and
  ``tile_bounds/0``.
- ``tables/table``: the cell-by-gene table, annotating ``cell_boundaries`` and in the order of the shapes. ``X`` is
  stored as CSR and ``layers["X_csc"]`` as CSC. ``var`` holds per-gene statistics (``mean``, ``std``, ``max``,
  ``non_zero``), which Celldega would otherwise compute from the whole of ``X`` in the browser. For Atera, the
  names of ``var`` are the gene symbols of its ``feature_name`` column, the names the transcripts use, instead of
  the Ensembl ids of the reader (``feature_id`` stays a column).
- the morphology image, with its pixels unchanged. The ``image_chunks`` step rewrites each level in chunks of
  512 x 512 pixels per channel inside shards of 4096 x 4096 (Zarr v3 sharding), so that a browser reads a
  view's pixels and not whole 4096 x 4096 chunks of about 20 MB per channel, as the readers write them; every
  pixel is compared with the source before a level is replaced.

Writers MUST keep the priorities of points that are indexed again (RFC 3, "Priority"). The variants therefore read
the indexed ``transcripts`` element and reuse its grid and fractions P, so all three hold the same points in the same
bands and tiles.

The writer does not consolidate the Zarr metadata of each element, which RFC 3 and RFC 4 recommend ("Reading"). This
script consolidates each indexed element, then the root of the store.

Usage, from this directory::

    uv run python build_rfc_store.py skin  --src <skin_full.zarr> --out <skin_rfc.zarr>
    uv run python build_rfc_store.py atera --src <Atera_..._outs> --out <kidney_rfc.zarr>
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import partial
import json
from pathlib import Path
import shutil
import sys
import time
from typing import Any
import warnings

import dask.array as da
import numpy as np
import pandas as pd
import pyarrow.parquet as pq
from scipy import sparse
import spatialdata as sd
from spatialdata._io.io_points import _read_points
from spatialdata._io.spatial_index import (
    read_metadata,
    reorder_table_to_shapes,
    write_points_with_spatial_index,
    write_shapes_with_spatial_index,
)
from spatialdata.models import TableModel
import zarr


STEPS = ("image", "image_chunks", "points", "variants", "shapes", "table", "var", "consolidate")
SHAPES_NAME = "cell_boundaries"
TABLE_NAME = "table"
POINTS_NAME = "transcripts"
ZARR_VARIANT = "transcripts_zarr"
TILE_RG_VARIANT = "transcripts_tile_rg"

_T0 = time.perf_counter()


def log(msg: str) -> None:
    print(f"[{time.perf_counter() - _T0:8.1f}s] {msg}", flush=True)


@dataclass
class Source:
    images: dict[str, Any]
    points: Any  # dask DataFrame
    shapes: Any  # GeoDataFrame
    table: Any  # AnnData


def annotate_shapes(table: Any, shapes_name: str, instance_key: str) -> Any:
    """Make the table annotate the shapes, as RFC 4 requires: ``region`` is the shapes element and ``instance_key``
    holds the shapes index."""
    table.obs["region"] = pd.Categorical([shapes_name] * table.n_obs)
    table.uns[TableModel.ATTRS_KEY] = {
        "region": shapes_name,
        "region_key": "region",
        "instance_key": instance_key,
    }
    return table


def load_skin(src: Path) -> Source:
    """The Xenium skin store of the first proof of concept (``skin_full.zarr`` on Hugging Face).

    Its table annotates the ``cell_labels`` raster, which the store does not hold. The ``cell_id`` of the table is
    also the index of ``cell_boundaries``, so the table is re-annotated to the shapes.
    """
    sdata = sd.read_zarr(src)
    table = annotate_shapes(sdata.tables[TABLE_NAME], SHAPES_NAME, "cell_id")
    return Source(
        images={"morphology_focus": sdata.images["morphology_focus"]},
        points=sdata.points[POINTS_NAME],
        shapes=sdata.shapes[SHAPES_NAME],
        table=table,
    )


def load_atera(src: Path, with_image: bool) -> Source:
    """A 10x Atera bundle, read with the spatialdata-io Atera reader (unchanged).

    The reader skips the label rasters, so its table annotates ``cell_boundaries`` (instance key ``cell_id``).
    """
    import spatialdata_io

    sdata = spatialdata_io.atera(
        src,
        cells_table=True,
        cells_boundaries=True,
        nucleus_boundaries=False,
        cells_labels=False,
        nucleus_labels=False,
        transcripts=True,
        morphology_images=with_image,
        morphology_3d_images=False,
    )
    attrs = sdata.tables[TABLE_NAME].uns[TableModel.ATTRS_KEY]
    if attrs["region"] != SHAPES_NAME:
        raise ValueError(
            f"Expected the Atera table to annotate {SHAPES_NAME!r}, got {attrs['region']!r}."
        )
    return Source(
        images=dict(sdata.images),
        points=sdata.points[POINTS_NAME],
        shapes=sdata.shapes[SHAPES_NAME],
        table=sdata.tables[TABLE_NAME],
    )


def dir_bytes(path: Path) -> int:
    return sum(f.stat().st_size for f in path.rglob("*") if f.is_file())


def parquet_summary(element: Path, sidecar: dict[str, Any] | None) -> dict[str, Any]:
    """Part files, row groups and footer sizes of each Parquet table of a points element."""
    out: dict[str, Any] = {}
    if sidecar is None:
        return out
    for order, entry in sidecar["tables"].items():
        rgs, footers = [], []
        for rel in entry["files"]:
            md = pq.ParquetFile(element / rel).metadata
            rgs += [md.row_group(i).num_rows for i in range(md.num_row_groups)]
            footers.append(md.serialized_size)
        rgs_a = np.asarray(rgs)
        out[order] = {
            "files": len(entry["files"]),
            "row_groups": len(rgs),
            "rows_per_row_group": {
                "min": int(rgs_a.min()),
                "median": float(np.median(rgs_a)),
                "max": int(rgs_a.max()),
            },
            "footer_bytes_total": int(sum(footers)),
            "footer_bytes_max": int(max(footers)),
        }
    return out


def element_report(path: Path, md: Any, stats: dict[str, Any] | None) -> dict[str, Any]:
    _, sidecar = read_metadata(path)
    rep: dict[str, Any] = {
        "spatial_index": md.to_dict(),
        "bytes_on_disk": dir_bytes(path),
        "parquet": parquet_summary(path, sidecar),
    }
    if stats is not None:
        rep["writer_stats"] = {k: v for k, v in stats.items() if k != "tmp_dir"}
    return rep


def drop_empty_partitions(points: Any) -> Any:
    """Leave out the empty partitions of a dask dataframe.

    The writer at fbc498c fails on an empty partition: in its scatter pass, ``cuts`` is empty and ``ends`` is ``[0]``,
    so the strict ``zip`` raises. The Atera reader yields one empty partition per empty tile of the bundle.
    """
    from concurrent.futures import ThreadPoolExecutor

    attrs = dict(points.attrs)
    col = points.columns[0]

    # One partition at a time, as the writer reads them. Projecting the whole frame first (``points[[col]]``) lets
    # dask-expr fuse Parquet partitions, and the lengths would then belong to other partitions.
    def n_rows(i: int) -> int:
        return len(points.get_partition(i)[[col]].compute(scheduler="sync"))

    with ThreadPoolExecutor(8) as ex:
        lens = list(ex.map(n_rows, range(points.npartitions)))
    keep = [i for i, n in enumerate(lens) if n > 0]
    if len(keep) < points.npartitions:
        log(
            f"leaving out {points.npartitions - len(keep)} empty partitions of {points.npartitions}"
        )
        points = points.partitions[keep]
        points.attrs.update(attrs)
        kept = sum(
            len(points.get_partition(j)[[col]].compute(scheduler="sync"))
            for j in range(points.npartitions)
        )
        if kept != sum(lens):
            raise AssertionError(
                f"{kept} rows left after dropping the empty partitions, expected {sum(lens)}"
            )
    log(f"{sum(lens):,} rows in {len(keep)} partitions")
    return points


def read_indexed_points(path: Path) -> Any:
    """The indexed element as a lazy dataframe, with ``__spatialdata_p__`` and the global gene categories.

    Dask reads the categories of each Parquet row group, which RFC 3 compacts to the genes present there. Setting
    the global list from the Parquet sidecar keeps the gene codes, and hence the feature index, the same in every
    variant.
    """
    pts = _read_points(path)
    md, sidecar = read_metadata(path)
    fk = md.feature_key
    if fk is not None and sidecar is not None:
        attrs = dict(pts.attrs)
        cats = sidecar["tables"]["feature"]["categories"]
        # set_categories recodes to the global order; astype would not: two unordered categorical dtypes with the
        # same categories compare equal, whatever their order, and the cast is then skipped
        meta = pd.Series(pd.Categorical([], categories=cats), name=fk)
        pts[fk] = pts[fk].map_partitions(_global_categories, cats, meta=meta)
        pts.attrs.update(attrs)
    return pts


def _global_categories(s: pd.Series, cats: list[str]) -> pd.Series:
    if not isinstance(s.dtype, pd.CategoricalDtype):
        s = s.astype("category")
    return s.cat.set_categories(cats)


def same_grid_kwargs(md: Any) -> dict[str, Any]:
    """Builder arguments that reproduce the grid and the levels of ``md`` exactly."""
    lv0 = md.levels[0]
    tiled = [a for a in ("x", "y") if a in md.axes]
    return {
        "axes": list(md.axes),
        "tiled_axes": tiled,
        "tile_size": [lv0.tile_size[md.axes.index(a)] for a in tiled],
        "origin": list(lv0.origin),
        "n_levels": md.n_levels,
        "P": [lv.P for lv in md.levels],
    }


def write_variant(
    name: str, pts: Any, out: Path, md0: Any, tmp: Path, **kwargs: Any
) -> tuple[Any, dict[str, Any]]:
    """Index the points again with the grid, levels and priorities of ``md0``; ``kwargs`` go to the writer."""
    path = out / "points" / name
    log(f"writing points/{name} ({kwargs})")
    md, stats = write_points_with_spatial_index(
        pts, path, overwrite=True, tmp_dir=tmp, progress=log, **same_grid_kwargs(md0), **kwargs
    )
    if md.levels != md0.levels:
        raise AssertionError(
            f"points/{name}: grid differs from points/{POINTS_NAME}:\n{md.levels}\n{md0.levels}"
        )
    if stats["n_rows"] != md0_rows(out):
        raise AssertionError(
            f"points/{name}: {stats['n_rows']} rows, points/{POINTS_NAME} has {md0_rows(out)}"
        )
    return md, stats


def md0_rows(out: Path) -> int:
    _, sidecar = read_metadata(out / "points" / POINTS_NAME)
    assert sidecar is not None
    return int(sidecar["tables"]["spatial"]["first_row"][-1])


def materialize_x(table: Any) -> Any:
    """Load a lazy (dask) X as a SciPy CSR matrix before reordering, so it is never densified."""
    X = table.X
    if isinstance(X, da.Array):
        log(f"loading X {X.shape} from {X.npartitions} lazy blocks")
        X = X.compute()
    if not sparse.issparse(X):
        X = sparse.csr_matrix(X)
    table.X = sparse.csr_matrix(X)
    return table


def gene_statistics(
    csc: zarr.Group, block_values: int = 100_000_000
) -> tuple[pd.DataFrame, dict[str, int]]:
    """Per-gene statistics of a CSC matrix group, as Celldega's SpatialData adapter defines them.

    The definitions are those of ``geneStats`` in ``js/spatialdata/csr.js``, which the adapter runs on the whole of
    ``X`` when ``var`` lacks these columns. Zeros count as values: ``mean`` is the sum over all cells divided by the
    number of cells and ``std`` is the population standard deviation over all cells. ``max`` is at least 0, and
    ``non_zero`` is the fraction of cells with a non-zero value.

    The values are read in blocks of whole genes, at most ``block_values`` at a time unless one gene has more.
    """
    if csc.attrs.get("encoding-type") != "csc_matrix":
        raise ValueError(
            f"expected a csc_matrix, found {csc.attrs.get('encoding-type')!r}: run the table step first"
        )
    n_cells, n_genes = (int(v) for v in csc.attrs["shape"])
    indptr = np.asarray(csc["indptr"][:], dtype=np.int64)
    data = csc["data"]
    total = np.zeros(n_genes)
    total_sq = np.zeros(n_genes)
    vmax = np.zeros(n_genes)
    non_zero = np.zeros(n_genes, dtype=np.int64)
    g0 = 0
    while g0 < n_genes:
        # the last gene boundary within block_values of the start of g0, and at least one gene
        g1 = int(np.searchsorted(indptr, indptr[g0] + block_values, side="right")) - 1
        g1 = min(max(g1, g0 + 1), n_genes)
        start, end = int(indptr[g0]), int(indptr[g1])
        if end > start:
            values = np.asarray(data[start:end], dtype=np.float64)
            genes = g0 + np.flatnonzero(np.diff(indptr[g0 : g1 + 1]))
            # each non-empty gene runs to the start of the next one: empty genes between them have no values
            starts = indptr[genes] - start
            total[genes] = np.add.reduceat(values, starts)
            total_sq[genes] = np.add.reduceat(values * values, starts)
            vmax[genes] = np.maximum(0.0, np.maximum.reduceat(values, starts))
            non_zero[genes] = np.add.reduceat((values != 0).astype(np.int64), starts)
        g0 = g1
    mean = total / n_cells
    std = np.sqrt(np.maximum(0.0, total_sq / n_cells - mean * mean))
    stats = pd.DataFrame({"mean": mean, "std": std, "max": vmax, "non_zero": non_zero / n_cells})
    stored = int(indptr[-1])
    return stats, {"stored_values": stored, "explicit_zeros": stored - int(non_zero.sum())}


def point_feature_names(out: Path) -> list[str] | None:
    """The feature names of ``points/transcripts``, from its Parquet sidecar."""
    path = out / "points" / POINTS_NAME
    if not path.exists():
        return None
    _, sidecar = read_metadata(path)
    feature = (sidecar or {}).get("tables", {}).get("feature")
    return list(feature["categories"]) if feature else None


def _copy_window(src: Any, dst: Any, sel: tuple[Any, ...], where: str) -> None:
    """Copy one window of an array and check that it reads back identical."""
    block = src[sel]
    dst[sel] = block
    if not np.array_equal(dst[sel], block):
        raise ValueError(f"{where}: the rewritten pixels differ at {sel}")


def rechunk_image(
    element: Path, chunk: int, shard: int, tmp: Path, workers: int = 8
) -> dict[str, Any]:
    """Rewrite each level of an image element in ``(1, chunk, chunk)`` chunks inside ``(1, shard, shard)`` shards.

    With ``shard=0`` the level is chunked without sharding. Shards hold a level's pixels in few files while a reader
    fetches single inner chunks by byte range. Every window is read back and compared with the source before the
    level replaces the original, so the pixels are unchanged.
    """
    report: dict[str, Any] = {"chunk": chunk, "shard": shard, "levels": {}}
    levels = sorted(
        (p for p in element.iterdir() if (p / "zarr.json").exists()),
        key=lambda p: p.name,
    )
    for level in levels:
        if json.loads((level / "zarr.json").read_text()).get("node_type") != "array":
            continue
        t = time.perf_counter()
        src = zarr.open_array(level, mode="r")
        n_c, h, w = src.shape
        inner = (1, chunk, chunk)
        # a shard is a multiple of the chunk and no larger than the level needs
        shards = (
            (1, min(shard, -(-h // chunk) * chunk), min(shard, -(-w // chunk) * chunk))
            if shard
            else None
        )
        dst_path = tmp / f"{element.name}_{level.name}"
        shutil.rmtree(dst_path, ignore_errors=True)
        dst = zarr.create_array(
            store=str(dst_path),
            shape=src.shape,
            dtype=src.dtype,
            chunks=inner,
            shards=shards,
            compressors=src.compressors,
            fill_value=src.fill_value,
            dimension_names=src.metadata.dimension_names,
            attributes=dict(src.attrs),
            zarr_format=3,
        )
        # one window per shard (or per source chunk without sharding): no two writes touch one file
        wy, wx = (shards[1], shards[2]) if shards else (src.chunks[1], src.chunks[2])
        sels = [
            (c, slice(y, min(y + wy, h)), slice(x, min(x + wx, w)))
            for c in range(n_c)
            for y in range(0, h, wy)
            for x in range(0, w, wx)
        ]
        with ThreadPoolExecutor(workers) as pool:
            list(pool.map(partial(_copy_window, src, dst, where=str(level)), sels))
        before = dir_bytes(level)
        old = tmp / f"{element.name}_{level.name}.old"
        level.rename(old)
        shutil.move(str(dst_path), str(level))
        shutil.rmtree(old)
        report["levels"][level.name] = {
            "shape": list(src.shape),
            "chunks_before": list(src.chunks),
            "chunks": list(inner),
            "shards": list(shards) if shards else None,
            "bytes_before": before,
            "bytes": dir_bytes(level),
            "s": round(time.perf_counter() - t, 1),
        }
        log(f"{element.name}/{level.name}: {report['levels'][level.name]}")
    return report


def main() -> None:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("source", choices=("skin", "atera"))
    ap.add_argument("--src", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument(
        "--steps", default=",".join(STEPS), help=f"comma-separated subset of {', '.join(STEPS)}"
    )
    ap.add_argument(
        "--variants", default="zarr,tile_rg", help="comma-separated subset of zarr, tile_rg"
    )
    ap.add_argument("--no-image", action="store_true", help="do not copy the morphology image")
    ap.add_argument("--target-points-per-tile", type=int, default=10_000)
    ap.add_argument(
        "--var-names",
        default=None,
        help="column of var whose values become the names of var (the var step); default feature_name for atera",
    )
    ap.add_argument(
        "--image-chunk", type=int, default=512, help="chunk edge in pixels (the image_chunks step)"
    )
    ap.add_argument(
        "--image-shard",
        type=int,
        default=4096,
        help="shard edge in pixels, a multiple of the chunk; 0 for no shards",
    )
    ap.add_argument("--overwrite", action="store_true", help="delete --out first")
    args = ap.parse_args()

    steps = [s for s in args.steps.split(",") if s]
    unknown = set(steps) - set(STEPS)
    if unknown:
        sys.exit(f"unknown steps: {sorted(unknown)}")
    if args.image_shard % args.image_chunk:
        sys.exit("--image-shard must be a multiple of --image-chunk")
    out: Path = args.out
    tmp = out.parent / f".{out.name}.build_tmp"
    report_path = out.parent / f"{out.stem}_build_report.json"
    report: dict[str, Any] = json.loads(report_path.read_text()) if report_path.exists() else {}
    report.setdefault("source", {"kind": args.source, "path": str(args.src)})
    report.setdefault("elements", {})

    def save_report() -> None:
        report_path.write_text(json.dumps(report, indent=1, default=str) + "\n")

    if args.overwrite and out.exists():
        log(f"deleting {out}")
        shutil.rmtree(out)
    tmp.mkdir(parents=True, exist_ok=True)

    src: Source | None = None
    if any(s in steps for s in ("image", "points", "shapes", "table")):
        log(f"reading the {args.source} source {args.src}")
        src = (
            load_skin(args.src)
            if args.source == "skin"
            else load_atera(args.src, with_image=not args.no_image)
        )
        log(
            f"source: {src.points.npartitions} point partitions, {len(src.shapes):,} shapes, table {src.table.shape}"
        )

    if "image" in steps:
        images = {} if args.no_image else src.images
        if out.exists():
            raise FileExistsError(f"{out} exists; pass --overwrite or leave out the image step")
        log(f"writing the store with images {list(images)}")
        t = time.perf_counter()
        # without consolidated metadata until the end: the index elements are written next to the SpatialData writer
        sd.SpatialData(images=images).write(out, consolidate_metadata=False)
        report["image_write_s"] = time.perf_counter() - t
        save_report()
    elif not out.exists():
        sys.exit(f"{out} does not exist: run the image step first")

    if "image_chunks" in steps and (out / "images").exists():
        for element in sorted(p for p in (out / "images").iterdir() if (p / "zarr.json").exists()):
            log(
                f"rewriting images/{element.name} in {args.image_chunk} px chunks, {args.image_shard} px shards"
            )
            report["elements"][f"images/{element.name}"] = rechunk_image(
                element, args.image_chunk, args.image_shard, tmp
            )
            save_report()

    if "points" in steps:
        path = out / "points" / POINTS_NAME
        log(f"writing points/{POINTS_NAME} (parquet, writer defaults)")
        md, stats = write_points_with_spatial_index(
            drop_empty_partitions(src.points),
            path,
            storage="parquet",
            overwrite=True,
            target_points_per_tile=args.target_points_per_tile,
            tmp_dir=tmp,
            progress=log,
        )
        report["elements"][f"points/{POINTS_NAME}"] = element_report(path, md, stats)
        save_report()
        log(
            f"points/{POINTS_NAME}: {stats['n_rows']:,} rows, {md.n_levels} levels, {stats['timings']}"
        )

    if "variants" in steps:
        base = out / "points" / POINTS_NAME
        md0, _ = read_metadata(base)
        pts = drop_empty_partitions(read_indexed_points(base))
        for v in [v for v in args.variants.split(",") if v]:
            if v == "zarr":
                name, kw = ZARR_VARIANT, {"storage": "zarr"}
            elif v == "tile_rg":
                name, kw = TILE_RG_VARIANT, {"storage": "parquet", "row_group_min_rows": 1}
            else:
                sys.exit(f"unknown variant {v!r}")
            md, stats = write_variant(name, pts, out, md0, tmp, **kw)
            report["elements"][f"points/{name}"] = element_report(out / "points" / name, md, stats)
            save_report()
            log(f"points/{name}: {stats['timings']}")

    order = None
    if "shapes" in steps:
        path = out / "shapes" / SHAPES_NAME
        log(f"writing shapes/{SHAPES_NAME} ({len(src.shapes):,} shapes)")
        t = time.perf_counter()
        md, order = write_shapes_with_spatial_index(
            src.shapes, path, overwrite=True, table=TABLE_NAME
        )
        rep = element_report(path, md, None)
        rep["write_s"] = time.perf_counter() - t
        pf = pq.ParquetFile(path / "spatial" / "shapes.parquet").metadata
        rep["parquet"] = {
            "row_groups": pf.num_row_groups,
            "rows_per_row_group_median": float(
                np.median([pf.row_group(i).num_rows for i in range(pf.num_row_groups)])
            ),
            "footer_bytes": pf.serialized_size,
        }
        report["elements"][f"shapes/{SHAPES_NAME}"] = rep
        save_report()
        log(f"shapes/{SHAPES_NAME}: grid {md.levels[0]}, {md.extra}")

    if "table" in steps:
        if order is None:
            # the shapes were written by an earlier run: their order is the one stored on disk
            from spatialdata._io.io_shapes import _read_shapes

            shapes_index = _read_shapes(out / "shapes" / SHAPES_NAME).index
        else:
            shapes_index = src.shapes.index[order]
        table = materialize_x(src.table)
        log(
            "reordering the table to the order of the shapes, with X as CSR and layers['X_csc'] as CSC"
        )
        new = reorder_table_to_shapes(table, shapes_index, add_csc=True)
        new.uns[TableModel.ATTRS_KEY] = dict(table.uns[TableModel.ATTRS_KEY])
        new = TableModel.parse(new)
        sdata = sd.read_zarr(out)
        if TABLE_NAME in sdata.tables:
            del sdata.tables[TABLE_NAME]
            sdata.delete_element_from_disk(TABLE_NAME)
        sdata.tables[TABLE_NAME] = new
        log(f"writing tables/{TABLE_NAME} {new.shape}")
        sdata.write_element(TABLE_NAME)
        report["elements"][f"tables/{TABLE_NAME}"] = {
            "shape": list(new.shape),
            "nnz": int(new.X.nnz),
            "bytes_on_disk": dir_bytes(out / "tables" / TABLE_NAME),
        }
        save_report()

    if "var" in steps:
        from anndata.io import read_elem, write_elem

        group = zarr.open_group(str(out / "tables" / TABLE_NAME), mode="r+")
        var = read_elem(group["var"])
        log(f"computing the per-gene statistics of tables/{TABLE_NAME} from layers['X_csc']")
        t = time.perf_counter()
        stats, counts = gene_statistics(group["layers"]["X_csc"])
        if len(stats) != len(var):
            raise AssertionError(f"{len(stats)} genes in layers['X_csc'], {len(var)} in var")
        var_report: dict[str, Any] = {
            "statistics": list(stats.columns),
            "statistics_s": time.perf_counter() - t,
            **counts,
        }
        for col in stats.columns:
            var[col] = stats[col].to_numpy()
        names_column = args.var_names or ("feature_name" if args.source == "atera" else None)
        features = point_feature_names(out)
        if names_column is not None:
            names = var[names_column].astype(str)
            if names.isna().any() or not names.is_unique:
                raise ValueError(
                    f"var[{names_column!r}] has missing or repeated values: it cannot name var"
                )
            var_report["names"] = {"from_column": names_column, "previous_index": var.index.name}
            var.index = pd.Index(names.to_numpy(), name=None)
        if features is not None:
            var_report["point_features_in_var_names"] = (
                f"{int(np.isin(features, var.index).sum())} of {len(features)}"
            )
        write_elem(group, "var", var)
        report["elements"].setdefault(f"tables/{TABLE_NAME}", {})["var"] = var_report
        save_report()
        log(f"var: {var_report}")

    if "consolidate" in steps:
        with warnings.catch_warnings():
            # zarr warns about the Parquet files it cannot parse as Zarr nodes
            warnings.filterwarnings("ignore", category=zarr.errors.ZarrUserWarning)
            for kind in ("points", "shapes"):
                for el in sorted(p for p in (out / kind).iterdir() if (p / "zarr.json").exists()):
                    attrs = json.loads((el / "zarr.json").read_text()).get("attributes", {})
                    if "spatial_index" in attrs:
                        log(f"consolidating the Zarr metadata of {kind}/{el.name}")
                        zarr.consolidate_metadata(str(out), path=f"{kind}/{el.name}")
            log("consolidating the Zarr metadata of the store")
            zarr.consolidate_metadata(str(out))
        report["bytes_on_disk"] = dir_bytes(out)
        save_report()

    shutil.rmtree(tmp, ignore_errors=True)
    log(f"done: {out} ({dir_bytes(out) / 1e9:.2f} GB); report in {report_path}")


if __name__ == "__main__":
    main()
