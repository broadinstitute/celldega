> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Align/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Align.ipynb>.

# Broad-Allen Developing Mouse Brain E15.5: Align

This tutorial uses Celldega 0.29 (`pip install "celldega>=0.29"`). It shows how Celldega aligns serial sections into a 3D
stack in two simple steps, using the Leiden clusters as landmarks:

1. **Cluster centroids:** one landmark per (slice, cluster) at the cluster's centroid, then a
   rigid Procrustes fit chained out from the middle slice.
2. **Neighborhoods:** one alpha shape per (slice, cluster); each slice's rigid pose is refined to
   maximize the overlap of matching shapes in nearby slices.

The aligned cells are then written as `CellCloud` DegaFiles, which the companion notebook
[Broad-Allen_Dev-Mouse-Brain_E15.5_Viz](https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Viz/) visualizes.

## The experiment

This dataset is being generated in collaboration with the
[Allen Institute](https://alleninstitute.org/). It is whole-brain spatial transcriptomics of a
**mouse embryo at E15.5**. The brain was cut into **44 coronal sections**, ordered from the
front of the brain (slice 1, anterior) to the back (slice 44, posterior), with a section
taken every **100 µm**, and profiled with the **10x Xenium** platform and a **480-gene** panel. Cells were segmented from the images,
which gives each cell a position (in µm) and a gene-count vector. After quality control the
dataset holds about **3.8 million cells**.

All cells from all slices were clustered together with Leiden using
[rapids-singlecell](https://rapids-singlecell.readthedocs.io) on
[Manifold.ai](https://manifold.ai), so a cluster means the same thing
in every slice. The clustered AnnData (raw counts, cell positions, slice numbers and Leiden
labels) is hosted on Hugging Face:
[`Allen-Broad_Dev-Mouse-Brain/E15.5/xenium_E15.5_clustered.h5ad`](https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/blob/main/Allen-Broad_Dev-Mouse-Brain/E15.5/xenium_E15.5_clustered.h5ad)
(about 1.9 GB).

```python
import itertools
from pathlib import Path
import shutil
from urllib.request import Request, urlopen
import warnings

import anndata as ad
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import shapely

import celldega as dega


# anndata notes each per-slice subset it re-indexes; harmless here
warnings.filterwarnings("ignore", message="Transforming to str index")

dega.__version__
```

```text
'0.29.0'
```

## Data

The clustered AnnData is downloaded from Hugging Face, unless it is already on disk.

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
CLUSTER_KEY = "leiden_1.0"  # Leiden resolution used throughout
Z_SPACING_UM = 100.0  # distance between consecutive slices in the 3D stack
ALPHA_UM = 100.0  # alpha-shape inv_alpha (circumradius threshold), um
DROP_SLICES = [44]  # slice(s) left out of the 3D stack

# Stage 1, centroid Procrustes
PROCRUSTES_KW = {"alignment_window": 10, "weight_by_adjacent_counts": False}
# Stage 2, neighborhood overlap
NBHD_KW = {
    "alignment_window": 4,
    "n_sweeps": 4,
    "rotation_range": 40.0,
    "translation_range": 0.20,
    "n_rotation_grid": 15,
    "distance_weight": "uniform",
}
```

## 1. Load the cells

Only the cell metadata, positions and UMAP are needed for alignment, so the AnnData is opened in
backed mode and the count matrix stays on disk.

```python
adata = ad.read_h5ad(H5AD_PATH, backed="r")
obs = adata.obs.copy()
spatial_um = np.asarray(adata.obsm["spatial"])
umap = np.asarray(adata.obsm["X_umap"])
colors = dict(zip(obs[CLUSTER_KEY].cat.categories, adata.uns[f"{CLUSTER_KEY}_colors"], strict=True))
adata.file.close()
print(f"{len(obs):,} cells, {obs['slice'].nunique()} slices, {adata.n_vars} genes")
```

```text
3,828,568 cells, 44 slices, 480 genes
```

## 2. Leiden clusters

We use the **`leiden_1.0`** clusters. Because the clusters are shared across slices, the
same cluster appears in neighboring slices and can serve as a landmark for alignment.

```python
print(f"{obs[CLUSTER_KEY].nunique()} Leiden clusters ({CLUSTER_KEY})")
rng = np.random.default_rng(0)
sub = rng.choice(len(obs), min(300_000, len(obs)), replace=False)
fig, axes = plt.subplots(1, 2, figsize=(15, 6))
axes[0].scatter(
    umap[sub, 0],
    umap[sub, 1],
    c=obs[CLUSTER_KEY].iloc[sub].map(colors),
    s=0.3,
    linewidths=0,
    rasterized=True,
)
axes[0].set(title=f"UMAP, {CLUSTER_KEY}", xticks=[], yticks=[])
n_per_slice = obs.groupby("slice").size()
axes[1].bar(n_per_slice.index, n_per_slice.values, color="#4c78a8")
axes[1].set(xlabel="slice (anterior -> posterior)", ylabel="cells", title="cells per slice")
plt.tight_layout()
plt.show()
```

```text
38 Leiden clusters (leiden_1.0)
```

*Output: a figure, shown on the notebook's page.*

## 3. Select the cells to align

Two sets of cells are left out:

- **Slice 44**, a small fragment at the end of the series that barely overlaps its neighbor and
  has poor clusters. Its position in the stack is left empty, so the remaining slices keep their
  true spacing.
- A second, separate piece of tissue on **slice 13** (flagged in `extra_tissue_piece`). Only the
  main piece is aligned.

```python
keep = (~obs["slice"].isin(DROP_SLICES) & ~obs["extra_tissue_piece"]).to_numpy()

cells = ad.AnnData(obs=obs.loc[keep, [CLUSTER_KEY, "slice"]].copy())
cells.obsm["spatial"] = spatial_um[keep]  # Xenium positions are already in um
slices = cells.obs["slice"].to_numpy()
slice_ids = sorted(np.unique(slices))
print(f"{cells.n_obs:,} of {len(obs):,} cells kept, {len(slice_ids)} slices")
```

```text
3,787,366 of 3,828,568 cells kept, 43 slices
```

## 4. Align, step 1: cluster centroids

`dega.align.calc_landmarks` places one landmark per (slice, cluster) at the cluster's centroid.
We also add a tissue-center landmark per slice. `dega.align.calc_alignment_transform` then fits
a rigid Procrustes transform for each slice to its neighbors (within `alignment_window` slices),
chained out from the middle slice. A cluster's centroid in one slice should land on top of the
same cluster's centroid in the next.

```python
landmarks = dega.align.calc_landmarks(cells, cluster_key=CLUSTER_KEY, slice_attr="slice")

rows = []
for s in slice_ids:
    xy = cells.obsm["spatial"][slices == s]
    (x_lo, x_hi), (y_lo, y_hi) = np.percentile(xy[:, 0], [1, 99]), np.percentile(xy[:, 1], [1, 99])
    rows.append(
        {
            "slice": s,
            "label": "tissue_center",
            "x": (x_lo + x_hi) / 2,
            "y": (y_lo + y_hi) / 2,
            "count": np.nan,
            "source": "manual",
        }
    )
landmarks = pd.concat([landmarks, pd.DataFrame(rows)], ignore_index=True)

procrustes = dega.align.calc_alignment_transform(
    landmarks,
    slice_attr="slice",
    reference=len(slice_ids) // 2,
    method="procrustes",
    **PROCRUSTES_KW,
)
print(f"{len(landmarks):,} landmarks, reference slice {procrustes.reference}")
```

```text
1,278 landmarks, reference slice 22
```

## 5. Align, step 2: neighborhoods

A *neighborhood* here is the alpha shape of all cells of one cluster in one slice, computed in
each slice's native frame. `dega.align.neighborhood_alignment` starts from the Procrustes pose and
nudges each slice (a bounded rotation and translation) to maximize the overlap of matching
neighborhoods in nearby slices. Centroids average away a region's shape and orientation;
overlapping the shapes recovers it.

On a laptop (the run below) the alpha shapes take under 2 minutes and the refinement about 10 minutes.

```python
%%time
shapes = dega.nbhd.alpha_shape_cell_clusters_by_slice(
    cells,
    cluster_attr=CLUSTER_KEY,
    slice_attr="slice",
    z_attr=None,
    alphas=(ALPHA_UM,),
    progress_every=10,
)
print(f"{len(shapes)} neighborhoods across {shapes['slice_id'].nunique()} slices")
```

```text
alpha shapes: slice 10/43 (10)
```

```text
alpha shapes: slice 20/43 (28)
```

```text
alpha shapes: slice 30/43 (38)
```

```text
alpha shapes: slice 40/43 (19)
```

```text
alpha shapes: done, 976 neighborhoods across 43 slices
976 neighborhoods across 43 slices
CPU times: user 1min 33s, sys: 2.57 s, total: 1min 36s
Wall time: 1min 37s
```

```python
%%time
neighborhood = dega.align.neighborhood_alignment(
    shapes,
    procrustes,
    slice_attr="slice_id",
    cluster_attr="cluster_id",
    progress_every=20,
    **NBHD_KW,
)
```

```text
[neighborhood_alignment +   0.0s] phase 1: chain-walk over 43 slices (window=4)
```

```text
[neighborhood_alignment +  31.3s] 20 slice-optimizations
```

```text
[neighborhood_alignment +  86.5s] 40 slice-optimizations
```

```text
[neighborhood_alignment +  91.7s] phase 2: sweep 1/4
```

```text
[neighborhood_alignment + 109.8s] 60 slice-optimizations
```

```text
[neighborhood_alignment + 155.8s] 80 slice-optimizations
```

```text
[neighborhood_alignment + 188.1s] 100 slice-optimizations
```

```text
[neighborhood_alignment + 222.1s] 120 slice-optimizations
```

```text
[neighborhood_alignment + 229.3s] phase 2: sweep 2/4
```

```text
[neighborhood_alignment + 242.5s] 140 slice-optimizations
```

```text
[neighborhood_alignment + 283.2s] 160 slice-optimizations
```

```text
[neighborhood_alignment + 309.9s] 180 slice-optimizations
```

```text
[neighborhood_alignment + 348.1s] 200 slice-optimizations
```

```text
[neighborhood_alignment + 359.3s] phase 2: sweep 3/4
```

```text
[neighborhood_alignment + 368.5s] 220 slice-optimizations
```

```text
[neighborhood_alignment + 404.2s] 240 slice-optimizations
```

```text
[neighborhood_alignment + 432.1s] 260 slice-optimizations
```

```text
[neighborhood_alignment + 474.8s] 280 slice-optimizations
```

```text
[neighborhood_alignment + 489.5s] phase 2: sweep 4/4
```

```text
[neighborhood_alignment + 494.1s] 300 slice-optimizations
```

```text
[neighborhood_alignment + 524.7s] 320 slice-optimizations
```

```text
[neighborhood_alignment + 556.0s] 340 slice-optimizations
```

```text
[neighborhood_alignment + 597.5s] 360 slice-optimizations
```

```text
[neighborhood_alignment + 618.5s] optimization complete
```

```text
CPU times: user 10min 12s, sys: 5.9 s, total: 10min 18s
Wall time: 10min 21s
```

## 6. Compare the two steps

For each pair of adjacent slices we compute the intersection-over-union (IoU) of each cluster's
alpha shapes after alignment, averaged over the clusters the two slices share. Higher means
matching regions overlap better.

```python
# {slice: {cluster: 2D polygon}} in each slice's native frame
native = {}
for (s, cl), g in shapes.groupby(["slice_id", "cluster_id"]):
    native.setdefault(s, {})[str(cl)] = shapely.make_valid(
        shapely.force_2d(shapely.union_all(g.geometry.to_numpy()))
    )

alignments = {"centroids": procrustes.transforms, "neighborhood": neighborhood.transforms}


def adjacent_iou(transforms):
    out = []
    for a, b in itertools.pairwise(slice_ids):
        ious = []
        for cl in set(native[a]) & set(native[b]):
            ga = shapely.transform(native[a][cl], transforms[a].apply)
            gb = shapely.transform(native[b][cl], transforms[b].apply)
            inter = ga.intersection(gb).area
            union = ga.area + gb.area - inter
            ious.append(inter / union if union > 0 else 0.0)
        out.append(np.mean(ious) if ious else np.nan)
    return out


iou = pd.DataFrame({"slice": slice_ids[:-1]})
for name, t in alignments.items():
    iou[name] = adjacent_iou(t)

fig, ax = plt.subplots(figsize=(11, 3.5))
ax.plot(iou["slice"], iou["centroids"], "o-", ms=3, label="step 1: centroids")
ax.plot(iou["slice"], iou["neighborhood"], "o-", ms=3, label="step 2: + neighborhoods")
ax.set(xlabel="slice (IoU with the next slice)", ylabel="mean cluster IoU", ylim=(0, 1))
ax.legend(frameon=False)
plt.tight_layout()
plt.show()
iou[["centroids", "neighborhood"]].mean().round(3)
```

*Output: a figure, shown on the notebook's page.*

```text
centroids       0.336
neighborhood    0.426
dtype: float64
```

## 7. Apply both alignments to every cell

Each slice's transform is applied to its cells. The position along the stack is
`(slice - reference) * 100 µm`, so the dropped slice leaves a gap instead of shifting the later
slices.

The plots show all slices stacked on top of each other (left) and from the side (right). After
the neighborhood step the clusters line up more tightly from slice to slice.

```python
xy_native = cells.obsm["spatial"]
stack_um = (slices - procrustes.reference) * Z_SPACING_UM

aligned_xy = {}
for name, transforms in alignments.items():
    xy = np.empty_like(xy_native)
    for s in slice_ids:
        m = slices == s
        xy[m] = transforms[s].apply(xy_native[m])
    aligned_xy[name] = xy

point_colors = cells.obs[CLUSTER_KEY].map(colors).to_numpy()
fig, axes = plt.subplots(2, 2, figsize=(16, 12))
for row, (name, xy) in enumerate(aligned_xy.items()):
    axes[row, 0].scatter(xy[:, 0], xy[:, 1], c=point_colors, s=0.02, linewidths=0, rasterized=True)
    axes[row, 0].set(title=f"{name}: all slices, looking along the stack", aspect="equal")
    axes[row, 0].invert_yaxis()
    axes[row, 1].scatter(stack_um, xy[:, 1], c=point_colors, s=0.02, linewidths=0, rasterized=True)
    axes[row, 1].set(title=f"{name}: side view", xlabel="stack (um)")
    axes[row, 1].invert_yaxis()
plt.tight_layout()
plt.show()
```

*Output: a figure, shown on the notebook's page.*

## 8. Write the CellCloud DegaFiles

The Viz notebook loads these files from where they are already hosted, so you don't need to
write them to follow it:

- **Compact DegaFiles:** [`xenium_E15.5_cell_cloud_compact`](https://github.com/broadinstitute/celldega_xenium_E15.5_cell_cloud/tree/8d3cd06fc1a478f386826c27ba0e900b40703a3a/xenium_E15.5_cell_cloud_compact)
  in the GitHub repository `broadinstitute/celldega_xenium_E15.5_cell_cloud`
- **AnnData Zarr:** [`Allen-Broad_Dev-Mouse-Brain/E15.5/cellcloud_v2_1um.zarr`](https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/tree/f76a3fa95ed9af8b6e96484a720cf4cbedc31819/Allen-Broad_Dev-Mouse-Brain/E15.5/cellcloud_v2_1um.zarr)
  on Hugging Face

The code below writes both from the alignments above.

`CellCloud` draws every cell as a point in 3D. Its orbit camera spins around the vertical
(data-Z) axis, so `side_view_coords` puts the stack along data-X (anterior on the left) and the
dorsal-ventral axis along Z (dorsal up). Points are drawn in file order without depth sorting, so
the cells are written anterior first and posterior last, to suit the Viz notebook's camera.

`dega.pre.write_point_cloud_dataset` writes both alignments as named variants of one
directory. The first call creates the directory, including the cluster colors and the counts of
all 480 genes (`cbg/`, one file per gene). The second call only adds the `centroids` positions.

```python
def side_view_coords(xy_um, stack_um):
    """(x, y, stack) -> (stack, x, y), centered on the origin, with dorsal up."""
    pts = np.column_stack([xy_um, stack_um])
    center = (pts.min(axis=0) + pts.max(axis=0)) / 2
    x, y, s = (pts - center).T
    return np.column_stack([s, x, y])


CELL_CLOUD_DIR = Path("DegaFiles/xenium_E15.5_cell_cloud_compact")
CELL_CLOUD_ZARR = DATA_DIR / "cellcloud_v2_1um.zarr"
draw_order = np.argsort(slices, kind="stable")  # posterior slices last

cloud = ad.read_h5ad(H5AD_PATH)[keep][draw_order].copy()  # raw counts in X
cloud.obs = cloud.obs[[CLUSTER_KEY]]
alignment_xyz = {
    name: side_view_coords(aligned_xy[name][draw_order], stack_um[draw_order])
    for name in ["neighborhood", "centroids"]
}
for name, xyz in alignment_xyz.items():
    cloud.obsm["spatial"], cloud.obs["Z"] = xyz[:, :2], xyz[:, 2]
    dega.pre.write_point_cloud_dataset(
        cloud,
        CELL_CLOUD_DIR,
        name=name,
        z_key="Z",
        cluster_key=CLUSTER_KEY,
        write_base_metadata=(name == "neighborhood"),
        use_int_index=True,
        coordinate_resolution=1.0,
        compression="zstd",
        compression_level=6,
    )

# The same cells and alignments, as a self-contained AnnData Zarr alternative
cloud.obsm["spatial"] = alignment_xyz["neighborhood"]
dega.pre.write_point_cloud_zarr(
    cloud,
    CELL_CLOUD_ZARR,
    z_key=None,
    cluster_key=CLUSTER_KEY,
    alignments=alignment_xyz,
    coordinate_resolution=1.0,
)
```

Both writers use new output paths and refuse accidental replacement. Original cell
IDs are retained once; repeated Parquet tables use numeric row IDs. Rounding is
limited to positions (at most 0.5 µm per axis); raw expression and cluster labels
are unchanged. See the [CellCloud guide](https://broadinstitute.github.io/celldega/visualizations/cell-cloud/)
for either `base_url=` (DegaFiles) or `zarr_url=` (AnnData Zarr).

## Next

[Broad-Allen_Dev-Mouse-Brain_E15.5_Viz](https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Viz/) loads these
files into a 3D `CellCloud` linked to the cluster composition of every slice and to a
Clustergram of gene expression.
