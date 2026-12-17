> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Scanpy-Squidpy_Xenium_Pancreas/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/tutorial_notebooks/Scanpy-Squidpy_Xenium_Pancreas.ipynb>.

# Scanpy-Squidpy Xenium Pancreas

Cluster a Xenium human pancreas section with Scanpy, following the [Squidpy Xenium tutorial](https://squidpy.readthedocs.io/en/stable/notebooks/tutorials/tutorial_xenium.html#analyze-xenium-data), then explore the result with Celldega: a Landscape colored by the Leiden clusters, opened on the UMAP and linked to a Clustergram of the clusters' expression, and a second Landscape linked to a Clustergram of Squidpy's neighborhood enrichment between clusters.

```python
import pandas as pd
import scanpy as sc
import squidpy as sq
from spatialdata_io import xenium
import celldega as dega
```

```python
xenium_path = '../../../notebooks/data/xenium_data/Xenium_V1_human_Pancreas_FFPE_outs/'
zarr_path = '../../../notebooks/data/xenium_data/Xenium_V1_human_Pancreas_FFPE_outs/Xenium_V1_human_Pancreas_FFPE_outs.zarr'
```

# Pre-Process, Cluster, and UMAP

```python
sdata = xenium(xenium_path)
```

```python
adata = sdata.tables["table"]

# spatialdata_io.xenium() leaves adata.obs_names as a default 0..N-1 index instead
# of the real Xenium cell IDs (kept separately in obs["cell_id"]) -- Landscape/
# CellCloud join per-cell cluster colors onto the DegaFiles cell_metadata by cell
# ID, so without this every cell fails to match and renders in the fallback color.
adata.obs_names = adata.obs["cell_id"].astype(str)

adata
```

```text
AnnData object with n_obs × n_vars = 140702 × 377
    obs: 'cell_id', 'transcript_counts', 'control_probe_counts', 'control_codeword_counts', 'unassigned_codeword_counts', 'deprecated_codeword_counts', 'total_counts', 'cell_area', 'nucleus_area', 'region', 'z_level', 'nucleus_count', 'cell_labels'
    var: 'gene_ids', 'feature_types', 'genome'
    uns: 'spatialdata_attrs'
    obsm: 'spatial'
```

```python
del sdata
```

### Filter Cells

```python
sc.pp.filter_cells(adata, min_counts=10)
sc.pp.filter_genes(adata, min_cells=5)
```

### UMAP and Cluster

```python
sc.pp.normalize_total(adata, inplace=True)
sc.pp.log1p(adata)
sc.pp.pca(adata)
sc.pp.neighbors(adata)
sc.tl.umap(adata)
sc.tl.leiden(adata)
```

```python
sc.pl.umap(
    adata,
    color=[

        "leiden",
    ],
    wspace=0.4,
)
```

*Output: a figure, shown on the notebook's page.*

```python
sq.pl.spatial_scatter(
    adata,
    library_id="spatial",
    shape=None,
    color=[
        "leiden",
    ],
    wspace=0.4,
)
```

*Output: a figure, shown on the notebook's page.*

```python
adata.write_h5ad('../../../notebooks/data/xenium_data/Xenium_V1_human_Pancreas_FFPE_outs.h5ad')
```

## Visualize using Celldega

```python
base_url = 'https://raw.githubusercontent.com/broadinstitute/celldega_Xenium_human_Pancreas_FFPE/main/Landscape_Xenium_V1_human_Pancreas_FFPE_outs_webp'
```

```python
landscape = dega.viz.Landscape(
    technology='Xenium', 
    base_url = base_url,
    height=600,
    adata=adata,
    landscape_state='umap'
)
```

```python
mat = dega.clust.Matrix(adata, row_attr=['n_cells'], col_attr=['cell_area'])
mat.downsample_to(category='leiden')
mat.norm(axis='row', by='zscore')
mat.clust()
cgm = dega.viz.Clustergram(matrix=mat, width=500, height=500)
```

```python
dega.viz.landscape_clustergram(landscape, cgm)
```

*Output: an interactive widget, shown on the notebook's page.*

## Squidpy

```python
sq.gr.spatial_neighbors(adata, coord_type="generic", delaunay=True)
```

```text
INFO     Creating graph using `None` transform and `1` libraries.
```

```python
sq.gr.nhood_enrichment(adata, cluster_key="leiden")
```

*Output: an interactive widget, shown on the notebook's page.*

```python
# Extract the z-score matrix from Squidpy output
z = adata.uns["leiden_nhood_enrichment"]["zscore"]

# Convert it to a DataFrame with labeled index and columns
df = pd.DataFrame(
    z,
    index=adata.obs["leiden"].cat.categories,
    columns=adata.obs["leiden"].cat.categories,
)
```

```python
mat_sq = dega.clust.Matrix(df)
mat_sq.clust()
cgm_sq = dega.viz.Clustergram(matrix=mat_sq, width=500, height=500)
```

```python
landscape_2 = dega.viz.Landscape(
    technology='Xenium', 
    base_url = base_url,
    height=600,
    adata=adata
)
```

```python
dega.viz.landscape_clustergram(landscape_2, cgm_sq)
```

*Output: an interactive widget, shown on the notebook's page.*

## Use your own data

| To change | What to set |
|---|---|
| The Xenium output | `xenium_path`: your Xenium output bundle, read with `spatialdata_io.xenium`. The notebook reads it from a local folder; `zarr_path` is not used. |
| The DegaFiles | `base_url`: the same dataset's [DegaFiles](https://broadinstitute.github.io/celldega/getting-started/file_formats/#degafiles), made with `dega.pre.main` and placed at an address the browser can read. |
| The cell IDs | Keep `adata.obs_names = adata.obs["cell_id"].astype(str)`: the Landscape matches the AnnData's cells to the DegaFiles by cell ID, and unmatched cells are drawn in a fallback color. |
| The clusters | `"leiden"` in `downsample_to(category=...)` and `nhood_enrichment(cluster_key=...)`. The Landscape colors cells by `adata.obs["leiden"]` unless `cluster_attr` names another column. |

[Visualize Your Own Data](https://broadinstitute.github.io/celldega/getting-started/your-data/) walks through the same steps, from the instrument output to linked views.
