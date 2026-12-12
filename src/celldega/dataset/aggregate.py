"""Feature spaces of a ``DatasetCollection``, calculated from cell-level data.

A ``DatasetCollection`` only stores data. These functions take it, as Scanpy's
tools take an ``AnnData``, calculate a samples x features matrix from the cells
of a cell-level ``AnnData``, and add it to the collection as a modality:

- ``calc_population``: each sample's cell-type composition (proportions or
  counts), samples x populations.
- ``calc_signature``: the pseudobulk expression of one population in each
  sample (such as each sample's B cells), samples x genes.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from anndata import AnnData
import numpy as np
import pandas as pd


if TYPE_CHECKING:
    from celldega.collection import CelldegaCollection
    from celldega.dataset.collection import DatasetCollection


__all__ = ["calc_population", "calc_signature"]


def _category_colors(adata: AnnData, category: str) -> dict[str, str]:
    color_key = f"{category}_colors"
    if color_key not in adata.uns:
        return {}

    src_colors = adata.uns[color_key]
    if hasattr(adata.obs[category], "cat"):
        src_categories = list(adata.obs[category].cat.categories.astype(str))
    else:
        src_categories = list(adata.obs[category].unique().astype(str))

    return {str(cat): src_colors[i] for i, cat in enumerate(src_categories) if i < len(src_colors)}


def _resolve_dataset_col(dataset: CelldegaCollection, dataset_col: str | None) -> str:
    if dataset_col is not None:
        return dataset_col
    if "dataset_col" in dataset.uns:
        return str(dataset.uns["dataset_col"])
    if dataset.obs.index.name is not None:
        return str(dataset.obs.index.name)
    if "sample_id" in dataset.obs.columns:
        return "sample_id"
    if "dataset_id" in dataset.obs.columns:
        return "dataset_id"
    raise ValueError("dataset_col must be provided when it cannot be inferred from the dataset")


def _slug(value: Any) -> str:
    text = str(value).strip().lower()
    chars = [char if char.isalnum() else "_" for char in text]
    slug = "_".join(part for part in "".join(chars).split("_") if part)
    return slug or "category"


def _matrix_from_adata(adata: AnnData, layer: str | None) -> Any:
    if layer is None:
        return adata.X
    if layer not in adata.layers:
        raise ValueError(f"adata.layers missing requested layer '{layer}'")
    return adata.layers[layer]


def _as_1d(values: Any) -> np.ndarray:
    return np.asarray(values).ravel()


def _normalize_rows(values: np.ndarray, normalization: str | None) -> np.ndarray:
    if normalization is None:
        return values

    norm = normalization.lower().replace("-", "_").replace(" ", "_")
    if norm in {"none", "raw"}:
        return values
    if norm not in {"cpm", "log1p_cpm"}:
        raise ValueError("normalization must be None, 'cpm', or 'log1p_cpm'")

    normalized = values.astype(float, copy=True)
    missing_rows = np.isnan(normalized).all(axis=1)
    library_size = normalized.sum(axis=1)
    valid = (library_size > 0) & ~missing_rows
    normalized[(~valid) & ~missing_rows, :] = 0
    if valid.any():
        normalized[valid, :] = normalized[valid, :] / library_size[valid, None] * 1_000_000
    if norm == "log1p_cpm":
        normalized = np.log1p(normalized)
    normalized[missing_rows, :] = np.nan
    return normalized


def _category_signature_from_adata(
    adata: AnnData,
    dataset_col: str,
    category: str,
    value: Any,
    layer: str | None = None,
    aggregate: str = "sum",
    normalization: str | None = "log1p_cpm",
    min_cells: int = 1,
    dataset_ids: pd.Index | None = None,
    missing_datasets: str = "nan",
) -> AnnData:
    if dataset_col not in adata.obs.columns:
        raise ValueError(f"adata.obs missing required '{dataset_col}' column")
    if category not in adata.obs.columns:
        raise ValueError(f"adata.obs missing required '{category}' column")
    if aggregate not in {"sum", "mean"}:
        raise ValueError("aggregate must be 'sum' or 'mean'")
    if missing_datasets not in {"nan", "raise"}:
        raise ValueError("missing_datasets must be 'nan' or 'raise'")

    if dataset_ids is None:
        dataset_ids = pd.Index(pd.unique(adata.obs[dataset_col].astype(str)), name=dataset_col)
    else:
        dataset_ids = pd.Index(dataset_ids.astype(str), name=dataset_col)

    raw_category_values = adata.obs[category]
    category_values = raw_category_values.astype(str)
    selected = category_values == str(value)
    if not selected.any():
        available = sorted(raw_category_values.dropna().astype(str).unique())
        preview = ", ".join(repr(item) for item in available[:10]) or "<none>"
        suffix = "" if len(available) <= 10 else f", ... ({len(available)} total)"
        if missing_datasets == "raise":
            raise ValueError(
                f"No cells found where adata.obs['{category}'] == {value!r}. "
                f"Available values: {preview}{suffix}"
            )

        obs = pd.DataFrame(index=dataset_ids)
        obs[dataset_col] = obs.index.astype(str)
        obs["cell_count"] = 0
        var = adata.var.copy()
        var.index = adata.var_names.astype(str)
        if "gene" not in var.columns:
            var["gene"] = var.index.astype(str)
        return AnnData(
            X=np.full((len(dataset_ids), adata.n_vars), np.nan, dtype=float),
            obs=obs,
            var=var,
            uns={
                "feature_type": "dataset_signature",
                "dataset_col": dataset_col,
                "category": category,
                "value": str(value),
                "layer": layer,
                "aggregate": aggregate,
                "normalization": normalization,
                "missing_datasets": missing_datasets,
                "available_values": available,
            },
        )

    target = adata[selected.to_numpy(), :]
    matrix = _matrix_from_adata(target, layer)
    dataset_labels = target.obs[dataset_col].astype(str).to_numpy()
    counts_by_dataset = (
        pd.Series(dataset_labels).value_counts().reindex(dataset_ids).fillna(0).astype(int)
    )

    missing_ids = counts_by_dataset[counts_by_dataset < min_cells].index
    if len(missing_ids) and missing_datasets == "raise":
        preview = ", ".join(map(str, missing_ids[:10]))
        suffix = "" if len(missing_ids) <= 10 else f", ... ({len(missing_ids)} total)"
        raise ValueError(
            f"Some datasets have fewer than {min_cells} cells where "
            f"adata.obs['{category}'] == {value!r}: {preview}{suffix}"
        )

    values = np.full((len(dataset_ids), target.n_vars), np.nan, dtype=float)
    for row_idx, dataset_id in enumerate(dataset_ids):
        mask = dataset_labels == dataset_id
        count = int(mask.sum())
        if count < min_cells:
            continue

        group = matrix[mask, :]
        vector = group.sum(axis=0) if aggregate == "sum" else group.mean(axis=0)
        values[row_idx, :] = _as_1d(vector)
    values = _normalize_rows(values, normalization)

    obs = pd.DataFrame(index=dataset_ids)
    obs[dataset_col] = obs.index.astype(str)
    obs["cell_count"] = counts_by_dataset.values

    var = target.var.copy()
    var.index = target.var_names.astype(str)
    if "gene" not in var.columns:
        var["gene"] = var.index.astype(str)

    return AnnData(
        X=values,
        obs=obs,
        var=var,
        uns={
            "feature_type": "dataset_signature",
            "dataset_col": dataset_col,
            "category": category,
            "value": str(value),
            "layer": layer,
            "aggregate": aggregate,
            "normalization": normalization,
            "missing_datasets": missing_datasets,
        },
    )


def _population_modality_from_adata(
    adata: AnnData,
    dataset_col: str = "sample_id",
    category: str = "leiden",
    output: str = "proportion",
    min_cells: int = 1,
) -> AnnData:
    """Calculate a dataset-by-population modality from cell metadata.

    Args:
        adata: Cell-level AnnData. ``adata.obs`` must contain ``dataset_col``
            and ``category``.
        dataset_col: Observation column identifying the dataset, sample, tissue
            section, patient, or other dataset-level unit.
        category: Observation column identifying the cell population, cell type,
            cell state, or cluster.
        output: ``"proportion"`` for within-dataset fractions or ``"counts"``
            for raw cell counts.
        min_cells: Minimum number of cells required to keep a dataset row.

    Returns:
        AnnData with datasets as observations and populations as variables.
    """
    if output not in {"proportion", "counts"}:
        raise ValueError("output must be 'proportion' or 'counts'")
    if dataset_col not in adata.obs.columns:
        raise ValueError(f"adata.obs missing required '{dataset_col}' column")
    if category not in adata.obs.columns:
        raise ValueError(f"adata.obs missing required '{category}' column")

    dataset_ids = pd.Index(pd.unique(adata.obs[dataset_col].astype(str)), name=dataset_col)
    obs = pd.DataFrame(
        {
            dataset_col: adata.obs[dataset_col].astype(str).values,
            category: adata.obs[category].astype(str).values,
        }
    )

    counts = (
        obs.groupby([dataset_col, category])
        .size()
        .unstack(fill_value=0)
        .pipe(lambda df: df.set_axis(df.columns.astype(str), axis=1))
        .reindex(dataset_ids)
        .fillna(0)
        .astype(int)
    )
    counts = counts[counts.sum(axis=1) >= min_cells]

    if output == "proportion":
        values = counts.div(counts.sum(axis=1), axis=0).fillna(0).values
    else:
        values = counts.values

    dataset_obs = pd.DataFrame(index=counts.index)
    dataset_obs.index.name = dataset_col
    dataset_obs[dataset_col] = dataset_obs.index
    dataset_obs["n_cells"] = counts.sum(axis=1).values

    var = pd.DataFrame(index=counts.columns)
    var.index.name = category
    var[category] = var.index.astype(str)

    adata_pop = AnnData(X=np.asarray(values), obs=dataset_obs, var=var)
    adata_pop.uns["dataset_col"] = dataset_col
    adata_pop.uns["category"] = category
    adata_pop.uns["output"] = output

    color_dict = _category_colors(adata, category)
    if color_dict:
        color_key = f"{category}_colors"
        adata_pop.var["color"] = [color_dict.get(str(c), "#808080") for c in adata_pop.var_names]
        adata_pop.uns[color_key] = [color_dict.get(str(c), "#808080") for c in adata_pop.var_names]

    return adata_pop


def calc_population(
    dset: DatasetCollection,
    adata: AnnData,
    category: str = "leiden",
    modality_name: str = "population",
    output: str = "proportion",
    min_cells: int = 1,
    dataset_col: str | None = None,
) -> None:
    """Add each sample's cell-type composition to a ``DatasetCollection``.

    Counts the cells of each ``category`` value in each sample and stores a
    samples (rows) by populations (columns) modality, which a Composition view
    shows as stacked bars and a Clustergram clusters. The populations keep the
    colors of ``adata.uns[f"{category}_colors"]``.

    Args:
        dset: The collection; its samples are the rows.
        adata: Cell-level ``AnnData`` with the collection's ``dataset_col`` and
            ``category`` in ``obs``.
        category: ``obs`` column naming the population (cell type or cluster).
        modality_name: Key for the modality in ``dset.mod``.
        output: ``"proportion"`` (fractions within each sample) or
            ``"counts"``.
        min_cells: Minimum cells for a sample's row to be kept.
        dataset_col: Override the collection's ``dataset_col``.

    Returns:
        ``None``: the modality is added as ``dset.mod[modality_name]``.

    Example::

        dset = dega.DatasetCollection(adata, dataset_col="sample_id")
        dega.dataset.calc_population(dset, adata, category="cell_type")
        dega.viz.Composition(dset)
    """
    modality = _population_modality_from_adata(
        adata,
        dataset_col=_resolve_dataset_col(dset, dataset_col or dset.dataset_col),
        category=category,
        output=output,
        min_cells=min_cells,
    )
    dset.add_mod(modality_name, modality, var_entity_type="cell_population")


def calc_signature(
    dset: DatasetCollection,
    adata: AnnData,
    category: str,
    value: Any,
    modality_name: str | None = None,
    layer: str | None = None,
    aggregate: str = "sum",
    normalization: str | None = "log1p_cpm",
    min_cells: int = 1,
    missing_datasets: str = "nan",
    dataset_col: str | None = None,
    var_entity_type: str = "gene",
) -> None:
    """Add the expression of one population in each sample to a ``DatasetCollection``.

    Selects the cells where ``adata.obs[category] == value`` and aggregates
    their expression in each sample into a samples (rows) by genes (columns)
    modality: a pseudobulk profile of that one population, which a Clustergram
    clusters.

    Args:
        dset: The collection; its samples are the rows.
        adata: Cell-level ``AnnData`` with the collection's ``dataset_col``,
            ``category`` and an expression matrix (``X`` or ``layer``).
        category: ``obs`` column to select on (e.g. ``"cell_type"``).
        value: The ``category`` value whose cells make the signature (e.g.
            ``"CD8 T"``).
        modality_name: Key for the modality; defaults to
            ``f"{slug(value)}_signature"``.
        layer: ``adata`` layer to aggregate; ``None`` uses ``adata.X``.
        aggregate: ``"sum"`` or ``"mean"`` across the selected cells.
        normalization: ``None``, ``"cpm"`` or ``"log1p_cpm"``, applied to each
            sample's row.
        min_cells: Minimum selected cells for a sample to get a row of values.
        missing_datasets: ``"nan"`` keeps every sample and gives a sample
            below ``min_cells`` (or with no selected cells) a row of ``NaN``;
            ``"raise"`` raises an error instead.
        dataset_col: Override the collection's ``dataset_col``.
        var_entity_type: Entity type written to the modality's
            ``var["entity_type"]`` (default ``"gene"``).

    Returns:
        ``None``: the modality is added to ``dset.mod``.

    Example::

        dega.dataset.calc_signature(dset, adata, category="cell_type", value="B cells")
        dset.mod["b_cells_signature"]  # samples x genes, from each sample's B cells
    """
    modality = _category_signature_from_adata(
        adata,
        dataset_col=_resolve_dataset_col(dset, dataset_col or dset.dataset_col),
        category=category,
        value=value,
        layer=layer,
        aggregate=aggregate,
        normalization=normalization,
        min_cells=min_cells,
        dataset_ids=dset.obs.index,
        missing_datasets=missing_datasets,
    )
    dset.add_mod(
        modality_name or f"{_slug(value)}_signature",
        modality,
        var_entity_type=var_entity_type,
    )
