# Linked visualizations

Celldega's visualizations are made to be used together. Each answers one
question about the same data: a [Landscape](../landscape/index.md) shows where
the cells are, a [Clustergram](../clustergram.md) which genes distinguish them,
and [Enrich](../enrich.md) what those genes mean. Linked, a click in one changes
what the others show, so you can follow a question from one view to the next.

This page explains how links work, whichever visualizations you connect. The
example pages show them in use, with a live linked view to try:

- **[Landscape–Clustergram–Enrich](../landscape-clustergram-enrich.md)**: tissue
  or a UMAP, expression patterns, and gene-set enrichment.
- **[CellCloud–Clustergram](../cell-cloud-clustergram.md)**: cells in 3D and
  expression patterns.

## How a link works

Every visualization keeps what it shows, and what you last did in it, in named
values. A Clustergram writes each click to `click_info`. A Landscape acts on
whatever arrives in `update_trigger`: a gene colors the cells, a cluster selects
its cells.

A link copies one visualization's value to another's whenever it changes. That
is all it does: the receiving visualization responds to the new value as it
would to its own control.

```text
Clustergram   click_info         ──►   update_trigger      Landscape
Clustergram   highlighted_cols   ◄──   selected_clusters   Landscape
Clustergram   enrichment_genes   ◄─►   gene_list           Enrich
Clustergram   focused_gene       ◄─►   focused_gene        Enrich
Clustergram   highlighted_genes  ◄──   term_genes          Enrich
Landscape     focused_gene       ◄─►   focused_gene        Enrich
```

*The links `spatial_clustergram(landscape, cgm, enrich=True)` makes: each row
is one link between a value of the visualization on the left and a value of the
one on the right, copied in the arrow's direction.*

Links run in the browser, between the visualizations themselves. They need no
Python, so they keep working in a published
[notebook report](../index.md#two-ways-to-use-a-visualization) and on a web
page.

### What each visualization sends and receives

| Visualization | Sends | Responds to |
| --- | --- | --- |
| [Clustergram](../clustergram.md) | `click_info`: the gene, column, mark or dendrogram branch clicked. `enrichment_genes`: the selected gene group, with `enrichment_source_label` saying where it came from. | `focused_gene`: zooms to that gene. `highlighted_genes` and `highlighted_cols`: turn those labels blue. |
| [Landscape](../landscape/index.md), [CellCloud](../cell-cloud.md), [NeighborhoodCloud](../neighborhood-cloud.md), and a [Yearbook](../yearbook.md) of datasets | `selected_clusters`: the clusters highlighted in a Landscape. | `update_trigger`: a Clustergram click. `focused_gene`: colors cells by that gene. |
| [Yearbook](../yearbook.md) of cells | | `front_end_query`: the cluster or gene to show cells for. |
| [Enrich](../enrich.md) | `term_genes`: the genes of the term clicked. `focused_gene`: the gene clicked. | `gene_list`: the genes to look up, with `source_label`. |
| [Clerk](../clerk/index.md) | A request for each linked visualization, when you click a gene, cluster or cited view in its answer. | The linked visualizations' views, read when you ask a question. |

A link has a direction. Clustergram clicks change the Landscape, and the
clusters you select in the Landscape turn their columns' labels blue in a
Clustergram of those clusters, but zooming or selecting cells in the Landscape
leaves the Clustergram alone.

## Linking in Python

[`dega.viz.spatial_clustergram`](../../python/viz/api.md#celldega.viz.spatial_clustergram)
makes the links and lays the widgets out in a row:

```python
import celldega as dega

landscape = dega.viz.Landscape(base_url=degafiles_url, adata=adata, cluster_attr="leiden")
cgm = dega.viz.Clustergram(matrix=markers)

dega.viz.spatial_clustergram(landscape, cgm, enrich=True)
```

Its first argument is any spatial widget: a Landscape, CellCloud,
NeighborhoodCloud or Yearbook. `enrich=True` adds an Enrich, and `clerk=True` a
[Clerk](../clerk/index.md) that reads the linked views.

| Helper | Links |
| --- | --- |
| [`spatial_clustergram`](../../python/viz/api.md#celldega.viz.spatial_clustergram) | A spatial widget and a Clustergram, optionally with Enrich and Clerk |
| [`clustergram_enrich`](../../python/viz/api.md#celldega.viz.clustergram_enrich) | A Clustergram and Enrich |
| [`landscape_yearbook`](../../python/viz/api.md#celldega.viz.landscape_yearbook) | A Landscape above a Yearbook of the cluster or gene selected in it |
| [`link_clerk`](../../python/viz/api.md#celldega.viz.link_clerk) | A Clerk and whichever widgets you pass |

### What has to match

A link passes names, so both visualizations must use the same ones:

- **Clusters.** The Clustergram's columns are the spatial widget's clusters:
  build the Matrix with `groupby="leiden"` and the Landscape with
  `cluster_attr="leiden"`.
- **Genes.** The Clustergram's rows are gene names the spatial data has.
- **Cells.** An AnnData's `obs_names` match the DegaFiles' cell IDs.

### Rows, columns and stacks

The helpers return a `Row`. To arrange linked widgets yourself, use
`dega.viz.Row` and `dega.viz.Column`. A `dega.viz.Stack` puts several views of
one kind in one place, with a switch that shows one at a time; given to
`spatial_clustergram` in place of a spatial widget, the Clustergram is linked to
each view in it:

```python
spatial = dega.viz.Stack({"Tissue": landscape, "Cells": yearbook})  # TISSUE | CELLS
dega.viz.spatial_clustergram(spatial, cgm, enrich=True)
```

A Clustergram can hold [several matrices](../clustergram.md#several-matrices-about-the-same-clusters) about the same
clusters in the same way, switched with its **MAT** menu, and keeps its links
whichever is shown.

### Making a link yourself

The helpers use ipywidgets' `jslink` (both ways) and `jsdlink` (one way). The
same calls link any two values:

```python
from ipywidgets import jsdlink, jslink

jslink((cgm, "click_info"), (landscape, "update_trigger"))
jsdlink((landscape, "selected_clusters"), (cgm, "highlighted_cols"))
```

To respond in Python instead, observe the value. This runs in your kernel, so
it stops when the kernel does:

```python
def clicked(change):
    print(change["new"])  # what was clicked in the Clustergram

cgm.observe(clicked, names="click_info")
```

A Yearbook of cells is linked this way: Python turns each Clustergram click
into the Yearbook's query (a cluster's cells, or the cells ranked by a gene), so
that link needs a kernel. Asking Clerk a question needs one too; the genes,
clusters and cited views in a saved Clerk conversation do not.

## Linking on a web page

Without Python, [`link_models`](../../javascript/api.md#link_modelssource-source_key-target-target_key)
copies one visualization's value to another's:

```javascript
import celldega from 'celldega';

const landscape = await celldega.landscape(landscape_el, { base_url });
const clustergram = await celldega.clustergram(clustergram_el, { url: matrix_url });
const enrich = await celldega.enrich(enrich_el);

// Clustergram clicks drive the Landscape.
celldega.link_models(clustergram.model, 'click_info', landscape.model, 'update_trigger');

// Selected gene groups are looked up in Enrich.
clustergram.model.set('row_enrich_enabled', true);
celldega.link_models(clustergram.model, 'enrichment_genes', enrich.model, 'gene_list');
```

The [Gallery](../../gallery/index.md) pages and the live examples in these
guides are linked this way.

## Examples

| Example | Visualizations |
| --- | --- |
| [Landscape–Clustergram–Enrich](../landscape-clustergram-enrich.md) | A live linked view of a brain section, then the same links for single-cell data |
| [CellCloud–Clustergram](../cell-cloud-clustergram.md) | 3.8 million cells in 3D, linked to a Clustergram |
| [Tabula Sapiens](../../gallery/gallery_tabula_sapiens_clustergram.md) | A UMAP of 1.1 million cells and a Clustergram of 180 cell types |
| [Atera colorectal cancer](../../gallery/gallery_atera_colorectal_cancer.md) | A whole-transcriptome tissue section and its clusters' markers |
| [Clerk case](../../gallery/gallery_clerk_atera_kidney.md) | A saved Clerk conversation whose genes, clusters and cited views change the linked Landscape and Clustergram |
| [Visium HD tutorial](../../examples/tutorial_notebooks/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich.ipynb) | The complete Python workflow, from data to a linked row |
