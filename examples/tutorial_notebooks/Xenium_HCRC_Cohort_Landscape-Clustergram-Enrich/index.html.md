> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/tutorial_notebooks/Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich.ipynb>.

# Xenium colorectal cancer cohort: group landscape, Clustergram and Enrich

Three Xenium sections of human colorectal cancer, from three patients (P1, P2 and P5), share one clustering: the cells of all three were clustered together, so cluster 3 means the same cells in every section. This notebook shows the cohort in one linked view:

1. a **group landscape**: the three sections side by side in one Landscape, under one camera, colored by the shared clusters,
2. a **Clustergram** of the clusters' marker genes, with a bar that tells the clusters found in one patient from those found in all three,
3. an **Enrich** widget for gene-set enrichment of the genes you select.

Click a cluster in the Clustergram and its cells light up in all three sections; click a gene and every section is colored by it on one scale. Each section's **tissue border** is drawn around such a filtered view, so the cells shown are seen against where the tissue is, and a **mini map** shows where the view is in the cohort.

**Data** (all public):

| What | Where |
|---|---|
| DegaFiles of each section (images, cells, transcripts, expression) | GitHub: [P1](https://github.com/broadinstitute/celldega_Xenium_V1_Human_Colon_Cancer_P1_CRC_Add_on_FFPE_outs), [P2](https://github.com/broadinstitute/celldega_Xenium_V1_Human_Colon_Cancer_P2_CRC_Add_on_FFPE_outs), [P5](https://github.com/broadinstitute/celldega_Xenium_V1_Human_Colon_Cancer_P5_CRC_Add_on_FFPE_outs) |
| One AnnData for the cohort (891,691 cells, 422 genes, shared Leiden clusters) | Hugging Face: [`Celldega_Supporting_Data`](https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/tree/main/Xenium_V1_Human_Colon_Cancer_P1-P2-P5) (189 MB) |

The sections are 10x Genomics Xenium runs of FFPE colorectal cancer with the human colon panel and a colorectal cancer add-on panel. [How the AnnData was made](#how-the-anndata-was-made) is at the end, and [Use your own cohort](#use-your-own-cohort) lists what to change for other data.

```python
import re
import tempfile
from importlib.metadata import version
from pathlib import Path
from urllib.request import urlretrieve

import anndata as ad
import celldega as dega
import pandas as pd

# Group landscapes (the Landscape's `grid`) need Celldega 0.30.0 or newer; the
# tissue borders, the cluster neighborhoods and the mini map need 0.31.0.
installed = tuple(int(x) for x in re.findall(r"\d+", version("celldega"))[:3])
if installed < (0, 31, 0):
    raise RuntimeError(
        f"This notebook needs celldega>=0.31.0 but {version('celldega')} is installed. "
        'Run: pip install -U "celldega>=0.31.0", then restart the kernel.'
    )

# The sections of the cohort. Each name replaces {dataset} in COHORT to give
# the URL of that section's DegaFiles, and starts the names of its cells in
# the AnnData ("P1_<cell>").
SECTIONS = ["P1", "P2", "P5"]
COHORT = (
    "https://raw.githubusercontent.com/broadinstitute/"
    "celldega_Xenium_V1_Human_Colon_Cancer_{dataset}_CRC_Add_on_FFPE_outs/main/"
    "Xenium_V1_Human_Colon_Cancer_{dataset}_CRC_Add_on_FFPE_outs"
)

# One AnnData for the cohort, with the shared clustering in obs["leiden"].
ADATA_NAME = "Xenium_V1_Human_Colon_Cancer_P1-P2-P5"
ADATA_URL = (
    "https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/resolve/main/"
    f"{ADATA_NAME}/{ADATA_NAME}.h5ad"
)
CLUSTERS = "leiden"  # the obs column that holds the shared clusters
```

## One AnnData for the cohort

The AnnData holds the cells of all three sections: log-normalized expression in `X`, raw counts in `layers["counts"]`, the section of each cell in `obs["dataset"]`, and the shared Leiden clusters in `obs["leiden"]`. It is downloaded once (189 MB) and kept in the system temp folder.

Each cell is named `<section>_<cell>`, such as `P1_aaaaajbn-1`. The three sections reuse cell names, so the prefix is what tells Celldega which section's DegaFiles a row of the AnnData belongs to (`cell_name_prefix=True` below).

```python
local = Path(tempfile.gettempdir()) / "celldega_examples" / f"{ADATA_NAME}.h5ad"
if not local.is_file():
    local.parent.mkdir(parents=True, exist_ok=True)
    urlretrieve(ADATA_URL, local)

adata = ad.read_h5ad(local)
adata
```

```text
AnnData object with n_obs × n_vars = 891691 × 422
    obs: 'dataset', 'n_counts', 'leiden'
    uns: 'leiden', 'log1p'
    obsm: 'X_umap'
    layers: 'counts'
```

## Which clusters are shared

The share of each cluster's cells that comes from each section, with the sections weighted to the same size. Without the weighting, a section with more cells takes a larger share of every cluster, and in a cohort of unequal groups a cluster could be called by the largest group only because that group is large. A cluster drawn almost entirely from one section is specific to that patient; the others are found in all three. Here a cluster is called by its section when its weighted share is 80% or more, and `shared` otherwise.

```python
counts = pd.crosstab(adata.obs[CLUSTERS], adata.obs["dataset"])
share = counts / counts.sum(axis=0)  # the fraction of each section's cells in each cluster
share = share.div(share.sum(axis=1), axis=0)  # each cluster's shares then sum to 1
found_in = share.idxmax(axis=1).astype(str).where(share.max(axis=1) >= 0.8, "shared").rename("found_in")

summary = share.round(2).assign(
    n_cells=adata.obs[CLUSTERS].value_counts().reindex(share.index),
    found_in=found_in,
)
summary
```

```text
dataset    P1    P2    P5  n_cells found_in
leiden                                     
0        0.00  1.00  0.00   101212       P2
1        0.00  0.00  0.99    80683       P5
2        0.43  0.23  0.34    73759   shared
3        0.39  0.26  0.35    72485   shared
4        0.00  1.00  0.00    68299       P2
5        0.30  0.23  0.47    66234   shared
6        0.31  0.32  0.37    65632   shared
7        0.27  0.43  0.29    59383   shared
8        0.99  0.00  0.00    55060       P1
9        1.00  0.00  0.00    51534       P1
10       0.12  0.38  0.49    39632   shared
11       0.63  0.06  0.31    39022   shared
12       0.25  0.25  0.50    31802   shared
13       0.32  0.40  0.28    27912   shared
14       0.25  0.23  0.52    24532   shared
15       0.41  0.14  0.44    22199   shared
16       0.65  0.05  0.29     9913   shared
17       0.22  0.12  0.66     2398   shared
```

## The clusters' marker genes

`Matrix(adata, groupby=...)` makes each cluster's signature from its cells (the mean of `X`, and the share of cells expressing each gene) and ranks its marker genes with Scanpy's `rank_genes_groups`. Each gene is then z-scored across the clusters, and the clusters and genes are ordered by hierarchical clustering.

The `found_in` bar above the columns shows which clusters are one patient's and which are shared.

```python
matrix = dega.clust.Matrix(adata, groupby=CLUSTERS, rank_genes_groups=True)
matrix.meta_col["found_in"] = found_in.reindex(matrix.meta_col.index.astype(str)).to_numpy()
matrix.col_attr = ["found_in"]
matrix.set_global_cat_colors(
    {"P1": "#e78ac3", "P2": "#a6d854", "P5": "#ffd92f", "shared": "#d9d9d9"}
)
matrix.norm("row", by="zscore")
matrix.cluster(view="rank_genes_groups")

print(f"{matrix.to_df().shape[1]} clusters x {matrix.to_df().shape[0]} genes")
```

```text
18 clusters x 422 genes
```

## Tissue borders and cluster neighborhoods

A filtered view shows only some of the cells (one cluster's, or those that express a gene), which makes it hard to tell where they are in the tissue. `dega.nbhd.tissue_context` makes two sets of outlines that the Landscape draws as context, as alpha shapes in microns:

- the **tissue border** of each section, holes included, drawn in a filtered view and in the mini map,
- the **neighborhood** of each cluster in each section (where its cells are), drawn while a gene's expression is shown within that cluster.

The cohort AnnData has no cell coordinates, so they are read from each section's DegaFiles (`base_url`, in the order of `SECTIONS`), and `datasets` gives the prefixes that match the AnnData's cells to them. This takes about half a minute.

A cluster whose cells in a section are too few or too scattered to outline gets no neighborhood there. Here that is five of the 54: clusters of one patient (0, 4 and 9) that have only stray cells in another section.

```python
tissue_border, cluster_nbhd = dega.nbhd.tissue_context(
    adata,
    cat=CLUSTERS,
    base_url=[COHORT.format(dataset=name) for name in SECTIONS],
    datasets=SECTIONS,
)

print(f"{len(tissue_border)} tissue borders, {len(cluster_nbhd)} cluster neighborhoods")
```

```text
3 tissue borders, 49 cluster neighborhoods
```

## The linked view

The **group landscape** is a Landscape given several datasets and a `grid`: here one row of three sections. The AnnData colors all three by the shared clusters, and `tissue_border` and `cluster_nbhd` give it the outlines made above. `spatial_clustergram` links it to the Clustergram, and `enrich=True` adds an Enrich widget.

Things to try:

- **Click a cluster** (a column label) to show only its cells, in all three sections at once, inside each section's tissue border. Its top marker genes go to Enrich, which looks them up in the CellMarker library to suggest a cell type. Try a cluster marked P1, P2 or P5 in the `found_in` bar, then a shared one. Click the label again to clear.
- **Click a gene** (a row label) to color the cells of every section by its expression, on one scale. Try *CEACAM5*, which is high in the epithelium of all three sections.
- **Click a tile** (a gene in a cluster) to show the gene's expression in that cluster's cells only. The cluster's neighborhood is outlined in the cluster's color, inside the tissue border, so the expression is seen against where the cluster is. Try *MS4A1* in cluster 11, the B cells: dense patches in P1 and P5, scattered in P2. Click the tile again to go back to the default view.
- **Zoom in on a section**, or click one of its cells, to bring it into focus. The section in focus loads its transcripts and cell boundaries, and the bars under **CELL** count its cells.
- **Pan or zoom** to see the **mini map** above the scale bar: the outlines of the three sections, and the field of view in blue. With the view on one section, the mini map shows that section alone. Click the scale bar to keep the mini map, then drag the field of view (or click in the mini map) to move the view.
- **Select a branch of the row dendrogram** to send its genes to Enrich, and choose another gene-set library there.
- Move the **DIM** slider to show more or fewer top marker genes per cluster (it starts at 5), up to every gene.

```python
landscape = dega.viz.Landscape(
    technology="Xenium",
    base_url=COHORT,
    datasets=SECTIONS,
    adata=adata,
    cell_name_prefix=True,
    cluster_attr=CLUSTERS,
    tissue_border=tissue_border,
    cluster_nbhd=cluster_nbhd,
    grid=(1, len(SECTIONS)),
    dataset_name="Colorectal cancer cohort — shared clusters",
    height=450,
)
clustergram = dega.viz.Clustergram(matrix=matrix, width=400, height=450, rank_dim=5)

widgets = dega.viz.spatial_clustergram(
    landscape, clustergram, width="820px", height="650px", enrich=True
)
widgets
```

*Output: an interactive widget, shown on the notebook's page.*

## Use your own cohort

To show another cohort, change the first code cell and keep the rest:

| Change | To |
|---|---|
| `SECTIONS` | The names of your datasets. |
| `COHORT` | Where each dataset's [DegaFiles](https://broadinstitute.github.io/celldega/getting-started/file_formats/#degafiles) are, with `{dataset}` where the name goes. If the DegaFiles are folders named after the datasets, give the folder that holds them instead (`"https://host/cohort"`). Make DegaFiles from instrument output with [`dega.pre`](https://broadinstitute.github.io/celldega/getting-started/#prepare-degafiles-from-instrument-output); local folders can be served with [`dega.viz.get_local_server()`](https://broadinstitute.github.io/celldega/examples/brief_notebooks/Landscape_Local_Server/). |
| `ADATA_URL` and the cell that reads it | Your own AnnData: `adata = ad.read_h5ad("my_cohort.h5ad")`. |
| `CLUSTERS` | The `obs` column to color and group the cells by: clusters, cell types, or niches. |

What the AnnData needs:

- **One row per cell of every dataset**, named `<dataset>_<cell>`, where `<cell>` is the cell's name in its DegaFiles (for Xenium, the `cell_id`). `sc.concat` after renaming each dataset's cells does this; see the code at the end.
- **`obs[CLUSTERS]`**, computed on the cells of all datasets together so that a value means the same thing in each.
- **`obs["dataset"]`** for the table of shared clusters, and log-normalized expression in `X` for the marker genes. The Landscape itself reads expression from the DegaFiles, not from the AnnData.
- **No cell coordinates**: `tissue_context` reads them from the DegaFiles. An AnnData that has them in `obsm["spatial"]`, in microns, can be used alone: `dega.nbhd.tissue_context(adata, cat=CLUSTERS, dataset_key="dataset", datasets=SECTIONS)`.

Other choices: `grid=(rows, cols)` lays the datasets out (`grid=True` makes the grid as square as fits), `mini_map="on"` shows the mini map from the start (`"off"` never shows it), `tissue_border=False` draws no tissue border, a [Yearbook](https://broadinstitute.github.io/celldega/visualizations/yearbook/#portraits-of-datasets) gives each dataset a portrait of its own, and the [Landscape guide](https://broadinstitute.github.io/celldega/visualizations/landscape/#several-datasets-in-one-view) describes group landscapes.

## How the AnnData was made

The AnnData was made with Scanpy from the `cell_feature_matrix.h5` of each section's Xenium output bundle. The cells of the three sections were put in one AnnData and clustered together, with no batch correction:

```python
import scanpy as sc

sections = []
for name in ["P1", "P2", "P5"]:
    section = sc.read_10x_h5(f"{name}/cell_feature_matrix.h5")
    section.obs["dataset"] = name
    section.obs_names = [f"{name}_{cell}" for cell in section.obs_names]
    sections.append(section)
adata = sc.concat(sections)

sc.pp.filter_cells(adata, min_counts=10)
adata.layers["counts"] = adata.X.copy()
sc.pp.normalize_total(adata)
sc.pp.log1p(adata)
sc.pp.pca(adata)
sc.pp.neighbors(adata)
sc.tl.umap(adata)
sc.tl.leiden(adata)  # resolution 1
```

The copy on Hugging Face keeps `X`, the counts, `obs` and the UMAP, and leaves out the PCA and the neighbor graph.

Each patient's tumor makes clusters of its own, while the immune and stromal clusters mix the three sections. That is what clustering without batch correction shows here; whether to correct for the patient depends on the question you are asking.
