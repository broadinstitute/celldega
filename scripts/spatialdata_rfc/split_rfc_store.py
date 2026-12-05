"""Split a store built by build_rfc_store.py into two SpatialData stores whose points differ only in format.

- ``<stem>_parquet.zarr``: ``points/transcripts`` in Parquet, the writer's defaults (the store's
  ``transcripts``);
- ``<stem>_zarr.zarr``: ``points/transcripts`` in the Zarr format of RFC 3 (the store's ``transcripts_zarr``,
  renamed).

Both hold the store's images, shapes and table, so a viewer opened on either reads the same data and only the
points are read differently. Nothing is rewritten: every file is cloned (copy on write, on APFS) or copied, and only
the root's consolidated metadata is written again. An element's own metadata does not name the element, so renaming
``transcripts_zarr`` changes no byte of it. The one-row-group-per-tile variant stays in the full store only.

Usage, from this directory::

    uv run python split_rfc_store.py ../../notebooks/data/spatialdata_rfc/kidney/kidney_rfc.zarr
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
import warnings

import zarr


POINTS_NAME = "transcripts"
SPLITS = {"parquet": "transcripts", "zarr": "transcripts_zarr"}


def clone(src: Path, dst: Path) -> None:
    """Copy ``src`` to ``dst`` as a clone where the file system allows it (APFS), else as a copy."""
    if sys.platform == "darwin":
        result = subprocess.run(["cp", "-cR", str(src), str(dst)], capture_output=True, text=True)
        if result.returncode == 0:
            return
        print(f"  cloning {src} failed ({result.stderr.strip()}); copying instead")
    if src.is_dir():
        shutil.copytree(src, dst)
    else:
        shutil.copy2(src, dst)


def logical_bytes(path: Path) -> int:
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file())


def split(store: Path, out_dir: Path, overwrite: bool) -> list[Path]:
    made = []
    for suffix, element in SPLITS.items():
        source = store / "points" / element
        if not (source / "zarr.json").exists():
            sys.exit(f"{source} does not exist: build the {element} element first")
        dst = out_dir / f"{store.stem}_{suffix}.zarr"
        if dst.exists():
            if not overwrite:
                sys.exit(f"{dst} exists; pass --overwrite")
            shutil.rmtree(dst)
        print(f"{dst.name}: points/{POINTS_NAME} from points/{element}")
        dst.mkdir(parents=True)
        for child in sorted(store.iterdir()):
            if child.name == "points":
                (dst / "points").mkdir()
                clone(child / "zarr.json", dst / "points" / "zarr.json")
                clone(source, dst / "points" / POINTS_NAME)
            elif child.name != "zarr.json":
                clone(child, dst / child.name)
        clone(store / "zarr.json", dst / "zarr.json")
        with warnings.catch_warnings():
            # zarr warns about the Parquet files it cannot parse as Zarr nodes
            warnings.filterwarnings("ignore", category=zarr.errors.ZarrUserWarning)
            zarr.consolidate_metadata(str(dst))

        nodes = json.loads((dst / "zarr.json").read_text())["consolidated_metadata"]["metadata"]
        points = sorted(k for k in nodes if k.count("/") == 1 and k.startswith("points/"))
        if points != [f"points/{POINTS_NAME}"]:
            sys.exit(f"{dst}: expected one points element, the metadata lists {points}")
        if "spatial_index" not in nodes[points[0]].get("attributes", {}):
            sys.exit(
                f"{dst}: points/{POINTS_NAME} has no spatial index in the consolidated metadata"
            )
        storage = (
            "parquet"
            if (dst / "points" / POINTS_NAME / "spatial_index.parquet.json").exists()
            else "zarr"
        )
        print(
            f"  {storage} points, {logical_bytes(dst) / 1e9:.1f} GB "
            f"(points {logical_bytes(dst / 'points') / 1e9:.1f} GB)"
        )
        made.append(dst)
    return made


def main() -> None:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("store", type=Path, help="a store written by build_rfc_store.py")
    ap.add_argument("--out-dir", type=Path, default=None, help="default: next to the store")
    ap.add_argument("--overwrite", action="store_true", help="replace split stores that exist")
    args = ap.parse_args()
    split(args.store.resolve(), (args.out_dir or args.store.parent).resolve(), args.overwrite)


if __name__ == "__main__":
    main()
