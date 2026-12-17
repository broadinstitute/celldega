> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Xenium_HCRC_Cohort_Hextile_Niches/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/tutorial_notebooks/Xenium_HCRC_Cohort_Hextile_Niches.ipynb>.

# Xenium colorectal cancer cohort: niches from hexagonal neighborhoods

A **niche** is a kind of place in a tissue, told by the cells found there together. This notebook finds the niches of a cohort: three Xenium sections of human colorectal cancer, from three patients (P1, P2 and P5), whose cells share one clustering. It

1. names the shared clusters with twelve high-level **cell types**, from marker genes,
2. covers every section with 100 µm **hexagons** and counts the cells of each type in each hexagon,
3. keeps the hexagons of all three sections, with their composition, in one [`NeighborhoodCollection`](https://broadinstitute.github.io/celldega/python/nbhd/api/),
4. **clusters the hexagons** of the whole cohort by composition, so that a niche means the same thing in every section, and gives the niches tentative names,
5. shows the niches across the cohort in a **group landscape**, linked to a Clustergram of niches by cell types,
6. draws one section's hexagons as **neighborhoods** in a Landscape, linked to a plot of what each niche is made of.

It continues from the [cohort tutorial](https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich/), which shows the same sections by their cell clusters. Besides Celldega it needs scikit-learn for the clustering (`pip install scikit-learn`; Scanpy installs it too).

**Data** (all public):

| What | Where |
|---|---|
| DegaFiles of each section (images, cells and their positions, transcripts, expression) | GitHub: [P1](https://github.com/broadinstitute/celldega_Xenium_V1_Human_Colon_Cancer_P1_CRC_Add_on_FFPE_outs), [P2](https://github.com/broadinstitute/celldega_Xenium_V1_Human_Colon_Cancer_P2_CRC_Add_on_FFPE_outs), [P5](https://github.com/broadinstitute/celldega_Xenium_V1_Human_Colon_Cancer_P5_CRC_Add_on_FFPE_outs) |
| One AnnData for the cohort (891,691 cells, 422 genes, shared Leiden clusters) | Hugging Face: [`Celldega_Supporting_Data`](https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/tree/main/Xenium_V1_Human_Colon_Cancer_P1-P2-P5) (189 MB) |

[Use your own cohort](#use-your-own-cohort) at the end lists what to change for other data.

```python
import re
import tempfile
from importlib.metadata import version
from pathlib import Path
from urllib.request import urlretrieve

import anndata as ad
import celldega as dega
import geopandas as gpd
import numpy as np
import pandas as pd
from sklearn.cluster import KMeans

pd.set_option("display.max_colwidth", 120)  # show the tables' longer cells whole

# Group landscapes (the Landscape's `grid`) need Celldega 0.30.0 or newer.
installed = tuple(int(x) for x in re.findall(r"\d+", version("celldega"))[:3])
if installed < (0, 30, 0):
    raise RuntimeError(
        f"This notebook needs celldega>=0.30.0 but {version('celldega')} is installed. "
        'Run: pip install -U "celldega>=0.30.0", then restart the kernel.'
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
CLUSTERS = "leiden"  # the obs column that holds the shared cell clusters

# High-level cell types and the marker genes that tell them, all in the Xenium
# human colon panel. Each cluster takes the type whose markers it expresses most.
MARKERS = {
    "Tumor cell": ["MYC", "AXIN2", "RNF43", "LGR5", "SOX9", "CDCA7"],
    "Colonocyte": ["CA1", "CA4", "SLC26A3", "GUCA2A", "AQP8", "CEACAM7"],
    "Goblet": ["CLCA1", "ITLN1", "REG4", "SPDEF", "ATOH1", "RETNLB"],
    "Fibroblast": ["PDGFRA", "MMP2", "VCAN", "GREM1", "FAP", "BMP4"],
    "Smooth muscle": ["DES", "ACTA2", "TAGLN"],
    "Endothelial": ["PECAM1", "VWF", "CDH5", "PLVAP"],
    "T cell": ["CD3E", "CD3D", "CD2", "CD8A"],
    "B cell": ["MS4A1", "BANK1", "PAX5", "FCRL1"],
    "Plasma cell": ["MZB1", "TNFRSF17", "DERL3"],
    "Macrophage": ["CD68", "CD163", "C1QA", "MRC1"],
    "Neutrophil": ["S100A12", "MCEMP1", "IL1B", "IL1RN"],
    "Neural": ["S100B", "PRPH", "SCG2", "CALB2"],
}
# One color per cell type: reds and oranges for the epithelium, greens and
# brown for the stroma, blues, purple and pink for the immune cells.
CELL_TYPE_COLORS = dict(
    zip(
        MARKERS,
        ["#d62728", "#ff7f0e", "#ffbb78", "#2ca02c", "#98df8a", "#8c564b"]
        + ["#1f77b4", "#aec7e8", "#9467bd", "#17becf", "#e377c2", "#7f7f7f"],
    )
)

# The neighborhoods and the niches.
HEX_DIAMETER_UM = 100  # a hexagon, corner to corner
MIN_CELLS = 10  # hexagons with fewer cells are left out
N_NICHES = 9  # how many niches to find
```

## Cells, clusters and positions

The AnnData holds the cells of all three sections, named `<section>_<cell>`, with each cell's section in `obs["dataset"]` and its shared Leiden cluster in `obs["leiden"]`. It is downloaded once (189 MB) and kept in the system temp folder.

Neighborhoods need each cell's position, which this AnnData does not have. Each section's DegaFiles do: `cell_metadata.parquet` gives every cell's centroid in image pixels, and `micron_to_image_transform.csv` is the matrix that takes microns to those pixels, so its inverse gives microns. The positions go in `obsm["spatial"]`, where Celldega's neighborhood functions look for them. Each section keeps its own coordinates: two cells of different sections can have the same position.

```python
cache = Path(tempfile.gettempdir()) / "celldega_examples"
local = cache / f"{ADATA_NAME}.h5ad"
if not local.is_file():
    local.parent.mkdir(parents=True, exist_ok=True)
    urlretrieve(ADATA_URL, local)
adata = ad.read_h5ad(local)


def fetch(section, relative):
    "Download one file of a section's DegaFiles into the cache, once."
    path = cache / ADATA_NAME / section / relative
    if not path.is_file():
        path.parent.mkdir(parents=True, exist_ok=True)
        urlretrieve(f"{COHORT.format(dataset=section)}/{relative}", path)
    return path


microns = np.empty((adata.n_obs, 2))
for section in SECTIONS:
    centroids = pd.read_parquet(fetch(section, "cell_metadata.parquet")).set_index("name")
    to_pixels = np.loadtxt(fetch(section, "micron_to_image_transform.csv"))
    rows = np.flatnonzero(adata.obs["dataset"] == section)
    names = adata.obs_names[rows].str.removeprefix(f"{section}_")
    pixels = np.vstack(centroids.loc[names, "geometry"])
    microns[rows] = (np.c_[pixels, np.ones(len(pixels))] @ np.linalg.inv(to_pixels).T)[:, :2]
adata.obsm["spatial"] = microns

pd.DataFrame(
    {
        "cells": [(adata.obs["dataset"] == section).sum() for section in SECTIONS],
        "width_um": [np.ptp(microns[adata.obs["dataset"] == section, 0]).round() for section in SECTIONS],
        "height_um": [np.ptp(microns[adata.obs["dataset"] == section, 1]).round() for section in SECTIONS],
    },
    index=SECTIONS,
)
```

```text
     cells  width_um  height_um
P1  289352    6647.0     6724.0
P2  331383    6464.0     7249.0
P5  270956    6674.0     6286.0
```

## Cell types from marker genes

The clusters are numbers, and a niche is easier to read as "tumor cells with neutrophils" than as "clusters 4 and 13". So each cluster is given one of twelve high-level cell types, from the marker genes in `MARKERS`, all of them in the Xenium panel.

A cell type's score in a cluster is the mean, over the type's markers, of the cluster's mean expression, z-scored across the clusters. Each cluster takes the type with the highest score. The table lists the markers, the clusters given each type, and the number of cells.

```python
genes = [gene for markers in MARKERS.values() for gene in markers]
expression = pd.DataFrame(adata[:, genes].X.toarray(), columns=genes)
means = expression.groupby(adata.obs[CLUSTERS].to_numpy(), observed=True).mean()
z = (means - means.mean()) / means.std()  # each gene across the clusters
scores = pd.DataFrame({cell_type: z[markers].mean(axis=1) for cell_type, markers in MARKERS.items()})

cluster_type = scores.idxmax(axis=1)
cell_types = list(MARKERS)
adata.obs["cell_type"] = pd.Categorical(
    adata.obs[CLUSTERS].astype(str).map(cluster_type), categories=cell_types
)

pd.DataFrame(
    {
        "marker_genes": {cell_type: ", ".join(markers) for cell_type, markers in MARKERS.items()},
        "clusters": {
            cell_type: ", ".join(sorted(cluster_type.index[cluster_type == cell_type], key=int))
            for cell_type in cell_types
        },
        "cells": adata.obs["cell_type"].value_counts(sort=False),
    }
)
```

```text
                                           marker_genes       clusters   cells
Tumor cell         MYC, AXIN2, RNF43, LGR5, SOX9, CDCA7  0, 1, 4, 8, 9  356788
Colonocyte     CA1, CA4, SLC26A3, GUCA2A, AQP8, CEACAM7             14   24532
Goblet         CLCA1, ITLN1, REG4, SPDEF, ATOH1, RETNLB              5   66234
Fibroblast         PDGFRA, MMP2, VCAN, GREM1, FAP, BMP4      2, 15, 16  105871
Smooth muscle                         DES, ACTA2, TAGLN             12   31802
Endothelial                    PECAM1, VWF, CDH5, PLVAP              6   65632
T cell                            CD3E, CD3D, CD2, CD8A              3   72485
B cell                        MS4A1, BANK1, PAX5, FCRL1             11   39022
Plasma cell                       MZB1, TNFRSF17, DERL3             10   39632
Macrophage                      CD68, CD163, C1QA, MRC1              7   59383
Neutrophil                 S100A12, MCEMP1, IL1B, IL1RN             13   27912
Neural                         S100B, PRPH, SCG2, CALB2             17    2398
```

Tumor cell takes five clusters. The cohort tutorial finds each of them in one patient (0 and 4 in P2, 1 in P5, 8 and 9 in P1): every tumor makes clusters of its own, and the cell type puts them under one name, so that a tumor niche can be the same niche in each patient.

The labels are a first reading of the clusters, enough to name niches by. The next table gives each cluster's score and its runner-up. Three labels are less certain than the rest:

- **Cluster 15** (Fibroblast) scores nearly as high for Goblet. Its cells have few transcripts (a median of 31, in `obs["n_counts"]`), and it likely holds stromal cells of the mucosa that pick up transcripts of the epithelium beside them.
- **Cluster 1** (Tumor cell) has the lowest score: it expresses the tumor markers less than the other tumor clusters do, and no other type's markers more than the average cluster.
- **Cluster 13** (Neutrophil) scores high, but on the fewest transcripts per cell of any cluster (a median of 21), and the panel has few genes specific to neutrophils.

```python
top_two = np.sort(scores.to_numpy(), axis=1)[:, -2:]
by_cluster = pd.DataFrame(
    {
        "cell_type": cluster_type,
        "score": top_two[:, 1].round(2),
        "runner_up": scores.apply(lambda row: row.nlargest(2).index[1], axis=1),
        "runner_up_score": top_two[:, 0].round(2),
        "cells": adata.obs[CLUSTERS].astype(str).value_counts(),
    }
).rename_axis("cluster")
by_cluster.loc[sorted(by_cluster.index, key=int)]
```

```text
             cell_type  score      runner_up  runner_up_score   cells
cluster                                                              
0           Tumor cell   1.76     Colonocyte            -0.23  101212
1           Tumor cell   0.51     Colonocyte            -0.25   80683
2           Fibroblast   2.35  Smooth muscle             0.37   73759
3               T cell   3.89         B cell             0.09   72485
4           Tumor cell   2.36     Colonocyte            -0.27   68299
5               Goblet   3.71     Tumor cell            -0.12   66234
6          Endothelial   3.75  Smooth muscle             0.61   65632
7           Macrophage   3.83     Neutrophil             0.44   59383
8           Tumor cell   1.29     Colonocyte            -0.06   55060
9           Tumor cell   0.89     Colonocyte            -0.12   51534
10         Plasma cell   3.97    Endothelial             0.45   39632
11              B cell   3.98         T cell             0.35   39022
12       Smooth muscle   3.58     Fibroblast            -0.09   31802
13          Neutrophil   3.90    Endothelial            -0.08   27912
14          Colonocyte   3.93         Goblet             0.79   24532
15          Fibroblast   0.66         Goblet             0.52   22199
16          Fibroblast   1.43     Macrophage             0.18    9913
17              Neural   4.00  Smooth muscle             0.37    2398
```

## Hexagons for every section

For each section, `dega.nbhd.generate_hextile` covers the tissue with hexagons, and `dega.nbhd.calc_nbhd_by_pop` counts the cells of each type in every hexagon and leaves out the hexagons with fewer than `MIN_CELLS` cells. A hexagon is named after its section (`P1_hex_82`), as the cells are, so the names stay unique across the cohort.

A spatial join then finds the hexagon each cell is in. That is how a cell gets its niche further down.

```python
tiles, counts, cell_hexagon = [], [], []
for section in SECTIONS:
    # This section's cells: positions and cell types, no expression.
    cells = adata[adata.obs["dataset"] == section, :0].copy()

    hexes = dega.nbhd.generate_hextile(cells, diameter=HEX_DIAMETER_UM)
    hexes["name"] = f"{section}_" + hexes["name"]
    hexes.index = hexes["name"].to_numpy()
    composition = dega.nbhd.calc_nbhd_by_pop(
        cells, hexes, category="cell_type", output="counts", min_cells=MIN_CELLS
    )
    hexes = hexes.loc[composition.obs_names].assign(dataset=section)

    points = gpd.GeoDataFrame(
        index=cells.obs_names, geometry=gpd.points_from_xy(*cells.obsm["spatial"].T)
    )
    inside = points.sjoin(hexes[["name", "geometry"]].reset_index(drop=True), predicate="within")

    tiles.append(hexes)
    counts.append(composition)
    cell_hexagon.append(inside["name"])

cell_hexagon = pd.concat(cell_hexagon)
print(f"{sum(len(t) for t in tiles):,} hexagons hold {len(cell_hexagon):,} of {adata.n_obs:,} cells")
```

```text
15,510 hexagons hold 883,993 of 891,691 cells
```

## One collection for the cohort

A `NeighborhoodCollection` is to neighborhoods what an AnnData is to cells: its observations are the neighborhoods, with their geometry, and each feature space calculated for them is a modality. Here it holds the hexagons of all three sections (`obs["dataset"]` says which) and one modality, `population`: hexagons by cell types, as counts. Each section's hexagons stay in that section's own coordinates.

```python
hexagons = dega.nbhd.NeighborhoodCollection(gdf=pd.concat(tiles), nbhd_type="hextile")
hexagons.add_mod("population", ad.concat(counts, merge="same", uns_merge="same"))
population = hexagons.mod["population"]  # hexagons x cell types, as counts

print(hexagons.mdata)
population.obs.groupby("dataset", observed=True)["n_cells"].agg(hexagons="size", median_cells="median")
```

```text
MuData object with n_obs × n_vars = 15510 × 12
  obs:	'neighborhood_id', 'name', 'dataset', 'neighborhood_type', 'method', 'area', 'area_um2', 'centroid_x', 'centroid_y'
  uns:	'celldega'
  1 modality
    population:	15510 × 12
      obs:	'neighborhood_id', 'name', 'dataset', 'neighborhood_type', 'method', 'area', 'area_um2', 'centroid_x', 'centroid_y', 'n_cells', 'cell_type'
      var:	'cell_type', 'entity_type'
      uns:	'category', 'output', 'axis_entities'
```

```text
         hexagons  median_cells
dataset                        
P1           4988          58.0
P2           5182          62.0
P5           5340          46.0
```

## Cluster the hexagons into niches

Each hexagon is described by the share of its cells of each type. K-means groups the hexagons of the whole cohort by those shares, after a square root that keeps the most common cell types from dominating (the Hellinger transform). Hexagons of different sections fall in the same niche when they hold the same mix of cells.

The niches are numbered by size (`N1` has the most hexagons), and the table gives each one's cell types, down to 5% of its cells.

```python
shares = population.to_df().div(population.obs["n_cells"], axis=0)

kmeans = KMeans(n_clusters=N_NICHES, n_init=10, random_state=0).fit(np.sqrt(shares))
by_size = pd.Series(kmeans.labels_).value_counts().index
number = {label: f"N{rank + 1}" for rank, label in enumerate(by_size)}
hexagons.obs["niche"] = [number[label] for label in kmeans.labels_]

# Niches x cell types: the cells of each type in each niche, and their shares.
niche_counts = population.to_df().groupby(hexagons.obs["niche"].to_numpy()).sum()
niche_counts = niche_counts.loc[[f"N{rank + 1}" for rank in range(N_NICHES)], cell_types]
niche_shares = niche_counts.div(niche_counts.sum(axis=1), axis=0)

pd.DataFrame(
    {
        "hexagons": hexagons.obs["niche"].value_counts(),
        "cell_types": {
            niche: ", ".join(f"{cell_type} {share:.0%}" for cell_type, share in row.nlargest(5).items() if share >= 0.05)
            for niche, row in niche_shares.iterrows()
        },
    }
).loc[niche_counts.index]
```

```text
    hexagons  \
N1      3733   
N2      2561   
N3      1738   
N4      1686   
N5      1609   
N6      1497   
N7      1482   
N8       890   
N9       314   

                                                                     cell_types  
N1                                                               Tumor cell 94%  
N2    Tumor cell 60%, Macrophage 10%, Endothelial 10%, T cell 7%, Fibroblast 7%  
N3                   Goblet 56%, Fibroblast 14%, Plasma cell 9%, Endothelial 5%  
N4  Endothelial 33%, Fibroblast 25%, Macrophage 12%, T cell 10%, Plasma cell 8%  
N5   Smooth muscle 54%, T cell 9%, Fibroblast 9%, Macrophage 9%, Endothelial 7%  
N6       T cell 29%, B cell 25%, Fibroblast 13%, Plasma cell 10%, Macrophage 8%  
N7                   Fibroblast 56%, Macrophage 14%, T cell 10%, Endothelial 6%  
N8    Colonocyte 54%, Fibroblast 14%, Plasma cell 10%, Goblet 7%, Macrophage 6%  
N9                                               Neutrophil 46%, Tumor cell 41%
```

## Name the niches

The names in `NICHES` are tentative, written by hand from the table above: a niche led by one cell type is named for the tissue that type makes, and a mix is named for its parts.

- **Tumor core** is nearly all tumor cells. **Tumor + stroma** mixes them with macrophages, endothelial cells, T cells and fibroblasts, and **Tumor + neutrophils** with neutrophils.
- **Goblet mucosa** and **Colonocyte mucosa** are the epithelium that is not tumor, with the fibroblasts and plasma cells around it: likely the lower and the upper parts of the crypts.
- **Vascular stroma**, **Fibrous stroma** and **Smooth muscle** are led by endothelial cells, fibroblasts and smooth muscle cells.
- **Lymphoid aggregate** holds T cells and B cells together.

The names follow the numbering, and the numbering follows the clustering: after a change to the data, the markers, the hexagons or `N_NICHES`, read the table again and rename.

The second table gives each section's makeup: the share of its hexagons in each niche.

```python
NICHES = {  # number: (tentative name, color)
    "N1": ("Tumor core", "#a50f15"),
    "N2": ("Tumor + stroma", "#fb6a4a"),
    "N3": ("Goblet mucosa", "#fdae6b"),
    "N4": ("Vascular stroma", "#8c6d31"),
    "N5": ("Smooth muscle", "#a1d99b"),
    "N6": ("Lymphoid aggregate", "#3182bd"),
    "N7": ("Fibrous stroma", "#238b45"),
    "N8": ("Colonocyte mucosa", "#e6ab02"),
    "N9": ("Tumor + neutrophils", "#dd3497"),
}
rename = {number: name for number, (name, _) in NICHES.items()}
niches = list(rename.values())
niche_colors = dict(NICHES.values())

hexagons.obs["niche"] = pd.Categorical(hexagons.obs["niche"].map(rename), categories=niches)
population.obs["niche"] = hexagons.obs["niche"].to_numpy()
niche_counts, niche_shares = niche_counts.rename(index=rename), niche_shares.rename(index=rename)

makeup = pd.crosstab(hexagons.obs["niche"], hexagons.obs["dataset"], normalize="columns")
makeup.map("{:.0%}".format).assign(hexagons=hexagons.obs["niche"].value_counts(sort=False))
```

```text
dataset               P1   P2   P5  hexagons
niche                                       
Tumor core           25%  32%  15%      3733
Tumor + stroma       15%  24%  10%      2561
Goblet mucosa        11%   8%  14%      1738
Vascular stroma       9%   8%  16%      1686
Smooth muscle         7%   6%  18%      1609
Lymphoid aggregate   14%   5%  10%      1497
Fibrous stroma       13%   9%   6%      1482
Colonocyte mucosa     4%   4%   9%       890
Tumor + neutrophils   1%   3%   2%       314
```

## The niches across the cohort

Every niche is found in all three sections, in different amounts: P2 has the most tumor, P1 the most lymphoid aggregates, and P5 the most smooth muscle and vascular stroma.

Each cell takes the niche of the hexagon it is in, as `obs["niche"]`. That makes a niche a group of cells, like a cluster, so a **group landscape** can color the cells of all three sections by niche.

Beside it, a Clustergram shows the **niches by cell types**: each row is a cell type, each column a niche, and the color says how much of the niche that cell type makes up, z-scored along the row. Red marks the niches where a cell type gathers. `spatial_clustergram` links the two views.

Things to try:

- **Click a niche** (a column label) to show only its cells, in all three sections at once.
- **Open the menu above the cell legend**, which reads `niche`, and choose `cell_type` to color the cells of every section by cell type. Clicking a niche brings the niches back.
- **Zoom in on a section** to bring it into focus: it loads its transcripts and cell boundaries.

In Celldega 0.30 a group landscape follows one attribute of its cells at a time, here the niches. Clicking a cell type (a row label) therefore hides the cells until a niche is clicked. The view of one section, below, links both.

```python
adata.obs["niche"] = pd.Categorical(
    cell_hexagon.map(hexagons.obs["niche"].astype(str)).reindex(adata.obs_names), categories=niches
)

# Cell types x niches: the share of each niche's cells of each type.
matrix = dega.clust.Matrix(
    niche_shares.T,
    meta_col=pd.DataFrame({"niche": niches}, index=niches),
    col_attr=["niche"],
    row_entity={"entity": "cell", "attr": "cell_type"},
    col_entity={"entity": "cell", "attr": "niche"},
)
matrix.set_global_cat_colors({**niche_colors, **CELL_TYPE_COLORS})
matrix.norm("row", by="zscore")
matrix.cluster()

# What the Landscape needs of the cells: their niche and cell type, with colors.
cells = ad.AnnData(obs=adata.obs[["niche", "cell_type"]])
cells.uns["niche_colors"] = [niche_colors[niche] for niche in niches]
cells.uns["cell_type_colors"] = [CELL_TYPE_COLORS[cell_type] for cell_type in cell_types]

landscape = dega.viz.Landscape(
    technology="Xenium",
    base_url=COHORT,
    datasets=SECTIONS,
    adata=cells,
    cell_name_prefix=True,
    cell_attr=["niche", "cell_type"],
    cluster_attr="niche",
    grid=(1, len(SECTIONS)),
    dataset_name="Colorectal cancer cohort — niches",
    height=450,
)
clustergram = dega.viz.Clustergram(matrix=matrix, width=400, height=450)

cohort_view = dega.viz.spatial_clustergram(landscape, clustergram, width="820px", height="650px")
cohort_view
```

*Output: an interactive widget, shown on the notebook's page.*

## One section's hexagons

The group landscape above shows the niches through the cells. The hexagons themselves can be drawn too, as neighborhood polygons over the tissue: in Celldega 0.30 a Landscape draws them for one dataset, so this view is of one section. `dega.nbhd.hextile_niche` gives each of its hexagons its niche, and `landscape_state="nbhd"` opens the Landscape on them. Beside it, a **Composition** plot shows what each niche is made of: one bar per niche, one segment per cell type, from the cells of the whole cohort.

Things to try:

- **Click a niche** (a column label) to show only its hexagons.
- **Click a cell type** (a row label) to see its cells instead, and where they sit among the niches.
- **Click NBHD** to hide the hexagons and see the cells, colored by cell type.
- Change `SECTION` to see another patient.

```python
SECTION = "P1"

here = (hexagons.obs["dataset"] == SECTION).to_numpy()
section_tiles = dega.nbhd.hextile_niche(
    hexagons.gdf.loc[here], population[here], category="niche", dissolve=False
)
section_tiles["color"] = section_tiles["cat"].map(niche_colors)

section_cells = ad.AnnData(obs=adata.obs.loc[adata.obs["dataset"] == SECTION, ["cell_type"]])
section_cells.uns["cell_type_colors"] = [CELL_TYPE_COLORS[cell_type] for cell_type in cell_types]

# The niches' composition: niches x cell types, as counts of cells.
niche_population = ad.AnnData(
    niche_counts.to_numpy(),
    obs=pd.DataFrame(index=niche_counts.index),
    var=pd.DataFrame(index=niche_counts.columns),
)

section_landscape = dega.viz.Landscape(
    technology="Xenium",
    base_url=COHORT.format(dataset=SECTION),
    adata=section_cells,
    cell_name_prefix=True,
    cluster_attr="cell_type",
    nbhd=section_tiles,
    landscape_state="nbhd",
    name="section_niches",
    height=450,
)
composition = dega.viz.Composition(
    niche_population,
    colors={**CELL_TYPE_COLORS, **niche_colors},
    normalized=True,
    row_entity={"entity": "cell", "attr": "cell_type"},
    col_entity={"entity": "nbhd", "attr": "cat"},
    name="niche_composition",
    width=400,
    height=450,
)

section_view = dega.viz.spatial_clustergram(
    section_landscape, composition, width="820px", height="650px"
)
section_view
```

*Output: an interactive widget, shown on the notebook's page.*

## Use your own cohort

To find the niches of another cohort, change the first code cell and keep the rest:

| Change | To |
|---|---|
| `SECTIONS`, `COHORT` | The names of your datasets and where their [DegaFiles](https://broadinstitute.github.io/celldega/getting-started/file_formats/#degafiles) are, with `{dataset}` where the name goes. The [cohort tutorial](https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich/#use-your-own-cohort) says how to make and serve them. |
| `ADATA_URL` and the lines that read it | Your own AnnData: `adata = ad.read_h5ad("my_cohort.h5ad")`. |
| `CLUSTERS`, `MARKERS`, `CELL_TYPE_COLORS` | The `obs` column of the shared clusters, and the cell types of your tissue with marker genes that are in your panel. If your cells already have cell types, leave out the scoring and set `adata.obs["cell_type"]` yourself. |
| `HEX_DIAMETER_UM`, `MIN_CELLS` | The size of a neighborhood. Smaller hexagons follow finer structures but hold fewer cells, so their composition is noisier. |
| `N_NICHES` | How many niches to find. Try a few values: two niches with the same mix of cell types suggest too many, and a niche that mixes distinct structures suggests too few. |
| `NICHES` (in the naming cell) | Your niches' names and colors, read from the table of their cell types. |
| `SECTION` (in the last code cell) | The dataset whose hexagons are drawn. |

What the AnnData needs:

- **One row per cell of every dataset**, named `<dataset>_<cell>`, where `<cell>` is the cell's name in its DegaFiles, and **`obs["dataset"]`** with the dataset's name.
- **`obs[CLUSTERS]`**, computed on the cells of all datasets together, so that a value means the same thing in each. Niches found from clusters of one dataset do not carry over to another.
- **Log-normalized expression in `X`**, for the marker scores.
- Positions are read from the DegaFiles here. If your AnnData already has them in **`obsm["spatial"]`**, in microns and in each dataset's own coordinates, leave out the loop that reads them.

Other choices:

- **Other neighborhoods.** Hexagons cover the tissue evenly. [Alpha shapes](https://broadinstitute.github.io/celldega/visualizations/landscape/neighborhoods/) follow a cell type's outline instead, and gradients ring a structure at set distances, as in [Gradient Neighborhood Pancreas Islets](https://broadinstitute.github.io/celldega/examples/brief_notebooks/Gradient_Neighborhood_Pancreas_Islets/). Both go in a `NeighborhoodCollection` the same way.
- **Other feature spaces.** `dega.nbhd.calc_nbhd_by_gene` gives each neighborhood's expression, to add as a second modality with `hexagons.add_mod("gene", ...)`.
- **One section.** The same steps without the loop over sections are in [NeighborhoodCollection Hexagonal Niches](https://broadinstitute.github.io/celldega/examples/brief_notebooks/NeighborhoodCollection_Hextile_Niches/), on a simulated tissue.
