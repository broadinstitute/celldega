"""``cell_name_prefix``: one AnnData whose obs names are ``"<dataset>_<cell>"``
describes the cells of a widget's datasets, whose DegaFiles may reuse cell names
(IST DegaFiles name their cells cell1, cell2, ... in every section)."""

import io
import warnings

import numpy as np
import pandas as pd
import pytest


try:
    import anndata as ad

    from celldega.viz import CellCloud, Landscape, Yearbook
except Exception as e:  # pragma: no cover - if deps missing skip
    pytest.skip(f"celldega modules unavailable: {e}", allow_module_level=True)


URLS = ["https://example.invalid/dsA", "https://example.invalid/dsB"]
DATASET = "__dataset_index__"

# Both datasets' DegaFiles name their cells cell1..cell3; the AnnData gives the
# same names different clusters in each dataset.
NAMES = ["dsA_cell1", "dsA_cell2", "dsA_cell3", "dsB_cell1", "dsB_cell2", "dsB_cell3"]
CLUSTERS = ["0", "1", "2", "2", "0", "1"]


def _adata(names=NAMES, clusters=CLUSTERS, umap=False, spatial=False) -> ad.AnnData:
    obs = pd.DataFrame(
        {"leiden": pd.Categorical(clusters, categories=["0", "1", "2"])}, index=names
    )
    adata = ad.AnnData(obs=obs, uns={"leiden_colors": ["#1f77b4", "#ff7f0e", "#2ca02c"]})
    rows = np.arange(len(names), dtype=float)
    if umap:
        adata.obsm["X_umap"] = np.column_stack([rows, -rows])
    if spatial:
        adata.obsm["spatial"] = np.column_stack([rows * 10, rows * 20])
    return adata


def _build(widget_class, adata, **kwargs):
    """The widget and the cell_name_prefix warnings building it raised."""
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        widget = widget_class(adata=adata, cell_name_prefix=True, cluster_attr="leiden", **kwargs)
    messages = [str(w.message) for w in caught if "cell_name_prefix" in str(w.message)]
    return widget, messages


def _landscape(adata, **kwargs):
    return _build(Landscape, adata, technology="Xenium", transform=np.eye(3), **kwargs)


def _read(payload: bytes) -> pd.DataFrame:
    return pd.read_parquet(io.BytesIO(payload))


def _shown(frame: pd.DataFrame, dataset: int, column: str = "leiden") -> dict:
    """``{cell: value}`` the front end shows for a dataset (rows grouped by dataset)."""
    rows = frame[frame[DATASET] == dataset]
    return dict(zip(rows["cell_id"], rows[column].tolist(), strict=True))


def test_each_dataset_shows_its_own_cells_labels() -> None:
    # The reproduction in the bug report: every dataset showed the last one's labels.
    landscape, warned = _landscape(_adata(), base_url=URLS, dataset_names=["dsA", "dsB"])

    sent = _read(landscape.meta_cell_parquet)
    assert _shown(sent, 0) == {"cell1": "0", "cell2": "1", "cell3": "2"}
    assert _shown(sent, 1) == {"cell1": "2", "cell2": "0", "cell3": "1"}
    assert warned == []
    # The front end keeps cells named by a linked widget to the dataset on screen.
    assert [entry["cell_name_prefix"] for entry in landscape.base_urls] == ["dsA", "dsB"]
    # Python keeps the metadata keyed by DegaFiles cell name.
    assert list(landscape.meta_cell.index) == ["cell1", "cell2", "cell3"] * 2


def test_umap_and_centroids_keep_each_rows_dataset() -> None:
    landscape, _ = _landscape(
        _adata(umap=True, spatial=True), base_url=URLS, dataset_names=["dsA", "dsB"]
    )

    umap = _read(landscape.umap_parquet)
    assert _shown(umap, 1, "umap_0") == {"cell1": 3.0, "cell2": 4.0, "cell3": 5.0}
    centroids = _read(landscape.centroids_parquet)
    assert _shown(centroids, 0, "x") == {"cell1": 0.0, "cell2": 10.0, "cell3": 20.0}
    assert _shown(centroids, 1, "x") == {"cell1": 30.0, "cell2": 40.0, "cell3": 50.0}


def test_dataset_names_may_contain_underscores() -> None:
    # The longer name wins: "a_b_cell1" belongs to dataset "a_b", not "a".
    names = ["a_cell1", "a_cell_2", "a_b_cell1", "a_b_cell_2"]
    landscape, warned = _landscape(
        _adata(names, ["0", "1", "2", "0"]), base_url=URLS, dataset_names=["a", "a_b"]
    )

    sent = _read(landscape.meta_cell_parquet)
    assert _shown(sent, 0) == {"cell1": "0", "cell_2": "1"}
    assert _shown(sent, 1) == {"cell1": "2", "cell_2": "0"}
    assert warned == []


def test_dataset_labels_from_base_url_entries() -> None:
    # Entries named by "label" (their short_label stays the default "DS-1").
    base_url = [{"url": URLS[0], "label": "A"}, {"url": URLS[1], "label": "B"}]
    landscape, warned = _landscape(_adata(["A_cell1", "B_cell1"], ["0", "1"]), base_url=base_url)

    sent = _read(landscape.meta_cell_parquet)
    assert _shown(sent, 0) == {"cell1": "0"}
    assert _shown(sent, 1) == {"cell1": "1"}
    assert warned == []


def test_cells_of_datasets_not_shown_are_left_out() -> None:
    names = [*NAMES, "dsC_cell1", "dsC_cell2"]
    landscape, warned = _landscape(
        _adata(names, [*CLUSTERS, "2", "2"]), base_url=URLS, dataset_names=["dsA", "dsB"]
    )

    sent = _read(landscape.meta_cell_parquet)
    assert len(sent) == len(NAMES)
    assert warned == []
    # Cluster counts cover the datasets shown, and each cluster keeps its color.
    clusters = landscape.meta_cluster_df
    assert clusters["count"].to_dict() == {"0": 2, "1": 2, "2": 2}
    assert clusters["color"].to_dict() == {"0": "#1f77b4", "1": "#ff7f0e", "2": "#2ca02c"}


def test_unmatched_prefixes_fall_back_to_the_first_underscore_and_warn() -> None:
    landscape, warned = _landscape(
        _adata(["x_cell1", "y_cell1"], ["0", "1"]), base_url=URLS, dataset_names=["dsA", "dsB"]
    )

    sent = _read(landscape.meta_cell_parquet)
    assert DATASET not in sent.columns
    assert sent["cell_id"].tolist() == ["cell1", "cell1"]
    assert len(warned) == 1 and "reuse cell names" in warned[0]
    assert "cell_name_prefix" not in landscape.base_urls[0]


def test_a_dataset_without_cells_warns() -> None:
    landscape, warned = _landscape(
        _adata(NAMES[:3], CLUSTERS[:3]), base_url=URLS, dataset_names=["dsA", "dsB"]
    )

    assert len(warned) == 1 and "'dsB_'" in warned[0] and "dataset 2" in warned[0]
    assert set(_read(landscape.meta_cell_parquet)[DATASET]) == {0}


def test_one_dataset_without_a_matching_name_cuts_at_the_first_underscore() -> None:
    # As before, e.g. an aligned AnnData subset to one slice ("<slice>_<cell>").
    landscape, warned = _landscape(_adata(["35_cellA", "35_cell_B"], ["0", "1"]), base_url=URLS[0])

    sent = _read(landscape.meta_cell_parquet)
    assert sent["cell_id"].tolist() == ["cellA", "cell_B"]
    assert DATASET not in sent.columns
    assert warned == []


def test_one_dataset_named_like_a_prefix_keeps_its_cells() -> None:
    names = ["sec_1_cell1", "sec_1_cell2", "sec_2_cell1"]
    landscape, warned = _landscape(
        _adata(names, ["0", "1", "2"]), base_url=URLS[0], dataset_name="sec_1"
    )

    sent = _read(landscape.meta_cell_parquet)
    assert dict(zip(sent["cell_id"], sent["leiden"], strict=True)) == {"cell1": "0", "cell2": "1"}
    assert DATASET not in sent.columns
    assert landscape.meta_cluster_df["count"].to_dict() == {"0": 1, "1": 1, "2": 0}
    assert landscape.base_urls[0]["cell_name_prefix"] == "sec_1"
    assert warned == []


def test_every_prefix_a_datasets_cells_use_is_recorded() -> None:
    """Some of a dataset's obs names carry its short name, others its label: the
    front end reads both (a linked widget's cells, by obs name)."""
    names = ["A_cell1", "A_cell2", "Section A_cell3", "B_cell1"]
    datasets = [
        {"url": URLS[0], "label": "Section A", "short_label": "A"},
        {"url": URLS[1], "label": "Section B", "short_label": "B"},
    ]
    landscape, warned = _landscape(_adata(names, ["0", "1", "2", "0"]), base_url=datasets)

    sent = _read(landscape.meta_cell_parquet)
    assert _shown(sent, 0) == {"cell1": "0", "cell2": "1", "cell3": "2"}
    first, second = landscape.base_urls
    # The most used one first.
    assert first["cell_name_prefix"] == "A"
    assert first["cell_name_prefixes"] == ["A", "Section A"]
    assert second["cell_name_prefix"] == "B"
    assert "cell_name_prefixes" not in second
    assert "cell_name_candidates" not in first
    assert warned == []


@pytest.mark.parametrize("widget_class", [Landscape, CellCloud])
def test_without_an_anndata_the_names_a_prefix_may_be_are_recorded(widget_class) -> None:
    """A linked widget may still name cells by obs name: the front end reads them
    by these names, the longest first, rather than cutting at the first "_"."""
    extra = {"transform": np.eye(3)} if widget_class is Landscape else {}
    technology = "Xenium" if widget_class is Landscape else "point-cloud"
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        single = widget_class(
            base_url=URLS[0],
            dataset_name="sec_1",
            cell_name_prefix=True,
            technology=technology,
            **extra,
        )
        several = widget_class(
            base_url=URLS,
            dataset_names=["a", "a_b"],
            cell_name_prefix=True,
            technology=technology,
            **extra,
        )
        plain = widget_class(base_url=URLS, technology=technology, **extra)

    assert single.base_urls[0]["cell_name_candidates"] == ["DS-1", "Dataset 1", "sec_1"]
    assert [entry["cell_name_candidates"] for entry in several.base_urls] == [["a"], ["a_b"]]
    assert all("cell_name_prefix" not in entry for entry in several.base_urls)
    # Not without cell_name_prefix: names are DegaFiles names already.
    assert all("cell_name_candidates" not in entry for entry in plain.base_urls)


def test_names_are_unchanged_without_cell_name_prefix() -> None:
    landscape = Landscape(
        technology="Xenium",
        transform=np.eye(3),
        base_url=URLS,
        dataset_names=["dsA", "dsB"],
        adata=_adata(),
        cluster_attr="leiden",
    )

    sent = _read(landscape.meta_cell_parquet)
    assert sent["cell_id"].tolist() == NAMES
    assert DATASET not in sent.columns


def test_yearbook_shows_its_datasets_cells() -> None:
    # The first dataset: the last rows named cell1..cell3 (dsB's) used to win.
    yearbook, warned = _build(
        Yearbook, _adata(), base_url=URLS[0], dataset_name="dsA", cells=["cell1"]
    )

    sent = _read(yearbook.meta_cell_parquet)
    assert len(sent) == 3
    assert dict(zip(sent["cell_id"], sent["leiden"], strict=True)) == {
        "cell1": "0",
        "cell2": "1",
        "cell3": "2",
    }
    assert yearbook.meta_cluster_df["count"].to_dict() == {"0": 1, "1": 1, "2": 1}
    assert warned == []


def test_cell_cloud_keeps_each_rows_dataset() -> None:
    cloud, warned = _build(
        CellCloud, _adata(spatial=True), base_url=URLS, dataset_names=["dsA", "dsB"]
    )

    assert _shown(_read(cloud.meta_cell_parquet), 1) == {"cell1": "2", "cell2": "0", "cell3": "1"}
    assert _shown(_read(cloud.centroids_parquet), 1, "x") == {
        "cell1": 30.0,
        "cell2": 40.0,
        "cell3": 50.0,
    }
    assert [entry["cell_name_prefix"] for entry in cloud.base_urls] == ["dsA", "dsB"]
    assert warned == []
