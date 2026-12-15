---
hide:
  - toc
---

# Landscape–Clustergram–Enrich

Link a [Landscape](landscape/index.md), [Clustergram](clustergram.md), and
[Enrich](enrich.md) to move between where cells are, which genes distinguish
them, and what those genes mean. The Landscape shows the cells, in tissue or in
a UMAP; the Clustergram organizes expression across genes and cell groups; and
Enrich interprets a selected group of genes through gene-set enrichment.

This is one way to link Celldega's visualizations;
[Linked visualizations](linked/index.md) explains how links work and how to make
your own.

## Try the linked selections

The Landscape and Clustergram below are live and linked; the play button shows
the messages they send each other. While the demo plays, neither view takes input
of your own. **Pause** holds it and gives you both views to explore, **Resume**
puts them back and goes on, and **×** stops it. After the demo, a small
**Replay** button at the lower right plays it again.

1. **Click a gene in the Clustergram.** The Landscape colors cells by that
   gene's expression, in tissue or the UMAP. Click it again to return to the
   clusters.
2. **Click a cluster in the Clustergram.** The Landscape shows that cluster's
   cells.
3. **Click a cluster's bar in the Landscape.** Its column label turns blue in
   the Clustergram.

<div class="linked-example" data-linked-example="spatial">
  <div data-linked-view="landscape" aria-label="Tissue view of an Atera brain hippocampus section"></div>
  <div data-linked-view="clustergram" aria-label="Clustergram of the section's cluster marker genes"></div>
</div>

*A non-diseased human brain hippocampus section (Atera whole-transcriptome,
fresh frozen; 91,381 cells in 26 Leiden clusters), read from
[DegaFiles on GitHub](https://github.com/broadinstitute/celldega_atera-wta-ff-human-nd-brain)
and a
[clustered Matrix on Hugging Face](https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/tree/main/Atera/Atera_v1_WTA_S4A_Brain_Hippocampus_ND_FF/cgm/default_clusters.zarr).*

Adding Enrich interprets the genes you select: a cell group's top marker genes
or a row dendrogram branch go to Enrich, a term's genes turn blue in the
Clustergram, and a gene clicked in Enrich is zoomed to in the Clustergram and
colors the Landscape's cells. A focused gene and the enrichment gene set are
kept separate: inspecting one gene does not replace the multi-gene enrichment
query. The pancreas example under [Spatial data](#spatial-data) shows all three.

## How the views connect

| In the Clustergram | Landscape | Enrich |
| --- | --- | --- |
| Click a gene label | Colors cells by that gene; click again to return to clusters | — |
| Click a column label | Shows that group's cells | Receives the group's top marker genes |
| Click a row dendrogram branch | Colors cells by the genes' combined expression | Receives the branch's genes |
| Click a mark | Colors cells by that gene within that group | — |

| In Enrich | Clustergram | Landscape |
| --- | --- | --- |
| Click a term | Its genes' labels turn blue | — |
| Click a gene | Zooms to the gene | Colors cells by the gene |

Clusters selected in the Landscape turn their column labels blue in the
Clustergram; its other selections do not change the other views. The links run
in the browser, so they keep working in a published
[notebook report](index.md#two-ways-to-use-a-visualization).

## Spatial data

For spatial data, the Landscape shows the tissue from DegaFiles, with your
clusters from an AnnData.

[![Clicking a gene, a cluster, a gene group, and a term in a linked pancreas view](../assets/img/visualizations/landscape-clustergram-enrich/spatial.webp){ loading=lazy }](../assets/img/visualizations/landscape-clustergram-enrich/spatial.webp)

*Xenium pancreas: clicking INS colors the islets in the tissue; clicking the islet
cluster (9) shows its cells and sends its markers to Enrich; clicking the
INS–GCG–SCGN branch sends those genes to Enrich and colors cells by their
combined expression; and clicking a term turns its genes blue in the
Clustergram.*

```python
import scanpy as sc
import celldega as dega

sc.tl.rank_genes_groups(adata, groupby="leiden")
markers = dega.clust.Matrix(adata, groupby="leiden")
markers.filter_by_size(0.05)
markers.norm("row", by="zscore")
markers.cluster(view="rank_genes_groups", levels=[1, 3, 5, 10])

landscape = dega.viz.Landscape(
    base_url="https://your-data-host/DegaFiles",
    adata=adata,
    cluster_attr="leiden",
)
cgm = dega.viz.Clustergram(matrix=markers, rank_dim=3)

dega.viz.spatial_clustergram(landscape, cgm, enrich=True)
```

The AnnData's `obs_names` must match the DegaFiles' cell IDs, and the Matrix's
`groupby` must be the Landscape's `cluster_attr`. Color is each group's mean
expression, z-scored across groups; dot size is the fraction of the group's
cells that express the gene. [Visualize Your Own Data](../getting-started/your-data.md)
walks through this example from the instrument output.

## Single-cell data

For single-cell data, the Landscape shows the UMAP from an AnnData Zarr store,
read directly in the browser, with no DegaFiles. The linked Clustergram adds a
higher-dimensional view: which genes distinguish the clusters you see in the
UMAP.

[![Exploring the Tabula Sapiens atlas with a linked Landscape, Clustergram, and Enrich](../assets/img/visualizations/landscape-clustergram-enrich/single_cell_tabula.webp){ loading=lazy }](../assets/img/visualizations/landscape-clustergram-enrich/single_cell_tabula.webp)

*Tabula Sapiens, 1.1 million cells and 180 cell types:*

1. *Zooming toward the spermatids updates the CELL and gene bars to the cells in
   view, and PRM1 colors the spermatid swirl; zoomed out, PRM1 stays confined to
   it.*
2. *Dragging the column dendrogram slider previews the cell-type tree and its
   cut, then selecting column dendrogram branches highlights meta-clusters of
   cell types in the UMAP.*
3. *Double-clicking the spermatid column ranks the genes by spermatid expression,
   selects the spermatids, and sends their top markers to Enrich, which ranks
   Germ Cell Testis first. Zooming into the top rows and clicking PRM1 colors its
   cells.*
4. *Clicking the plasma cell column selects plasma cells across tissues, and
   Enrich ranks plasma cell gene sets first.*

Follow along in the
[Tabula Sapiens tutorial](../examples/tutorial_notebooks/Tabula_Sapiens_Landscape-Clustergram-Enrich.ipynb),
or explore the atlas in the [Gallery](../gallery/gallery_tabula_sapiens_clustergram.md).

```python
adata.layers["counts_csc"] = adata.layers["counts"].tocsc()
adata.write_zarr("cells.zarr")

landscape = dega.viz.Landscape(
    zarr_url="cells.zarr", zarr_layer="counts_csc", cluster_attr="leiden"
)
cgm = dega.viz.Clustergram(matrix=markers, rank_dim=3)  # markers as above
dega.viz.spatial_clustergram(landscape, cgm, enrich=True)
```

A Clustergram can also show individual cells instead of cluster summaries, for
example a single-cell Clustergram of a selected population; the
[Chromium PBMC tutorial](../examples/tutorial_notebooks/Scanpy_Chromium.ipynb)
links both kinds to UMAP Landscapes.

## Examples and reference

- [Visium HD tutorial](../examples/tutorial_notebooks/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich.ipynb):
  a complete spatial Landscape–Clustergram–Enrich workflow.
- [Narrated walkthrough](index.md#video-tutorial): watch the linked spatial
  workflow.
- [Chromium PBMC tutorial](../examples/tutorial_notebooks/Scanpy_Chromium.ipynb)
  and [Tabula Sapiens tutorial](../examples/tutorial_notebooks/Tabula_Sapiens_Landscape-Clustergram-Enrich.ipynb):
  single-cell UMAP Landscapes linked to Clustergrams and Enrich.
- [Linked visualizations](linked/index.md): how links work, the linking
  helpers, and linking on a web page.
- [Python linking API](../python/viz/api.md#celldega.viz.spatial_clustergram):
  layout and enrichment options.
- [CellCloud–Clustergram](cell-cloud-clustergram.md): the same linking for
  cells in 3D.

Source: [linking helpers](https://github.com/broadinstitute/celldega/blob/main/src/celldega/viz/__init__.py).

## Screenshot sources

The animations show the Xenium pancreas DegaFiles with the
[hosted Scanpy AnnData](https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/blob/main/Xenium_V1_human_Pancreas_FFPE_outs.h5ad),
and the [Tabula Sapiens tutorial](../examples/tutorial_notebooks/Tabula_Sapiens_Landscape-Clustergram-Enrich.ipynb)
(Tabula Sapiens Consortium, via CZ CELLxGENE Discover, CC BY 4.0),
captured with Celldega 0.30.0 (the Tabula Sapiens animation with 0.28.0) using
[`scripts/docs_screenshots/capture.py`](https://github.com/broadinstitute/celldega/tree/main/scripts/docs_screenshots).
