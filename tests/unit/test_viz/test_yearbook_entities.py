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
    from celldega.viz import Clerk, Clustergram, Yearbook, link_clerk, spatial_clustergram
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
