> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/brief_notebooks/Landscape-3D_thick_MERFISH/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/brief_notebooks/Landscape-3D_thick_MERFISH.ipynb>.

# CellCloud Three-dimensional single-cell transcriptome imaging of thick tissues

Thick-tissue MERFISH cells in 3D, in a CellCloud with an orbit camera, linked to a Clustergram of the cell clusters' gene signatures. Data obtained from https://elifesciences.org/reviewed-preprints/90029v1

```python
import celldega as dega
import pandas as pd
```

```python
base_url = 'https://raw.githubusercontent.com/broadinstitute/scverse-owkin_thick_merfish/main/landscape_files'
```

## Cell size and continuous rotation

`cell_size` sets the default cell **diameter in microns**, assuming the centroid
coordinates are in microns. Change `cell_size=10.0` below and rerun the notebook
to try another default.

In the interactive preview, the **CELL** slider multiplies this diameter: its
midpoint is **1×** (10 µm here), the minimum is **0×**, and the maximum is **2×**
(20 µm here). Drag vertically or horizontally to rotate continuously, including
past the poles where vertical rotation previously stopped.

```python
landscape = dega.viz.CellCloud(
    base_url=base_url,
    height=600,
    cell_size=10.0,  # Default cell diameter in microns
    rotation_x=90,
)
```

```python
df_sig = pd.read_parquet(base_url + '/df_sig.parquet')
mat = dega.clust.Matrix(df_sig)
mat.norm(axis='row', by='zscore')
mat.cluster()
cgm = dega.viz.Clustergram(matrix=mat, width=500, height=500)
```

```python
dega.viz.spatial_clustergram(landscape, cgm)
```

*Output: an interactive widget, shown on the notebook's page.*
