"""Compare sets: stack collections, measure the overlap between their sets, match them.

``concat_sets`` stacks the ``SetCollection`` of several clusterings or domain
algorithms into one, and ``calc_overlap`` measures how much every set shares
with every other: together, the input to a Clustergram of consensus sets.
``match_colors`` colors the sets so that sets that match look alike, in a
Landscape grid and a Clustergram. Like Scanpy's tools on an ``AnnData``, they
compute on a :class:`~celldega.set.SetCollection` rather than living on it.
"""

from __future__ import annotations

from collections.abc import Iterator, Sequence
import colorsys
import re

from anndata import AnnData
import numpy as np
import pandas as pd
from scipy import sparse
from scipy.optimize import linear_sum_assignment

from celldega.set.aggregate import _to_dense
from celldega.set.collection import SetCollection, _category_colors


__all__ = [
    "calc_overlap",
    "concat_sets",
    "match_colors",
]

# Scanpy's default_20, which colors Leiden clusters, then the colors of its
# default_28 that are neither gray nor nearly white: they show on the
# Landscape's black and the Clustergram's white.
_MATCH_PALETTE = (
    "#1f77b4",
    "#ff7f0e",
    "#279e68",
    "#d62728",
    "#aa40fc",
    "#8c564b",
    "#e377c2",
    "#b5bd61",
    "#17becf",
    "#aec7e8",
    "#ffbb78",
    "#98df8a",
    "#ff9896",
    "#c5b0d5",
    "#c49c94",
    "#f7b6d2",
    "#dbdb8d",
    "#9edae5",
    "#ad494a",
    "#8c6d31",
    "#023fa5",
    "#7d87b9",
    "#bb7784",
    "#8e063b",
    "#4a6fe3",
    "#8595e1",
    "#e07b91",
    "#d33f6a",
    "#11c638",
    "#8dd593",
    "#f0b98d",
    "#ef9708",
    "#0fcfc0",
    "#9cded6",
    "#f79cd4",
    "#1ce6ff",
    "#336600",
)
# Categories of a written column that no set has (e.g. the cells where methods
# disagree): light gray, as Celldega shows cells with no category.
_NO_SET_COLOR = "#d3d3d3"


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
    # Each source's obs column (match_colors writes its colors back there).
    set_cols = {
        label: str(coll.set_col)
        for label, coll in zip(labels, collections, strict=True)
        if coll.set_col is not None
    }
    return SetCollection(
        obs=combined_obs,
        membership=membership,
        element_type=collections[0].element_type,
        name="concat",
        uns={"set_cols": set_cols} if set_cols else None,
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

    overlap = _overlap(sets.mod[weights], target.mod[weights], metric)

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


def _overlap(a_mod: AnnData, b_mod: AnnData, metric: str = "iou") -> np.ndarray:
    """Overlap of every set (row) of ``a_mod`` with every set of ``b_mod``.

    Counted over the elements (cells) the two share: the intersection, or the
    intersection over union (``"iou"``).
    """
    a_cells = pd.Index(a_mod.var_names.astype(str))
    b_cells = pd.Index(b_mod.var_names.astype(str))
    common = a_cells.intersection(b_cells)
    if len(common) == 0:
        raise ValueError("no shared elements between the two collections")

    a = a_mod.X[:, a_cells.get_indexer(common)]
    b = b_mod.X[:, b_cells.get_indexer(common)]
    intersection = _to_dense(a @ b.T)
    if metric != "iou":
        return intersection

    a_sizes = np.asarray(a.sum(axis=1)).ravel()
    b_sizes = np.asarray(b.sum(axis=1)).ravel()
    denom = a_sizes[:, None] + b_sizes[None, :] - intersection
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(denom > 0, intersection / denom, 0.0)


def _label(collection: SetCollection) -> str:
    """A collection's name in ``<source>::<set>`` names."""
    return str(collection.name or collection.set_col or "sets")


def _set_id(name: str) -> str:
    """``'graphst::3'`` -> ``'3'``; a name without a source is its own id."""
    return name.split("::", 1)[1] if "::" in name else name


def _natural_key(name: str) -> tuple:
    """Sort ``'2'`` before ``'10'`` and ``'nbhd_2'`` before ``'nbhd_10'``."""
    return tuple(
        (0, int(part), "") if part.isdigit() else (1, 0, part)
        for part in re.split(r"(\d+)", str(name))
        if part
    )


def _spare_colors(palette: Sequence[str], used: set[str]) -> Iterator[str]:
    """Colors not in ``used``: the palette's, then hues spread around the wheel."""
    for color in palette:
        if color.lower() not in used:
            used.add(color.lower())
            yield color
    hue = 0.0
    while True:
        hue = (hue + 0.618033988749895) % 1.0  # the golden angle keeps hues apart
        red, green, blue = colorsys.hls_to_rgb(hue, 0.55, 0.65)
        color = f"#{round(red * 255):02x}{round(green * 255):02x}{round(blue * 255):02x}"
        if color not in used:
            used.add(color)
            yield color


def _write_category_colors(adata: AnnData, column: str, colors: dict[str, str]) -> None:
    """Store ``colors`` (category -> color) as ``adata.uns[f"{column}_colors"]``.

    Scanpy's convention, which the Landscape and the Clustergram read: one color
    per category, in category order. A category with no color keeps the one it
    had, else light gray. A column that is not categorical becomes one.
    """
    if not isinstance(adata.obs[column].dtype, pd.CategoricalDtype):
        adata.obs[column] = adata.obs[column].astype("category")
    before = _category_colors(adata, column)
    adata.uns[f"{column}_colors"] = [
        colors.get(str(category)) or before.get(str(category)) or _NO_SET_COLOR
        for category in adata.obs[column].cat.categories
    ]


def match_colors(
    sets: SetCollection,
    reference: SetCollection | str | None = None,
    *,
    adata: AnnData | None = None,
    min_overlap: float = 0.1,
    palette: Sequence[str] | None = None,
    key_added: str = "match",
    weights: str = "membership",
) -> dict[str, str]:
    """Color sets so that the sets that match across sources share a color.

    The sources are the collections stacked by :func:`concat_sets` (one per
    clustering or domain algorithm). The ``reference`` sets keep their colors
    and lend them: each source's sets are paired one to one with the reference
    sets by the intersection over union (IoU) of their cells, pairing the most
    overlap overall (the Hungarian algorithm), and a set takes the color of the
    reference set it is paired with. One color per reference set in each
    source keeps a source's own sets apart.

    A set with no partner, or less than ``min_overlap`` IoU with it, gets a
    color no reference set has. Sets with no partner that match each other
    (from different sources, by the same IoU) share one: a group the reference
    lacks still looks alike across sources.

    With ``adata``, the colors are written where the Landscape, the Clustergram
    and Scanpy read them: ``adata.uns[f"{column}_colors"]`` for each source's
    column (and the reference's), so a Landscape grid of the columns shows
    matching sets alike in every panel.

    Args:
        sets: Sets of one or more sources, usually from :func:`concat_sets`;
            the results are added to it.
        reference: The sets whose colors the others take: a ``SetCollection``
            (such as consensus sets, apart from ``sets``), or the name of one
            of the sources in ``sets``. Defaults to the first source. Its sets
            keep their colors (``obs["color"]``, from
            ``adata.uns[f"{set_col}_colors"]`` when it was built) or, without
            colors, take the palette's in the order of their ids.
        adata: The cell-level ``AnnData`` whose ``obs`` columns the sets came
            from, to write the colors back to.
        min_overlap: The least IoU for a set to take its partner's color.
        palette: Colors for reference sets that have none, then for sets with
            no partner. Defaults to Scanpy's ``default_20`` and more.
        key_added: The ``sets.obs`` column for the reference set each set is
            paired with (missing for sets with none): for example a Clustergram
            category bar.
        weights: Membership modality to compare on.

    Returns:
        The reference sets' colors, by set id: the colors of the ``key_added``
        values, for example a Clustergram's ``global_colors``. Each set's color
        is stored in ``sets.obs["color"]``.

    Raises:
        ValueError: If ``reference`` names no source of ``sets``.

    Example::

        domains = dega.set.concat_sets(
            [dega.SetCollection(adata, set_col=col) for col in ["spagcn", "graphst", "gaston"]]
        )
        consensus = dega.SetCollection(adata, set_col="consensus")
        dega.set.match_colors(domains, consensus, adata=adata, key_added="consensus")
        dega.viz.Landscape(..., adata=adata, cell_attr=["spagcn", "graphst", "gaston"], grid=True)
    """
    obs = sets.obs
    membership = sets.mod[weights]
    names = [str(name) for name in obs.index]
    sources = (
        obs["set_source"].astype(str).to_numpy()
        if "set_source" in obs
        else np.full(len(names), _label(sets))
    )
    order = list(dict.fromkeys(sources))

    # The reference: its sets' ids, membership and colors.
    if isinstance(reference, SetCollection):
        ref_label = _label(reference)
        ref_mod = reference.mod[weights]
        ref_ids = [str(name) for name in reference.obs.index]
        given = reference.obs.get("color")
    else:
        ref_label = order[0] if reference is None else str(reference)
        if ref_label not in order:
            raise ValueError(
                f"match_colors: reference {ref_label!r} is no source of the sets; "
                f"their sources are {order}."
            )
        rows = np.flatnonzero(sources == ref_label)
        ref_mod = membership[rows]
        ref_ids = [_set_id(names[row]) for row in rows]
        given = obs["color"].iloc[rows] if "color" in obs else None
    given = [] if given is None else [color for color in given if isinstance(color, str)]
    palette = list(palette) if palette is not None else list(_MATCH_PALETTE)
    if len(given) == len(ref_ids) and len(given) > 0:
        ref_colors = dict(zip(ref_ids, given, strict=True))
        used = {color.lower() for color in given}
        spare = _spare_colors(palette, used)
    else:
        spare = _spare_colors(palette, set())
        ref_colors = {ref_id: next(spare) for ref_id in sorted(ref_ids, key=_natural_key)}

    color = pd.Series(pd.NA, index=obs.index, dtype=object)
    match = pd.Series(pd.NA, index=obs.index, dtype=object)
    unpaired: list[int] = []
    for source in order:
        rows = np.flatnonzero(sources == source)
        if source == ref_label and not isinstance(reference, SetCollection):
            ids = [_set_id(names[row]) for row in rows]
            color.iloc[rows] = [ref_colors[set_id] for set_id in ids]
            match.iloc[rows] = ids
            continue
        iou = _overlap(membership[rows], ref_mod)
        paired = set()
        for i, j in zip(*linear_sum_assignment(iou, maximize=True), strict=True):
            if iou[i, j] >= min_overlap:
                color.iloc[rows[i]] = ref_colors[ref_ids[j]]
                match.iloc[rows[i]] = ref_ids[j]
                paired.add(i)
        unpaired.extend(int(row) for i, row in enumerate(rows) if i not in paired)

    # Unpaired sets that match each other share a color, at most one per source:
    # the largest starts a group, and a set joins the group it overlaps most.
    if unpaired:
        left = membership[unpaired]
        iou = _overlap(left, left)
        sizes = np.asarray(left.X.sum(axis=1)).ravel()
        groups: list[tuple[int, set[str], str]] = []
        for k in np.argsort(-sizes, kind="stable"):
            source = sources[unpaired[k]]
            best, best_iou = None, min_overlap
            for group in groups:
                if source not in group[1] and iou[k, group[0]] >= best_iou:
                    best, best_iou = group, iou[k, group[0]]
            if best is None:
                best = (int(k), set(), next(spare))
                groups.append(best)
            best[1].add(source)
            color.iloc[unpaired[k]] = best[2]

    obs["color"] = color.to_numpy()
    obs[key_added] = match.to_numpy()
    sets.uns["match_colors"] = {
        "reference": ref_label,
        "key_added": key_added,
        "min_overlap": float(min_overlap),
    }

    if adata is not None:
        set_cols = dict(sets.uns.get("set_cols", {}))
        if "set_source" not in obs and sets.set_col is not None:
            set_cols[_label(sets)] = str(sets.set_col)
        for source in order:
            column = set_cols.get(source)
            if column in adata.obs:
                rows = np.flatnonzero(sources == source)
                _write_category_colors(
                    adata,
                    column,
                    {_set_id(names[row]): color.iloc[row] for row in rows},
                )
        if isinstance(reference, SetCollection) and reference.set_col in adata.obs:
            _write_category_colors(adata, str(reference.set_col), ref_colors)

    return ref_colors
