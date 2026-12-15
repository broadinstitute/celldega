# Set Module API Reference

## Motivation

Spatial biology works with entities above the single cell, and the most common
are sets of cells: Leiden clusters, spatial domains from algorithms such as
SpaGCN or GraphST, or cell types assigned by hand. Many questions are about the
sets rather than their cells. What does each set express, at the RNA or protein
level? What cell types is it made of? How do one clustering's sets correspond
to another's? Each answer is a feature space over the sets, and the spaces are
most useful side by side.

A set is defined by its members, so `SetCollection` keeps membership, exactly
which cells belong to each set, as its defining modality, and the other feature
spaces are derived from it. Like Celldega's other collections, it is a thin
wrapper around MuData; see [Collections](../collection/api.md) for the shared
model.

As with AnnData and Scanpy, the data and the logic are separate. A
`SetCollection` holds the data, and the functions of `celldega.set` compute on
it and add their results to it, the way `sc.tl.leiden(adata)` adds a column to
an AnnData:

| Function | Adds |
| --- | --- |
| `calc_signature(sets, adata, modality_name=...)` | a sets × genes (or proteins) signature modality |
| `calc_population(sets, adata, category=...)` | a sets × populations composition modality |
| `calc_overlap(sets)` / `calc_overlap(sets, other)` | set-to-set overlap: a relation, or a sets × other sets modality |
| `concat_sets([sets_a, sets_b, ...])` | returns one collection with every set, named `<source>::<set>` |
| `match_colors(sets, reference, adata=adata)` | a color for each set, the same for sets that match, also written to `adata.uns` for the Yearbook and the Landscape |
| `calc_dispute(sets, reference, adata=adata)` | returns, for each cell, the number of sources that dispute its reference set, such as its consensus neighborhood, also written to `adata.obs` for the Yearbook and the Landscape |

## Demo notebooks

- [Compare two clusterings](../../examples/brief_notebooks/SetCollection_Compare_Clusterings.ipynb): the
  overlap between two clusterings' sets shows which clusters match, merge or
  split, and `concat_sets` finds the groups they agree on.
- [Set signatures as a dot plot](../../examples/brief_notebooks/SetCollection_Signatures.ipynb): each cell
  type's expression and fraction expressing, with marker ranks, in one
  Clustergram.

## Overview

The `set` module provides `SetCollection`, the set-level Celldega collection.
A `SetCollection` represents collections that are *literally defined as sets* of
some base element (most commonly cells) with no intrinsic geometry of their
own — clustering results, spatial-domain algorithm outputs (SpaGCN, GraphST,
GASTON, Points2Regions), or manual annotations projected back to cells.

Each observation is one *set*. The defining modality `membership` is a sparse
`sets × cells` incidence matrix, so a set never loses track of exactly which
cells belong to it. Where `DatasetCollection` and `NeighborhoodCollection` make
a *derived* feature (an expression signature, a geometry) first-class,
`SetCollection` makes *membership itself* first-class, and signatures, population
composition, and set-to-set overlap are all derived from it.

```python
import celldega as dega

# Build one SetCollection per clustering "opinion" (the cells define the sets)
clust = dega.SetCollection(adata, set_col="leiden", name="leiden")

# Per-set expression signature (pseudobulk), with fraction expressing stored on
# the same set × gene modality for a Clustergram size channel. modality_name is
# always required; feature_type is only required for MuData.
dega.set.calc_signature(
    clust,
    adata,
    modality_name="expression",
    layer="counts",
    aggregate="sum",
    normalization="log1p_cpm",
    fraction_expressing_layer="fraction_expressing",
    rank_genes_groups=True,
    rank_genes_groups_layer="X",  # rank log-normalized X, not the counts layer
)
dega.set.calc_signature(clust, mdata, modality_name="protein", feature_type="protein")  # protein modality of a MuData

# The compact signature layout is one modality with two quantitative channels:
expression = clust.mod["expression"]
expression.X                              # log1p-CPM expression, sets × genes
expression.layers["fraction_expressing"] # fraction in [0, 1], same axes

# Marker rankings live in expression.uns["rank_genes_groups"] and persist in
# the collection's .h5mu file. Matrix consumes them but does not calculate or own
# a separate copy.
mat = dega.clust.Matrix(
    mdata=clust,
    color_by="expression",
    size_by_layer="fraction_expressing",
)
mat.cluster(view="rank_genes_groups")

# Per-set cell-type composition (sets x populations)
dega.set.calc_population(clust, adata, category="cell_type")

# Cross-algorithm comparison: membership IoU between two SetCollections that
# share the same cells (different obs). Rectangular modality on `clust`.
clust_b = dega.SetCollection(adata, set_col="spagcn", name="spagcn")
dega.set.calc_overlap(clust, clust_b)

# Consensus across algorithms: concatenate, self-overlap (square relation),
# make it a clusterable modality, then cut the dendrogram via the Matrix.
combined = dega.set.concat_sets([clust, clust_b])  # set ids "leiden::0", "spagcn::3", ...
dega.set.calc_overlap(combined)                    # -> combined.relations["overlap"]
combined.add_relation_modality("overlap")          # -> combined.mod["overlap_relation"]

clust.write("clusters.h5mu")
loaded = dega.SetCollection.read("clusters.h5mu")
```

Hierarchical clustering of any modality is done with the `Matrix` /
`Clustergram` classes, and the resulting dendrogram can be cut into flat labels
with `Matrix.cut_tree` / `Clustergram.to_cluster` (e.g. to define consensus
domains or meta-clusters), which you then attach back to the collection's `obs`.

## Consensus sets across Yearbook portraits

The `<source>::<set>` ids of `concat_sets` let a Clustergram of the overlap
drive a multiverse `Yearbook`, with a portrait per source column
(`multiverse=columns`):
selecting a dendrogram group shows each source's member sets in that source's
own portrait. A source matches the portrait of the column with its name, or
ending in `_<source>` (`spagcn` matches `domain_spagcn`):

```python
columns = ["domain_spagcn", "domain_graphst", "domain_gaston"]
domains = dega.set.concat_sets(
    [dega.SetCollection(adata, set_col=col, name=col.removeprefix("domain_")) for col in columns]
)
dega.set.calc_overlap(domains)
overlap = domains.add_relation_modality("overlap")

mat = dega.clust.Matrix(overlap, row_entity="cell_cluster", col_entity="cell_cluster")
mat.cluster()
cgm = dega.viz.Clustergram(matrix=mat)
yearbook = dega.viz.Yearbook(base_url=degafiles_url, adata=adata, multiverse=columns)
dega.viz.spatial_clustergram(yearbook, cgm)
```

### Matching colors

Each algorithm numbers its sets in its own way, so their default colors don't
correspond: SpaGCN's `3` and GraphST's `3` are unrelated. `match_colors` colors
the sets so that sets that match look alike in every portrait and in the
Clustergram. It pairs each source's sets one to one with the sets of a
reference, such as consensus sets, by the intersection over union (IoU) of
their cells, and each set takes the color of its partner. A set with no
partner gets a color of its own, shared with the sets of other sources that
match it. With `adata`, the colors are written to `adata.uns[f"{column}_colors"]`,
where the Yearbook, the Landscape and Scanpy read them, so build the Yearbook
after:

```python
consensus = dega.SetCollection(adata, set_col="consensus")
colors = dega.set.match_colors(domains, consensus, adata=adata, key_added="consensus")

# domains.obs["consensus"]: the consensus set each set is paired with, as a
# category bar in the colors of the consensus sets.
meta = domains.obs[["set_source", "consensus"]]
mat = dega.clust.Matrix(
    domains.add_relation_modality("overlap").to_df(),
    meta_row=meta,
    meta_col=meta,
    row_attr=["set_source", "consensus"],
    col_attr=["set_source", "consensus"],
    row_entity="cell_cluster",
    col_entity="cell_cluster",
    global_colors=colors,
)
```

Named after the consensus column, the `consensus` bar also links the consensus
portrait. With `"consensus"` among the Yearbook's `color` columns, selecting a
dendrogram group shows each method's member sets in that method's portrait, and
the consensus sets they are paired with in the consensus portrait: one for a
group within a consensus set, several for a higher group. The bar matches the
portrait by its name, as a source does.

Without a reference, the first source is the reference; a source's name, such
as `reference="leiden"`, picks another. The same works for clusterings at
several resolutions: with sources such as `leiden_0.5`, `leiden_1` and
`leiden_2`, `reference="leiden_1"` colors every resolution's clusters after
the clusters they best match at resolution 1. Leave the consensus sets out of
`concat_sets` when they are made from the other sets, so the overlap's
dendrogram shows how the algorithms agree on their own.

### Dispute

Consensus sets agree with some sources more than others, and in some places
more than others. `calc_dispute` finds where: each source votes, for a cell,
for the reference set it pairs the cell's set with (as `match_colors` pairs
them), and a vote for another reference set, or for none, disputes the cell's
reference set. A cell's dispute is the number of sources that dispute it, 0
where every source agrees. With `adata`, `adata.obs["dispute"]` gets it as
categories (`"0"`, `"1"`, ...), colored from no dispute to the most dispute
found, so a portrait of it beside the consensus shows where the consensus is
contested:

```python
dispute = dega.set.calc_dispute(domains, consensus, adata=adata)  # sources disputing, per cell
yearbook = dega.viz.Yearbook(
    base_url=degafiles_url, adata=adata, multiverse=[*columns, "consensus", "dispute"]
)
```

Cells outside every consensus set have no dispute, and a source that leaves a
cell out does not vote on it. Consensus sets that at least half of the sources
agree on are disputed by half of them at most, such as 4 of 8, which takes the
last color. A source as the reference
works too, such as `reference="leiden_1"` among clusterings at several
resolutions, and the reference's own column does not vote if it is stacked
with the sources.

## Signature expression sources and persistence

`layer` selects the untransformed source used to aggregate a per-set signature.
`rank_genes_groups_layer` independently selects the cell-level expression source
used by Scanpy marker ranking. This allows pseudobulk expression and fraction
expressing to come from `layers["counts"]`, while differential expression uses
log-normalized `X`:

```python
dega.set.calc_signature(
    clust,
    adata,
    modality_name="expression",
    layer="counts",
    aggregate="sum",
    normalization="log1p_cpm",
    fraction_expressing_layer="fraction_expressing",
    rank_genes_groups=True,
    rank_genes_groups_layer="X",
    rank_genes_groups_kwargs={"method": "t-test"},
)
```

Unless `n_genes` is supplied through `rank_genes_groups_kwargs`, Scanpy ranks
all genes. Celldega stores the tidy ranking in
`clust.mod["expression"].uns["rank_genes_groups"]`; both it and the
`fraction_expressing` layer survive `clust.write("clusters.h5mu")` and
`SetCollection.read(...)`. `Matrix` consumes those persisted ranks when building
`view="rank_genes_groups"`; it does not maintain a separate marker-ranking API.

::: celldega.set
