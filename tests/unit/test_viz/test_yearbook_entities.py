"""A Yearbook's ``entity``: portraits of cells, or of whole datasets, either one
dataset once per attribute (a multiverse Yearbook, ``multiverse=[...]``) or one
portrait per dataset of ``base_url``."""

import io
import warnings

import numpy as np
import pandas as pd
import pyarrow.parquet as pq
import pytest


try:
    import anndata as ad

    from celldega.clust import Matrix
    import celldega.viz as viz_mod
    from celldega.viz import (
        Clerk,
        Clustergram,
        Yearbook,
        from_png,
        link_clerk,
        load_snapshot,
        spatial_clustergram,
    )
    from celldega.viz.screenshots import save_from_browser, widget_source
    from tests.unit.test_viz.test_screenshot import _png
except Exception as e:  # pragma: no cover - if deps missing skip
    pytest.skip(f"celldega modules unavailable: {e}", allow_module_level=True)


URL = "https://example.invalid/ds"
URLS = ["https://example.invalid/dsA", "https://example.invalid/dsB", "https://example.invalid/dsC"]
RESOLUTIONS = ["L1", "L2", "L3", "L4"]


def _adata(names=None) -> ad.AnnData:
    """Four cells clustered at four resolutions, each with its own palette."""
    obs = pd.DataFrame(
        {
            level: pd.Categorical([f"{level}-{i % (n + 1)}" for i in range(4)])
            for n, level in enumerate(RESOLUTIONS)
        },
        index=names or [f"cell{i}" for i in range(4)],
    )
    uns = {
        f"{level}_colors": ["#1f77b4", "#ff7f0e", "#2ca02c", "#d62728"][
            : len(obs[level].cat.categories)
        ]
        for level in RESOLUTIONS
    }
    return ad.AnnData(obs=obs, uns=uns)


def _clustergram() -> Clustergram:
    df = pd.DataFrame(
        np.arange(12).reshape(3, 4).astype(float),
        index=[f"g{i}" for i in range(3)],
        columns=[f"L1-{j}" for j in range(4)],
    )
    mat = Matrix(df)
    mat.cluster()
    return Clustergram(matrix=mat)


def _meta_cell(yearbook: Yearbook) -> pd.DataFrame:
    return pq.read_table(io.BytesIO(yearbook.meta_cell_parquet)).to_pandas()


# --- one dataset in several colors -----------------------------------------


def test_several_colors_make_a_portrait_each_of_one_dataset() -> None:
    yearbook = Yearbook(base_url=URL, adata=_adata(), color=RESOLUTIONS)

    assert yearbook.entity == "dataset"
    assert yearbook.color == RESOLUTIONS
    assert [yearbook.num_rows, yearbook.num_cols] == [2, 2]
    # The first color is the clusters; the others keep their palettes.
    assert yearbook.cluster_attr == "L1"
    assert set(yearbook.cell_attr_colors) == {"L2", "L3", "L4"}
    assert yearbook.cell_attr == RESOLUTIONS
    assert list(_meta_cell(yearbook).columns) == ["cell_id", *RESOLUTIONS]


def test_the_clusters_can_be_another_color() -> None:
    yearbook = Yearbook(base_url=URL, adata=_adata(), color=["L2", "L3"], cluster_attr="L4")

    assert yearbook.cluster_attr == "L4"
    assert yearbook.cell_attr == ["L2", "L3", "L4"]
    assert set(yearbook.cell_attr_colors) == {"L2", "L3"}


@pytest.mark.parametrize(
    ("shape", "grid"),
    [
        ({}, [2, 2]),
        ({"rows": 1}, [1, 4]),
        ({"cols": 3}, [2, 3]),
        ({"rows": 4, "cols": 1}, [4, 1]),
        ({"num_rows": 2, "num_cols": 3}, [2, 3]),
    ],
)
def test_the_grid_fits_the_portraits(shape, grid) -> None:
    yearbook = Yearbook(base_url=URL, adata=_adata(), color=RESOLUTIONS, **shape)

    assert [yearbook.num_rows, yearbook.num_cols] == grid


def test_rejects_a_grid_too_small_for_the_portraits() -> None:
    with pytest.raises(ValueError, match="room for 2, but there are 4 portraits"):
        Yearbook(base_url=URL, adata=_adata(), color=RESOLUTIONS, rows=1, cols=2)

    with pytest.raises(ValueError, match="positive integers"):
        Yearbook(base_url=URL, adata=_adata(), color=RESOLUTIONS, rows=0)


def test_shows_only_the_colors_found() -> None:
    with pytest.warns(UserWarning, match=r"\['L9'\] not found"):
        yearbook = Yearbook(base_url=URL, adata=_adata(), color=["L1", "L9", "L2"])

    assert yearbook.color == ["L1", "L2"]

    # None found: an error rather than cells in no color, for one color too.
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        with pytest.raises(ValueError, match=r"\['L8', 'L9'\] not found"):
            Yearbook(base_url=URL, adata=_adata(), color=["L8", "L9"])
        with pytest.raises(ValueError, match=r"\['L9'\] not found"):
            Yearbook(base_url=URL, adata=_adata(), color="L9")


# --- several datasets in one color ------------------------------------------


def test_several_datasets_make_a_portrait_each() -> None:
    yearbook = Yearbook(base_url=URLS, dataset_names=["A", "B", "C"], color="L1")

    assert yearbook.entity == "dataset"
    assert yearbook.base_url == URLS[0]
    assert [entry["label"] for entry in yearbook.base_urls] == ["A", "B", "C"]
    assert yearbook.color == ["L1"]
    assert yearbook.cluster_attr == "L1"
    assert [yearbook.num_rows, yearbook.num_cols] == [2, 2]


def test_one_anndata_names_the_cells_of_every_dataset() -> None:
    names = ["A_c1", "A_c2", "B_c1", "C_c1"]
    yearbook = Yearbook(
        base_url=URLS,
        dataset_names=["A", "B", "C"],
        adata=_adata(names),
        color="L2",
        cell_name_prefix=True,
    )

    meta = _meta_cell(yearbook)
    assert list(meta["cell_id"]) == ["c1", "c2", "c1", "c1"]
    assert list(meta["__dataset_index__"]) == [0, 0, 1, 2]
    assert [entry["cell_name_prefix"] for entry in yearbook.base_urls] == ["A", "B", "C"]


def test_datasets_by_name_make_a_portrait_each() -> None:
    yearbook = Yearbook(
        base_url="https://example.invalid/cohort",
        datasets=["A", "B", "C"],
        adata=_adata(["A_c1", "A_c2", "B_c1", "C_c1"]),
        color="L2",
        cell_name_prefix=True,
    )

    assert yearbook.entity == "dataset"
    assert [entry["url"] for entry in yearbook.base_urls] == [
        f"https://example.invalid/cohort/{name}" for name in "ABC"
    ]
    assert [entry["label"] for entry in yearbook.base_urls] == ["A", "B", "C"]
    assert list(_meta_cell(yearbook)["__dataset_index__"]) == [0, 0, 1, 2]


# --- portraits of cells -------------------------------------------------------


def test_cells_are_the_default_entity() -> None:
    yearbook = Yearbook(base_url=URL, adata=_adata(), cells=["cell0", "cell1"])

    assert yearbook.entity == "cell"
    assert yearbook.color == []
    assert yearbook.cluster_attr == "leiden"
    assert [yearbook.num_rows, yearbook.num_cols] == [2, 3]
    assert yearbook.base_urls == [{"url": URL, "label": "Dataset 1", "short_label": "DS-1"}]


def test_one_color_colors_portraits_of_cells() -> None:
    yearbook = Yearbook(base_url=URL, adata=_adata(), color="L3")

    assert yearbook.entity == "cell"
    assert yearbook.cluster_attr == "L3"
    assert yearbook.cell_attr == ["L3"]


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [
        ({"entity": "neighborhood"}, "entity takes 'cell' or 'dataset'"),
        ({"entity": "cell", "color": ["L1", "L2"]}, "Portraits of cells take one color"),
        ({"entity": "cell", "multiverse": ["L1", "L2"]}, "Portraits of cells take one color"),
        ({"base_url": URLS, "color": ["L1", "L2"]}, "not both"),
        ({"base_url": URLS, "multiverse": ["L1", "L2"]}, "not both"),
        ({"color": ["L1", "L2"], "cells": ["cell0"]}, "cells choose portraits of cells"),
        ({"multiverse": ["L1", "L2"], "cells": ["cell0"]}, "a multiverse Yearbook"),
        ({"multiverse": ["L1"], "selection": ["cell0"]}, "selection choose portraits of cells"),
        ({"multiverse": ["L1", "L2"], "color": "L1"}, "multiverse or color, not both"),
        ({"multiverse": {"One": "L1", "Uno": "L1"}}, "each attribute takes one title"),
        ({"dataset_index": 1}, "dataset_index takes 0 to 0"),
        ({"entity": "cell", "base_url": URLS, "dataset_index": 3}, "dataset_index takes 0 to 2"),
        (
            {"entity": "dataset", "front_end_query": {"gene": "G"}},
            "front_end_query choose portraits of cells",
        ),
    ],
)
def test_a_portrait_compares_one_thing_at_a_time(kwargs, message) -> None:
    kwargs.setdefault("base_url", URL)
    with pytest.raises(ValueError, match=message):
        Yearbook(adata=_adata(), **kwargs)


# --- a multiverse Yearbook ----------------------------------------------------


def test_multiverse_makes_a_portrait_per_attribute() -> None:
    yearbook = Yearbook(base_url=URL, adata=_adata(), multiverse=RESOLUTIONS)
    by_color = Yearbook(base_url=URL, adata=_adata(), color=RESOLUTIONS)

    assert yearbook.entity == "dataset"
    assert yearbook.color == RESOLUTIONS == by_color.color
    assert yearbook.color_labels == {}
    assert [yearbook.num_rows, yearbook.num_cols] == [by_color.num_rows, by_color.num_cols]
    assert yearbook.cluster_attr == "L1"


def test_multiverse_titles_its_portraits_from_a_dict() -> None:
    yearbook = Yearbook(
        base_url=URL,
        adata=_adata(),
        multiverse={"Coarse": "L1", "Fine": "L4"},
    )

    assert yearbook.color == ["L1", "L4"]
    assert yearbook.color_labels == {"L1": "Coarse", "L4": "Fine"}
    assert yearbook.cell_attr == ["L1", "L4"]


def test_one_universe_is_still_a_portrait_of_the_dataset() -> None:
    yearbook = Yearbook(base_url=URL, adata=_adata(), multiverse=["L2"])

    assert yearbook.entity == "dataset"
    assert yearbook.color == ["L2"]
    assert [yearbook.num_rows, yearbook.num_cols] == [1, 1]


def test_multiverse_names_what_is_missing() -> None:
    with pytest.warns(UserWarning, match=r"multiverse \['L9'\] not found"):
        yearbook = Yearbook(base_url=URL, adata=_adata(), multiverse=["L1", "L2", "L9"])
    assert yearbook.color == ["L1", "L2"]
    with pytest.raises(ValueError, match=r"Yearbook\(multiverse=\.\.\.\)"):
        Yearbook(base_url=URL, adata=_adata(), multiverse=["L8", "L9"])


# --- portraits of cells from several datasets, one at a time -----------------


def test_cells_come_from_one_of_several_datasets_at_a_time() -> None:
    names = ["A_c1", "A_c2", "B_c1", "C_c1"]
    yearbook = Yearbook(
        base_url=URLS,
        dataset_names=["A", "B", "C"],
        entity="cell",
        adata=_adata(names),
        color="L2",
        cell_name_prefix=True,
        cells=["A_c2", "C_c1"],
    )

    assert yearbook.entity == "cell"
    assert yearbook.dataset_index == 0
    assert yearbook.base_url == URLS[0]
    assert [entry["label"] for entry in yearbook.base_urls] == ["A", "B", "C"]
    # Each row keeps its dataset, and each dataset its prefix: the front end shows
    # the dataset picked its own rows, and its own cells of `cells`.
    meta = _meta_cell(yearbook)
    assert list(meta["cell_id"]) == ["c1", "c2", "c1", "c1"]
    assert list(meta["__dataset_index__"]) == [0, 0, 1, 2]
    assert [entry["cell_name_prefix"] for entry in yearbook.base_urls] == ["A", "B", "C"]
    assert yearbook.cells == ["A_c2", "C_c1"]
    # The grid is the page of portraits, not a portrait per dataset.
    assert [yearbook.num_rows, yearbook.num_cols] == [2, 3]


def test_the_dataset_shown_is_one_of_the_datasets() -> None:
    yearbook = Yearbook(base_url=URLS, entity="cell", dataset_index=1)

    assert yearbook.dataset_index == 1
    yearbook.dataset_index = 2
    assert yearbook.dataset_index == 2
    with pytest.raises(Exception, match="dataset_index takes 0 to 2"):
        yearbook.dataset_index = 3
    assert yearbook.dataset_index == 2


def test_several_datasets_still_default_to_a_portrait_each() -> None:
    assert Yearbook(base_url=URLS, front_end_query={}).entity == "dataset"


# --- linking -------------------------------------------------------------------


def test_portraits_of_datasets_link_to_a_clustergram_as_a_landscape(monkeypatch) -> None:
    links = []

    def capture(kind):
        def _link(source, target):
            links.append((kind, source, target))

        return _link

    monkeypatch.setattr(viz_mod, "jslink", capture("jslink"))
    monkeypatch.setattr(viz_mod, "jsdlink", capture("jsdlink"))
    yearbook = Yearbook(base_url=URL, adata=_adata(), color=RESOLUTIONS)
    cgm = _clustergram()

    box = spatial_clustergram(yearbook, cgm, width="900px", enrich=True)

    assert isinstance(box, viz_mod.Row)
    enrich = box.children[2]
    assert ("jslink", (cgm, "click_info"), (yearbook, "update_trigger")) in links
    assert ("jslink", (enrich, "focused_gene"), (yearbook, "focused_gene")) in links
    assert yearbook.layout.width == "900px"
    # Not through the query of portraits of cells.
    cgm.click_info = {"type": "col_label", "value": {"name": "L1-1"}}
    assert yearbook.front_end_query == {}


def test_clerk_chooses_cells_in_portraits_of_cells_only() -> None:
    yearbook = Yearbook(base_url=URL, adata=_adata(), color=RESOLUTIONS)
    with pytest.raises(ValueError, match="Yearbook of cells"):
        link_clerk(Clerk(), yearbook=yearbook)


# --- Snapshots: capture and reopen ---------------------------------------------


def _saved_view(yearbook: Yearbook, kind: str, *, canvas=(900, 800)) -> dict:
    """The saved view the browser captures of ``yearbook``.

    Portraits of datasets are drawn as a Landscape is: their view is of kind
    ``"landscape"``, one portrait in extent, and its source names the Yearbook
    and its portraits (js/viz/snapshot.js, ``yearbook_datasets_source``).
    Portraits of cells save a view of kind ``"yearbook"``.
    """
    rows, cols = yearbook.num_rows, yearbook.num_cols
    if kind == "landscape":
        source = {
            "widget": "Yearbook",
            "options": {
                "base_url": yearbook.base_url,
                "entity": "dataset",
                "num_rows": rows,
                "num_cols": cols,
                **({"color": list(yearbook.color)} if yearbook.color else {}),
                **({"color_labels": dict(yearbook.color_labels)} if yearbook.color_labels else {}),
            },
            "canvas": {"width": canvas[0], "height": canvas[1]},
            "requires_data": False,
        }
        viewport = {"width": canvas[0] / cols, "height": canvas[1] / rows}
        state = {"space": "spatial", "view": {"target": [10.0, 20.0, 0], "zoom": -2.0}}
    else:
        source = {"widget": "Yearbook", "options": {"base_url": yearbook.base_url}}
        viewport = {"width": canvas[0], "height": canvas[1]}
        state = {
            "cells": ["cell1"],
            "page": 0,
            "zoom": 1.5,
            "query": {},
            "selected_cells": [],
            "display": {},
        }
    return {
        "schema": "celldega.view",
        "version": 2,
        "kind": kind,
        "identity": {"revision": "", "cells": {"count": 4, "hash": "0" * 14}},
        "viewport": viewport,
        "source": source,
        "state": state,
        "observed_state": {"kind": kind},
        "image": {"png": _png(30, 20), "view_state": {"zoom": -2}},
    }


def _snap(yearbook: Yearbook, folder, kind: str, **kwargs):
    """Save ``yearbook``'s Snapshot as its SNAP button does; returns the PNG's path."""
    yearbook.snapshot_dir = folder
    content = {"snapshot": _saved_view(yearbook, kind, **kwargs), "title": "Portraits"}
    return save_from_browser(yearbook, content)


def test_a_multiverse_yearbook_snapshot_reopens_as_one(tmp_path) -> None:
    adata = _adata()
    yearbook = Yearbook(base_url=URL, adata=adata, multiverse={"Coarse": "L1", "Fine": "L3"})
    path = _snap(yearbook, tmp_path, "landscape", canvas=(900, 800))

    recorded = load_snapshot(path)["widgets"][0]
    assert recorded["source"]["widget"] == "Yearbook"
    assert recorded["source"]["options"]["entity"] == "dataset"
    assert recorded["source"]["options"]["color"] == ["L1", "L3"]
    assert recorded["source"]["options"]["color_labels"] == {"L1": "Coarse", "L3": "Fine"}
    # A Yearbook of datasets saves the view the Landscape renderer makes of it.
    assert recorded["snapshot"]["kind"] == "landscape"

    # Its attributes came from an AnnData in memory, which the PNG doesn't hold.
    with pytest.raises(ValueError, match="adata=original_adata"):
        from_png(path)
    reopened = from_png(path, adata=adata)
    try:
        assert isinstance(reopened, Yearbook)
        assert reopened.entity == "dataset"
        assert reopened.color == ["L1", "L3"]
        assert reopened.color_labels == {"L1": "Coarse", "L3": "Fine"}
        assert [reopened.num_rows, reopened.num_cols] == [1, 2]
        assert reopened.cluster_attr == "L1"
        assert set(_meta_cell(reopened).columns) >= {"L1", "L3"}
        # The whole canvas, not the one portrait the saved view frames.
        assert [reopened.width, reopened.height] == [900, 800]
        queued = reopened._initial_snapshot
        assert queued["event"] == "restore_snapshot"
        assert queued["snapshot"]["kind"] == "landscape"
        assert queued["snapshot"]["state"]["view"]["zoom"] == -2.0
        assert queued["options"] == {"allow_resize": False}
    finally:
        yearbook.close()
        reopened.close()


def test_a_snapshot_of_portraits_of_datasets_reopens_as_them(tmp_path) -> None:
    datasets = [{"url": url, "label": f"Section {i + 1}"} for i, url in enumerate(URLS)]
    yearbook = Yearbook(base_url=datasets, rows=1, cols=3)
    path = _snap(yearbook, tmp_path, "landscape", canvas=(1200, 800))

    reopened = from_png(path)
    try:
        assert isinstance(reopened, Yearbook)
        assert reopened.entity == "dataset"
        assert [entry["url"] for entry in reopened.base_urls] == URLS
        assert [entry["label"] for entry in reopened.base_urls] == [
            "Section 1",
            "Section 2",
            "Section 3",
        ]
        assert [reopened.num_rows, reopened.num_cols] == [1, 3]
        assert reopened.color == []
        assert [reopened.width, reopened.height] == [1200, 800]
        assert reopened._initial_snapshot["snapshot"]["kind"] == "landscape"
    finally:
        yearbook.close()
        reopened.close()


def test_a_snapshot_of_cells_reopens_on_the_dataset_it_showed(tmp_path) -> None:
    yearbook = Yearbook(base_url=URLS, entity="cell", cells=["cell1"], dataset_index=2)
    path = _snap(yearbook, tmp_path, "yearbook")

    assert widget_source(yearbook)["options"]["entity"] == "cell"
    reopened = from_png(path)
    try:
        assert isinstance(reopened, Yearbook)
        assert reopened.entity == "cell"
        assert reopened.dataset_index == 2
        assert reopened._initial_snapshot["snapshot"]["kind"] == "yearbook"
    finally:
        yearbook.close()
        reopened.close()


@pytest.mark.parametrize(
    ("kwargs", "kind"),
    [
        # Portraits of datasets with a view of portraits of cells, and the reverse.
        ({"base_url": URLS}, "yearbook"),
        ({"base_url": URL, "cells": ["cell1"]}, "landscape"),
    ],
)
def test_a_saved_view_of_the_other_entity_is_rejected(tmp_path, kwargs, kind) -> None:
    yearbook = Yearbook(**kwargs)
    path = _snap(yearbook, tmp_path, kind)
    try:
        with pytest.raises(ValueError, match="does not match its saved view"):
            from_png(path)
    finally:
        yearbook.close()


def test_the_entity_can_be_given_when_reopening(tmp_path) -> None:
    adata = _adata()
    yearbook = Yearbook(base_url=URL, adata=adata, multiverse=["L1", "L2"])
    path = _snap(yearbook, tmp_path, "landscape")

    # Other attributes, with titles, in place of those recorded.
    reopened = from_png(path, adata=adata, multiverse={"Finest": "L4", "Fine": "L3"})
    try:
        assert reopened.entity == "dataset"
        assert reopened.color == ["L4", "L3"]
        assert reopened.color_labels == {"L4": "Finest", "L3": "Fine"}
    finally:
        reopened.close()
    # Portraits of cells can't show a saved view of portraits of datasets.
    with pytest.raises(ValueError, match="does not match its saved view"):
        from_png(path, adata=adata, entity="cell", color="L1")
    yearbook.close()


def test_a_png_without_its_entity_tells_it_by_the_saved_view(tmp_path) -> None:
    """PNGs saved before the entity was recorded."""
    from celldega.viz.screenshots import write_screenshot

    yearbook = Yearbook(base_url=URLS)
    source = widget_source(yearbook)
    del source["options"]["entity"]
    view = _saved_view(yearbook, "landscape")
    del view["source"]["options"]["entity"]
    image = view.pop("image")["png"]
    path = write_screenshot(tmp_path, [{"image": image, "source": source, "snapshot": view}])

    reopened = from_png(path)
    try:
        assert isinstance(reopened, Yearbook)
        assert reopened.entity == "dataset"
        assert len(reopened.base_urls) == 3
    finally:
        yearbook.close()
        reopened.close()
