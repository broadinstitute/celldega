> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/tutorial_notebooks/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich.ipynb>.

# Visium HD human colorectal cancer Landscape + Clustergram + Enrich

This tutorial explores a Visium HD human colorectal cancer (CRC) sample that was
already segmented into cells and clustered with Scanpy (220,703 cells, 15 Leiden
clusters). It shows the handoff from Scanpy to Celldega:

1. view the clustered cells in their tissue context with a **Landscape**,
2. summarize clusters in a **plain AnnData**: pseudobulk expression, the
   fraction of cells expressing each gene, and marker genes ranked per cluster,
3. explore the result in a **Clustergram** linked to the Landscape and to
   **Enrich** (Enrichr gene-set enrichment),
4. annotate clusters and genes interactively, and
5. sub-cluster the Goblet cells and color the sub-clusters by their depth along
   the colonic crypts.

<div style="max-width: 900px; margin: 0 auto;">
<div style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden;">
<iframe src="https://www.youtube.com/embed/IjGsIykVIUE" title="Visium HD human colorectal cancer tutorial in Celldega"
  style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0;"
  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
  referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
</div>
</div>

<p style="text-align: center;"><a href="https://www.youtube.com/watch?v=IjGsIykVIUE">Watch on YouTube</a></p>

Data source: [broadinstitute/Celldega_Supporting_Data](https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data).
Files are downloaded once through direct Hugging Face `/resolve/main/` URLs, so
`huggingface_hub` is not a notebook dependency.

```python
from importlib.metadata import version
from pathlib import Path
import shutil
from urllib.request import Request, urlopen
import warnings

import anndata as ad
import celldega as dega
import pandas as pd
from pandas.errors import PerformanceWarning
import scanpy as sc

print(f"celldega {version('celldega')}")
print(f"scanpy {version('scanpy')}")

warnings.filterwarnings("ignore", category=PerformanceWarning, module=r"scanpy\.tools\._rank_genes_groups")
```

```text
celldega 0.30.0
scanpy 1.11.5
```

## Data

Two files are used, each downloaded on first run and reused afterwards:

- `crc_cluster.h5ad` (~1.6 GB): the Scanpy analysis, with log-normalized
  expression in `X`, Leiden clusters in `obs["leiden"]`, and a UMAP.
- `crc_raw_feature_cell_matrix.h5` (~280 MB): Space Ranger's cell-segmented count
  matrix for the same sample, which supplies the raw counts the analysis file
  does not keep.

```python
HF_RESOLVE_BASE = (
    "https://huggingface.co/datasets/"
    "broadinstitute/Celldega_Supporting_Data/resolve/main"
)
CLUSTERED_FILENAME = "crc_cluster.h5ad"
RAW_COUNTS_FILENAME = "crc_raw_feature_cell_matrix.h5"

# Store data in the repository's notebooks/data folder when run from a checkout,
# otherwise beside the notebook.
working_dir = Path.cwd().resolve()
project_root = next(
    (
        d
        for d in (working_dir, *working_dir.parents)
        if (d / "pyproject.toml").is_file() and (d / "notebooks").is_dir()
    ),
    None,
)
data_dir = (project_root / "notebooks" if project_root else working_dir) / "data"
data_dir = data_dir / "visium-hd_data" / "Visium_HD_Human_Colon_Cancer"

data_dir.mkdir(parents=True, exist_ok=True)

# Download inputs once; the signatures below are recomputed directly.
input_files = {
    CLUSTERED_FILENAME: CLUSTERED_FILENAME,
    RAW_COUNTS_FILENAME: "raw_feature_cell_matrix.h5",
    "cluster-4_sub-cluster.h5ad": "cluster-4_sub-cluster.h5ad",
    "Meta_crypt_clusters_with_vivid_colors.csv": "Meta_crypt_clusters_with_vivid_colors.csv",
}
for remote, local in input_files.items():
    destination = data_dir / local
    if not destination.is_file():
        request = Request(f"{HF_RESOLVE_BASE}/{remote}", headers={"User-Agent": "celldega-example-notebook"})
        partial = destination.with_suffix(destination.suffix + ".part")
        with urlopen(request) as response, partial.open("wb") as output:
            shutil.copyfileobj(response, output)
        partial.replace(destination)
```

```python
adata = sc.read_h5ad(data_dir / CLUSTERED_FILENAME)

# Visium HD's cell-segmented matrix uses the same cell barcodes
# ("cellid_000000003-1", ...). It lists every probe-set gene, some under
# duplicate symbols, so make names unique the same way Scanpy did before
# aligning to the analyzed cells and genes.
with warnings.catch_warnings():
    # Expected: fixed by var_names_make_unique() on the next line.
    warnings.filterwarnings("ignore", message="Variable names are not unique")
    raw = sc.read_10x_h5(data_dir / input_files[RAW_COUNTS_FILENAME])
raw.var_names_make_unique()
adata.layers["counts"] = raw[adata.obs_names, adata.var_names].X
del raw

adata
```

```text
AnnData object with n_obs × n_vars = 220703 × 18132
    obs: 'clusters', 'orig_clusters', 'leiden'
    var: 'gene_ids', 'feature_types', 'genome'
    uns: 'clusters', 'clusters_colors', 'log1p', 'neighbors', 'pca', 'umap'
    obsm: 'X_pca', 'X_umap'
    varm: 'PCs'
    layers: 'counts'
    obsp: 'connectivities', 'distances'
```

Plotting the UMAP also stores Scanpy's Leiden palette in
`adata.uns["leiden_colors"]`. The Landscape and Clustergram below
all read that palette, so every view colors a cluster the same way.

```python
sc.pl.umap(adata, color="leiden")
```

*Output: a figure, shown on the notebook's page.*

## Wide Landscape overview

The Landscape loads pre-tiled image and segmentation data (LandscapeFiles) from
`base_url` and takes cell metadata, including the Leiden clusters, from `adata`.
This full-width overview is a separate widget from the linked views below, so
their selections leave it unchanged.

```python
base_url = (
    "https://raw.githubusercontent.com/SharkieJones/celldega_Visium-HD_hCRC/"
    "refs/heads/main/Visium_HD_Human_Colon_Cancer_2025-10-25_2um"
)

# Only the Leiden labels and colors: the overview widgets don't need the UMAP,
# which would otherwise be saved with each one.
cell_clusters = ad.AnnData(
    obs=adata.obs[["leiden"]].copy(),
    uns={"leiden_colors": adata.uns["leiden_colors"]},
)

wide_landscape = dega.viz.Landscape(
    technology="Visium-HD",
    base_url=base_url,
    dataset_name="Visium HD CRC overview",
    width=0,
    height=700,
    max_tiles_to_view=10,
    adata=cell_clusters,
)
wide_landscape.layout.width = "100%"
```

```python
wide_landscape
```

*Output: an interactive widget, shown on the notebook's page.*

### Look up cells with Yearbook

Yearbook shows a grid of portraits centered on individual cells, using the same
Leiden clusters as the Landscape above. Query by **cluster**, **gene**, or both:
a cluster query samples its cells, and adding a gene ranks them by expression,
highest first. This example starts with cluster **4** (Goblet cells) ranked by
**MUC2**. Change the cluster or gene in the Yearbook controls to look up other
cells.

```python
yearbook = dega.viz.Yearbook(
    name="crc_yearbook",
    base_url=base_url,
    adata=cell_clusters,
    cell_attr=["leiden"],
    cluster_attr="leiden",
    front_end_query={
        "cluster": {"attr": "leiden", "value": "4"},
        "gene": "MUC2",
        "max_cells": 60,
    },
    rows=2,
    cols=6,
    portrait_size_um=50,
    dataset_name="Visium HD CRC cell yearbook",
    width=0,
    height=520,
)
yearbook.layout.width = "100%"
```

```python
yearbook
```

*Output: an interactive widget, shown on the notebook's page.*

## Landscape

A second Landscape, linked below to the Clustergram and Enrich, with the full
`adata` (including its UMAP).

```python
landscape = dega.viz.Landscape(
    technology="Visium-HD",
    base_url=base_url,
    height=600,
    max_tiles_to_view=10,
    adata=adata,
)
```

## AnnData cluster signatures and marker genes

Aggregate raw counts with `sc.get.aggregate`. The resulting AnnData holds log1p-CPM
pseudobulk expression in `X`, detection fractions in `layers["fraction_expressing"]`,
and the shared cluster palette in `obs["color"]`. Run `sc.tl.rank_genes_groups`
on cell-level log-normalized `adata.X` and copy its results into
`signatures.uns["rank_genes_groups"]`. Each gene's best-scoring cluster colors its row.

```python
signatures = sc.get.aggregate(adata, by="leiden", func=["sum", "count_nonzero"], layer="counts")
signatures.obs["n_cells"] = signatures.obs["leiden"].map(adata.obs["leiden"].value_counts()).astype(int)
signatures.X = signatures.layers["sum"].astype("float32")
signatures.layers["fraction_expressing"] = (
    signatures.layers["count_nonzero"] / signatures.obs["n_cells"].to_numpy()[:, None]
)
sc.pp.normalize_total(signatures, target_sum=1_000_000)
sc.pp.log1p(signatures)
palette = pd.Series(adata.uns["leiden_colors"], index=adata.obs["leiden"].cat.categories)
signatures.obs["color"] = signatures.obs["leiden"].map(palette)
signatures.uns["leiden_colors"] = palette.loc[signatures.obs["leiden"]].tolist()

# Test cell-level log-normalized expression, retaining ranks for every gene.
sc.tl.rank_genes_groups(adata, groupby="leiden", method="t-test",
                       use_raw=False, n_genes=adata.n_vars)
signatures.uns["rank_genes_groups"] = adata.uns["rank_genes_groups"]
markers = sc.get.rank_genes_groups_df(adata, group=None)
# Color each gene by the cluster where its marker score is highest.
best_group = markers.sort_values("scores", ascending=False).drop_duplicates("names").set_index("names")["group"]
signatures.var["leiden_marker"] = pd.Categorical(
    best_group.reindex(signatures.var_names), categories=adata.obs["leiden"].cat.categories,
)
signatures
```

```text
AnnData object with n_obs × n_vars = 15 × 18132
    obs: 'leiden', 'n_cells', 'color'
    var: 'gene_ids', 'feature_types', 'genome', 'leiden_marker'
    uns: 'log1p', 'leiden_colors', 'rank_genes_groups'
    layers: 'sum', 'count_nonzero', 'fraction_expressing'
```

## Clustergram

The Matrix colors columns by cluster (`col_attr=["leiden"]`) and rows by each
gene's best-scoring cluster (`row_attr=["leiden_marker"]`), using the same
palette as the Landscape. All genes are hierarchically clustered; the
marker-ranked views add DIM slider levels with each cluster's top 1, 2, 3, ...
markers, each re-biclustered ahead of time. `rank_dim=3` opens on the top 3
markers per cluster.

```python
marker_levels = [1, 2, 3, 5, 10, 25, 50, 75]

mat = dega.clust.Matrix(
    signatures, col_attr=["leiden"], row_attr=["leiden_marker"],
    col_entity={"entity": "cell", "attr": "leiden"},
)
mat.set_size_matrix(ad.AnnData(
    signatures.layers["fraction_expressing"], obs=signatures.obs.copy(), var=signatures.var.copy(),
))

# Z-score the Matrix copy; signatures retains the original values.
mat.norm("row", by="zscore")
mat.cluster(view="rank_genes_groups", levels=marker_levels)

for view in mat.views:
    print(f"{view['level']:>3} markers/cluster -> {view['n_rows']} genes")

cgm = dega.viz.Clustergram(
    matrix=mat,
    width=450,
    height=500,
    manual_col_cat="cell_type",
    manual_row_cat="info",
    rank_dim=3,
)
```

```text
  1 markers/cluster -> 13 genes
  2 markers/cluster -> 21 genes
  3 markers/cluster -> 33 genes
  5 markers/cluster -> 52 genes
 10 markers/cluster -> 92 genes
 25 markers/cluster -> 231 genes
 50 markers/cluster -> 456 genes
 75 markers/cluster -> 681 genes
```

## Linked Landscape, Clustergram, and Enrich

- Click a column (cluster) label to highlight that cluster in the Landscape and
  send its top marker genes to Enrich.
- Click a gene (row) label to show that gene's expression in the Landscape.
- Select a dendrogram cluster of genes to run enrichment on that gene set.
- Drag the DIM slider to move between marker-ranked views and all genes.
- Use the ROW / COL dropdowns in the control panel to switch which category the
  bar plots summarize, and hover a category to locate it in the matrix.
- Annotate: select columns or rows (e.g. from a dendrogram) and assign a
  `cell_type` or `info` category. Annotations are colored in the matrix and
  summarized in the category bars.

```python
linked_widgets = dega.viz.spatial_clustergram(
    landscape,
    cgm,
    enrich=True,
)
```

```python
linked_widgets
```

*Output: an interactive widget, shown on the notebook's page.*

## Sub-clustering Goblet cells along the crypt axis

Leiden cluster 4 (Goblet / mucin-secreting epithelial cells, 15,613 cells) lines the
colonic crypts. Re-clustering these cells reveals epithelial states that may vary along the
crypt axis. The ordering below is a working interpretation to check against
tissue position and the full expression signatures.

The sub-clusters were calculated from cluster 4's raw counts:

```python
goblet = sc.AnnData(adata[adata.obs["leiden"] == "4"].layers["counts"].copy())
sc.pp.normalize_total(goblet)
sc.pp.log1p(goblet)
sc.tl.pca(goblet)
sc.pp.neighbors(goblet, n_neighbors=30, metric="correlation")
sc.tl.leiden(goblet, flavor="igraph", resolution=1.0, random_state=0)
sc.tl.umap(goblet, min_dist=0.5, spread=2, random_state=0)
# Sub-clusters are then relabeled 0, 1, 2, ... from largest to smallest.
```

Here the precomputed result is downloaded instead. It has the same cell barcodes
as `adata`, log-normalized expression in `X`, sub-clusters in `obs["leiden"]`, and
a sub-cluster UMAP.

Sub-clusters 3 and 6 remain excluded from this working selection. They retain
Goblet-marker expression, so this exclusion needs review and is not a validated
cell-type annotation. The remaining nine sub-clusters keep their original
Leiden labels and UMAP coordinates.

```python
GOBLET_FILENAME = "cluster-4_sub-cluster.h5ad"
CRYPT_COLORS_FILENAME = "Meta_crypt_clusters_with_vivid_colors.csv"

EXCLUDED_SUB_CLUSTERS = ["3", "6"]

goblet = sc.read_h5ad(data_dir / GOBLET_FILENAME)
goblet = goblet[~goblet.obs["leiden"].isin(EXCLUDED_SUB_CLUSTERS)].copy()
goblet.obs["leiden"] = goblet.obs["leiden"].cat.remove_unused_categories()

goblet.obs["leiden"].value_counts()
```

```text
leiden
0     2224
1     2077
2     1815
4     1738
5     1498
7     1086
8      781
9      731
10     595
Name: count, dtype: int64
```

### A speculative crypt orientation

The sub-clusters are given a working order from the crypt base to the surface
(`CRYPT_ORDER` below). This orientation is speculative: check it against tissue
position and the full signatures in the Clustergram. `crypt_depth` is an ordinal
label (9 at the proposed base to 1 at the surface), not a measured distance, and
the colors are a display gradient. Sub-clusters 7 and 9 occupy separate crypts,
so their positions on the axis are uncertain.

```python
# The CSV supplies the display gradient used by the spatial widgets.
crypt_palette = pd.read_csv(data_dir / CRYPT_COLORS_FILENAME)["color_hex"]
CRYPT_ORDER = ["10", "0", "5", "1", "8", "4", "2", "7", "9"]

crypt = pd.DataFrame(
    {
        "crypt_depth": range(len(CRYPT_ORDER), 0, -1),  # Working ordinal labels.
        "color": crypt_palette.to_numpy(),
    },
    index=pd.Index(CRYPT_ORDER, name="sub_cluster"),
)

# Store the gradient as Scanpy's palette (one color per sub-cluster, in category
# order) so the Landscape and Clustergram all use it.
sub_clusters = goblet.obs["leiden"].cat.categories
goblet.uns["leiden_colors"] = crypt.loc[sub_clusters, "color"].tolist()
```

### Sub-cluster signatures and marker genes

The sub-clusters are summarized in an AnnData, the same way as the
clusters above. Raw counts come from the main `adata`, which has the same cells
and genes. This Clustergram retains the full gene space: use its DIM slider
(0 = all genes) to explore it.

Each sub-cluster's `crypt_depth` is added as a numeric column attribute.
Double-click its label in the Clustergram to order the sub-clusters from the
crypt base (left) to the surface (right).

Genes get the same attribute: after the marker ranking, each gene takes the
depth of its best-scoring sub-cluster (`var["leiden_marker"]`). Double-click the
row attribute label to order marker genes from the crypt base (top) to the
surface (bottom). Genes without a marker score have depth 0.

```python
goblet.layers["counts"] = adata[goblet.obs_names, goblet.var_names].layers["counts"]

goblet_signatures = sc.get.aggregate(goblet, by="leiden", func=["sum", "count_nonzero"], layer="counts")
goblet_signatures.obs["n_cells"] = goblet_signatures.obs["leiden"].map(goblet.obs["leiden"].value_counts()).astype(int)
goblet_signatures.X = goblet_signatures.layers["sum"].astype("float32")
goblet_signatures.layers["fraction_expressing"] = (
    goblet_signatures.layers["count_nonzero"] / goblet_signatures.obs["n_cells"].to_numpy()[:, None]
)
sc.pp.normalize_total(goblet_signatures, target_sum=1_000_000)
sc.pp.log1p(goblet_signatures)
palette = pd.Series(goblet.uns["leiden_colors"], index=goblet.obs["leiden"].cat.categories)
goblet_signatures.obs["color"] = goblet_signatures.obs["leiden"].map(palette)
goblet_signatures.uns["leiden_colors"] = palette.loc[goblet_signatures.obs["leiden"]].tolist()

# Test cell-level log-normalized expression, retaining ranks for every gene.
sc.tl.rank_genes_groups(goblet, groupby="leiden", method="t-test",
                       use_raw=False, n_genes=goblet.n_vars)
goblet_signatures.uns["rank_genes_groups"] = goblet.uns["rank_genes_groups"]
markers = sc.get.rank_genes_groups_df(goblet, group=None)
# Color each gene by the cluster where its marker score is highest.
best_group = markers.sort_values("scores", ascending=False).drop_duplicates("names").set_index("names")["group"]
goblet_signatures.var["leiden_marker"] = pd.Categorical(
    best_group.reindex(goblet_signatures.var_names), categories=goblet.obs["leiden"].cat.categories,
)

# Map the working crypt order onto both sub-clusters and their marker genes.
goblet_signatures.obs["crypt_depth"] = goblet_signatures.obs["leiden"].map(crypt["crypt_depth"]).astype(int)
goblet_signatures.var["crypt_depth"] = (
    goblet_signatures.var["leiden_marker"].astype(object).map(crypt["crypt_depth"]).fillna(0).astype(int)
)

mat_goblet = dega.clust.Matrix(
    goblet_signatures, col_attr=["leiden", "crypt_depth"], row_attr=["leiden_marker", "crypt_depth"],
    col_entity={"entity": "cell", "attr": "leiden"},
)
mat_goblet.set_size_matrix(ad.AnnData(
    goblet_signatures.layers["fraction_expressing"], obs=goblet_signatures.obs.copy(), var=goblet_signatures.var.copy(),
))
mat_goblet.norm("row", by="zscore")
mat_goblet.cluster(view="rank_genes_groups", levels=marker_levels)

cgm_goblet = dega.viz.Clustergram(
    matrix=mat_goblet,
    width=450,
    height=500,
    rank_dim=3,
)
```

### Goblet sub-clusters in the tissue

Only the retained cells are colored in this Landscape. Under the proposed
orientation, purple indicates the crypt base and yellow the surface; the green crypts in
the upper region are sub-clusters 7 and 9. Click a sub-cluster
column in the Clustergram to highlight its cells in the tissue and send its top
marker genes to Enrich. In the Landscape, switch to the UMAP view to see the
sub-cluster embedding.

```python
landscape_goblet = dega.viz.Landscape(
    technology="Visium-HD",
    base_url=base_url,
    height=600,
    max_tiles_to_view=10,
    adata=goblet,
)

goblet_widgets = dega.viz.spatial_clustergram(
    landscape_goblet,
    cgm_goblet,
    enrich=True,
)
```

```python
goblet_widgets
```

*Output: an interactive widget, shown on the notebook's page.*
