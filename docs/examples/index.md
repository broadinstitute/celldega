---
hide:
  - toc
---

# Example Notebooks

Each notebook below is shown as it ran, with its widgets live on the page: zoom,
click and search them without a kernel. They are grouped by what they show.
Some walk through a whole dataset; others show one method or widget. To use one
on your own data, see [Adapting a notebook](#adapting-a-notebook).

<div class="example-topics" markdown>

- [**Spatial transcriptomics**](#spatial-transcriptomics): one section in linked views, and Yearbook reviews of its cells
- [**Spatial cohorts**](#spatial-cohorts): several sections side by side in a group landscape
- [**3D spatial transcriptomics**](#3d): aligned serial sections and thick tissue in a CellCloud
- [**Neighborhoods and niches**](#neighborhoods): hexagons, gradients and alpha shapes
- [**Single-cell**](#single-cell): UMAP Landscapes, up to a 1.1-million-cell atlas
- [**Multi-omics**](#multi-omics): RNA with surface proteins, and post-translational modifications
- [**Cell sets**](#cell-sets): clusterings and signatures compared
- [**Clerk**](#clerk): a saved case of Celldega's AI tool, reopened
- [**Your own data**](#your-own-data): pre-processing, hosting and custom segmentation

</div>

<span id="spatial-transcriptomics-tutorials"></span>
<span id="brief-notebooks"></span>
<span id="yearbook-reviews"></span>

## Spatial transcriptomics {#spatial-transcriptomics}

One tissue section, from its clusters to linked views of where they are and
what they express: a [Landscape](../visualizations/landscape/index.md) of the
tissue, a [Clustergram](../visualizations/clustergram.md) with
[Enrich](../visualizations/enrich.md), and a
[Yearbook](../visualizations/yearbook.md) of single cells. The three Yearbook
reviews pick cells with [`dega.select`](../python/select/api.md) and judge them
by eye, a page of portraits at a time.

<div class="grid cards example-cards" markdown>

-   **[Atera Kidney Landscape-Clustergram](tutorial_notebooks/Atera_Kidney_Landscape-Clustergram.ipynb)**

    Default clusters with Scanpy, linked dot-plot Clustergrams, and cell-type composition across glomerular gradients.

    [![Atera kidney Landscape](../assets/img/examples/Atera_Kidney_Landscape-Clustergram.webp)](tutorial_notebooks/Atera_Kidney_Landscape-Clustergram.ipynb)

-   **[Atera Kidney Yearbook: Ectopic Expression Review](brief_notebooks/Atera_Kidney_Ectopic_Expression_Review.ipynb)**

    Rank one cell type's cells by an unexpected marker and review the strongest in a Yearbook, with both genes highlighted.

    [![Yearbook of kidney cells with ectopic expression](../assets/img/examples/Atera_Kidney_Ectopic_Expression_Review.webp)](brief_notebooks/Atera_Kidney_Ectopic_Expression_Review.ipynb)

-   **[Atera Brain Hippocampus H&E Landscape-Matrix](tutorial_notebooks/Atera_Brain_Hippocampus_Landscape-Matrix.ipynb)**

    Fresh-frozen hippocampus on fluorescence or aligned H&E, a cell Yearbook, and a pre-clustered Matrix with Enrich.

    [![Atera hippocampus Landscape linked to a Clustergram and Enrich](../assets/img/examples/Atera_Brain_Hippocampus_Landscape-Matrix.webp)](tutorial_notebooks/Atera_Brain_Hippocampus_Landscape-Matrix.ipynb)

-   **[Atera Breast Cancer FF H&E Landscape-Matrix](tutorial_notebooks/Atera_Breast_Cancer_Landscape-Matrix.ipynb)**

    Fresh-frozen breast cancer on fluorescence or aligned H&E, a cell Yearbook, and a pre-clustered Matrix with Enrich.

    [![Atera breast cancer Landscape linked to a Clustergram and Enrich](../assets/img/examples/Atera_Breast_Cancer_Landscape-Matrix.webp)](tutorial_notebooks/Atera_Breast_Cancer_Landscape-Matrix.ipynb)

-   **[Atera Colorectal Cancer H&E Landscape-Matrix](tutorial_notebooks/Atera_Colorectal_Cancer_Landscape-Matrix.ipynb)**

    Fresh-frozen colorectal cancer on fluorescence or aligned H&E, a cell Yearbook, and a pre-clustered Matrix with Enrich.

    [![Atera colorectal cancer Landscape linked to a Clustergram and Enrich](../assets/img/examples/Atera_Colorectal_Cancer_Landscape-Matrix.webp)](tutorial_notebooks/Atera_Colorectal_Cancer_Landscape-Matrix.ipynb)

-   **[Atera Breast Cancer Landscape-Clustergram](tutorial_notebooks/Atera_Breast_Cancer_Landscape-Clustergram.ipynb)**

    Loads a Scanpy clustering, or recomputes it, and links a Landscape, a Clustergram and Enrich.

    [![Atera breast cancer Landscape linked to a Clustergram](../assets/img/examples/Atera_Breast_Cancer_Landscape-Clustergram.webp)](tutorial_notebooks/Atera_Breast_Cancer_Landscape-Clustergram.ipynb)

-   **[Visium HD Human CRC Landscape-Clustergram-Enrich](tutorial_notebooks/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich.ipynb)**

    Signatures and marker genes of a clustered Visium HD colorectal cancer sample, in linked views ready for annotation.

    [![Visium HD colorectal cancer Landscape](../assets/img/examples/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich.webp)](tutorial_notebooks/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich.ipynb)

-   **[Scanpy-Squidpy Xenium Pancreas](tutorial_notebooks/Scanpy-Squidpy_Xenium_Pancreas.ipynb)**

    A Scanpy and Squidpy analysis of Xenium pancreas, explored in Celldega.

    [![Xenium pancreas Landscape](../assets/img/examples/Scanpy-Squidpy_Xenium_Pancreas.webp)](tutorial_notebooks/Scanpy-Squidpy_Xenium_Pancreas.ipynb)

-   **[Landscape-Heatmap Visium-HD](brief_notebooks/Landscape-Heatmap-Visium-HD.ipynb)**

    A Visium HD Landscape linked to a heatmap of its clusters.

    [![Visium HD Landscape linked to a heatmap](../assets/img/examples/Landscape-Heatmap-Visium-HD.webp)](brief_notebooks/Landscape-Heatmap-Visium-HD.ipynb)

-   **[UMAP-Cluster Pancreas Xenium](brief_notebooks/UMAP-Cluster_Pancreas_Xenium.ipynb)**

    Cluster Xenium pancreas cells and switch the Landscape between tissue and UMAP.

    [![Xenium pancreas Landscape](../assets/img/examples/UMAP-Cluster_Pancreas_Xenium.webp)](brief_notebooks/UMAP-Cluster_Pancreas_Xenium.ipynb)

-   **[Atera Kidney Yearbook Review](brief_notebooks/Atera_Kidney_Yearbook_Review.ipynb)**

    Find large endothelial cells with podocyte transcripts using `dega.select`, review their portraits, and keep the IDs you select.

    [![Yearbook of kidney cell portraits](../assets/img/examples/Atera_Kidney_Yearbook_Review.webp)](brief_notebooks/Atera_Kidney_Yearbook_Review.ipynb)

-   **[Atera Kidney Yearbook: Low-Quality Cell Review](brief_notebooks/Atera_Kidney_Low_Quality_Review.ipynb)**

    Sample the cells a quality filter would remove and check them by eye before applying it.

    [![Yearbook of low-quality kidney cells](../assets/img/examples/Atera_Kidney_Low_Quality_Review.webp)](brief_notebooks/Atera_Kidney_Low_Quality_Review.ipynb)

</div>

## Spatial cohorts {#spatial-cohorts}

Several sections analyzed together: one clustering, or one set of niches, for
the whole cohort, shown on every section at once in a group landscape. A
[`DatasetCollection`](../python/dataset/api.md) compares the samples
themselves.

<div class="grid cards example-cards" markdown>

-   **[Xenium Colorectal Cancer Cohort Landscape-Clustergram-Enrich](tutorial_notebooks/Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich.ipynb)**

    Three patients' sections side by side, colored by shared clusters and linked to their marker genes and Enrich, with tissue borders and a mini map for context.

    [![Three colorectal cancer sections in a group landscape, linked to a Clustergram and Enrich](../assets/img/examples/Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich.webp)](tutorial_notebooks/Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich.ipynb)

-   **[Xenium Colorectal Cancer Cohort Hexagonal Niches](tutorial_notebooks/Xenium_HCRC_Cohort_Hextile_Niches.ipynb)**

    Hexagons from three patients' sections in one NeighborhoodCollection, clustered by cell-type composition into named niches.

    [![Three colorectal cancer sections colored by niche in a group landscape, linked to a Clustergram of niches by cell types](../assets/img/examples/Xenium_HCRC_Cohort_Hextile_Niches.webp)](tutorial_notebooks/Xenium_HCRC_Cohort_Hextile_Niches.ipynb)

-   **[DatasetCollection Feature Spaces](brief_notebooks/DatasetCollection_Feature_Spaces.ipynb)**

    Compare simulated samples by cell-type composition and by their B cells' expression.

    [![Composition of cell types across samples](../assets/img/examples/DatasetCollection_Feature_Spaces.webp)](brief_notebooks/DatasetCollection_Feature_Spaces.ipynb)

</div>

## 3D spatial transcriptomics {#3d}

Cells in three dimensions in a [CellCloud](../visualizations/cell-cloud.md).
The first two notebooks follow the Broad–Allen E15.5 developing mouse brain
across 43 aligned Xenium sections: follow them in order, or open the second to
use the DegaFiles already hosted.

<div class="grid cards example-cards" markdown>

-   **[1. Broad–Allen Mouse Brain: Preprocessing and Alignment](tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Align.ipynb)**

    Align serial sections by cluster-centroid landmarks and neighborhood overlap, and write CellCloud DegaFiles.

    [![Aligned serial sections of the developing mouse brain](../assets/img/examples/Broad-Allen_Dev-Mouse-Brain_E15.5_Align.webp)](tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Align.ipynb)

-   **[2. Broad–Allen Mouse Brain: Visualization](tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Viz.ipynb)**

    One section in 2D, cluster composition across slices, and the 3D CellCloud linked to a Clustergram.

    [![3D CellCloud of the developing mouse brain](../assets/img/examples/Broad-Allen_Dev-Mouse-Brain_E15.5_Viz.webp)](tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Viz.ipynb)

-   **[CellCloud Thick MERFISH](brief_notebooks/Landscape-3D_thick_MERFISH.ipynb)**

    Thick-tissue MERFISH cells in 3D, with an orbit camera.

    [![Thick-tissue MERFISH cells in a 3D CellCloud](../assets/img/examples/Landscape-3D_thick_MERFISH.webp)](brief_notebooks/Landscape-3D_thick_MERFISH.ipynb)

</div>

## Neighborhoods and niches {#neighborhoods}

Regions of tissue described by the cells they hold: hexagons clustered into
niches, rings stepping away from a structure, and alpha shapes around a cell
type. They are kept in a
[`NeighborhoodCollection`](../python/nbhd/api.md) and drawn on the
[Landscape](../visualizations/landscape/neighborhoods.md). The niches of a
whole cohort are under [Spatial cohorts](#spatial-cohorts).

<div class="grid cards example-cards" markdown>

-   **[Atera Breast Cancer Neighborhood Exploration](tutorial_notebooks/Atera_Breast_Cancer_Neighborhood_Exploration.ipynb)**

    Continues the breast cancer tutorial: hexagonal niches by cell-type composition, and overlapping alpha shapes.

    [![Hexagonal niches on the Atera breast cancer section](../assets/img/examples/Atera_Breast_Cancer_Neighborhood_Exploration.webp)](tutorial_notebooks/Atera_Breast_Cancer_Neighborhood_Exploration.ipynb)

-   **[Gradient Neighborhood Pancreas Islets](brief_notebooks/Gradient_Neighborhood_Pancreas_Islets.ipynb)**

    Rings inward and outward from pancreatic islets, and how cell types and hormones change with distance from the edge.

    [![Gradient rings around pancreatic islets](../assets/img/examples/Gradient_Neighborhood_Pancreas_Islets.webp)](brief_notebooks/Gradient_Neighborhood_Pancreas_Islets.ipynb)

-   **[NeighborhoodCollection Hexagonal Niches](brief_notebooks/NeighborhoodCollection_Hextile_Niches.ipynb)**

    Cluster a simulated tissue's hexagonal neighborhoods by composition into niches.

    [![Clustergram of hexagonal neighborhoods by composition](../assets/img/examples/NeighborhoodCollection_Hextile_Niches.webp)](brief_notebooks/NeighborhoodCollection_Hextile_Niches.ipynb)

</div>

<span id="single-cell-tutorials"></span>

## Single-cell {#single-cell}

Single-cell RNA-seq as a UMAP Landscape linked to Clustergrams.

<div class="grid cards example-cards" markdown>

-   **[Chromium PBMC Landscape-Clustergram-Enrich](tutorial_notebooks/Scanpy_Chromium.ipynb)**

    PBMC 3k clustered with Scanpy and read from Zarr: a UMAP, cluster markers, and a single-cell Clustergram, each with Enrich.

    [![PBMC UMAP Landscape linked to a Clustergram and Enrich](../assets/img/examples/Scanpy_Chromium.webp)](tutorial_notebooks/Scanpy_Chromium.ipynb)

-   **[Tabula Sapiens Atlas Landscape-Clustergram-Enrich](tutorial_notebooks/Tabula_Sapiens_Landscape-Clustergram-Enrich.ipynb)**

    The 1.1-million-cell atlas from Zarr on Hugging Face: a UMAP, cell-type markers with Enrich, and a plasma-cell subset.

    [![Tabula Sapiens UMAP Landscape](../assets/img/examples/Tabula_Sapiens_Landscape-Clustergram-Enrich.webp)](tutorial_notebooks/Tabula_Sapiens_Landscape-Clustergram-Enrich.ipynb)

</div>

<!-- Shared as an unlisted page while revised (see not_in_nav in mkdocs.yaml):
- [MIX-seq Drug Screen Landscape-Clustergram-Enrich](tutorial_notebooks/MIX-seq_Drug_Screen_Landscape-Clustergram-Enrich.ipynb) - Explores the McFarland et al. 2020 screen of 13 drugs across about 170 pooled cancer cell lines: cell line identity, the drug responses within one cell line, and the response to the BRAF inhibitor dabrafenib across 94 cell lines, the analysis behind Fig. 3 of the pertpy paper
-->

## Multi-omics {#multi-omics}

Several omics measured on the same cells or samples, kept in one MuData and
shown as Clustergrams of each omic, alone or stacked.

<div class="grid cards example-cards" markdown>

-   **[Flex CITE-seq PBMC Landscape-Clustergram-Enrich](tutorial_notebooks/Flex_CITE-seq_PBMC_Landscape-Clustergram-Enrich.ipynb)**

    RNA and 184 surface proteins in 12,242 PBMCs: cell types compared across the two, B-cell subtypes, and suspected doublets.

    [![PBMC UMAP Landscape linked to a Clustergram of genes and surface proteins](../assets/img/examples/Flex_CITE-seq_PBMC_Landscape-Clustergram-Enrich.webp)](tutorial_notebooks/Flex_CITE-seq_PBMC_Landscape-Clustergram-Enrich.ipynb)

-   **[CST Lung Cancer PTM Clustergram-Enrich](tutorial_notebooks/CST_Lung_Cancer_PTM_Clustergram-Enrich.ipynb)**

    Phosphorylation, methylation, acetylation and gene expression across 37 lung cancer cell lines: a Clustergram for each, the omics stacked, and Enrich.

    [![Clustergram of post-translational modifications across lung cancer cell lines](../assets/img/examples/CST_Lung_Cancer_PTM_Clustergram-Enrich.webp)](tutorial_notebooks/CST_Lung_Cancer_PTM_Clustergram-Enrich.ipynb)

</div>

## Cell sets {#cell-sets}

Clusters, signatures and other groups of cells, kept in a
[`SetCollection`](../python/set/api.md).

<div class="grid cards example-cards" markdown>

-   **[SetCollection Compare Clusterings](brief_notebooks/SetCollection_Compare_Clusterings.ipynb)**

    Overlap two clusterings to see which clusters match, merge or split.

    [![Clustergram of the overlap of two clusterings](../assets/img/examples/SetCollection_Compare_Clusterings.webp)](brief_notebooks/SetCollection_Compare_Clusterings.ipynb)

-   **[SetCollection Signatures Dot Plot](brief_notebooks/SetCollection_Signatures.ipynb)**

    Each set's mean expression and fraction expressing in one dot-plot Clustergram.

    [![Dot-plot Clustergram of set signatures](../assets/img/examples/SetCollection_Signatures.webp)](brief_notebooks/SetCollection_Signatures.ipynb)

</div>

## Clerk {#clerk}

[Clerk](../visualizations/clerk/index.md) is Celldega's AI tool for
interpreting visualizations.

<div class="grid cards example-cards" markdown>

-   **[Atera Kidney Clerk Case](brief_notebooks/Atera_Kidney_Clerk_Case.ipynb)**

    Reopen a saved Clerk conversation from Hugging Face, with its cell-type labels on a Clustergram and its views as pins.

    [![A saved Clerk conversation beside its Landscape and Clustergram](../assets/img/examples/Atera_Kidney_Clerk_Case.webp)](brief_notebooks/Atera_Kidney_Clerk_Case.ipynb)

</div>

## Your own data {#your-own-data}

From instrument output to DegaFiles to a Landscape.
[Adapting a notebook](#adapting-a-notebook) has the steps for swapping your
data into any example on this page.

<div class="grid cards example-cards" markdown>

-   **[Landscape View Xenium](brief_notebooks/Landscape_View_Xenium.ipynb)**

    A Landscape of Xenium data from its DegaFiles.

    [![Xenium Landscape](../assets/img/examples/Landscape_View_Xenium.webp)](brief_notebooks/Landscape_View_Xenium.ipynb)

-   **[Landscape from a Local Server](brief_notebooks/Landscape_Local_Server.ipynb)**

    View DegaFiles stored on your computer with `dega.viz.get_local_server()`.

    [![Landscape served from local DegaFiles](../assets/img/examples/Landscape_Local_Server.webp)](brief_notebooks/Landscape_Local_Server.ipynb)

-   **[Atera Pre-process](brief_notebooks/Atera_Pre-process.ipynb)**

    Make DegaFiles from a 10x Atera output bundle with `dega.pre.main` and view them.

    [![A Landscape of Atera DegaFiles](../assets/img/examples/Atera_Pre-process.webp)](brief_notebooks/Atera_Pre-process.ipynb)

-   **[Atera Pre-process with H&E](brief_notebooks/Atera_Pre-process_with_HE.ipynb)**

    Download an Atera bundle, make DegaFiles for GitHub or Hugging Face, and add the aligned H&E image.

    [![The Atera hippocampus DegaFiles this notebook makes, in a Landscape](../assets/img/examples/Atera_Pre-process_with_HE.webp)](brief_notebooks/Atera_Pre-process_with_HE.ipynb)

-   **[Custom Segmentation](brief_notebooks/Custom_Segmentation.ipynb)**

    Add your own cell segmentation to a dataset's DegaFiles.

    [![Xenium skin cells after a custom Cellpose segmentation](../assets/img/examples/Custom_Segmentation.webp)](brief_notebooks/Custom_Segmentation.ipynb)

</div>

<!-- CCLE multi-omics tutorials temporarily hidden

## CCLE Multi-omics Tutorials

This numbered series demonstrates coverage-preserving `MuData` workflows for
bulk cancer cell lines. It begins with a
global hierarchical map, compares independent RNA, RPPA, and metabolomics
spaces, then examines recurring programs and a lung SCLC/NSCLC example.

- [CCLE multi-omics overview](ccle_multiomics.md)
- [00: Prepare archive](tutorial_notebooks/CCLE_Multiomics_00_Prepare.ipynb)
- [01: Global hierarchy](tutorial_notebooks/CCLE_Multiomics_01_Global_Hierarchy.ipynb)
- [02: Cross-omic concordance](tutorial_notebooks/CCLE_Multiomics_02_Cross_Omic_Concordance.ipynb)
- [03: Tissue gene programs](tutorial_notebooks/CCLE_Multiomics_03_Tissue_Gene_Programs.ipynb)
- [04: Lung multi-omic subclustering](tutorial_notebooks/CCLE_Multiomics_04_Lung_Multiomic_Subclustering.ipynb)
- [05: Pan-CCLE multi-omic consensus](tutorial_notebooks/CCLE_Multiomics_05_Pan_CCLE_Multiomic_Consensus.ipynb)
- [06: Hematologic multi-omic subclustering](tutorial_notebooks/CCLE_Multiomics_06_Hematologic_Multiomic_Subclustering.ipynb)
- [07: Tissue mixing and provenance review](tutorial_notebooks/CCLE_Multiomics_07_Tissue_Mixing_and_Provenance_Review.ipynb)
- [08: RNA-anchored multi-omic characterization](tutorial_notebooks/CCLE_Multiomics_08_RNA_Anchored_Multiomic_Characterization.ipynb)
- [09: CST lung TMT PTM integration](tutorial_notebooks/CCLE_Multiomics_09_CST_Lung_PTM_Integration.ipynb)

-->

## Running the notebooks {#running-the-notebooks}

Install Celldega, and Scanpy and Squidpy for the analysis tutorials:

```bash
pip install celldega
pip install scanpy squidpy
```

Download a notebook from the link at the top of its page. Most read their data
from GitHub or Hugging Face, so they run as they are.

You can also run Celldega notebooks in the cloud:

- [Google Colab - Xenium Landscape Visualizations](https://colab.research.google.com/drive/1NVZ07R0Eb-Xz6KBmMGRe3qmksYdeSBWc?usp=sharing)
- [ObservableHQ - Celldega Landscape Xenium](https://observablehq.com/@cornhundred/celldega-xenium_prime_mouse_brain_coronal_ff_outs)
- [![Open in molab](https://molab.marimo.io/molab-shield.svg)](https://molab.marimo.io/notebooks/nb_NQM2YhNLyow8N56cit7xvC)

## Adapting a notebook {#adapting-a-notebook}

Pick the notebook closest to what you want to see, then swap in your data:

1. **The inputs are in the first code cell**: the URLs of the DegaFiles, the
   AnnData, and the `obs` column that holds the clusters. Recent notebooks name
   them as constants and end with a section listing what to change and what the
   data needs, such as
   [Use your own cohort](tutorial_notebooks/Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich.ipynb#use-your-own-cohort).
2. **Spatial views read DegaFiles.** Make them from instrument output with
   [`dega.pre`](../getting-started/index.md#prepare-degafiles-from-instrument-output),
   then host them or serve them from your computer
   ([Landscape from a Local Server](brief_notebooks/Landscape_Local_Server.ipynb)).
3. **Clusters and cell types come from your AnnData**, matched to the DegaFiles
   by cell name. [Visualize Your Own Data](../getting-started/your-data.md) and
   [From Scanpy & Squidpy](../getting-started/from-scanpy.md) cover this step.

### With an AI coding agent

A notebook saves the state of its widgets, so its file and its page are tens of
megabytes, too large for an agent to read. Each notebook therefore has a
**plain-text copy**, a few kilobytes of its text and code, linked at the top of
its page and found by adding `index.html.md` to the page's address:

```text
https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich/index.html.md
```

Give your agent that address and describe your data: where its DegaFiles and
AnnData are, and which `obs` column to show. The docs index for agents,
[llms.txt](https://broadinstitute.github.io/celldega/llms.txt), lists every
notebook by its plain-text copy. In a checkout of the repository,
`python scripts/notebook_markdown.py <notebook.ipynb>` prints the same copy.

## Contributing examples

Instructions for publishing notebooks with saved widget state are in
[Contributing](https://github.com/broadinstitute/celldega/blob/main/CONTRIBUTING.md).
