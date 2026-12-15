"""Tests for the set-level SetCollection and the celldega.set functions that compute on it."""

from anndata import AnnData
from mudata import MuData
import numpy as np
import pandas as pd
import pytest

from celldega.set import (
    SetCollection,
    calc_dispute,
    calc_overlap,
    calc_population,
    calc_signature,
    concat_sets,
    match_colors,
)


def _adata(seed=0, n=60, g=8):
    rng = np.random.default_rng(seed)
    cells = [f"cell{i}" for i in range(n)]
    obs = pd.DataFrame(
        {
            "leiden": rng.integers(0, 3, n).astype(str),
            "spagcn": rng.integers(0, 4, n).astype(str),
            "cell_type": rng.choice(["T", "B", "Mac"], n),
            "center_x": rng.random(n),
            "center_y": rng.random(n),
        },
        index=cells,
    )
    var = pd.DataFrame(index=[f"g{j}" for j in range(g)])
    return AnnData(X=rng.poisson(2, (n, g)).astype(float), obs=obs, var=var)


def test_membership_modality_shape_and_coords():
    adata = _adata()
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    membership = clust.mod["membership"]
    # one row per set, one column per cell
    assert membership.n_obs == adata.obs["leiden"].nunique()
    assert membership.n_vars == adata.n_obs
    # n_cells in obs equals membership row sums
    assert clust.obs["n_cells"].sum() == adata.n_obs
    # spatial coordinates tagged onto the cell (var) axis
    assert {"center_x", "center_y"}.issubset(membership.var.columns)


def test_calc_signature_gene_default_and_protein_mudata():
    adata = _adata()
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    calc_signature(clust, adata, modality_name="expression")
    expression = clust.mod["expression"]
    assert expression.n_obs == clust.obs.shape[0]
    assert expression.n_vars == adata.n_vars
    assert expression.var["entity_type"].iloc[0] == "gene"

    prot = AnnData(
        X=np.random.default_rng(1).poisson(5, (adata.n_obs, 4)).astype(float),
        obs=pd.DataFrame(index=adata.obs_names),
        var=pd.DataFrame(index=[f"p{j}" for j in range(4)]),
    )
    mdata = MuData({"rna": adata.copy(), "protein": prot})
    calc_signature(clust, mdata, modality_name="protein", feature_type="protein")
    assert clust.mod["protein"].n_vars == 4
    assert clust.mod["protein"].var["entity_type"].iloc[0] == "protein"


def test_calc_signature_stores_fraction_expressing_as_a_layer():
    adata = _adata()
    combined = SetCollection(adata, set_col="leiden", name="leiden")
    calc_signature(
        combined,
        adata,
        modality_name="expression",
        aggregate="sum",
        normalization="log1p_cpm",
        fraction_expressing_layer="fraction_expressing",
    )

    reference = SetCollection(adata, set_col="leiden", name="leiden")
    calc_signature(
        reference,
        adata,
        modality_name="fraction_expressing",
        aggregate="fraction",
        normalization=None,
    )

    expression = combined.mod["expression"]
    assert set(combined.mod) == {"membership", "expression"}
    assert expression.uns["fraction_expressing_layer"] == "fraction_expressing"
    np.testing.assert_allclose(
        expression.layers["fraction_expressing"],
        reference.mod["fraction_expressing"].X,
    )

    with pytest.raises(ValueError, match="only valid with aggregate"):
        calc_signature(
            combined,
            adata,
            modality_name="invalid",
            aggregate="fraction",
            fraction_expressing_layer="fraction_expressing",
        )


def test_obs_color_stored_from_category_colors():
    adata = _adata()
    # categorical labels + a scanpy-style colors palette aligned to categories
    adata.obs["leiden"] = adata.obs["leiden"].astype("category")
    cats = list(adata.obs["leiden"].cat.categories)
    palette = ["#111111", "#222222", "#333333", "#444444"][: len(cats)]
    adata.uns["leiden_colors"] = palette
    expected = {str(c): palette[i] for i, c in enumerate(cats)}

    clust = SetCollection(adata, set_col="leiden", name="leiden")
    assert "color" in clust.obs.columns
    assert all(clust.obs.loc[s, "color"] == expected[s] for s in clust.obs.index)

    # color travels into the signature modality so Matrix can auto-color the Clustergram
    calc_signature(clust, adata, modality_name="expression", normalization=None)
    assert "color" in clust.mod["expression"].obs.columns


def test_obs_has_no_color_without_palette():
    adata = _adata()  # no *_colors in uns
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    assert "color" not in clust.obs.columns


def test_calc_signature_stamps_axis_entities_for_landscape_linking():
    adata = _adata()
    clust = SetCollection(adata, set_col="cell_type", name="rctd")
    calc_signature(clust, adata, modality_name="expression", normalization=None)
    axis = clust.mod["expression"].uns.get("axis_entities")
    assert axis is not None
    assert axis["row_entity"] == {"entity": "gene", "attr": "name"}
    assert axis["col_entity"] == {"entity": "cell", "attr": "cell_type"}

    # Matrix should auto-infer the non-leiden col_entity from the stamped hint
    from celldega.clust import Matrix

    mat = Matrix(clust.mod["expression"])
    assert mat.col_entity == {"entity": "cell", "attr": "cell_type"}


def test_calc_signature_requires_feature_type_for_mudata():
    adata = _adata()
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    mdata = MuData({"rna": adata.copy()})
    with pytest.raises(ValueError, match="feature_type is required"):
        calc_signature(clust, mdata, modality_name="expression")


def test_calc_population_proportions_sum_to_one():
    adata = _adata()
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    calc_population(clust, adata, category="cell_type")
    population = clust.mod["population"]
    assert population.n_vars == adata.obs["cell_type"].nunique()
    row_sums = np.asarray(population.X).sum(axis=1)
    assert np.allclose(row_sums, 1.0)


def test_calc_overlap_self_is_square_relation():
    adata = _adata()
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    overlap = calc_overlap(clust)
    n = clust.obs.shape[0]
    assert overlap.shape == (n, n)
    assert "overlap" in clust.relations
    # IoU diagonal is 1 (a set fully overlaps itself)
    assert np.allclose(np.diag(overlap), 1.0)


def test_calc_overlap_cross_collection_is_rectangular_modality():
    adata = _adata()
    a = SetCollection(adata, set_col="leiden", name="leiden")
    b = SetCollection(adata, set_col="spagcn", name="spagcn")
    overlap = calc_overlap(a, b)
    assert overlap.shape == (a.obs.shape[0], b.obs.shape[0])
    assert "spagcn_overlap" in a.mod


def test_concat_sets_prefixes_ids_and_unions_cells():
    adata = _adata()
    a = SetCollection(adata, set_col="leiden", name="leiden")
    b = SetCollection(adata, set_col="spagcn", name="spagcn")
    combined = concat_sets([a, b])
    assert combined.obs.shape[0] == a.obs.shape[0] + b.obs.shape[0]
    assert all("::" in idx for idx in combined.obs.index)
    assert combined.mod["membership"].n_vars == adata.n_obs
    # self-overlap on the combined collection is square over all sets
    rel = calc_overlap(combined)
    assert rel.shape == (combined.obs.shape[0], combined.obs.shape[0])


def test_concat_sets_names_unnamed_collections_by_their_column():
    """`<column>::<set>` ids are what a Landscape grid matches to its panels."""
    adata = _adata()
    combined = concat_sets(
        [SetCollection(adata, set_col="leiden"), SetCollection(adata, set_col="spagcn")]
    )
    sources = {idx.split("::")[0] for idx in combined.obs.index}
    assert sources == {"leiden", "spagcn"}
    assert set(combined.obs["set_source"]) == {"leiden", "spagcn"}


def test_concat_sets_rejects_repeated_names():
    adata = _adata()
    a = SetCollection(adata, set_col="leiden")
    with pytest.raises(ValueError, match="distinct names"):
        concat_sets([a, SetCollection(adata, set_col="leiden")])
    combined = concat_sets([a, SetCollection(adata, set_col="leiden")], names=["one", "two"])
    assert {idx.split("::")[0] for idx in combined.obs.index} == {"one", "two"}


def _bands(n=300, seed=0):
    """Cells along x in three bands, labeled differently by three 'methods'.

    ``a`` and ``b`` find the bands under unrelated ids, ``c`` splits the middle
    band in two, and ``neighborhood`` is the bands with the cells of the last
    one called ``mixed`` (where methods disagree).
    """
    rng = np.random.default_rng(seed)
    x = np.sort(rng.uniform(0, 3, n))
    band = np.floor(x).astype(int)
    obs = pd.DataFrame(
        {
            "a": band.astype(str),
            "b": np.array(["9", "8", "7"])[band],
            "c": np.where(band == 1, np.where(x < 1.5, "m1", "m2"), np.where(band == 0, "l", "r")),
            "neighborhood": np.array(["nbhd_1", "nbhd_2", "mixed"])[band],
        },
        index=[f"cell{i}" for i in range(n)],
    ).astype("category")
    return AnnData(obs=obs)


def _neighborhoods(adata):
    """The neighborhoods as sets, leaving the mixed cells out."""
    return SetCollection(adata[adata.obs["neighborhood"] != "mixed"], set_col="neighborhood")


def test_match_colors_pairs_sets_across_sources_by_overlap():
    adata = _bands()
    adata.uns["neighborhood_colors"] = ["#000001", "#000002", "#000003"]  # mixed, nbhd_1, nbhd_2
    domains = concat_sets([SetCollection(adata, set_col=col) for col in ("a", "b")])

    colors = match_colors(domains, _neighborhoods(adata), adata=adata, key_added="neighborhood")

    assert colors == {"nbhd_1": "#000002", "nbhd_2": "#000003"}
    matched = domains.obs["neighborhood"]
    assert matched["a::0"] == matched["b::9"] == "nbhd_1"
    assert matched["a::1"] == matched["b::8"] == "nbhd_2"
    assert domains.obs.loc["a::0", "color"] == domains.obs.loc["b::9", "color"] == "#000002"
    # The band no neighborhood covers: unpaired in both, so one color it shares.
    assert pd.isna(matched["a::2"]) and pd.isna(matched["b::7"])
    spare = domains.obs.loc["a::2", "color"]
    assert spare == domains.obs.loc["b::7", "color"]
    assert spare not in colors.values()

    # Written where the Landscape and Scanpy read them, in category order.
    by_category = {
        col: dict(zip(adata.obs[col].cat.categories, adata.uns[f"{col}_colors"], strict=True))
        for col in ("a", "b", "neighborhood")
    }
    assert by_category["a"] == {"0": "#000002", "1": "#000003", "2": spare}
    assert by_category["b"] == {"9": "#000002", "8": "#000003", "7": spare}
    # mixed is in no set: it keeps its color.
    assert by_category["neighborhood"] == {
        "mixed": "#000001",
        "nbhd_1": "#000002",
        "nbhd_2": "#000003",
    }
    assert domains.uns["match_colors"]["reference"] == "neighborhood"


def test_match_colors_keeps_a_sources_own_sets_apart():
    """One reference color per source: a split's second half gets its own."""
    adata = _bands()
    domains = concat_sets([SetCollection(adata, set_col="c")])

    match_colors(domains, _neighborhoods(adata), adata=adata)

    color = domains.obs["color"]
    assert color.nunique() == len(color)
    middle = domains.obs.loc[["c::m1", "c::m2"], "match"]
    assert middle.notna().sum() == 1
    assert domains.obs.loc["c::l", "match"] == "nbhd_1"
    assert {"#d3d3d3"} & set(adata.uns["c_colors"]) == set()


def test_match_colors_reference_by_source_name():
    adata = _bands()
    adata.uns["b_colors"] = ["#00000a", "#00000b", "#00000c"]  # 7, 8, 9
    domains = concat_sets([SetCollection(adata, set_col=col) for col in ("a", "b")])

    colors = match_colors(domains, "b", adata=adata)

    assert colors == {"7": "#00000a", "8": "#00000b", "9": "#00000c"}
    assert domains.obs.loc["a::0", "color"] == "#00000c"  # band 0 is b's 9
    assert domains.obs.loc["a::0", "match"] == "9"
    assert domains.obs.loc["b::9", "match"] == "9"
    assert list(adata.uns["a_colors"]) == ["#00000c", "#00000b", "#00000a"]


def test_match_colors_defaults_to_the_first_source_and_the_palette():
    adata = _bands()
    domains = concat_sets([SetCollection(adata, set_col=col) for col in ("a", "b")])

    colors = match_colors(domains)

    # No stored colors: the palette's, in the order of the reference's ids.
    assert list(colors) == ["0", "1", "2"]
    assert len(set(colors.values())) == 3
    assert domains.obs.loc["b::7", "color"] == colors["2"]


def test_match_colors_rejects_an_unknown_reference():
    adata = _bands()
    domains = concat_sets([SetCollection(adata, set_col=col) for col in ("a", "b")])
    with pytest.raises(ValueError, match="no source"):
        match_colors(domains, "spagcn")


def test_calc_dispute_counts_the_sources_that_put_a_cell_elsewhere():
    """a and b agree with the neighborhoods; c splits nbhd_2, so half of it is disputed."""
    adata = _bands()
    domains = concat_sets([SetCollection(adata, set_col=col) for col in ("a", "b", "c")])

    dispute = calc_dispute(domains, _neighborhoods(adata), adata=adata)

    band = np.floor(np.sort(np.random.default_rng(0).uniform(0, 3, 300))).astype(int)
    assert (dispute[band == 0] == 0).all()
    # c's larger half of the middle band pairs with nbhd_2, the other half with nothing.
    middle = dispute[band == 1]
    assert set(middle) == {0, 1}
    assert middle.eq(0).sum() >= middle.eq(1).sum()
    assert dispute[band == 2].isna().all()  # the mixed cells have no neighborhood

    written = adata.obs["dispute"]
    assert list(written.cat.categories) == ["0", "1"]
    assert written.cat.ordered
    assert written[band == 2].isna().all()
    # Viridis, from no dispute (dark purple) to the most dispute found (yellow).
    assert list(adata.uns["dispute_colors"]) == ["#440154", "#fde725"]
    assert domains.uns["calc_dispute"]["sources"] == ["a", "b", "c"]


def test_calc_dispute_reference_by_source_name_does_not_vote():
    adata = _bands()
    domains = concat_sets([SetCollection(adata, set_col=col) for col in ("a", "b", "c")])

    dispute = calc_dispute(domains, "a", adata=adata, key_added="dispute_a")

    assert domains.uns["calc_dispute"]["sources"] == ["b", "c"]
    assert dispute.notna().all()  # every cell is in one of a's sets
    # b finds a's bands; c splits the middle one and its right band pairs with a's.
    assert set(dispute) == {0, 1}
    assert list(adata.obs["dispute_a"].cat.categories) == ["0", "1"]


def test_calc_dispute_counts_whatever_the_number_of_sources_voting():
    """A source that leaves cells out does not vote on them: one count, one category."""
    adata = _bands()
    c = adata.obs["c"].astype(object)
    c.iloc[:20] = np.nan  # c leaves the first cells of the left band out
    adata.obs["c"] = pd.Categorical(c)
    domains = concat_sets([SetCollection(adata, set_col=col) for col in ("a", "b", "c")])

    dispute = calc_dispute(domains, _neighborhoods(adata), adata=adata)

    left_out = adata.obs_names[:20]
    assert (dispute[left_out] == 0).all()  # a and b vote and agree; c does not vote
    written = adata.obs["dispute"]
    assert list(written.cat.categories) == ["0", "1"]
    assert (written[left_out] == "0").all()


def test_calc_dispute_leaves_out_the_references_own_column():
    """Consensus sets stacked with the methods would vote for themselves."""
    adata = _bands()
    domains = concat_sets([SetCollection(adata, set_col=col) for col in ("a", "b", "neighborhood")])

    calc_dispute(domains, _neighborhoods(adata), adata=adata)

    assert domains.uns["calc_dispute"]["sources"] == ["a", "b"]
    assert list(adata.obs["dispute"].cat.categories) == ["0"]


def test_calc_dispute_needs_a_source_besides_the_reference():
    adata = _bands()
    domains = concat_sets([SetCollection(adata, set_col="a")])
    with pytest.raises(ValueError, match="no source but the reference"):
        calc_dispute(domains, "a")
    with pytest.raises(ValueError, match="no source"):
        calc_dispute(domains, "spagcn")


def test_concat_sets_and_match_colors_metadata_round_trips(tmp_path):
    adata = _bands()
    domains = concat_sets([SetCollection(adata, set_col=col) for col in ("a", "b")])
    match_colors(domains)

    path = tmp_path / "domains.h5mu"
    domains.write(path)
    loaded = SetCollection.read(path)

    assert dict(loaded.uns["set_cols"]) == {"a": "a", "b": "b"}
    assert loaded.uns["match_colors"]["reference"] == "a"
    assert list(loaded.obs["color"]) == list(domains.obs["color"])


def test_set_collection_holds_data_and_the_module_computes():
    """Like AnnData and Scanpy: the collection stores, celldega.set functions compute."""
    import celldega as dega

    for name in (
        "calc_signature",
        "calc_population",
        "calc_overlap",
        "match_colors",
        "calc_dispute",
    ):
        assert not hasattr(SetCollection, name)
        assert callable(getattr(dega.set, name))
    assert dega.concat_sets is dega.set.concat_sets


def test_calc_signature_attaches_and_persists_rank_genes_groups(tmp_path):
    """DE computed alongside the signature is what a marker view reads."""
    pytest.importorskip("scanpy")

    adata = _adata(n=200, g=20)
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    calc_signature(
        clust,
        adata,
        modality_name="expression",
        normalization=None,
        fraction_expressing_layer="fraction_expressing",
        rank_genes_groups=True,
    )

    payload = clust.mod["expression"].uns["rank_genes_groups"]
    assert set(payload) >= {"group", "names", "rank"}
    assert set(payload["group"]) == set(adata.obs["leiden"].astype(str))

    # A Matrix built from the modality picks it up with no extra wiring, which
    # is the whole point of attaching it here rather than after the fact.
    from celldega.clust import Matrix

    mat = Matrix(mdata=clust, color_by="expression")
    mat.cluster(view="rank_genes_groups", levels=[1, 2])
    assert [view["level_unit"] for view in mat.views] == ["per_cluster"] * len(mat.views)
    assert mat.views

    path = tmp_path / "set_collection.h5mu"
    clust.write(path)
    loaded = SetCollection.read(path)
    assert loaded.set_col == "leiden"
    assert "rank_genes_groups" in loaded.mod["expression"].uns
    assert "fraction_expressing" in loaded.mod["expression"].layers

    reloaded_mat = Matrix(
        mdata=loaded,
        color_by="expression",
        size_by_layer="fraction_expressing",
    )
    assert reloaded_mat.size_matrix is not None
    reloaded_mat.cluster(view="rank_genes_groups", levels=[1])
    assert reloaded_mat.views


def test_calc_signature_log_normalizes_counts_for_marker_ranking(monkeypatch, capsys):
    sc = pytest.importorskip("scanpy")
    adata = _adata()
    adata.layers["counts"] = adata.X + 10
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    captured = {}

    def capture_marker_ranks(ranked_adata, groupby, kwargs):
        captured.update(adata=ranked_adata, groupby=groupby, kwargs=kwargs)

    monkeypatch.setattr("celldega.set.aggregate.compute_marker_ranks", capture_marker_ranks)

    calc_signature(
        clust,
        adata,
        modality_name="counts_signature",
        layer="counts",
        normalization=None,
        rank_genes_groups=True,
    )

    # Scanpy's recommended input: log1p(normalize_total(counts)) of the counts
    # the signature aggregates, ranked from X with use_raw disabled.
    expected = AnnData(X=adata.layers["counts"].astype(np.float32))
    sc.pp.normalize_total(expected)
    sc.pp.log1p(expected)
    assert captured["groupby"] == "leiden"
    assert captured["kwargs"] == {"use_raw": False}
    np.testing.assert_allclose(captured["adata"].X, expected.X, rtol=1e-6)
    assert "log1p(normalize_total(adata.layers['counts']))" in capsys.readouterr().out


def test_calc_signature_ranks_an_already_normalized_source_as_is(monkeypatch):
    adata = _adata()
    adata.X = np.log1p(adata.X)
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    captured = {}

    def capture_marker_ranks(ranked_adata, groupby, kwargs):
        captured.update(adata=ranked_adata, kwargs=kwargs)

    monkeypatch.setattr("celldega.set.aggregate.compute_marker_ranks", capture_marker_ranks)

    with pytest.warns(UserWarning, match="does not look like raw counts"):
        calc_signature(
            clust, adata, modality_name="expression", rank_genes_groups=True, verbose=False
        )

    np.testing.assert_allclose(captured["adata"].X, adata.X)
    assert captured["kwargs"] == {"use_raw": False}


def test_calc_signature_warns_when_an_explicit_marker_source_is_counts(monkeypatch):
    adata = _adata()
    adata.layers["counts"] = adata.X.copy()
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    monkeypatch.setattr("celldega.set.aggregate.compute_marker_ranks", lambda *_: None)

    with pytest.warns(UserWarning, match="looks like raw counts"):
        calc_signature(
            clust,
            adata,
            modality_name="expression",
            layer="counts",
            rank_genes_groups=True,
            rank_genes_groups_layer="counts",
            verbose=False,
        )


def test_calc_signature_accepts_an_alternate_marker_layer(monkeypatch):
    adata = _adata()
    adata.layers["counts"] = adata.X + 10
    adata.layers["normalized"] = adata.X
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    captured = []

    def capture_marker_ranks(_adata, groupby, kwargs):
        captured.append((groupby, kwargs))

    monkeypatch.setattr("celldega.set.aggregate.compute_marker_ranks", capture_marker_ranks)

    calc_signature(
        clust,
        adata,
        modality_name="counts_rank_x",
        layer="counts",
        normalization=None,
        rank_genes_groups=True,
        rank_genes_groups_layer="X",
    )
    calc_signature(
        clust,
        adata,
        modality_name="counts_rank_normalized",
        layer="counts",
        normalization=None,
        rank_genes_groups=True,
        rank_genes_groups_layer="normalized",
    )

    assert captured == [
        ("leiden", {"use_raw": False}),
        ("leiden", {"layer": "normalized", "use_raw": False}),
    ]


def test_calc_signature_validates_marker_expression_source():
    adata = _adata()
    adata.layers["counts"] = adata.X + 10
    adata.layers["normalized"] = adata.X
    clust = SetCollection(adata, set_col="leiden", name="leiden")

    with pytest.raises(ValueError, match="must match"):
        calc_signature(
            clust,
            adata,
            modality_name="conflicting_layers",
            layer="counts",
            normalization=None,
            rank_genes_groups=True,
            rank_genes_groups_layer="X",
            rank_genes_groups_kwargs={"layer": "normalized"},
        )

    with pytest.raises(ValueError, match=r"cannot be combined with use_raw=True"):
        calc_signature(
            clust,
            adata,
            modality_name="raw_conflict",
            layer="counts",
            normalization=None,
            rank_genes_groups=True,
            rank_genes_groups_layer="X",
            rank_genes_groups_kwargs={"use_raw": True},
        )

    with pytest.raises(ValueError, match="missing requested marker layer"):
        calc_signature(
            clust,
            adata,
            modality_name="missing_layer",
            layer="counts",
            normalization=None,
            rank_genes_groups=True,
            rank_genes_groups_layer="missing",
        )


def test_calc_signature_rank_genes_groups_needs_a_set_col():
    adata = _adata()
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    clust.set_col = None
    with pytest.raises(ValueError, match="needs a set_col"):
        calc_signature(clust, adata, modality_name="expression", rank_genes_groups=True)


def test_calc_signature_reports_expression_sources(monkeypatch, capsys):
    adata = _adata()
    adata.layers["counts"] = adata.X.copy()
    adata.X = np.log1p(adata.X)
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    monkeypatch.setattr("celldega.set.aggregate.compute_marker_ranks", lambda *_: None)

    calc_signature(
        clust,
        adata,
        modality_name="expression",
        layer="counts",
        aggregate="sum",
        fraction_expressing_layer="fraction_expressing",
        rank_genes_groups=True,
        rank_genes_groups_layer="X",
        rank_genes_groups_kwargs={"method": "t-test"},
    )

    out = capsys.readouterr().out
    assert "sum of adata.layers['counts'] (normalization='log1p_cpm')" in out
    assert (
        "layers['fraction_expressing']: fraction of cells with adata.layers['counts'] > 0.0" in out
    )
    assert "uns['rank_genes_groups']: t-test on adata.X, grouped by 'leiden'" in out

    calc_signature(clust, adata, modality_name="quiet", layer="counts", verbose=False)
    assert capsys.readouterr().out == ""


def test_calc_signature_warns_when_aggregating_non_count_data():
    adata = _adata()
    adata.X = np.log1p(adata.X)
    clust = SetCollection(adata, set_col="leiden", name="leiden")

    with pytest.warns(UserWarning, match=r"from adata\.X, which has non-integer values"):
        calc_signature(
            clust,
            adata,
            modality_name="expression",
            fraction_expressing_layer="fraction_expressing",
            verbose=False,
        )


def test_calc_signature_warns_when_marker_layer_is_ignored():
    adata = _adata()
    clust = SetCollection(adata, set_col="leiden", name="leiden")

    with pytest.warns(UserWarning, match="rank_genes_groups_layer is ignored"):
        calc_signature(
            clust, adata, modality_name="expression", rank_genes_groups_layer="X", verbose=False
        )


def test_calc_signature_assigns_each_gene_its_best_scoring_set(tmp_path):
    pytest.importorskip("scanpy")
    from celldega.clust import Matrix

    adata = _adata(n=90)
    # Make g0 a clear marker of leiden "0" and g1 of leiden "1".
    adata.X[(adata.obs["leiden"] == "0").to_numpy(), 0] += 20
    adata.X[(adata.obs["leiden"] == "1").to_numpy(), 1] += 20
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    calc_signature(
        clust,
        adata,
        modality_name="expression",
        rank_genes_groups=True,
        rank_genes_groups_kwargs={"method": "t-test"},
        verbose=False,
    )

    marker = clust.mod["expression"].var["leiden_marker"]
    assert marker["g0"] == "0"
    assert marker["g1"] == "1"
    assert set(marker) <= set(clust.obs.index.astype(str))

    path = tmp_path / "sets.h5mu"
    clust.write(path)
    reloaded = SetCollection.read(path)
    assert list(reloaded.mod["expression"].var["leiden_marker"]) == list(marker)

    # The marker column and the set ids are ordinary Matrix attributes.
    mat = Matrix(
        mdata=reloaded,
        color_by="expression",
        col_attr=["leiden"],
        row_attr=["leiden_marker"],
    )
    assert "leiden" in mat.col_cats
    assert "leiden_marker" in mat.row_cats


def test_calc_signature_use_raw_ranks_adata_raw_while_aggregating_a_layer(monkeypatch, capsys):
    adata = _adata()
    adata.layers["counts"] = adata.X.copy()
    adata.raw = AnnData(X=np.log1p(adata.X), obs=adata.obs, var=adata.var)
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    captured = {}

    def capture_marker_ranks(ranked_adata, groupby, kwargs):
        captured.update(adata=ranked_adata, kwargs=kwargs)

    monkeypatch.setattr("celldega.set.aggregate.compute_marker_ranks", capture_marker_ranks)

    calc_signature(
        clust,
        adata,
        modality_name="expression",
        layer="counts",
        rank_genes_groups=True,
        rank_genes_groups_kwargs={"use_raw": True},
    )

    # The aggregation layer is not inherited: ranking reads adata.raw.
    assert captured["kwargs"] == {"use_raw": True}
    assert captured["adata"].raw is not None
    assert "uns['rank_genes_groups']: wilcoxon on adata.raw" in capsys.readouterr().out


def test_calc_signature_rejects_explicit_layers_combined_with_use_raw():
    adata = _adata()
    adata.layers["counts"] = adata.X.copy()
    adata.raw = AnnData(X=np.log1p(adata.X), obs=adata.obs, var=adata.var)
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    common = {"modality_name": "expression", "layer": "counts", "rank_genes_groups": True}

    with pytest.raises(ValueError, match="cannot combine a layer with use_raw=True"):
        calc_signature(
            clust,
            adata,
            **common,
            rank_genes_groups_kwargs={"layer": "counts", "use_raw": True},
            verbose=False,
        )
    with pytest.raises(ValueError, match="cannot combine a layer with use_raw=True"):
        calc_signature(
            clust,
            adata,
            **common,
            rank_genes_groups_layer="counts",
            rank_genes_groups_kwargs={"use_raw": True},
            verbose=False,
        )


def test_calc_signature_use_raw_requires_adata_raw():
    adata = _adata()
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    with pytest.raises(ValueError, match=r"adata\.raw is None"):
        calc_signature(
            clust,
            adata,
            modality_name="expression",
            rank_genes_groups=True,
            rank_genes_groups_kwargs={"use_raw": True},
            verbose=False,
        )


def test_calc_signature_log_normalized_ranking_keeps_var_metadata(monkeypatch):
    pytest.importorskip("scanpy")
    adata = _adata(g=3)
    adata.var["highly_variable"] = [True, False, True]
    clust = SetCollection(adata, set_col="leiden", name="leiden")
    captured = {}

    def capture_marker_ranks(ranked_adata, groupby, kwargs):
        captured.update(adata=ranked_adata, kwargs=kwargs)

    monkeypatch.setattr("celldega.set.aggregate.compute_marker_ranks", capture_marker_ranks)

    calc_signature(
        clust,
        adata,
        modality_name="expression",
        rank_genes_groups=True,
        rank_genes_groups_kwargs={"mask_var": "highly_variable"},
        verbose=False,
    )

    ranked = captured["adata"]
    # Raw counts were log-normalized before ranking...
    assert not np.allclose(ranked.X, adata.X)
    # ...and the mask column survived, aligned to the features.
    assert list(ranked.var_names) == list(adata.var_names)
    assert list(ranked.var["highly_variable"]) == [True, False, True]
    assert captured["kwargs"]["mask_var"] == "highly_variable"


def test_add_relation_matches_sets_by_name_not_position():
    from scipy import sparse

    clust = SetCollection(_adata(), set_col="leiden", name="leiden")
    sets = list(clust.obs.index)
    # A tool's result in its own order (here reversed), e.g. Squidpy's categories.
    order = sets[::-1]
    values = np.arange(len(order) ** 2, dtype=float).reshape(len(order), len(order))
    stored = clust.add_relation("z", values, labels=order)
    for i, a in enumerate(sets):
        for j, b in enumerate(sets):
            assert stored[i, j] == values[order.index(a), order.index(b)]

    frame = pd.DataFrame(values, index=order, columns=order)
    assert np.array_equal(clust.add_relation("z_frame", frame), stored)
    as_sparse = clust.add_relation("z_sparse", sparse.csr_matrix(values), labels=order)
    assert np.array_equal(as_sparse.toarray(), stored)
    # The modality built from it is labeled consistently.
    mod = clust.add_relation_modality("z", key="z_mod")
    assert mod.X[sets.index(order[0]), sets.index(order[1])] == values[0, 1]


def test_add_relation_refuses_unnamed_or_mismatched_values():
    clust = SetCollection(_adata(), set_col="leiden", name="leiden")
    n = len(clust.obs)
    with pytest.raises(ValueError, match="labels="):
        clust.add_relation("z", np.zeros((n, n)))
    with pytest.raises(ValueError, match="exactly"):
        clust.add_relation("z", np.zeros((n, n)), labels=[f"x{i}" for i in range(n)])
    with pytest.raises(ValueError, match="square"):
        clust.add_relation("z", np.zeros((n, n + 1)), labels=list(clust.obs.index))
    with pytest.raises(ValueError, match="unique"):
        clust.add_relation("z", np.zeros((2, 2)), labels=["a", "a"])
