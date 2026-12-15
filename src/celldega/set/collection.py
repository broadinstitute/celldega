"""Set-level Celldega collection objects.

A :class:`SetCollection` is the Celldega entity for collections that are
*literally defined as sets* of some base element (most commonly cells) with no
intrinsic geometry of their own — clustering results, spatial-domain algorithm
outputs (SpaGCN, GraphST, GASTON, Points2Regions), manual annotations projected
back to cells, and so on. Each observation is one *set*; the defining modality
``membership`` is a sparse ``sets x elements`` incidence matrix, so a set never
loses track of exactly which elements belong to it.

This is deliberately the most generic aggregate collection: the element axis is
usually cells, but the same structure describes sets over genes (a gene-set
library / ``GeneCollection``, a future use case). Where ``DatasetCollection``
and ``NeighborhoodCollection`` make a *derived* feature (an expression signature,
a geometry) first-class, ``SetCollection`` makes *membership itself* the
first-class modality, from which signatures and overlaps are derived.

The collection only stores data, as an ``AnnData`` does. Computation lives in
functions that take it, as Scanpy's tools take an ``AnnData``:
``celldega.set.aggregate`` (``calc_signature``, ``calc_population``) and
``celldega.set.compare`` (``concat_sets``, ``calc_overlap``).
"""

from __future__ import annotations

from typing import Any

from anndata import AnnData
import numpy as np
import pandas as pd
from scipy import sparse

from celldega.collection import CelldegaCollection


__all__ = [
    "SetCollection",
]


_COORD_CANDIDATES = (
    ("center_x", "center_y"),
    ("centroid_x", "centroid_y"),
    ("x", "y"),
)


def _cell_coords(adata: AnnData) -> pd.DataFrame | None:
    """Best-effort spatial coordinates per cell, tagged onto ``membership.var``.

    Carrying x/y on the element axis is what will let a ``SetCollection``
    graduate to neighborhood geometry (planned, DEGA-487) without a round-trip to
    the original ``adata``. Looks in ``obsm['spatial']`` first, then common centroid columns.
    """
    index = pd.Index(adata.obs_names.astype(str), name="cell")
    if "spatial" in adata.obsm and np.asarray(adata.obsm["spatial"]).shape[1] >= 2:
        xy = np.asarray(adata.obsm["spatial"])[:, :2]
        return pd.DataFrame({"center_x": xy[:, 0], "center_y": xy[:, 1]}, index=index)
    for x_col, y_col in _COORD_CANDIDATES:
        if x_col in adata.obs.columns and y_col in adata.obs.columns:
            return pd.DataFrame(
                {"center_x": adata.obs[x_col].to_numpy(), "center_y": adata.obs[y_col].to_numpy()},
                index=index,
            )
    return None


def _membership_from_labels(labels: pd.Series, set_col: str) -> tuple[pd.Index, sparse.csr_matrix]:
    """Build a sparse ``sets x cells`` one-hot incidence matrix from a label column.

    Unlabelled cells (``NaN``) are dropped from every set (code ``-1``). Set ids
    follow first-appearance order of the labels.
    """
    notna = labels.notna()
    str_labels = labels.astype(str)
    set_ids = pd.Index(pd.unique(str_labels[notna]), name=set_col)
    categorical = pd.Categorical(str_labels.where(notna, other=None), categories=set_ids)
    codes = categorical.codes
    n_cells = len(labels)
    keep = codes >= 0
    membership = sparse.csr_matrix(
        (np.ones(int(keep.sum()), dtype=float), (codes[keep], np.arange(n_cells)[keep])),
        shape=(len(set_ids), n_cells),
    )
    return set_ids, membership


def _category_colors(adata: AnnData, category: str) -> dict[str, str]:
    """Map each ``category`` value to its color from ``adata.uns[f"{category}_colors"]``.

    Colors align to the categorical's ``categories`` order (scanpy convention), so
    this stays correct even for >9 clusters where a lexicographic string sort would
    not. Falls back to first-appearance order for non-categorical columns; returns
    ``{}`` when no colors are stored.
    """
    colors = adata.uns.get(f"{category}_colors")
    if colors is None or category not in adata.obs:
        return {}
    series = adata.obs[category]
    cats = (
        list(series.cat.categories.astype(str))
        if hasattr(series, "cat")
        else list(pd.unique(series.astype(str)))
    )
    return {str(cat): colors[i] for i, cat in enumerate(cats) if i < len(colors)}


class SetCollection(CelldegaCollection):
    """Set-level Celldega collection backed by a ``sets x elements`` membership matrix.

    The canonical observation axis is one row per *set*; the defining modality
    ``membership`` is a sparse ``AnnData`` with sets as observations and elements
    (cells) as variables, carrying per-cell spatial coordinates in ``var`` when
    available. Feature spaces (expression signatures) and relations (set-to-set
    overlap) are derived from this membership by the functions of
    ``celldega.set``, which take the collection and add their result to it.

    Example::

        clust = dega.SetCollection(adata, set_col="leiden")
        dega.set.calc_signature(clust, adata, modality_name="expression")  # sets x genes
        dega.set.calc_population(clust, adata, category="cell_type")        # sets x cell types
        dega.set.calc_overlap(clust)                                        # set-to-set overlap

        mat = dega.clust.Matrix(clust.mod["expression"])
        mat.cluster()
        dega.viz.Clustergram(matrix=mat)
    """

    def __init__(
        self,
        adata: AnnData | None = None,
        set_col: str | None = None,
        obs: pd.DataFrame | None = None,
        mdata: Any | None = None,
        membership: AnnData | None = None,
        name: str | None = None,
        source: str | dict[str, Any] | None = None,
        element_type: str = "cell",
        meta: dict[str, Any] | None = None,
        mod: dict[str, AnnData] | None = None,
        relations: dict[str, Any] | None = None,
        provenance: dict[str, Any] | None = None,
        uns: dict[str, Any] | None = None,
    ) -> None:
        """Build a set-level collection.

        The set observation axis is established one of three ways: from a
        pre-built ``mdata`` (e.g. via :meth:`read`), from a ready-made
        ``membership`` modality, or — most commonly — by **binning cell-level
        ``adata`` over the categorical ``set_col``** (one row per unique label),
        which also constructs the sparse ``membership`` modality and tags cell
        coordinates onto its ``var``.

        Args:
            adata: Cell-level ``AnnData`` whose ``set_col`` labels define the sets
                (required when neither ``obs``/``membership`` nor ``mdata`` given).
            set_col: ``adata.obs`` column whose categories become the sets (e.g.
                ``"leiden"``, ``"spagcn"``); recorded as the source algorithm.
            obs: Pre-built set observation table (alternative to ``adata``).
            mdata: Pre-built ``MuData`` to wrap (e.g. from ``read``).
            membership: Pre-built ``sets x elements`` membership modality.
            name: Optional collection / algorithm name (e.g. ``"spagcn"``).
            source: Source descriptor recorded in provenance.
            element_type: Entity type of the membership ``var`` axis; ``"cell"``
                today, ``"gene"`` for a future gene-set library.
            meta: Extra metadata merged into ``uns["celldega"]``.
            mod: Feature-space modalities to attach up front.
            relations: Square set-by-set matrices for ``mdata.obsp``.
            provenance: Free-form provenance metadata.
            uns: Extra Celldega metadata.

        Raises:
            ValueError: If no construction input (``adata`` + ``set_col``,
                ``obs``/``membership``, or ``mdata``) is provided.
        """
        built_membership = membership
        if mdata is None and obs is None and membership is None:
            if adata is None or set_col is None:
                raise ValueError("adata and set_col are required when obs/membership/mdata absent")
            set_ids, matrix = _membership_from_labels(adata.obs[set_col], set_col)

            obs = pd.DataFrame(index=set_ids)
            obs[set_col] = obs.index.astype(str)
            obs["n_cells"] = np.asarray(matrix.sum(axis=1)).ravel().astype(int)
            if name is not None:
                obs["set_source"] = name
            # Carry the preferred per-set color (e.g. adata.uns["leiden_colors"]) so it
            # persists with the collection and downstream views (Clustergram via the
            # signature modality's metadata, Landscape) can share one consistent palette.
            colors = _category_colors(adata, set_col)
            if colors:
                obs["color"] = [colors.get(str(s), "#808080") for s in obs.index]

            cell_var = pd.DataFrame(index=pd.Index(adata.obs_names.astype(str), name=element_type))
            cell_var[element_type] = cell_var.index.astype(str)
            coords = _cell_coords(adata)
            if coords is not None:
                cell_var = cell_var.join(coords)
            built_membership = AnnData(X=matrix, obs=obs.copy(), var=cell_var)

        self.set_col = set_col
        self.name = name
        self.source = source
        self.element_type = element_type
        self.meta = meta or {}

        collection_provenance = {"source": source} if source is not None else {}
        collection_provenance.update(provenance or {})
        collection_uns: dict[str, Any] = {"element_type": element_type}
        if set_col is not None:
            collection_uns["set_col"] = set_col
        if name is not None:
            collection_uns["name"] = name
        collection_uns.update(self.meta)
        collection_uns.update(uns or {})

        super().__init__(
            obs=obs,
            mod=mod or {},
            mdata=mdata,
            relations=relations or {},
            provenance=collection_provenance,
            uns=collection_uns,
            collection_type="set",
            obs_entity_type="set",
        )

        # A collection read from .h5mu already carries these values in its
        # Celldega metadata. Rehydrate the convenience attributes so the loaded
        # wrapper behaves like the object that was originally written.
        if mdata is not None:
            self.set_col = self.uns.get("set_col", self.set_col)
            self.name = self.uns.get("name", self.name)
            self.element_type = self.uns.get("element_type", self.element_type)
            self.source = self.provenance.get("source", self.source)

        if built_membership is not None and "membership" not in self.mod:
            self.add_mod("membership", built_membership, var_entity_type=element_type)
