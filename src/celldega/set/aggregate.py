"""Summarize each set's cells: expression signatures and population composition.

These functions compute on a :class:`~celldega.set.SetCollection` and add the
result to it as a modality, as Scanpy's tools compute on an ``AnnData``: the
collection holds the data, and the logic lives here. The stored ``membership``
matrix is the aggregation operator, so a set's summary covers exactly its member
cells.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any
import warnings

from anndata import AnnData
from mudata import MuData
import numpy as np
import pandas as pd
from scipy import sparse

from celldega.clust import compute_marker_ranks, marker_ranks_to_uns
from celldega.set.collection import _category_colors


if TYPE_CHECKING:
    from celldega.set.collection import SetCollection


__all__ = [
    "calc_population",
    "calc_signature",
]


def _looks_like_counts(matrix: Any, max_values: int = 100_000) -> bool:
    """Whether a sample of ``matrix``'s nonzero values are non-negative integers.

    A cheap heuristic for "raw counts": normalized or log-transformed data
    almost always carries fractional values.
    """
    values = matrix.data if sparse.issparse(matrix) else np.asarray(matrix).ravel()
    values = values[:max_values]
    values = values[values != 0]
    if values.size == 0:
        return True
    return bool(np.all(values >= 0) and np.all(np.mod(values, 1) == 0))


def _log_normalized(adata: AnnData, matrix: Any, groupby: str) -> AnnData:
    """Scanpy's recommended marker-ranking input: ``log1p(normalize_total(counts))``."""
    import scanpy as sc

    # Keep feature metadata so forwarded Scanpy options that name var columns
    # (e.g. ``mask_var="highly_variable"``) still resolve.
    var = adata.var.copy()
    var.index = adata.var_names.copy()
    normalized = AnnData(
        X=matrix.astype(np.float32, copy=True),
        obs=adata.obs[[groupby]].copy(),
        var=var,
    )
    sc.pp.normalize_total(normalized)
    sc.pp.log1p(normalized)
    return normalized


def _source_label(layer: str | None) -> str:
    return "adata.X" if layer is None else f"adata.layers[{layer!r}]"


def _to_dense(matrix: Any) -> np.ndarray:
    """Return a dense ``ndarray`` for a sparse or dense matrix."""
    return np.asarray(matrix.todense()) if sparse.issparse(matrix) else np.asarray(matrix)


def _normalize_rows(values: np.ndarray, normalization: str | None) -> np.ndarray:
    """Apply per-row library-size normalization (shared shape with the dataset kernel).

    TODO(DEGA-487): factor this and the dataset module's copy into one shared
    aggregation-helpers module rather than maintaining two implementations.
    """
    if normalization is None:
        return values
    norm = normalization.lower().replace("-", "_").replace(" ", "_")
    if norm in {"none", "raw"}:
        return values
    if norm not in {"cpm", "log1p_cpm"}:
        raise ValueError("normalization must be None, 'cpm', or 'log1p_cpm'")

    normalized = values.astype(float, copy=True)
    library_size = normalized.sum(axis=1)
    valid = library_size > 0
    normalized[~valid, :] = 0
    if valid.any():
        normalized[valid, :] = normalized[valid, :] / library_size[valid, None] * 1_000_000
    if norm == "log1p_cpm":
        normalized = np.log1p(normalized)
    return normalized


def _resolve_feature_adata(data: AnnData | MuData, feature_type: str | None) -> tuple[AnnData, str]:
    """Resolve the per-cell feature matrix and its label.

    ``feature_type`` is only required when ``data`` is a ``MuData`` — there it
    names which modality to aggregate (and labels the output). For a plain
    ``AnnData`` the single matrix is unambiguous, so ``feature_type`` is optional
    and defaults to ``"gene"``.
    """
    if isinstance(data, MuData):
        if feature_type is None:
            raise ValueError("feature_type is required when data is a MuData (names the modality)")
        if feature_type not in data.mod:
            raise KeyError(f"MuData has no modality '{feature_type}'")
        return data.mod[feature_type], feature_type
    return data, (feature_type or "gene")


def calc_signature(
    sets: SetCollection,
    data: AnnData | MuData,
    *,
    modality_name: str,
    feature_type: str | None = None,
    layer: str | None = None,
    weights: str = "membership",
    aggregate: str = "mean",
    normalization: str | None = "log1p_cpm",
    expr_threshold: float = 0.0,
    fraction_expressing_layer: str | None = None,
    rank_genes_groups: bool = False,
    rank_genes_groups_layer: str | None = None,
    rank_genes_groups_kwargs: dict[str, Any] | None = None,
    verbose: bool = True,
) -> None:
    """Calculate a set-by-feature signature (pseudobulk) and add it to ``sets``.

    Aggregates the per-cell feature matrix of each set's member cells into a
    ``sets x features`` modality, using the stored membership matrix as the
    aggregation operator.

    ``feature_type`` is only needed when ``data`` is a ``MuData`` (it names the
    modality to aggregate and labels the output). For a plain ``AnnData`` the
    matrix is unambiguous and ``feature_type`` defaults to ``"gene"``; pass a
    protein ``AnnData`` (with ``feature_type="protein"`` to label it) for a
    protein signature, or use ``layer`` for an alternative matrix over the same
    features (raw vs. normalized).

    The ``aggregate="fraction"`` mode computes, for each set, the fraction of
    member cells whose feature value exceeds ``expr_threshold`` (the classic
    dot-plot "percent expressing" size channel). The result is already in
    ``[0, 1]`` so library-size ``normalization`` is skipped for that mode.
    Pair a ``mean`` signature (color) with a ``fraction`` signature (dot size)
    to drive a dot-plot :class:`~celldega.viz.Clustergram`.

    When ``fraction_expressing_layer`` is given, that same fraction is computed
    alongside a ``"sum"`` or ``"mean"`` signature and stored as a layer of the
    resulting modality. This keeps two matrices with identical set/feature axes
    together and avoids a second :func:`calc_signature` call.

    Args:
        sets: The collection whose sets to summarize; the signature is added to
            it as a modality.
        data: Cell-level ``AnnData``, or a ``MuData`` paired with
            ``feature_type``. Cells are aligned to the membership ``var`` axis.
        modality_name: Key the resulting modality is stored under (``sets.mod[modality_name]``).
            Required, and explicit on every call, so it's always clear
            which signature a given call produces — e.g. ``"expression"``
            for a gene mean signature, ``"fraction"`` for the
            fraction-expressing (dot-plot size) mode.
        feature_type: Output feature label / ``MuData`` modality selector.
            Required for ``MuData``; optional for ``AnnData`` (default
            ``"gene"``).
        layer: ``adata`` layer to aggregate; ``None`` uses ``adata.X``.
        weights: Membership modality driving aggregation — ``"membership"``
            (binary, hard assignment) or ``"weight"`` (soft/probabilistic).
        aggregate: ``"mean"``, ``"sum"``, or ``"fraction"`` across each set's
            member cells. ``"fraction"`` returns the proportion of member
            cells with value ``> expr_threshold``.
        normalization: ``None``, ``"cpm"``, or ``"log1p_cpm"`` per set row.
            Ignored (forced to ``None``) when ``aggregate="fraction"``.
        expr_threshold: A cell counts as expressing when its feature value is
            strictly greater than this. Used for ``aggregate="fraction"`` and
            ``fraction_expressing_layer``.
        fraction_expressing_layer: Optional layer name on the resulting
            signature in which to store the set-by-feature fraction expressing.
            Only valid with ``aggregate="sum"`` or ``"mean"``.
        rank_genes_groups: Also run :func:`scanpy.tl.rank_genes_groups` on the
            cell-level `data`, grouped by this collection's ``set_col``, and
            attach the tidy result to the signature's
            ``uns["rank_genes_groups"]``, plus ``var[f"{set_col}_marker"]``:
            each feature's highest-scoring set, for coloring Clustergram rows
            (``Matrix(..., row_attr=[f"{set_col}_marker"])``). A :class:`~celldega.clust.Matrix`
            built from that modality picks it up automatically, so
            ``cluster(view="rank_genes_groups")`` works with no further setup.
            Computed here because differential expression needs the per-cell
            matrix that aggregation collapses away.

            This is the slow step on large datasets: the default
            ``"wilcoxon"`` test costs roughly 30 ms per gene at 200k cells,
            so a few thousand genes runs for minutes. Pass
            ``rank_genes_groups_kwargs={"method": "t-test"}`` for a ~3x
            faster (if less robust) alternative.
        rank_genes_groups_layer: Expression source for marker ranking.
            Scanpy's ``rank_genes_groups`` expects log-normalized expression
            (its log fold changes assume ``log1p`` data), so the default
            ``None`` follows that recommendation automatically: it starts from
            the source the signature aggregates (``layer``, or ``adata.X``) and,
            when that source looks like raw counts, ranks
            ``log1p(normalize_total(counts))`` computed on the fly; an
            already-normalized source is ranked as-is. Pass ``"X"`` or a layer
            name to rank exactly that source instead (a warning is raised if it
            looks like raw counts). ``adata.raw`` is never used unless
            ``rank_genes_groups_kwargs={"use_raw": True}`` asks for it.
            Ignored (with a warning) when ``rank_genes_groups=False``. Ranking
            results are stored on the signature modality and therefore persist
            with :meth:`SetCollection.write`.
        rank_genes_groups_kwargs: Extra keyword arguments forwarded to
            ``scanpy.tl.rank_genes_groups`` (e.g. ``{"method": "t-test"}``).
            ``layer`` may still be supplied here for compatibility, but must
            agree with ``rank_genes_groups_layer`` when both are explicit.
        verbose: Print which expression source each output is computed from.
            Aggregation, ``normalization`` and fraction expressing assume raw
            counts; a ``UserWarning`` is raised when that source has
            non-integer values.

    Returns:
        ``None`` — the modality is attached to ``sets.mod``.

    Examples:
        >>> setc = dega.SetCollection(adata, set_col="cell_type")
        >>> dega.set.calc_signature(setc, adata, modality_name="expression",
        ...                         aggregate="mean",
        ...                         fraction_expressing_layer="fraction_expressing",
        ...                         rank_genes_groups=True,
        ...                         rank_genes_groups_layer="X")
        >>> mat = dega.clust.Matrix(mdata=setc, color_by="expression",
        ...                         size_by_layer="fraction_expressing")
        >>> mat.cluster(view="rank_genes_groups")
    """
    if aggregate not in {"sum", "mean", "fraction"}:
        raise ValueError("aggregate must be 'sum', 'mean', or 'fraction'")
    if fraction_expressing_layer is not None:
        if not fraction_expressing_layer:
            raise ValueError("fraction_expressing_layer must be a non-empty string")
        if aggregate == "fraction":
            raise ValueError(
                "fraction_expressing_layer is only valid with aggregate='sum' or 'mean'"
            )
    if weights not in sets.mod:
        raise KeyError(f"membership modality '{weights}' not found")
    if rank_genes_groups_layer is not None and not rank_genes_groups:
        warnings.warn(
            "rank_genes_groups_layer is ignored because rank_genes_groups=False",
            UserWarning,
            stacklevel=2,
        )
    if rank_genes_groups and sets.set_col is None:
        raise ValueError(
            "rank_genes_groups=True needs a set_col to group by; this collection "
            "was built from a membership matrix without one."
        )
    adata, feature_type = _resolve_feature_adata(data, feature_type)
    if layer is not None and layer not in adata.layers:
        raise ValueError(f"adata.layers missing requested layer '{layer}'")

    membership = sets.mod[weights]
    cell_index = pd.Index(membership.var_names.astype(str))
    adata_cells = pd.Index(adata.obs_names.astype(str))
    common = cell_index.intersection(adata_cells)
    if len(common) == 0:
        raise ValueError("no shared cells between membership var axis and adata")

    weight_matrix = membership.X[:, cell_index.get_indexer(common)]
    matrix = adata.X if layer is None else adata.layers[layer]
    features = matrix[adata_cells.get_indexer(common), :]

    source = _source_label(layer)
    if verbose:
        detail = (
            f"threshold > {expr_threshold}"
            if aggregate == "fraction"
            else f"normalization={normalization!r}"
        )
        print(f"calc_signature({modality_name!r}): {aggregate} of {source} ({detail})")
        if fraction_expressing_layer is not None:
            print(
                f"  layers[{fraction_expressing_layer!r}]: fraction of cells with "
                f"{source} > {expr_threshold}"
            )
    if not _looks_like_counts(features):
        uses = [f"aggregate={aggregate!r}"]
        if fraction_expressing_layer is not None:
            uses.append(f"fraction_expressing_layer={fraction_expressing_layer!r}")
        warnings.warn(
            f"calc_signature is computing {', '.join(uses)} from {source}, which has "
            "non-integer values and so does not look like raw counts. Signatures "
            "and fraction expressing assume untransformed counts; pass the counts "
            "layer via `layer=` (e.g. layer='counts').",
            UserWarning,
            stacklevel=2,
        )

    if aggregate == "fraction":
        # Binarize to a "detected / not detected" indicator, then the weighted
        # per-set average of that indicator is the fraction of cells expressing.
        features = (features > expr_threshold).astype(float)
    totals = _to_dense(weight_matrix @ features)
    if aggregate in {"mean", "fraction"}:
        per_set = np.asarray(weight_matrix.sum(axis=1)).ravel()
        nonzero = per_set > 0
        totals[nonzero, :] = totals[nonzero, :] / per_set[nonzero, None]
    if aggregate == "fraction":
        values = totals
        normalization_used = None
    else:
        values = _normalize_rows(totals, normalization)
        normalization_used = normalization

    signature_layers: dict[str, np.ndarray] = {}
    if fraction_expressing_layer is not None:
        detected = (features > expr_threshold).astype(float)
        fraction_values = _to_dense(weight_matrix @ detected)
        per_set = np.asarray(weight_matrix.sum(axis=1)).ravel()
        nonzero = per_set > 0
        fraction_values[nonzero, :] = fraction_values[nonzero, :] / per_set[nonzero, None]
        signature_layers[fraction_expressing_layer] = fraction_values

    var = adata.var.copy()
    var.index = adata.var_names.astype(str)
    if feature_type not in var.columns:
        var[feature_type] = var.index.astype(str)

    signature = AnnData(
        X=values,
        obs=sets.obs.copy(),
        var=var,
        layers=signature_layers,
        uns={
            "feature_type": feature_type,
            "aggregate": aggregate,
            "normalization": normalization_used,
            "layer": layer,
            "expr_threshold": (
                expr_threshold
                if aggregate == "fraction" or fraction_expressing_layer is not None
                else None
            ),
            "fraction_expressing_layer": fraction_expressing_layer,
        },
    )
    # Differential expression for marker-driven Clustergram views. Run on the
    # member cells only, so it describes exactly the cells this signature
    # aggregates, and attached to the modality so a Matrix built from it needs
    # no separate wiring step.
    if rank_genes_groups:
        marker_kwargs = dict(rank_genes_groups_kwargs or {})
        kwargs_has_layer = "layer" in marker_kwargs
        use_raw = marker_kwargs.get("use_raw") is True
        # An explicit use_raw=True asks for adata.raw, so the signature's
        # aggregation layer is not inherited in that case.
        marker_layer = marker_kwargs.get("layer", None if use_raw else layer)
        if rank_genes_groups_layer is not None:
            requested_marker_layer = (
                None if rank_genes_groups_layer == "X" else rank_genes_groups_layer
            )
            if rank_genes_groups_layer == "X" and marker_kwargs.get("use_raw") is True:
                raise ValueError("rank_genes_groups_layer='X' cannot be combined with use_raw=True")
            if kwargs_has_layer and marker_kwargs["layer"] != requested_marker_layer:
                raise ValueError(
                    "rank_genes_groups_kwargs['layer'] must match "
                    f"rank_genes_groups_layer={rank_genes_groups_layer!r}"
                )
            marker_layer = requested_marker_layer

        if marker_layer is not None:
            if marker_layer not in adata.layers:
                raise ValueError(f"adata.layers missing requested marker layer '{marker_layer}'")
            if marker_kwargs.get("use_raw") is True:
                raise ValueError("marker ranking cannot combine a layer with use_raw=True")
            marker_kwargs["layer"] = marker_layer
            marker_kwargs["use_raw"] = False
        else:
            marker_kwargs.pop("layer", None)
            # Explicitly select X instead of allowing Scanpy to silently prefer
            # adata.raw when it exists.
            marker_kwargs.setdefault("use_raw", False)
            if use_raw and adata.raw is None:
                raise ValueError("rank_genes_groups_kwargs use_raw=True but adata.raw is None")

        member_adata = adata[adata_cells.get_indexer(common), :]
        if marker_kwargs.get("use_raw"):
            marker_source = "adata.raw"
        else:
            marker_source = _source_label(marker_layer)
            marker_matrix = (
                member_adata.X if marker_layer is None else member_adata.layers[marker_layer]
            )
            if _looks_like_counts(marker_matrix):
                if rank_genes_groups_layer is None and not kwargs_has_layer:
                    # Default: follow Scanpy's recommendation and rank
                    # log-normalized expression derived from the counts.
                    member_adata = _log_normalized(member_adata, marker_matrix, sets.set_col)
                    marker_kwargs.pop("layer", None)
                    marker_kwargs["use_raw"] = False
                    marker_source = f"log1p(normalize_total({marker_source}))"
                else:
                    warnings.warn(
                        f"marker ranking uses {marker_source}, which looks like raw "
                        "counts; scanpy.tl.rank_genes_groups expects log-normalized "
                        "expression. Omit rank_genes_groups_layer to log-normalize "
                        "automatically.",
                        UserWarning,
                        stacklevel=2,
                    )
        if verbose:
            method = marker_kwargs.get("method", "wilcoxon")
            print(
                f"  uns['rank_genes_groups']: {method} on {marker_source}, "
                f"grouped by {sets.set_col!r}"
            )
        markers = compute_marker_ranks(member_adata, sets.set_col, marker_kwargs or None)
        if markers is not None:
            signature.uns["rank_genes_groups"] = marker_ranks_to_uns(markers)
            # Each feature's best-scoring set, as a categorical row attribute
            # (e.g. var["leiden_marker"]). Values are set ids, so a Clustergram
            # colors them with the same per-set palette as its columns.
            best = markers.loc[markers.groupby("names", observed=True)["scores"].idxmax()]
            best_set = pd.Series(
                best["group"].astype(str).to_numpy(), index=best["names"].astype(str)
            )
            signature.var[f"{sets.set_col}_marker"] = (
                signature.var_names.to_series().map(best_set).fillna("none").to_numpy()
            )

    # Hint Matrix's axis-entity inference so a Clustergram of this signature
    # (rows=features, cols=sets after transpose) links to a Landscape/Yearbook
    # by the right cell attribute (the set_col), not the hardcoded "leiden".
    if sets.set_col is not None:
        signature.uns["axis_entities"] = {
            "row_entity": {"entity": feature_type, "attr": "name"},
            "col_entity": {"entity": sets.element_type, "attr": sets.set_col},
        }
    sets.add_mod(modality_name, signature, var_entity_type=feature_type)


def calc_population(
    sets: SetCollection,
    data: AnnData | MuData,
    category: str = "leiden",
    output: str = "proportion",
    weights: str = "membership",
    modality_name: str = "population",
) -> None:
    """Calculate a set-by-population composition modality and add it to ``sets``.

    For each set, counts its member cells per ``category`` value (cell type /
    cluster) into a ``sets x populations`` modality — e.g. the cell-type
    composition of each spatial domain. Computed as
    ``membership @ one_hot(category)``.

    Args:
        sets: The collection whose sets to summarize; the composition is added
            to it as a modality.
        data: Cell-level ``AnnData`` (or ``MuData``) carrying ``category`` in
            ``obs``; cells are aligned to the membership ``var`` axis.
        category: ``obs`` column naming the population/cell-type/cluster.
        output: ``"proportion"`` (within-set fractions) or ``"counts"``.
        weights: Membership modality to aggregate.
        modality_name: Key for the modality in ``sets.mod``.

    Returns:
        ``None`` — the modality is attached to ``sets.mod[modality_name]``.
    """
    if output not in {"proportion", "counts"}:
        raise ValueError("output must be 'proportion' or 'counts'")
    if weights not in sets.mod:
        raise KeyError(f"membership modality '{weights}' not found")
    obs = data.obs  # both AnnData and MuData expose the shared obs table
    if category not in obs.columns:
        raise ValueError(f"obs missing required '{category}' column")

    membership = sets.mod[weights]
    cell_index = pd.Index(membership.var_names.astype(str))
    data_cells = pd.Index(obs.index.astype(str))
    common = cell_index.intersection(data_cells)
    if len(common) == 0:
        raise ValueError("no shared cells between membership var axis and data")

    weight_matrix = membership.X[:, cell_index.get_indexer(common)]
    labels = obs.loc[common, category].astype(str)
    populations = pd.Index(pd.unique(labels), name=category)
    one_hot = pd.get_dummies(pd.Categorical(labels, categories=populations)).to_numpy(float)
    counts = _to_dense(weight_matrix @ one_hot)
    if output == "proportion":
        totals = counts.sum(axis=1)
        nonzero = totals > 0
        counts[nonzero, :] = counts[nonzero, :] / totals[nonzero, None]

    var = pd.DataFrame(index=populations)
    var[category] = var.index.astype(str)
    population = AnnData(
        X=counts,
        obs=sets.obs.copy(),
        var=var,
        uns={"feature_type": "cell_population", "category": category, "output": output},
    )
    # Carry the category palette (e.g. adata.uns["cell_type_colors"]) so a
    # Composition of this population modality reuses the same colors as the
    # source AnnData instead of falling back to an auto palette.
    colors = _category_colors(data, category)
    if colors:
        resolved = [colors.get(str(c), "#808080") for c in population.var_names]
        population.var["color"] = resolved
        population.uns[f"{category}_colors"] = resolved
    sets.add_mod(modality_name, population, var_entity_type="cell_population")
