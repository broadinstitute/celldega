> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Atera_Breast_Cancer_Neighborhood_Exploration/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/tutorial_notebooks/Atera_Breast_Cancer_Neighborhood_Exploration.ipynb>.

# Atera breast cancer neighborhood exploration

Continue from the [Atera Landscape–Clustergram tutorial](https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Atera_Breast_Cancer_Landscape-Clustergram/).
This notebook uses the same cells, with the 10x cell types and the tissue
coordinates, and runs on its own: the cells' names and UMAP coordinates are
read from that tutorial's processed AnnData when it is on disk, and otherwise
from a copy on
[Hugging Face](https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data),
of which only those two arrays are fetched (about 15 MB of a 5 GB file).
Requires `celldega>=0.26.0`.

Two views explore the same sample at **75 µm**: cell-type composition niches
from hextiles, and overlap of cell-type alpha-shape footprints. Niche labels
belong to hextiles; no niche attribute is added to individual cells.

```python
from pathlib import Path
from urllib.request import Request, urlopen
import json

import anndata as ad
import celldega as dega
import fsspec
import h5py
import numpy as np
import pandas as pd
import scanpy as sc

HEX_DIAMETER_UM = 75
ALPHA_SCALE_UM = 75
MIN_CELLS_PER_HEX = 5
N_NICHES = 8

root = next((p for p in [Path.cwd(), *Path.cwd().parents]
             if (p / "pyproject.toml").is_file()), None)
data_dir = (root / "notebooks" if root else Path.cwd()) / "data/atera_preview_data_AnnDatas"
base_url = "https://raw.githubusercontent.com/cornhundred/DegaFiles_WTA_Preview_FFPE_Breast_Cancer_outs/main"
processed_path = data_dir / "WTA_Preview_FFPE_Breast_Cancer_outs_AnnData_processed.h5ad"
# The main tutorial's processed AnnData with Leiden clusters added: the same
# cells in the same order.
hosted_adata_url = (
    "https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/resolve/main/"
    "WTA_Preview_FFPE_Breast_Cancer_outs_AnnData_clustered.h5ad"
)
data_dir.mkdir(parents=True, exist_ok=True)

def cached_file(url, filename):
    destination = data_dir / filename
    if not destination.is_file():
        with urlopen(Request(url, headers={"User-Agent": "celldega-example-notebook"})) as response:
            destination.write_bytes(response.read())
    return destination
```

```python
# Neighborhoods need the cells' names, types and positions, not the expression
# matrix. The names and the UMAP coordinates are read from the main tutorial's
# processed AnnData when it is on disk, and otherwise from the hosted copy:
# only those two arrays are fetched.
def read_cells(file):
    with h5py.File(file, "r") as h5:
        return h5["obs"][h5["obs"].attrs["_index"]].asstr()[:], h5["obsm/X_umap"][:]

if processed_path.is_file():
    cell_names, umap = read_cells(processed_path)
else:
    with fsspec.open(hosted_adata_url, block_size=2**20, cache_type="blockcache") as remote:
        cell_names, umap = read_cells(remote)
adata = ad.AnnData(obs=pd.DataFrame(index=cell_names), obsm={"X_umap": umap})

groups_url = ("https://cf.10xgenomics.com/samples/atera/dev/WTA_Preview_FFPE_Breast_Cancer/"
              "WTA_Preview_FFPE_Breast_Cancer_cell_groups.csv")
groups = pd.read_csv(cached_file(groups_url, "cell_groups.csv"), index_col="cell_id")
adata = adata[adata.obs_names.isin(groups.index)].copy()
adata.obs["cell_type"] = pd.Categorical(groups.loc[adata.obs_names, "group"])
palette = groups.groupby("group")["color"].agg(lambda colors: colors.mode()[0])
adata.uns["cell_type_colors"] = palette.loc[adata.obs["cell_type"].cat.categories].tolist()

# DegaFiles centroids are pixels; invert the recorded affine to get microns.
metadata = pd.read_parquet(cached_file(base_url + "/cell_metadata.parquet", "cell_metadata.parquet"))
transform = np.loadtxt(cached_file(base_url + "/micron_to_image_transform.csv", "micron_to_image_transform.csv"))
xy = np.vstack(metadata.set_index("name").loc[adata.obs_names, "geometry"])
adata.obsm["spatial"] = (np.c_[xy, np.ones(len(xy))] @ np.linalg.inv(transform).T)[:, :2]
print(f"{adata.n_obs:,} cells; {len(adata.obs['cell_type'].cat.categories)} cell types")
```

```text
170,022 cells; 19 cell types
```

## Hextile niches

Count cell types in each tile, discard tiles with fewer than five cells, and
cluster square-root proportions (Hellinger representation) with Celldega's
`Matrix.cluster` and `cut_tree`. Eight niches is an exploratory resolution.
The Composition bars pool cell counts across retained tiles of each niche.
The broad biological names describe this 75 µm, eight-niche result; the table
retains the original IDs and leading cell types so you can check them.
These are composition labels, not validated histological regions. Review the
names if you change the tile size or clustering resolution.

Click a **column label** to highlight every individual hextile of that niche.
Click a **row label** to show that cell type across the tissue, irrespective of
niche. Column dendrogram selections highlight groups of niches. The polygons
remain separate hextiles, so you can also select one directly in the Landscape.

```python
gdf_hex = dega.nbhd.generate_hextile(adata, diameter=HEX_DIAMETER_UM)
population = dega.nbhd.calc_nbhd_by_pop(
    adata, gdf_hex, category="cell_type", output="counts", min_cells=MIN_CELLS_PER_HEX,
)
counts = population.to_df()
fractions = counts.div(counts.sum(axis=1), axis=0)
niche_matrix = dega.clust.Matrix(np.sqrt(fractions).T, name="hextile_composition")
niche_matrix.cluster(dist_type="euclidean", linkage_type="ward")
population.obs["niche_id"] = pd.Categorical(
    niche_matrix.cut_tree(axis="col", n_clusters=N_NICHES).map(lambda label: f"N{label}")
)
# Composition-based names for this 75 µm, eight-niche result.
niche_names = {
    "N1": "High-grade DCIS",
    "N2": "Mixed tumor–immune stroma",
    "N3": "High-grade DCIS / stroma",
    "N4": "Luminal-like DCIS",
    "N5": "Myoepithelial / stromal mixture",
    "N6": "Fibroblast-rich stroma",
    "N7": "T cell–rich immune",
    "N8": "Vascular-rich stroma",
}
assert set(population.obs["niche_id"].cat.categories) == set(niche_names), "Review niche names after changing N_NICHES."
population.obs["niche"] = pd.Categorical(
    population.obs["niche_id"].map(niche_names), categories=list(niche_names.values()),
)
population.uns["niche_colors"] = sc.pl.palettes.default_20[:len(population.obs["niche"].cat.categories)]

hex_niches = dega.nbhd.hextile_niche(gdf_hex, population, category="niche", dissolve=False)
niche_counts = counts.groupby(population.obs["niche"], observed=True).sum()
composition = dega.viz.Composition(
    niche_counts, category="cell_type", adata=adata, normalized=True,
    row_entity=json.dumps({"entity": "cell", "attr": "cell_type"}),
    col_entity=json.dumps({"entity": "nbhd", "attr": "cat"}),
    name="atera_niche_composition", width=500, height=450,
    row_label_scale=0.3, col_label_scale=0.35,
)
print(f"{len(population.obs):,} retained hextiles; {len(niche_counts)} composition niches")

# Percentages describe pooled cells, matching the Composition bars.
niche_fractions = niche_counts.div(niche_counts.sum(axis=1), axis=0)
niche_summary = pd.DataFrame([
    {
        "ID": niche_id,
        "Niche": name,
        "Leading cell types (pooled %)": "; ".join(
            f"{cell_type} ({fraction:.0%})"
            for cell_type, fraction in niche_fractions.loc[name].nlargest(3).items()
        ),
    }
    for niche_id, name in niche_names.items()
]).set_index("ID")
niche_summary.style.set_properties(**{"text-align": "left"})
```

```text
9,640 retained hextiles; 8 composition niches
```

```text
<pandas.io.formats.style.Styler at 0x166b5bec0>
```

```python
hex_landscape = dega.viz.Landscape(
    base_url=base_url, technology="Xenium", transform=transform,
    adata=adata, cell_attr=["cell_type"], cluster_attr="cell_type",
    nbhd=hex_niches, landscape_state="nbhd", name="atera_hextile_niches",
)
hextile_view = dega.viz.spatial_clustergram(hex_landscape, composition)
```

```python
hextile_view
```

*Output: an interactive widget, shown on the notebook's page.*

## Alpha-shape overlap

Make one footprint per cell type, retaining disconnected patches within its
MultiPolygon. `ALPHA_SCALE_UM` is the inverse-alpha shape scale in microns,
not a tile diameter. Empty footprints are omitted.

Calculate intersection areas with `dega.nbhd.calc_nbhd_overlap`,
then column-normalize with `Matrix.norm`: each column sums to one, including
self-overlap on the diagonal. A value is a share of the column's **summed
intersection areas**, not the fraction of its unique area covered by a cell
type; overlapping footprints can count the same area more than once.

Click any **matrix tile**, including a zero, to highlight both footprints and
inspect their spatial overlap or separation. Row/column labels select one
footprint; dendrogram selections highlight groups with similar overlap profiles.
These footprints describe spatial mixing of cell types, not cell–cell contacts.

```python
alpha_gdf = dega.nbhd.alpha_shape_cell_clusters(
    adata, cat="cell_type", alphas=[ALPHA_SCALE_UM],
)
alpha_gdf = alpha_gdf.loc[~alpha_gdf.geometry.is_empty & (alpha_gdf.area > 0)].copy()
alpha_gdf["name"] = alpha_gdf["cat"].astype(str)  # One neighborhood per cell type.
overlap = dega.nbhd.calc_nbhd_overlap(alpha_gdf, metric="intersection", category="cell_type")

overlap_matrix = dega.clust.Matrix(
    overlap,
    row_entity="nbhd", col_entity="nbhd",
    row_attr=["cell_type"], col_attr=["cell_type"],
    global_colors=palette.to_dict(), name="cell_type_neighborhood_overlap",
)
overlap_matrix.norm("col", by="total")
overlap_matrix.cluster()
overlap_clustergram = dega.viz.Clustergram(
    matrix=overlap_matrix, name="atera_alpha_overlap", width=500, height=450,
    row_label_scale=0.3, col_label_scale=0.3,
)
print(f"{len(alpha_gdf)} cell-type footprints; column sums: "
      f"{overlap_matrix.data.sum().min():.3f}–{overlap_matrix.data.sum().max():.3f}")
```

```text
18 cell-type footprints; column sums: 1.000–1.000
```

```python
alpha_landscape = dega.viz.Landscape(
    base_url=base_url, technology="Xenium", transform=transform,
    adata=adata, cell_attr=["cell_type"], cluster_attr="cell_type",
    nbhd=alpha_gdf, landscape_state="nbhd", name="atera_alpha_neighborhoods",
)
alpha_view = dega.viz.spatial_clustergram(alpha_landscape, overlap_clustergram)
```

```python
alpha_view
```

*Output: an interactive widget, shown on the notebook's page.*

Compare 50/75/100 µm scales and inspect the tissue to assess the niche names
and overlap groups. The public annotations include mixed and spatially named groups;
cell segmentation and annotation can influence both views.
