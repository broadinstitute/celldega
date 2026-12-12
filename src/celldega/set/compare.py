"""Compare sets: stack collections and measure the overlap between their sets.

``concat_sets`` stacks the ``SetCollection`` of several clusterings or domain
algorithms into one, and ``calc_overlap`` measures how much every set shares
with every other: together, the input to a Clustergram of consensus sets. Like
Scanpy's tools on an ``AnnData``, they compute on a
:class:`~celldega.set.SetCollection` rather than living on it.
"""

from __future__ import annotations

from anndata import AnnData
import numpy as np
import pandas as pd
from scipy import sparse

from celldega.set.aggregate import _to_dense
from celldega.set.collection import SetCollection


__all__ = [
    "calc_overlap",
    "concat_sets",
]


def concat_sets(
    collections: list[SetCollection],
    names: list[str] | None = None,
    weights: str = "membership",
) -> SetCollection:
    """Stack per-algorithm ``SetCollection`` objects into one comparison collection.

    Unions the element (cell) axis across all inputs, prefixes each set id with its
    collection's name (so ``spagcn::3`` and ``gaston::3`` stay distinct), and
    vstacks the membership matrices. The result is the input to the consensus
    workflow: :func:`calc_overlap` on it, then
    :meth:`~celldega.collection.CelldegaCollection.add_relation_modality` and a
    hierarchically clustered :class:`~celldega.clust.Matrix`.

    A Clustergram of that overlap links to a ``Landscape`` with ``grid=True``
    that tiles the source columns: a selected ``spagcn::3`` shows set 3 in the
    panel of the ``spagcn`` (or ``domain_spagcn``) column, so a group of sets
    shows each source's members in its own panel.

    Args:
        collections: Per-algorithm set collections sharing an element namespace.
        names: Optional prefixes, one per collection; each defaults to the
            collection's ``name``, else its ``set_col``, else its position
            (``set0``, ``set1``, ...).
        weights: Membership modality to stack.

    Returns:
        A combined ``SetCollection`` whose ``obs`` carries a ``set_source`` column.

    Raises:
        ValueError: If ``collections`` is empty, or two collections would share a
            prefix (their set ids would collide).

    Example::

        domains = dega.set.concat_sets(
            [dega.SetCollection(adata, set_col=col, name=col.removeprefix("domain_"))
             for col in ["domain_spagcn", "domain_graphst", "domain_gaston"]]
        )
        dega.set.calc_overlap(domains)              # -> domains.relations["overlap"]
        overlap = domains.add_relation_modality("overlap")
    """
    if not collections:
        raise ValueError("collections must be non-empty")
    labels = [
        str(label)
        for label in (
            names or [c.name or c.set_col or f"set{i}" for i, c in enumerate(collections)]
        )
    ]
    repeated = sorted({label for label in labels if labels.count(label) > 1})
    if repeated:
        raise ValueError(
            f"concat_sets: the collections need distinct names, but {repeated} is used "
            "more than once; pass names=[...] to name each one."
        )

    union: pd.Index = pd.Index([], name=collections[0].element_type)
    for coll in collections:
        union = union.union(pd.Index(coll.mod[weights].var_names.astype(str)))

    blocks, obs_frames = [], []
    for label, coll in zip(labels, collections, strict=True):
        mod = coll.mod[weights]
        cells = pd.Index(mod.var_names.astype(str))
        col_map = union.get_indexer(cells)  # every cell is in the union, so all >= 0
        coo = sparse.coo_matrix(mod.X)
        aligned = sparse.csr_matrix(
            (coo.data, (coo.row, col_map[coo.col])), shape=(mod.n_obs, len(union))
        )
        blocks.append(aligned)

        obs = coll.obs.copy()
        obs.index = [f"{label}::{idx}" for idx in obs.index.astype(str)]
        obs["set_source"] = label
        obs_frames.append(obs)

    combined_obs = pd.concat(obs_frames)
    var = pd.DataFrame(index=union)
    var[collections[0].element_type] = union.astype(str)
    membership = AnnData(X=sparse.vstack(blocks).tocsr(), obs=combined_obs.copy(), var=var)
    return SetCollection(
        obs=combined_obs,
        membership=membership,
        element_type=collections[0].element_type,
        name="concat",
    )


def calc_overlap(
    sets: SetCollection,
    other: SetCollection | None = None,
    weights: str = "membership",
    metric: str = "iou",
    key: str = "overlap",
    modality_name: str | None = None,
    var_entity_type: str = "set",
) -> np.ndarray:
    """Calculate set-to-set membership overlap (the cross-algorithm comparison engine).

    Computes overlap between the sets of ``sets`` and those of ``other`` over
    their shared element (cell) axis as ``A.X @ B.X.T``. One engine, two
    outputs:

    * ``other is None`` (self-overlap, e.g. of a :func:`concat_sets` collection)
      → a **square relation** stored in ``sets.relations[key]``; convert it to a
      clusterable modality with
      :meth:`~celldega.collection.CelldegaCollection.add_relation_modality` and
      hierarchically cluster it to find consensus sets.
    * ``other`` given → a **rectangular modality** ``sets x other_sets``
      added to ``sets.mod`` (e.g. domains vs. a manual annotation).

    Args:
        sets: The collection whose sets to compare; the result is added to it.
        other: Another ``SetCollection`` sharing the element axis; defaults to
            ``sets`` itself.
        weights: Membership modality to compare on.
        metric: ``"iou"`` (Jaccard) or ``"intersection"`` (raw shared count).
        key: Where the self-overlap is stored (``sets.relations[key]``).
        modality_name: The cross-collection modality's name; defaults to
            ``f"{other.name}_overlap"``.
        var_entity_type: Entity type for the rectangular modality's ``var``.

    Returns:
        The dense overlap matrix (also stored as a relation or modality).
    """
    if metric not in {"iou", "intersection"}:
        raise ValueError("metric must be 'iou' or 'intersection'")
    target = other if other is not None else sets
    if weights not in sets.mod or weights not in target.mod:
        raise KeyError(f"membership modality '{weights}' not found on both collections")

    a_mod, b_mod = sets.mod[weights], target.mod[weights]
    a_cells = pd.Index(a_mod.var_names.astype(str))
    b_cells = pd.Index(b_mod.var_names.astype(str))
    common = a_cells.intersection(b_cells)
    if len(common) == 0:
        raise ValueError("no shared elements between the two collections")

    a = a_mod.X[:, a_cells.get_indexer(common)]
    b = b_mod.X[:, b_cells.get_indexer(common)]
    intersection = _to_dense(a @ b.T)

    if metric == "iou":
        a_sizes = np.asarray(a.sum(axis=1)).ravel()
        b_sizes = np.asarray(b.sum(axis=1)).ravel()
        denom = a_sizes[:, None] + b_sizes[None, :] - intersection
        with np.errstate(divide="ignore", invalid="ignore"):
            overlap = np.where(denom > 0, intersection / denom, 0.0)
    else:
        overlap = intersection

    if other is None:
        sets.relations[key] = overlap
    else:
        var = target.obs.copy()
        var["related_set_id"] = var.index.astype(str)
        adata_overlap = AnnData(
            X=overlap,
            obs=sets.obs.copy(),
            var=var,
            uns={"feature_type": "set_overlap", "metric": metric},
        )
        sets.add_mod(
            modality_name or f"{target.name or 'other'}_overlap",
            adata_overlap,
            var_entity_type=var_entity_type,
        )
    return overlap
