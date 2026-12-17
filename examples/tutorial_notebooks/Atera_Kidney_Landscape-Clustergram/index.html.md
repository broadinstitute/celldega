> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Atera_Kidney_Landscape-Clustergram/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/tutorial_notebooks/Atera_Kidney_Landscape-Clustergram.ipynb>.

# Atera kidney: default clusters and glomerular gradients

Compare the dataset's **28 default Leiden clusters** in a linked Landscape–dotplot Clustergram, then measure how cell-type composition changes with distance from **podocyte-defined glomerular footprints**.

<div style="max-width: 900px; margin: 0 auto;">
<div style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden;">
<iframe src="https://www.youtube.com/embed/cVKc2mcMqSA" title="Atera human kidney tutorial in Celldega"
  style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0;"
  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
  referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
</div>
</div>

<p style="text-align: center;"><a href="https://www.youtube.com/watch?v=cVKc2mcMqSA">Watch on YouTube</a></p>

Default cluster **16** contains **5,172 cells**, 96.7% with a supplied Podocyte annotation. We use its spatial nodules as candidate glomeruli, then summarize the supplied **Azimuth coarse cell types** inside and around them. The gradient uses all 399,120 cell centroids, including cells without a default cluster.

The workflow uses **AnnData, GeoDataFrames, Scanpy, and the neighborhood module's geometry functions**. There are no collection classes, inline helper functions, signature caches, or sub-clustering steps. Manual category tracks are disabled in the linked default-cluster view.

The data are the public [Atera WTA FFPE human non-diseased kidney dataset](https://www.10xgenomics.com/datasets/atera-wta-ffpe-human-nd-kidney) from 10x Genomics, with over 1 billion transcripts. Use the `dega` environment on the `atera_preprocess` branch. [DegaFiles are on GitHub](https://github.com/broadinstitute/Celldega_Atera_v1_WTA_Kidney_non_diseased_FFPE); [annotated raw counts are on Hugging Face](https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/blob/main/Atera_v1_WTA_Kidney_non_diseased_FFPE.h5ad). The count file is 1.31 GiB; allow several GiB of memory.

```python
from pathlib import Path
from urllib.request import urlopen
import warnings

import anndata as ad
import celldega as dega
import geopandas as gpd
import matplotlib.colors as mcolors
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import scanpy as sc
from pandas.errors import PerformanceWarning
from matplotlib.ticker import PercentFormatter
from shapely import union_all
from shapely.geometry import Point, Polygon

# Scanpy 1.10 can emit pandas fragmentation warnings while assembling ranks.
warnings.filterwarnings("ignore", category=PerformanceWarning, module=r"scanpy\.tools\._rank_genes_groups")
```

```python
SAMPLE = "Atera_v1_WTA_Kidney_non_diseased_FFPE"
ANNDATA_URL = f"https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/resolve/main/{SAMPLE}.h5ad"
DATA_REVISION = "3a46ab4db67821eef3b8ff8d1c3704fb7b3bb48f"
BASE_URL = f"https://raw.githubusercontent.com/broadinstitute/Celldega_{SAMPLE}/{DATA_REVISION}"
MIN_CELLS = 100
SEED = 0

# Reuse the supplied count file in a checkout, or download it under ./data.
cwd = Path.cwd().resolve()
repo = next((p for p in [cwd, *cwd.parents] if (p / "pyproject.toml").is_file()), None)
data_dir = (repo / "notebooks/data/atera_data" if repo else cwd / "data") / SAMPLE
data_dir.mkdir(parents=True, exist_ok=True)
source = sc.read(data_dir / f"{SAMPLE}.h5ad", backed="r", backup_url=ANNDATA_URL)
counts = source.obs["leiden"].value_counts()
cells = source[source.obs["leiden"].isin(counts[counts >= MIN_CELLS].index)].to_memory()
# A small, expression-free AnnData holds all cells for the spatial analysis.
spatial_cells = ad.AnnData(obs=source.obs[["leiden", "azimuth_coarse"]].copy())
# These supplied Atera centroids are already in microns, not image pixels.
spatial_cells.obsm["spatial"] = source.obs[["centroid_column", "centroid_row"]].to_numpy()
source.file.close()
print(f"{cells.n_obs:,} cells; {cells.obs['leiden'].nunique()} default clusters")

with urlopen(f"{BASE_URL}/micron_to_image_transform.csv") as response:
    transform = np.loadtxt(response)
```

```text
398,873 cells; 28 default clusters
```

### Cell-type context for the default clusters

The supplied Azimuth coarse labels provide a guide to a few default clusters:

| Default cluster(s) | Main supplied cell-type annotation |
|---|---|
| 2 | B cells (76.9%) |
| 11 | Macrophages (77.9%) |
| 15 | T cells (65.9%) |
| **16** | **Podocytes (96.7%)**, used for glomerular footprints below |
| 21, 22, 24 | Proximal-tubule epithelial cells (95–100%) |
| 13 | Endothelial cells (94.6%) |

These annotations describe cluster composition; they do not rename or independently validate the default clusters.

## Wide Landscape overview

Explore the full tissue and its original default clusters. This full-width Landscape
is a separate widget from the linked views below, so their selections and resizing
leave this overview independent.

```python
wide_landscape = dega.viz.Landscape(
    technology="Xenium", base_url=BASE_URL, transform=transform,
    dataset_name="Atera kidney — overview", width=0, height=800,
    max_tiles_to_view=25,
)
wide_landscape.layout.width = "100%"
wide_landscape
```

*Output: an interactive widget, shown on the notebook's page.*

### Look up cells with Yearbook

Yearbook shows a grid of portraits centered on individual cells, using the same default clusters as the Landscape above. Query by **cluster**, **gene**, or both: a cluster query samples its cells, and adding a gene ranks them by expression, highest first. This example starts with cluster **16** (podocytes) ranked by **NPHS2**. Change the cluster or gene in the Yearbook controls to look up other cells.

```python
yearbook = dega.viz.Yearbook(
    name="kidney_yearbook",
    base_url=BASE_URL,
    front_end_query={
        "cluster": {"attr": "cluster", "value": "16"},
        "gene": "NPHS2",
        "max_cells": 60,
    },
    rows=2, cols=6, portrait_size_um=50,
    dataset_name="Atera kidney — cell yearbook", width=0, height=520,
)
yearbook.layout.width = "100%"
```

```python
yearbook
```

*Output: an interactive widget, shown on the notebook's page.*

## Default cluster signatures

All 28 default clusters pass the 100-cell minimum: **398,873 labeled cells**; 247 unlabeled cells are excluded from the linked views. `cells.X` contains raw counts, and its original Leiden colors match the DegaFiles.

First aggregate counts and detection fractions into a clusters × genes AnnData. Dot colors will show **log1p CPM**, z-scored per gene; dot sizes will show the **fraction of cells expressing** each gene.

```python
signatures = sc.get.aggregate(cells, by="leiden", func=["sum", "count_nonzero"])
signatures.obs["n_cells"] = cells.obs["leiden"].value_counts().reindex(signatures.obs_names)
signatures.X = signatures.layers["sum"].astype(np.float32)
signatures.layers["fraction_expressing"] = (
    signatures.layers["count_nonzero"] / signatures.obs["n_cells"].to_numpy()[:, None]
)
sc.pp.normalize_total(signatures, target_sum=1e6)
sc.pp.log1p(signatures)
colors = dict(zip(cells.obs["leiden"].cat.categories, cells.uns["leiden_colors"]))
signatures.obs["color"] = [colors[cluster] for cluster in signatures.obs_names]
```

Rank markers on log-normalized cells with `sc.tl.rank_genes_groups`. For a manageable demo, sample up to **2,000 cells per default cluster** (54,558 cells in total). The expression summaries above still use all cells. Store Scanpy's result directly in `signatures.uns` for the Clustergram's marker-ranked views.

```python
rng = np.random.default_rng(SEED)
sampled = np.concatenate([
    rng.choice(indices, min(len(indices), 2_000), replace=False)
    for indices in cells.obs.groupby("leiden", observed=True).indices.values()
])
ranked = ad.AnnData(
    cells.X[sampled].astype(np.float32),
    obs=cells.obs.iloc[sampled][["leiden"]].copy(),
    var=pd.DataFrame(index=cells.var_names),
)
sc.pp.normalize_total(ranked, target_sum=10_000)
sc.pp.log1p(ranked)
sc.tl.rank_genes_groups(ranked, groupby="leiden", method="t-test", n_genes=ranked.n_vars)
signatures.uns["rank_genes_groups"] = ranked.uns["rank_genes_groups"]
print(f"Ranked {ranked.n_obs:,} cells across {signatures.n_obs} clusters")
del ranked
```

```text
Ranked 54,558 cells across 28 clusters
```

## Linked default-cluster view

Pass the signatures AnnData to `Matrix`, and a second AnnData with detection fractions to `set_size_matrix`. Click a gene row to show spatial expression, or a cluster column to select its cells. The DIM slider changes the number of top markers per cluster; all 18,049 genes remain available.

```python
matrix = dega.clust.Matrix(
    signatures, col_attr=["leiden"], col_entity={"entity": "cell", "attr": "leiden"},
)
matrix.set_size_matrix(ad.AnnData(
    signatures.layers["fraction_expressing"], obs=signatures.obs.copy(), var=signatures.var.copy(),
))
matrix.norm("row", by="zscore")
matrix.cluster(view="rank_genes_groups", levels=[1, 2, 3, 5, 10, 25, 50, 75])
clustergram = dega.viz.Clustergram(
    matrix=matrix, width=450, height=500, rank_dim=3,
    manual_row_cat=False, manual_col_cat=False,
)
landscape = dega.viz.Landscape(
    technology="Xenium", base_url=BASE_URL, transform=transform,
    adata=cells, cell_attr=["leiden", "azimuth_coarse"], cluster_attr="leiden",
    dataset_name="Atera kidney — default clusters", height=600, max_tiles_to_view=25,
)
widgets = dega.viz.spatial_clustergram(landscape, clustergram, enrich=True)
```

```python
widgets
```

*Output: an interactive widget, shown on the notebook's page.*

## Podocyte-defined glomerular footprints

Use `dega.nbhd.alpha_shape` on cluster 16 at an **inverse-alpha scale of 40 µm**. Fill enclosed holes so the footprint includes the nodule interior, union any nested components, and retain components supported by **at least 10 podocytes**. These are candidate footprints, not histologically segmented glomeruli; the scale and support cutoff are exploratory settings.

At these settings, **119 footprints** contain **4,430 of the 5,172 seed cells**. The other seed cells do not define a retained footprint, but remain eligible for the composition counts.

`SEED_CLUSTERS` is a list so you can add other default clusters. Start with `["16"]`: including a broadly distributed endothelial or stromal cluster without a spatial restriction can connect unrelated regions.

```python
SEED_CLUSTERS = ["16"]  # Add other default cluster IDs after inspecting their spatial specificity.
INV_ALPHA_UM = 40
MIN_SEED_CELLS = 10
BIN_WIDTH_UM = 25
MAX_DISTANCE_UM = 200
CELL_TYPE = "azimuth_coarse"  # Change to "leiden" to summarize default clusters instead.

xy = spatial_cells.obsm["spatial"]
points = gpd.GeoDataFrame(
    spatial_cells.obs.copy(), geometry=gpd.points_from_xy(xy[:, 0], xy[:, 1]),
)
seed_cells = points[points["leiden"].isin(SEED_CLUSTERS)]
shape = dega.nbhd.alpha_shape(xy[points["leiden"].isin(SEED_CLUSTERS)], inv_alpha=INV_ALPHA_UM)
filled = union_all([Polygon(polygon.exterior) for polygon in shape.geoms])
glomeruli = gpd.GeoDataFrame(geometry=[filled]).explode(index_parts=False).reset_index(drop=True)
hits = seed_cells.sjoin(glomeruli, predicate="intersects")
glomeruli["n_seed_cells"] = hits["index_right"].value_counts().reindex(glomeruli.index, fill_value=0)
glomeruli = glomeruli[glomeruli["n_seed_cells"] >= MIN_SEED_CELLS].reset_index(drop=True)
glomeruli["name"] = [f"glomerulus_{i + 1}" for i in range(len(glomeruli))]
print(f"{len(glomeruli)} footprints; {glomeruli['n_seed_cells'].sum():,} seed cells inside")
```

```text
119 footprints; 4,430 seed cells inside
```

## Distance bands in a GeoDataFrame

`dega.nbhd.calc_gradient` returns **25 µm bands**, measured from the footprint **boundary**: negative distances are inside, positive distances are outside, up to **200 µm**. It unions the footprints before buffering, so neighboring glomeruli do not double-count the same surrounding tissue. Outward bands are clipped to a tissue alpha shape built from all cell centroids (inverse alpha 200 µm).

The resulting `rings` is a plain GeoDataFrame. The spatial check below shows the whole section and a zoom near its center. Black outlines delimit footprints; red bands lie inside and blue bands outside.

```python
rings = dega.nbhd.calc_gradient(
    glomeruli, direction="both", bin_width=BIN_WIDTH_UM, max_dist=MAX_DISTANCE_UM,
    clip_reference=spatial_cells, clip_alpha=200,
)
rings["distance_um"] = (rings["dist_start_um"] + rings["dist_end_um"]) / 2

fig, axes = plt.subplots(1, 2, figsize=(13, 5.5), layout="constrained")
for ax in axes:
    ax.scatter(xy[:, 0], xy[:, 1], s=0.05, color="#cccccc", rasterized=True)
    rings.plot(ax=ax, color=rings["color"], alpha=0.65, linewidth=0)
    glomeruli.boundary.plot(ax=ax, color="black", linewidth=0.5)
    ax.scatter(seed_cells.geometry.x, seed_cells.geometry.y, s=0.6, color="black")
    ax.set(aspect="equal", xlabel="x (µm)", ylabel="y (µm)")
axes[0].invert_yaxis()
axes[0].set_title(f"{len(glomeruli)} candidate glomerular footprints")
centers = glomeruli.geometry.centroid
focus = centers.loc[centers.distance(Point(xy.mean(axis=0))).idxmin()]
axes[1].set(xlim=(focus.x - 600, focus.x + 600), ylim=(focus.y + 600, focus.y - 600))
axes[1].set_title("Inside (red), outside (blue), seed cells (black)")
plt.show()
```

*Output: a figure, shown on the notebook's page.*

## Count cell types with a spatial join

Count each cell **once**, even on shared band boundaries: `intersects` includes hull vertices, and ties go to the more inward band. This matters because many seed podocytes are exactly on their footprint's boundary.

Use the supplied coarse annotations, keeping **uncertain and unassigned cells in the denominator**. No minimum cell-type size is imposed on the analysis. `population` is an AnnData with **bands × cell types**: proportions in `X`, integer counts in `layers["counts"]`, and distances and sample sizes in `obs`. Cell-to-band assignments remain in `spatial_cells.obs["glomerulus_band"]`; cells outside the analyzed region have missing assignments.

```python
assigned = points.sjoin(
    rings[["name", "dist_start_um", "geometry"]], predicate="intersects",
).sort_values("dist_start_um", kind="stable")
assigned = assigned[~assigned.index.duplicated(keep="first")]
assigned["cell_type"] = assigned[CELL_TYPE].astype(object).fillna("Unassigned")
counts = pd.crosstab(assigned["name"], assigned["cell_type"]).reindex(rings["name"], fill_value=0)
population = ad.AnnData(
    X=counts.to_numpy(dtype=np.float32),
    obs=rings.drop(columns="geometry").set_index("name"),
    var=pd.DataFrame(index=counts.columns),
)
population.obs["n_cells"] = counts.sum(axis=1)
population.layers["counts"] = counts.to_numpy(dtype=np.int32)
population.X = counts.div(population.obs["n_cells"].replace(0, np.nan), axis=0).fillna(0).to_numpy(dtype=np.float32)
population.uns["gradient"] = dict(
    seed_clusters=SEED_CLUSTERS, inv_alpha_um=INV_ALPHA_UM, min_seed_cells=MIN_SEED_CELLS,
    bin_width_um=BIN_WIDTH_UM, max_distance_um=MAX_DISTANCE_UM, cell_type=CELL_TYPE,
    clip_alpha_um=200, boundary_ties="more inward band",
)
spatial_cells.obs["glomerulus_band"] = pd.Categorical(
    assigned["name"].reindex(spatial_cells.obs_names), categories=population.obs_names, ordered=True,
)
print(f"{len(assigned):,} unique cells across {population.n_obs} bands and {population.n_vars} cell types")
population.obs[["dist_start_um", "dist_end_um", "n_cells"]]
```

```text
149,833 unique cells across 11 bands and 52 cell types
```

```text
                    dist_start_um  dist_end_um  n_cells
name                                                   
in (-50~-75) µm               -75          -50      286
in (-25~-50) µm               -50          -25     2928
in (0~-25) µm                 -25            0     9015
out (+0~+25) µm                 0           25     9038
out (+25~+50) µm               25           50    15159
out (+50~+75) µm               50           75    17290
out (+75~+100) µm              75          100    18527
out (+100~+125) µm            100          125    19254
out (+125~+150) µm            125          150    19631
out (+150~+175) µm            150          175    19530
out (+175~+200) µm            175          200    19175
```

## Cell-type composition versus distance

For display only, retain cell types reaching **2% in any band** and combine the remaining types into **Other**. All individual categories remain in `population`. The upper panel shows the number of cells supporting each estimate; the lower panel shows proportions. Zero marks the footprint boundary.

These are pooled, cell-weighted proportions from one section, not averages over glomeruli or biological replicates. Deep inward bands sample only the larger footprints. Podocyte enrichment at the boundary is partly built into how the footprints were defined.

```python
proportions = population.to_df()
visible = proportions.max() >= 0.02
plot_df = proportions.loc[:, visible].copy()
plot_df["Other"] = proportions.loc[:, ~visible].sum(axis=1)
palette = dict(zip(plot_df.columns, [
    mcolors.to_hex(color) for color in plt.get_cmap("tab20")(np.linspace(0, 1, plot_df.shape[1]))
]))
palette.update({"Coarse Not Confidently Annotated": "#bdbdbd", "Unassigned": "#e0e0e0", "Other": "#707070"})

fig, axes = plt.subplots(
    2, 1, figsize=(12, 7), sharex=True, gridspec_kw={"height_ratios": [1, 4]}, layout="constrained",
)
x = population.obs["distance_um"].to_numpy()
axes[0].bar(x, population.obs["n_cells"], width=BIN_WIDTH_UM * 0.92, color="#707070")
axes[0].set(ylabel="Cells", title="Cell-type composition across the glomerular boundary")
bottom = np.zeros(len(plot_df))
for cell_type in plot_df:
    label = cell_type.replace("Renal epithelial cell - ", "").replace("Coarse Not Confidently Annotated", "Not confidently annotated")
    axes[1].bar(x, plot_df[cell_type], bottom=bottom, width=BIN_WIDTH_UM, color=palette[cell_type], label=label)
    bottom += plot_df[cell_type].to_numpy()
for ax in axes:
    ax.axvline(0, color="black", linestyle="--", linewidth=1)
axes[1].set(
    xlabel="Distance from footprint boundary (µm): inside ← 0 → outside", ylabel="Cell composition",
    ylim=(0, 1), xlim=(population.obs["dist_start_um"].min(), MAX_DISTANCE_UM),
)
axes[1].yaxis.set_major_formatter(PercentFormatter(1))
axes[1].legend(bbox_to_anchor=(1.01, 1), loc="upper left", frameon=False, fontsize=9)
plt.show()
```

*Output: a figure, shown on the notebook's page.*

## Linked Landscape–Composition view

`Composition` accepts an AnnData directly. Set `col_entity="nbhd"` so its distance-band columns select the matching GeoDataFrame geometries in a **separate Landscape**. The row entity names the cell-type attribute shared with that Landscape; clicking a stacked segment highlights its cell type and distance band together.

`cluster=False` preserves distance order. The distance and cell-count tracks expose each band's metadata, and the PROP/COUNTS toggle compares proportions with cell counts. Cell colors match the static plot, including the display-only **Other** group. The complete, uncollapsed analysis remains in `population`. The wide overview and default-cluster view above stay independent.

```python
display_population = ad.AnnData(
    X=plot_df.to_numpy(dtype=np.float32), obs=population.obs.copy(), var=pd.DataFrame(index=plot_df.columns),
)
cell_types = spatial_cells.obs[CELL_TYPE].astype(object).fillna("Unassigned")
spatial_cells.obs["gradient_cell_type"] = pd.Categorical(
    cell_types.where(cell_types.isin(proportions.columns[visible]), "Other"), categories=plot_df.columns,
)
spatial_cells.uns["gradient_cell_type_colors"] = [palette[name] for name in plot_df.columns]
composition = dega.viz.Composition(
    display_population, colors=palette, group_attrs=["distance_um", "n_cells"],
    row_entity={"entity": "cell", "attr": "gradient_cell_type"}, col_entity="nbhd",
    normalized=True, cluster=False, width=500, height=500,
    manual_row_cat=False, manual_col_cat=False, row_label_scale=0.6, col_label_scale=0.6,
)
gradient_landscape = dega.viz.Landscape(
    technology="Xenium", base_url=BASE_URL, transform=transform,
    adata=spatial_cells, cell_attr=["gradient_cell_type"], cluster_attr="gradient_cell_type",
    use_adata_3d_centroids=False, nbhd=rings, landscape_state="nbhd",
    dataset_name="Atera kidney — glomerular distance", height=600, max_tiles_to_view=25,
)
gradient_widgets = dega.viz.spatial_clustergram(gradient_landscape, composition)
gradient_widgets
```

*Output: an interactive widget, shown on the notebook's page.*

### Reading this run

There are **149,833 unique cells across 11 bands** (three inward and eight outward), with **52 supplied coarse labels** represented. The deepest band contains 286 cells; the other bands contain 2,928–19,631 cells.

Within **0–25 µm outside** the footprints, endothelial-labeled cells account for **16.3%**, proximal-tubule-labeled cells **3.9%**, and macrophages **7.0%**. At **175–200 µm outside**, those proportions are **8.3%**, **21.1%**, and **8.0%**, respectively. Endothelial labels reach **44.1%** in the deepest inward band. These changes describe the supplied annotations in this section; inspect the footprints and label confidence before interpreting them biologically.

The source counts, labels, and DegaFiles are unchanged. The following exports contain the full composition table, candidate footprints, distance bands, and an **expression-free** AnnData with cell coordinates and band assignments. They can be joined to the original expression AnnData by cell ID.

```python
output_dir = data_dir / "glomerulus_gradient"
output_dir.mkdir(exist_ok=True)
population.write_h5ad(output_dir / "glomerulus_composition.h5ad")
spatial_cells.write_h5ad(output_dir / "glomerulus_spatial_annotations.h5ad", compression="gzip")
glomeruli.to_parquet(output_dir / "glomerular_footprints.parquet")
rings.to_parquet(output_dir / "glomerulus_distance_bands.parquet")
fig.savefig(output_dir / "glomerulus_composition.png", dpi=180, bbox_inches="tight")
output_dir
```

```text
PosixPath('/Users/feni/Documents/celldega/notebooks/data/atera_data/Atera_v1_WTA_Kidney_non_diseased_FFPE/glomerulus_gradient')
```
