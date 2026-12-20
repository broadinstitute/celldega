"""Read a Xenium output bundle as it was delivered, without changing it.

A bundle's files come in more than one form: ``cells.parquet`` beside
``cells.csv.gz``, and ``analysis/`` and ``cell_feature_matrix/`` either as
folders or as ``.tar.gz`` archives. The readers here take whichever form is
there and write nothing into the bundle, so a bundle can be read-only (an S3
mount, a shared instrument folder) or a folder of symlinks. An archive is
unpacked into a temporary folder that is removed afterwards.

- ``read_xenium_cells``: cell centroids, from ``cells.parquet`` or ``cells.csv.gz``.
- ``read_xenium_clusters``: the bundle's graph-based clusters.
- ``xenium_folder``: a bundle folder, unpacked from its archive when needed.
- ``missing_xenium_files``: what ``pre.main`` needs that a bundle lacks.
"""

from contextlib import contextmanager
from pathlib import Path
import tarfile
import tempfile

import pandas as pd


# Each form a bundle's cell table comes in, in the order tried. ``cells.parquet``
# is in bundles from Xenium Onboard Analysis 1.3 on, and is the fastest to read.
CELL_TABLES = ("cells.parquet", "cells.csv.gz", "cells.csv")

CLUSTERS_CSV = "analysis/clustering/gene_expression_graphclust/clusters.csv"

_CENTROID_COLUMNS = ["cell_id", "x_centroid", "y_centroid"]


def xenium_cells_path(path) -> Path:
    """The cell table of a Xenium bundle, in the first form that is there.

    Args:
        path: The bundle's folder, or the path of one form of its cell table
            (e.g. ``<bundle>/cells.csv.gz``): another form beside it is used
            when that one is missing.

    Returns:
        The path of ``cells.parquet``, ``cells.csv.gz`` or ``cells.csv``.

    Raises:
        FileNotFoundError: If the bundle has none of them.
    """
    path = Path(path)
    if path.is_file():
        return path
    folder = path if path.is_dir() else path.parent
    for name in CELL_TABLES:
        if (folder / name).is_file():
            return folder / name
    raise FileNotFoundError(f"No cell table in '{folder}': looked for {', '.join(CELL_TABLES)}.")


def read_xenium_cells(path) -> pd.DataFrame:
    """Read a Xenium bundle's cell centroids, in microns.

    Reads ``cells.parquet`` when the bundle has it, else ``cells.csv.gz`` (or
    ``cells.csv``), directly: nothing is decompressed into the bundle.

    Args:
        path: The bundle's folder, or the path of its cell table.

    Returns:
        A DataFrame indexed by ``cell_id`` with columns ``x_centroid`` and
        ``y_centroid``.
    """
    table = xenium_cells_path(path)
    if table.name.endswith(".parquet"):
        cells = pd.read_parquet(table, columns=_CENTROID_COLUMNS)
        # Bundles before Xenium Onboard Analysis 2 store cell_id as bytes.
        if len(cells) and isinstance(cells["cell_id"].iloc[0], bytes):
            cells["cell_id"] = cells["cell_id"].str.decode("utf-8")
        return cells.set_index("cell_id")
    return pd.read_csv(table, index_col=0, usecols=_CENTROID_COLUMNS)


def _archive(data_dir, name: str) -> Path:
    return Path(data_dir) / f"{name}.tar.gz"


def _extract(archive: Path, destination: Path, members=None) -> None:
    """Unpack a bundle archive, refusing paths that leave ``destination``."""
    try:
        with tarfile.open(archive) as tar:
            # The "data" filter (Python 3.11.4 and later) refuses absolute paths,
            # links out of the folder and device files.
            kwargs = {"filter": "data"} if hasattr(tarfile, "data_filter") else {}
            tar.extractall(destination, members=members, **kwargs)
    except (tarfile.TarError, OSError) as error:
        raise OSError(f"Could not unpack '{archive}': {error}") from error


@contextmanager
def xenium_folder(data_dir, name: str):
    """A folder of a Xenium bundle, unpacked from its archive when needed.

    Yields ``<data_dir>/<name>`` when it is a folder. When the bundle only has
    ``<name>.tar.gz`` (as delivered by the instrument), the archive is unpacked
    into a temporary folder, which is removed when the block ends: the bundle
    is not written to.

    Args:
        data_dir: The bundle's folder.
        name: ``"cell_feature_matrix"`` or ``"analysis"``.

    Yields:
        The folder's path.

    Raises:
        FileNotFoundError: If the bundle has neither the folder nor the archive.

    Example::

        with xenium_folder(data_dir, "cell_feature_matrix") as folder:
            cbg = dega.pre.read_cbg_mtx(folder)
    """
    folder = Path(data_dir) / name
    if folder.is_dir():
        yield folder
        return
    archive = _archive(data_dir, name)
    if not archive.is_file():
        raise FileNotFoundError(f"'{data_dir}' has neither a '{name}' folder nor '{archive.name}'.")
    with tempfile.TemporaryDirectory(prefix=f"celldega_{name}_") as tmp:
        _extract(archive, Path(tmp))
        unpacked = Path(tmp) / name
        # An archive made without its top folder unpacks its files directly.
        yield unpacked if unpacked.is_dir() else Path(tmp)


def read_xenium_clusters(data_dir) -> pd.DataFrame:
    """Read a Xenium bundle's graph-based clusters.

    Reads ``analysis/clustering/gene_expression_graphclust/clusters.csv``, from
    the ``analysis`` folder or, when the bundle only has ``analysis.tar.gz``,
    from the archive (only that file is read out of it).

    Args:
        data_dir: The bundle's folder.

    Returns:
        A DataFrame indexed by cell barcode with one column, ``Cluster``.

    Raises:
        FileNotFoundError: If the bundle has no clusters.
    """
    clusters_csv = Path(data_dir) / CLUSTERS_CSV
    if clusters_csv.is_file():
        return pd.read_csv(clusters_csv, index_col=0)
    archive = _archive(data_dir, "analysis")
    if archive.is_file():
        try:
            with tarfile.open(archive) as tar:
                for member in tar:
                    if member.isfile() and member.name.lstrip("./").endswith(CLUSTERS_CSV):
                        return pd.read_csv(tar.extractfile(member), index_col=0)
        except (tarfile.TarError, OSError) as error:
            raise OSError(f"Could not read '{archive}': {error}") from error
        raise FileNotFoundError(f"'{archive}' has no {CLUSTERS_CSV}.")
    raise FileNotFoundError(
        f"No clusters in '{data_dir}': looked for {CLUSTERS_CSV} and analysis.tar.gz."
    )


def missing_xenium_files(data_dir) -> list[str]:
    """What ``pre.main`` reads from a Xenium bundle that this one lacks.

    Each file is looked for in every form it is delivered in, so a bundle
    passes as downloaded, with its archives still packed.

    Args:
        data_dir: The bundle's folder.

    Returns:
        A description of each missing file; empty when the bundle is complete
        (the morphology image is checked apart, see
        ``resolve_xenium_morphology_ome_path``).
    """
    root = Path(data_dir)
    missing = [
        name
        for name in ("cells.zarr.zip", "transcripts.parquet", "cell_boundaries.parquet")
        if not (root / name).exists()
    ]
    if not any((root / name).is_file() for name in CELL_TABLES):
        missing.append(" or ".join(CELL_TABLES[:2]))
    missing.extend(
        f"{name} (a folder) or {name}.tar.gz"
        for name in ("cell_feature_matrix", "analysis")
        if not (root / name).is_dir() and not _archive(root, name).is_file()
    )
    return missing
