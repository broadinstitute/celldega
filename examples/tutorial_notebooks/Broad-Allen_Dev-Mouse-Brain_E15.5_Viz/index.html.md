> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Viz/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Viz.ipynb>.

# Broad-Allen Developing Mouse Brain E15.5: Viz

This tutorial uses **Celldega `0.30.0`** and the matching JavaScript package
`0.30.0`. It visualizes a 3D alignment of the serial sections.
Install the pinned release below, restart the kernel if Celldega was already
imported, then run the remaining cells.
The companion [Preprocessing and Alignment notebook](https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Align/)
shows the two-step workflow with `dega.align` and exports either compact DegaFiles
with `dega.pre.write_point_cloud_dataset` or AnnData Zarr with
`dega.pre.write_point_cloud_zarr`. Here we:

1. **Visualize in 2D:** a `Landscape` of one slice at full resolution.
2. **Explore the clusters in 3D:** a wide `Composition` plot of the Leiden clusters in every
   slice introduces the clusters along the front-to-back axis. A `CellCloud` of all 3.8 million
   aligned cells, linked to a `Clustergram` of the 480-gene signatures of the clusters, then lets
   you explore them.

**Using the linked widgets.** Drag to orbit around the brain and scroll to zoom. Click a column
of the Clustergram (a cluster) to highlight that cluster in 3D, or a row (a gene) to color the
cells by its expression.

<div style="max-width: 900px; margin: 0 auto;">
<div style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden;">
<iframe src="https://www.youtube.com/embed/a9fSskh1A1g" title="Broad-Allen developing mouse brain E15.5 in Celldega"
  style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0;"
  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
  referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
</div>
</div>

<p style="text-align: center;"><a href="https://www.youtube.com/watch?v=a9fSskh1A1g">Watch on YouTube</a></p>

## The experiment

This dataset is being generated in collaboration with the
[Allen Institute](https://alleninstitute.org/). It is whole-brain spatial transcriptomics of a
**mouse embryo at E15.5**. The brain was cut into **44 coronal sections**, ordered from the
front of the brain (slice 1, anterior) to the back (slice 44, posterior), with a section
taken every **100 µm**, and profiled with the **10x Xenium** platform and a **480-gene** panel.
Cells were segmented from the images, which gives each cell a position (in µm) and a gene-count
vector. After quality control the
dataset holds about **3.8 million cells**.

All cells from all slices were clustered together with Leiden using
[rapids-singlecell](https://rapids-singlecell.readthedocs.io) on
[Manifold.ai](https://manifold.ai), so a cluster means the same thing
in every slice. The clustered AnnData (raw counts, cell positions, slice numbers and Leiden
labels) is hosted on Hugging Face:
[`Allen-Broad_Dev-Mouse-Brain/E15.5/xenium_E15.5_clustered.h5ad`](https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/blob/main/Allen-Broad_Dev-Mouse-Brain/E15.5/xenium_E15.5_clustered.h5ad)
(about 1.9 GB).

The DegaFiles (the 3D `CellCloud` and the 2D `Landscape` of slice 35) are hosted on GitHub at
[broadinstitute/celldega_xenium_E15.5_cell_cloud](https://github.com/broadinstitute/celldega_xenium_E15.5_cell_cloud).

```python
%pip install "celldega[scanpy]==0.30.0"
```

```python
import os
from pathlib import Path
import shutil
from urllib.request import Request, urlopen
import warnings

import anndata as ad
import numpy as np
import pandas as pd
from pandas.errors import PerformanceWarning
import scanpy as sc

os.environ["CELLDEGA_ESM_VERSION"] = "0.30.0"
import celldega as dega


# scanpy's rank_genes_groups builds its result table column by column
warnings.filterwarnings("ignore", category=PerformanceWarning)

dega.__version__
```

```text
'0.30.0'
```

## Data

The CellCloud reads a compact AnnData Zarr directly from Hugging Face by default.
The same cells and alignments are available as compact Parquet DegaFiles on
GitHub; only the data-source argument changes. The 2D Landscape reads slice 35's
original DegaFiles from GitHub.

The clustered H5AD is downloaded only when running the Python analysis cells
that calculate composition and gene signatures. The rendered documentation
already contains those saved results.

```python
GITHUB_BASE = (
    "https://raw.githubusercontent.com/broadinstitute/celldega_xenium_E15.5_cell_cloud/main"
)
LANDSCAPE_URL = f"{GITHUB_BASE}/output-XETG00323__0092186__35__20260814__172429"  # slice 35, 2D
CELL_CLOUD_DEGAFILES_URL = (
    "https://raw.githubusercontent.com/cornhundred/celldega_xenium_E15.5_cell_cloud/8d3cd06fc1a478f386826c27ba0e900b40703a3a/xenium_E15.5_cell_cloud_compact"
)
CELL_CLOUD_ZARR_URL = (
    "https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/resolve/f76a3fa95ed9af8b6e96484a720cf4cbedc31819/Allen-Broad_Dev-Mouse-Brain/E15.5/cellcloud_v2_1um.zarr"
)
CELL_CLOUD_SOURCE = {"zarr_url": CELL_CLOUD_ZARR_URL}

CLUSTER_KEY = "leiden_1.0"

# Anterior is on the left; rotation_x tilts, rotation_orbit turns around the brain.
ROTATION_X = 20
ROTATION_ORBIT = -25
```

### Choose DegaFiles or AnnData Zarr

The saved CellCloud uses **AnnData Zarr**. Both hosted sources contain the same
3.8 million cells, raw counts, cluster colors, and centroid/neighborhood
alignments. The controls, linked Clustergram, and `alignment="neighborhood"`
argument work with either source.

```python
# AnnData Zarr: default for this example
CELL_CLOUD_SOURCE = {"zarr_url": CELL_CLOUD_ZARR_URL}

# Or use compact Parquet DegaFiles instead
CELL_CLOUD_SOURCE = {"base_url": CELL_CLOUD_DEGAFILES_URL}
```

Choose one configuration, then run the final `CellCloud` cell. No in-memory
AnnData is needed by that widget: it reads positions and categories from the
hosted source and fetches expression when a gene is selected.

Both exports round positions to the nearest 1 µm, preserving the original cell
IDs and expression values. DegaFiles store original IDs once and use numeric
row IDs in repeated tables. The AnnData Zarr uses CSC expression and compressed
XYZ chunks; its original observation IDs stay in `obs_names`.

To reproduce the exports, use the [preparation script](https://github.com/broadinstitute/celldega/blob/main/scripts/prepare_allen_mouse_brain_cellcloud.py).
It writes new local paths and never uploads or replaces existing hosted data.
The original H5AD and DegaFiles remain available.

The notebook pins `CELLDEGA_ESM_VERSION="0.30.0"` before importing
Celldega, and its saved widgets use that same JavaScript release. The original
analysis outputs are retained. For checkout development, run `npm run build`
and start the kernel with `CELLDEGA_LOCAL_ESM=1` to use a local bundle instead.

```python
HF_RESOLVE_BASE = (
    "https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/resolve/main"
)
H5AD_REMOTE = "Allen-Broad_Dev-Mouse-Brain/E15.5/xenium_E15.5_clustered.h5ad"

DATA_DIR = Path("data/Allen_Dev_Mouse_Brain/E15.5")
H5AD_PATH = DATA_DIR / "xenium_E15.5_clustered.h5ad"


def download_if_missing(remote_filename, destination):
    """Download one public Hub file, with no HF client dependency."""
    if destination.is_file():
        return destination

    destination.parent.mkdir(parents=True, exist_ok=True)
    partial = destination.with_name(f"{destination.name}.part")
    url = f"{HF_RESOLVE_BASE}/{remote_filename}?download=true"
    request = Request(url, headers={"User-Agent": "celldega-example-notebook"})
    print(f"Downloading {url}")
    try:
        with urlopen(request) as response, partial.open("wb") as output:
            shutil.copyfileobj(response, output, length=8 * 1024 * 1024)
        partial.replace(destination)
    except Exception:
        partial.unlink(missing_ok=True)
        raise
    return destination


download_if_missing(H5AD_REMOTE, H5AD_PATH)
```

```text
PosixPath('data/Allen_Dev_Mouse_Brain/E15.5/xenium_E15.5_clustered.h5ad')
```

```python
adata = ad.read_h5ad(H5AD_PATH)  # raw counts in X (sparse)

# The same cells as the 3D stack: slice 44 and the extra piece of tissue on slice 13 are left out
in_stack = ((adata.obs["slice"] != 44) & ~adata.obs["extra_tissue_piece"]).to_numpy()
cells = adata.obs[in_stack]
cluster_colors = dict(
    zip(adata.obs[CLUSTER_KEY].cat.categories, adata.uns[f"{CLUSTER_KEY}_colors"], strict=True)
)
print(f"{len(cells):,} cells, {cells['slice'].nunique()} slices, {adata.n_vars} genes")
```

```text
3,787,366 cells, 43 slices, 480 genes
```

## 1. Visualize in 2D: a `Landscape` of one slice

A `Landscape` shows one slice at full resolution: the DAPI and cell-boundary images, the cell
outlines, and the transcripts of every gene. Cells are colored by their Leiden cluster, and the
UMAP of the slice's cells is available from the control panel. Here we show slice 35, in the
posterior part of the brain.

The cells in the AnnData are named `<slice>_<cell id>`. `cell_name_prefix=True` drops the slice
prefix so the names match the cell ids of the slice's Xenium output.

```python
landscape = dega.viz.Landscape(
    technology="Xenium",
    base_url=LANDSCAPE_URL,
    adata=adata[adata.obs["slice"] == 35],
    cell_attr=[CLUSTER_KEY],
    cluster_attr=CLUSTER_KEY,
    cell_name_prefix=True,
    rotate=180,
    height=650,
)
landscape
```

*Output: an interactive widget, shown on the notebook's page.*

## 2. Explore the clusters in 3D

### Cluster composition across slices

The composition plot shows, for every slice (one bar each, anterior to posterior), the share of
cells in each Leiden cluster. It gives an overview of all clusters at once and shows which ones
belong to which part of the brain along the front-to-back axis.

```python
counts = pd.crosstab(cells["slice"], cells[CLUSTER_KEY])
counts.index = counts.index.astype(str)
counts.columns = counts.columns.astype(str)
props = counts.div(counts.sum(axis=1), axis=0)

composition = dega.viz.Composition(
    props,
    colors=cluster_colors,
    col_weights=counts.sum(axis=1).to_dict(),  # cells per slice, for the COUNTS view
    cluster=False,  # keep the bars in slice order
    width=1200,
    height=260,
)
composition
```

*Output: an interactive widget, shown on the notebook's page.*

### Gene-expression signatures of the clusters

`Matrix(adata, groupby=...)` summarizes each Leiden cluster with scanpy: the mean log-normalized
expression (`sc.get.aggregate`), the fraction of the cluster's cells expressing each gene, and the
top marker genes of each cluster (`sc.tl.rank_genes_groups`).

Marker ranking works on log-normalized expression of every cell, which for 3.8 million cells
needs far more memory than a laptop has. The signatures are therefore computed from a random
sample of up to 20,000 cells per cluster (all cells of smaller clusters). For this dataset the
sampled signatures correlate with those of all cells at r > 0.999 for every cluster.

```python
%%time
MAX_CELLS_PER_CLUSTER = 20_000

rng = np.random.default_rng(0)
rows = pd.Series(np.flatnonzero(in_stack), index=cells.index)
picked = np.sort(
    np.concatenate(
        [
            rng.choice(r.to_numpy(), min(len(r), MAX_CELLS_PER_CLUSTER), replace=False)
            for _, r in rows.groupby(cells[CLUSTER_KEY], observed=True)
        ]
    )
)
sample = adata[picked].copy()  # raw counts
sc.pp.normalize_total(sample, target_sum=1e6)
sc.pp.log1p(sample)
print(f"{sample.n_obs:,} cells sampled")
```

```text
756,381 cells sampled
CPU times: user 2.97 s, sys: 5.96 s, total: 8.94 s
Wall time: 2min 26s
```

Each column of the Clustergram is a Leiden cluster and each row is a gene. Color is the
row-z-scored signature and the size of a square is the fraction of the cluster's cells that
express the gene. Rows and columns are hierarchically clustered. The **DIM slider** keeps only
the top 1, 2, 3, 5, 10 or 25 marker genes per cluster, so you can go from a handful of markers to
the whole panel.

```python
mat = dega.clust.Matrix(
    sample,
    groupby=CLUSTER_KEY,
    rank_genes_groups={"method": "t-test"},
    col_attr=[CLUSTER_KEY],
    global_colors=cluster_colors,
)
mat.norm("row", by="zscore")
mat.cluster(view="rank_genes_groups", levels=[1, 2, 3, 5, 10, 25])
clustergram = dega.viz.Clustergram(matrix=mat, width=480, height=500, rank_dim=3)
```

### Linked 3D view

A `CellCloud` of every aligned cell, linked to the Clustergram. Click a column of the Clustergram
to highlight that cluster in 3D, or a row to color the cells by that gene's expression.

The `CellCloud` holds both alignments of the same cells. Pass `alignment="centroids"` to see the
result of step 1 alone.

The first load reads aligned positions and cluster metadata for all 3.8 million
cells. Gene expression is fetched on demand. The hosted Zarr took a median
4.4 seconds to initialize and 1.08 seconds for first Dcx coloring in three
trials; network conditions and caching affect these timings. The
[gallery](https://broadinstitute.github.io/celldega/gallery/gallery_broad_allen_mouse_brain_3d/)
uses compact Parquet and includes the comparison.

```python
cell_cloud = dega.viz.CellCloud(
    **CELL_CLOUD_SOURCE,
    alignment="neighborhood",
    use_adata_3d_centroids=False,  # use the hosted aligned positions
    ini_zoom=-3.6,  # fit the whole brain beside the Clustergram
    cluster_attr=CLUSTER_KEY,
    rotation_x=ROTATION_X,
    rotation_orbit=ROTATION_ORBIT,
    height=700,
    cell_size=10,
)
dega.viz.spatial_clustergram(cell_cloud, clustergram, width="780px", height="700px")
```

*Output: an interactive widget, shown on the notebook's page.*
