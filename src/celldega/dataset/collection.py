"""The dataset-level collection: samples or datasets as observations.

The collection only stores data, as an ``AnnData`` does. Its feature spaces are
calculated by the functions of ``celldega.dataset.aggregate``
(``calc_population``, ``calc_signature``), which take it as Scanpy's tools take
an ``AnnData``.
"""

from __future__ import annotations

from typing import Any

from anndata import AnnData
from mudata import MuData
import pandas as pd

from celldega.collection import CelldegaCollection


__all__ = [
    "DatasetCollection",
]


def _dataset_obs_from_adata(
    adata: AnnData,
    dataset_col: str = "sample_id",
    obs_columns: list[str] | None = None,
) -> pd.DataFrame:
    if dataset_col not in adata.obs.columns:
        raise ValueError(f"adata.obs missing required '{dataset_col}' column")

    dataset_ids = pd.Index(pd.unique(adata.obs[dataset_col].astype(str)), name=dataset_col)
    dataset_obs = pd.DataFrame(index=dataset_ids)
    dataset_obs[dataset_col] = dataset_obs.index

    dataset_labels = adata.obs[dataset_col].astype(str)
    dataset_obs["n_cells"] = (
        dataset_labels.value_counts().reindex(dataset_ids).fillna(0).astype(int)
    )

    for col in obs_columns or []:
        if col == dataset_col:
            continue
        if col not in adata.obs.columns:
            raise ValueError(f"adata.obs missing requested metadata column '{col}'")
        metadata = pd.DataFrame(
            {
                dataset_col: dataset_labels.values,
                col: adata.obs[col].values,
            }
        )
        dataset_obs[col] = metadata.groupby(dataset_col)[col].first().reindex(dataset_ids)

    return dataset_obs


def _source_payload(source: str | dict[str, Any], dataset_col: str) -> dict[str, Any]:
    payload = dict(source) if isinstance(source, dict) else {"uri": str(source)}
    payload.setdefault("obs_entity_type", "cell")
    payload.setdefault("source_obs_key", dataset_col)
    payload.setdefault("collection_obs_key", dataset_col)
    return payload


class DatasetCollection(CelldegaCollection):
    """Samples or datasets as observations, with their feature spaces as modalities.

    ``DatasetCollection`` is the dataset-level Celldega collection. Its ``obs``
    table is the dataset/sample axis, and each feature space calculated for the
    samples is a clusterable ``AnnData`` modality in ``self.mod``. It only stores
    data: ``celldega.dataset.calc_population`` and ``calc_signature`` calculate
    the spaces and add them to it.

    Example::

        dset = dega.DatasetCollection(adata, dataset_col="sample_id", obs_columns=["condition"])
        dega.dataset.calc_population(dset, adata, category="cell_type")  # samples x cell types
        dega.dataset.calc_signature(
            dset, adata, category="cell_type", value="B cells"
        )  # samples x genes
        dega.viz.Composition(dset, group_attrs=["condition"])
    """

    def __init__(
        self,
        adata: AnnData | None = None,
        dataset_col: str = "sample_id",
        obs_columns: list[str] | None = None,
        obs: pd.DataFrame | None = None,
        mdata: MuData | None = None,
        source: str | dict[str, Any] | None = None,
        name: str | None = None,
        meta: dict[str, Any] | None = None,
        mod: dict[str, AnnData] | None = None,
        relations: dict[str, Any] | None = None,
        provenance: dict[str, Any] | None = None,
        uns: dict[str, Any] | None = None,
    ) -> None:
        """Build a dataset-level collection.

        The dataset/sample observation axis is established one of three ways:
        from a pre-built ``mdata`` (``dataset_col`` recovered from its metadata),
        from an explicit ``obs`` table, or — most commonly — by **binning
        cell-level ``adata`` over ``dataset_col``** (one row per unique dataset,
        with an ``n_cells`` count and the first value of each ``obs_columns``).

        Args:
            adata: Cell-level ``AnnData`` to derive the dataset axis from
                (required when neither ``obs`` nor ``mdata`` is given).
            dataset_col: ``adata.obs`` column identifying the dataset/sample/
                patient unit; becomes the collection's observation index.
            obs_columns: Per-dataset metadata columns to carry over from
                ``adata.obs`` (first value per dataset).
            obs: Pre-built dataset observation table (alternative to ``adata``).
            mdata: Pre-built ``MuData`` to wrap (e.g. from ``read``).
            source: Source descriptor recorded in provenance and
                ``uns["sources"]["cells"]``.
            name: Optional collection name (stored in metadata).
            meta: Extra metadata merged into ``uns["celldega"]``.
            mod: Feature-space modalities to attach up front.
            relations: Square dataset-by-dataset matrices for ``mdata.obsp``.
            provenance: Free-form provenance metadata.
            uns: Extra Celldega metadata.

        Raises:
            ValueError: If ``adata`` is missing when ``obs``/``mdata`` are absent.
        """
        if mdata is not None:
            obs = obs.copy() if obs is not None else None
            dataset_col = str(
                mdata.uns.get("celldega", {}).get(
                    "dataset_col",
                    dataset_col,
                )
            )
        elif obs is None:
            if adata is None:
                raise ValueError("adata is required when obs is not provided")
            obs = _dataset_obs_from_adata(
                adata,
                dataset_col=dataset_col,
                obs_columns=obs_columns,
            )
        else:
            obs = obs.copy()
            if obs.index.name is None:
                obs.index.name = dataset_col

        self.dataset_col = dataset_col
        self.obs_columns = obs_columns or []
        self.source = source
        self.name = name
        self.meta = meta or {}

        collection_provenance = {"source": source} if source is not None else {}
        collection_provenance.update(provenance or {})
        collection_uns = {"dataset_col": dataset_col}
        if name is not None:
            collection_uns["name"] = name
        collection_uns.update(self.meta)
        collection_uns.update(uns or {})
        if source is not None:
            collection_uns.setdefault("sources", {})
            collection_uns["sources"].setdefault("cells", _source_payload(source, dataset_col))

        super().__init__(
            obs=obs,
            mod=mod or {},
            mdata=mdata,
            relations=relations or {},
            provenance=collection_provenance,
            uns=collection_uns,
            collection_type="dataset",
            obs_entity_type="dataset",
        )
