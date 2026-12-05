# SpatialData RFC 3 and RFC 4 stores for Celldega

Tools to write, check, read and time SpatialData stores whose points carry the spatial index
of [RFC 3 (tiled points)](https://spatialdata-spec.scverse.org/rfcs/0003-tiled-points.html) and
whose shapes carry that of
[RFC 4 (tiled shapes)](https://spatialdata-spec.scverse.org/rfcs/0004-tiled-shapes.html).
Celldega's reader of these stores is in [`js/spatialdata/rfc/`](../../js/spatialdata/rfc/).

| Script                    | What it does                                                                                                                                                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `build_rfc_store.py`      | Writes a store from a Xenium SpatialData store or a 10x Atera bundle with Luca Marconato's writer (spatialdata `tiled-points-spatial-index` @ `fbc498c`, unchanged): the points in three layouts, the shapes, the table, per-gene statistics, the image in small chunks. |
| `split_rfc_store.py`      | Makes two stores from one: points in Parquet (`<name>_parquet.zarr`) or in Zarr (`<name>_zarr.zarr`), with the same images, shapes and table. Files are cloned unchanged; only the root metadata is written again.                                                       |
| `check_rfc_store.py`      | Checks every requirement (MUST) of both RFCs over every row, reports unmet recommendations (SHOULD) as warnings, and checks that the points layouts hold the same points.                                                                                                |
| `validate_rfc_reader.mjs` | Runs Celldega's reader over HTTP, outside the browser: the same views on every points layout, in one store or across stores, must return the same points.                                                                                                                |
| `bench_browser.py`        | Times the Landscape in headless Chrome on each points layout and view, in one store or across stores, with an optional network delay.                                                                                                                                    |

## Use

The Python scripts run in this directory's `uv` project (`uv sync` once). The writer and
spatialdata-io are pinned in `pyproject.toml`.

```bash
# write: <src> is a Xenium SpatialData store (skin) or an Atera output bundle (atera)
uv run python build_rfc_store.py atera --src <Atera_..._outs> --out kidney_rfc.zarr
# one step again, e.g. the per-gene statistics, then the consolidated metadata
uv run python build_rfc_store.py atera --src <...> --out kidney_rfc.zarr --steps var,consolidate

# check
uv run python check_rfc_store.py kidney_rfc.zarr --compare --workers 8 --json check.json

# split into the two stores to publish: kidney_rfc_parquet.zarr and kidney_rfc_zarr.zarr
uv run python split_rfc_store.py kidney_rfc.zarr

# read over HTTP (any server with byte ranges, e.g. celldega.viz.get_local_server)
npx esbuild validate_rfc_reader.mjs --bundle --platform=node --format=esm \
  --loader:.wasm=binary --outfile=/tmp/validate_rfc.mjs
STORE=http://127.0.0.1:<port>/kidney_rfc.zarr node /tmp/validate_rfc.mjs
STORE=http://127.0.0.1:<port>/kidney_rfc_parquet.zarr,http://127.0.0.1:<port>/kidney_rfc_zarr.zarr \
  node /tmp/validate_rfc.mjs

# time in headless Chrome, on the GPU (npm run build first); --latency-ms adds a delay to
# every request, --swiftshader draws in software (slow: it then times drawing, not reading)
uv run bench_browser.py --root <dir> --store kidney_rfc.zarr --options cluster=azimuth_coarse \
  --views close:28322:16570:0.8,far:28322:16570:-5.5:trx --repeat 3 --out bench/
# the Parquet and the Zarr store, runs interleaved
uv run bench_browser.py --root <dir> --store kidney_rfc_parquet.zarr,kidney_rfc_zarr.zarr ...
```

## The stores

`build_rfc_store.py` writes each store with the points three ways, all with the same points,
priorities, bands and tiles:

- `points/transcripts`: Parquet, the writer's defaults (row groups of 250 k to 1 M rows);
- `points/transcripts_zarr`: the Zarr format of RFC 3;
- `points/transcripts_tile_rg`: Parquet with one row group per tile, which breaks the RFC's
  recommendation on row-group size on purpose, to measure it.

`shapes/cell_boundaries` carries the RFC 4 index, and `tables/table` annotates it, in the
order of the shapes, with a CSC copy of `X` in `layers["X_csc"]` and per-gene `mean`, `std`,
`max` and `non_zero` in `var`. Without these statistics, Celldega computes them in the
browser from the whole of `X`. For Atera, the names of `var` are set to the gene symbols the
transcripts use (spatialdata-io names them by Ensembl id).

`split_rfc_store.py` then makes the two stores to publish, each with one points element
`transcripts`: the Parquet one (writer defaults) or the Zarr one. The tile-row-group variant
stays in the full store, for benchmarks.

The image is OME-Zarr in chunks of 512 x 512 pixels per channel inside shards of
4096 x 4096 (the `image_chunks` step, pixels unchanged). The readers write 4096 x 4096 chunks
of about 20 MB each, which a browser fetches whole even for a close-up: 92 MB of image for a
skin close-up, against 6 MB in small chunks.

The writer at `fbc498c` fails on an empty dask partition, so the script leaves those out. It
also consolidates the Zarr metadata of each indexed element and of the store, which the RFCs
recommend and the writer does not do.
