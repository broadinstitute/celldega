"""A Xenium bundle is read as delivered, and never written to.

Bundles differ by software version (``cells.parquet`` or only ``cells.csv.gz``,
folders or ``.tar.gz`` archives, where the morphology image is), and may be
read-only or a folder of symlinks.
"""

import gzip
import importlib.util
import io
import os
from pathlib import Path
import tarfile

import numpy as np
import pandas as pd
import pytest
from scipy.io import mmwrite
from scipy.sparse import csr_matrix
import tifffile

import celldega.pre as pre
from celldega.pre import xenium_bundle


def _load_pipeline():
    """The pipeline module itself: test_chromium.py leaves a stand-in in sys.modules."""
    path = Path(pre.__file__).parent / "run_pre_processing.py"
    spec = importlib.util.spec_from_file_location("_celldega_run_pre_processing", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


run_pre_processing = _load_pipeline()

CELLS = pd.DataFrame(
    {
        "cell_id": ["aaaa-1", "bbbb-1", "cccc-1"],
        "x_centroid": [1.0, 2.0, 3.0],
        "y_centroid": [4.0, 5.0, 6.0],
        "transcript_counts": [10, 20, 30],
    }
)
CLUSTERS = pd.DataFrame({"Barcode": ["aaaa-1", "bbbb-1", "cccc-1"], "Cluster": [1, 2, 1]})
CLUSTERS_CSV = "analysis/clustering/gene_expression_graphclust/clusters.csv"


def _tar_add(tar, name, data: bytes):
    info = tarfile.TarInfo(name)
    info.size = len(data)
    tar.addfile(info, io.BytesIO(data))


def _gz(data: bytes) -> bytes:
    return gzip.compress(data)


def _matrix_files() -> dict[str, bytes]:
    """A 2-gene x 3-cell count matrix in the bundle's MTX layout."""
    buffer = io.BytesIO()
    mmwrite(buffer, csr_matrix(np.array([[1, 0, 2], [0, 3, 0]])))
    return {
        "barcodes.tsv.gz": _gz(b"aaaa-1\nbbbb-1\ncccc-1\n"),
        "features.tsv.gz": _gz(b"ENSG1\tGENE1\tGene Expression\nENSG2\tGENE2\tGene Expression\n"),
        "matrix.mtx.gz": _gz(buffer.getvalue()),
    }


def _bundle(root: Path, *, archives=True, parquet=True, csv=True) -> Path:
    """A bundle as the instrument delivers it: archives packed (or unpacked)."""
    root.mkdir(parents=True, exist_ok=True)
    if parquet:
        CELLS.to_parquet(root / "cells.parquet", index=False)
    if csv:
        CELLS.to_csv(root / "cells.csv.gz", index=False)
    for name in ("cells.zarr.zip", "transcripts.parquet", "cell_boundaries.parquet"):
        (root / name).write_bytes(b"")
    clusters = CLUSTERS.to_csv(index=False).encode()
    if archives:
        with tarfile.open(root / "analysis.tar.gz", "w:gz") as tar:
            _tar_add(tar, CLUSTERS_CSV, clusters)
            _tar_add(tar, "analysis/umap/gene_expression_2_components/projection.csv", b"x\n")
        with tarfile.open(root / "cell_feature_matrix.tar.gz", "w:gz") as tar:
            for name, data in _matrix_files().items():
                _tar_add(tar, f"cell_feature_matrix/{name}", data)
    else:
        (root / CLUSTERS_CSV).parent.mkdir(parents=True)
        (root / CLUSTERS_CSV).write_bytes(clusters)
        (root / "cell_feature_matrix").mkdir()
        for name, data in _matrix_files().items():
            (root / "cell_feature_matrix" / name).write_bytes(data)
    tifffile.imwrite(
        root / "morphology_focus.ome.tif",
        np.ones((8, 8), dtype=np.uint16),
        metadata={"axes": "YX"},
    )
    return root


def _listing(root: Path) -> set[str]:
    return {str(path.relative_to(root)) for path in root.rglob("*")}


# --- cells -------------------------------------------------------------------


@pytest.mark.parametrize(
    ("parquet", "csv", "read_from"),
    [(True, True, "cells.parquet"), (False, True, "cells.csv.gz"), (True, False, "cells.parquet")],
)
def test_cells_are_read_from_the_form_the_bundle_has(tmp_path, parquet, csv, read_from):
    root = _bundle(tmp_path / "outs", parquet=parquet, csv=csv)
    assert xenium_bundle.xenium_cells_path(root).name == read_from

    cells = pre.read_xenium_cells(root)

    assert cells.index.name == "cell_id"
    assert cells.index.tolist() == ["aaaa-1", "bbbb-1", "cccc-1"]
    assert cells.columns.tolist() == ["x_centroid", "y_centroid"]
    assert cells["y_centroid"].tolist() == [4.0, 5.0, 6.0]


def test_cells_path_of_a_missing_form_falls_back_to_the_one_beside_it(tmp_path):
    """The pipeline names cells.csv.gz; an older call site may pass it."""
    root = _bundle(tmp_path / "outs", csv=False)
    cells = pre.read_xenium_cells(root / "cells.csv.gz")
    assert cells["x_centroid"].tolist() == [1.0, 2.0, 3.0]


def test_cell_ids_stored_as_bytes_are_decoded(tmp_path):
    root = tmp_path / "outs"
    root.mkdir()
    CELLS.assign(cell_id=[b"aaaa-1", b"bbbb-1", b"cccc-1"]).to_parquet(root / "cells.parquet")
    assert pre.read_xenium_cells(root).index.tolist() == ["aaaa-1", "bbbb-1", "cccc-1"]


def test_a_bundle_without_cells_says_what_was_looked_for(tmp_path):
    with pytest.raises(FileNotFoundError, match=r"cells\.parquet, cells\.csv\.gz"):
        pre.read_xenium_cells(tmp_path)


# --- archives ----------------------------------------------------------------


@pytest.mark.parametrize("archives", [True, False])
def test_clusters_are_read_from_the_folder_or_the_archive(tmp_path, archives):
    root = _bundle(tmp_path / "outs", archives=archives)
    before = _listing(root)

    clusters = pre.read_xenium_clusters(root)

    assert clusters["Cluster"].to_dict() == {"aaaa-1": 1, "bbbb-1": 2, "cccc-1": 1}
    assert _listing(root) == before


@pytest.mark.parametrize("archives", [True, False])
def test_the_matrix_is_read_from_the_folder_or_the_archive(tmp_path, archives):
    root = _bundle(tmp_path / "outs", archives=archives)
    before = _listing(root)

    with pre.xenium_folder(root, "cell_feature_matrix") as folder:
        unpacked_outside = root not in folder.parents
        cbg = pre.read_cbg_mtx(folder)

    assert unpacked_outside is archives
    assert cbg.index.tolist() == ["aaaa-1", "bbbb-1", "cccc-1"]
    assert cbg["GENE1"].tolist() == [1, 0, 2]
    assert cbg["GENE2"].tolist() == [0, 3, 0]
    # Nothing was written into the bundle, and the temporary folder is gone.
    assert _listing(root) == before
    assert not archives or not folder.exists()


def test_a_missing_folder_and_archive_is_named(tmp_path):
    with (
        pytest.raises(FileNotFoundError, match=r"analysis\.tar\.gz"),
        pre.xenium_folder(tmp_path, "analysis"),
    ):
        pass
    with pytest.raises(FileNotFoundError, match=r"analysis\.tar\.gz"):
        pre.read_xenium_clusters(tmp_path)


def test_a_broken_archive_keeps_its_error(tmp_path):
    """The reason is shown, not an exit status."""
    (tmp_path / "cell_feature_matrix.tar.gz").write_bytes(b"not a tar file")
    with (
        pytest.raises(OSError, match=r"Could not unpack .*cell_feature_matrix\.tar\.gz"),
        pre.xenium_folder(tmp_path, "cell_feature_matrix"),
    ):
        pass


# --- read-only and symlinked bundles -------------------------------------------


def test_a_bundle_of_symlinks_is_read(tmp_path):
    """`gzip -dk` refused a symlinked cells.csv.gz ("not a regular file")."""
    real = _bundle(tmp_path / "real")
    linked = tmp_path / "linked"
    linked.mkdir()
    for path in real.iterdir():
        (linked / path.name).symlink_to(path)

    assert xenium_bundle.missing_xenium_files(linked) == []
    assert len(pre.read_xenium_cells(linked)) == 3
    assert len(pre.read_xenium_clusters(linked)) == 3
    with pre.xenium_folder(linked, "cell_feature_matrix") as folder:
        assert pre.read_cbg_mtx(folder).shape == (3, 2)


@pytest.mark.skipif(os.name == "nt" or os.geteuid() == 0, reason="needs file permissions")
def test_a_read_only_bundle_is_read(tmp_path):
    root = _bundle(tmp_path / "outs")
    before = _listing(root)
    root.chmod(0o555)
    try:
        assert xenium_bundle.missing_xenium_files(root) == []
        assert len(pre.read_xenium_cells(root)) == 3
        assert len(pre.read_xenium_clusters(root)) == 3
        with pre.xenium_folder(root, "cell_feature_matrix") as folder:
            assert pre.read_cbg_mtx(folder).shape == (3, 2)
    finally:
        root.chmod(0o755)
    assert _listing(root) == before


# --- required files ------------------------------------------------------------


@pytest.mark.parametrize("archives", [True, False])
def test_a_bundle_passes_as_delivered_or_unpacked(tmp_path, archives):
    root = _bundle(tmp_path / "outs", archives=archives)
    assert xenium_bundle.missing_xenium_files(root) == []
    pre._check_required_files("Xenium", str(root))


def test_missing_files_are_listed_with_the_forms_accepted(tmp_path):
    root = _bundle(tmp_path / "outs", parquet=False, csv=False)
    (root / "analysis.tar.gz").unlink()
    (root / "transcripts.parquet").unlink()

    missing = xenium_bundle.missing_xenium_files(root)

    assert missing == [
        "transcripts.parquet",
        "cells.parquet or cells.csv.gz",
        "analysis (a folder) or analysis.tar.gz",
    ]
    with pytest.raises(FileNotFoundError, match=r"analysis \(a folder\) or analysis\.tar\.gz"):
        pre._check_required_files("Xenium", str(root))


# --- morphology image ------------------------------------------------------------


def _image(path: Path, shape, axes):
    path.parent.mkdir(parents=True, exist_ok=True)
    tifffile.imwrite(path, np.ones(shape, dtype=np.uint16), metadata={"axes": axes})


def test_the_root_focus_image_is_used_before_the_z_stack(tmp_path):
    """Xenium Onboard Analysis 1.x and Xenium Ranger 1.6."""
    _image(tmp_path / "morphology.ome.tif", (3, 8, 8), "ZYX")
    _image(tmp_path / "morphology_mip.ome.tif", (8, 8), "YX")
    assert pre.resolve_xenium_morphology_ome_path(tmp_path).name == "morphology_mip.ome.tif"

    _image(tmp_path / "morphology_focus.ome.tif", (8, 8), "YX")
    assert pre.resolve_xenium_morphology_ome_path(tmp_path).name == "morphology_focus.ome.tif"

    # A newer bundle's morphology_focus folder still comes first.
    _image(tmp_path / "morphology_focus" / "morphology_focus_0000.ome.tif", (4, 8, 8), "CYX")
    assert pre.resolve_xenium_morphology_ome_path(tmp_path).name == "morphology_focus_0000.ome.tif"


def test_a_cohort_can_mix_layouts(tmp_path):
    old, new = tmp_path / "xoa_1_4", tmp_path / "xoa_2_0"
    _image(old / "morphology_focus.ome.tif", (8, 8), "YX")
    _image(old / "morphology.ome.tif", (3, 8, 8), "ZYX")
    _image(new / "morphology_focus" / "morphology_focus_0000.ome.tif", (4, 8, 8), "CYX")

    assert pre.check_xenium_image_layers(old, "dapi").name == "morphology_focus.ome.tif"
    assert pre.check_xenium_image_layers(new, "all").name == "morphology_focus_0000.ome.tif"


def test_all_layers_of_a_single_channel_image_says_to_use_dapi(tmp_path):
    _image(tmp_path / "morphology_focus.ome.tif", (8, 8), "YX")
    with pytest.raises(ValueError, match=r"has 1 channel.*use image_tile_layer='dapi'"):
        pre.check_xenium_image_layers(tmp_path, "all")


def test_a_z_stack_is_projected_to_its_maximum(tmp_path):
    """A bundle with only the Z-stack: its brightest plane per pixel is tiled."""
    stack = np.zeros((3, 8, 8), dtype=np.uint16)
    stack[0, 0, 0], stack[1, 0, 0], stack[2, 4, 4] = 5, 9, 7
    path = tmp_path / "morphology.ome.tif"
    tifffile.imwrite(path, stack, metadata={"axes": "ZYX"})
    with tifffile.TiffFile(path) as tif:
        assert tif.series[0].axes == "ZYX"
        projection = pre._max_projection(tif.series[0])
    np.testing.assert_array_equal(projection, stack.max(axis=0))

    tiled = {}

    def tile(_path, name, img, _lut_max):
        tiled[name] = img
        return {"method": "test"}

    out = tmp_path / "out"
    out.mkdir()
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(pre, "_tile_morphology_channel", tile)
        pre.create_image_tiles_xenium(str(tmp_path), str(out), image_tile_layer="dapi")
    np.testing.assert_array_equal(tiled["dapi"], stack.max(axis=0))


# --- pre.main: fail before writing ----------------------------------------------


def test_main_without_pyvips_fails_first_with_the_install_command(tmp_path, monkeypatch):
    root = _bundle(tmp_path / "data" / "outs")
    (root / "experiment.xenium").write_text("{}")
    out = tmp_path / "DegaFiles"
    monkeypatch.setattr(pre, "pyvips", None)
    monkeypatch.setattr(pre, "_PYVIPS_ERROR", ImportError("No module named 'pyvips'"))

    with pytest.raises(ImportError, match=r'pip install "celldega\[pre\]"'):
        run_pre_processing.main("outs", str(tmp_path / "data"), 250, path_dega_files=str(out))

    assert not out.exists()


def test_main_checks_the_image_layers_before_writing(tmp_path, monkeypatch):
    root = _bundle(tmp_path / "data" / "outs")
    (root / "experiment.xenium").write_text("{}")
    out = tmp_path / "DegaFiles"
    monkeypatch.setattr(pre, "require_pyvips", lambda: None)

    with pytest.raises(ValueError, match="use image_tile_layer='dapi'"):
        run_pre_processing.main(
            "outs", str(tmp_path / "data"), 250, image_tile_layer="all", path_dega_files=str(out)
        )

    assert not out.exists()


def test_main_of_a_missing_sample_does_not_create_it(tmp_path):
    with pytest.raises(FileNotFoundError, match="does not exist"):
        run_pre_processing.main("typo", str(tmp_path), 250, path_dega_files=str(tmp_path / "out"))
    assert not (tmp_path / "typo").exists()


def test_a_failed_image_step_leaves_no_intermediate(tmp_path, monkeypatch):
    out = tmp_path / "out"
    out.mkdir()

    def fail(_data_dir, path_dega_files, image_tile_layer="dapi"):
        (Path(path_dega_files) / "dapi_output_regular.tif").write_bytes(b"0" * 10)
        raise RuntimeError("tiling failed")

    monkeypatch.setattr(pre, "require_pyvips", lambda: None)
    monkeypatch.setattr(pre, "create_image_tiles_xenium", fail)
    with pytest.raises(RuntimeError, match="tiling failed"):
        pre.create_image_tiles("Xenium", str(tmp_path), str(out))
    assert list(out.iterdir()) == []
