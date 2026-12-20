> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/brief_notebooks/Atera_viz/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/brief_notebooks/Atera_viz.ipynb>.

# Atera Viz

```python
import celldega as dega
import pandas as pd
```

## Visualize Xenium landscape in celldega

```python
base_url = 'https://raw.githubusercontent.com/cornhundred/DegaFiles_WTA_Preview_FFPE_Breast_Cancer_outs/main'
```

```python
landscape = dega.viz.Landscape(
    technology='Xenium',
    base_url = base_url,
    max_tiles_to_view=25
)
```

```python
file_path = base_url + '/df_sig.parquet'
df_sig = pd.read_parquet(file_path)
```

```python
df_sig.shape
```

```text
(18090, 34)
```

```python
landscape
```

*Output: an interactive widget, shown on the notebook's page.*

```python
mat = dega.clust.Matrix(data=df_sig)
mat.norm(axis='row', by='zscore')
mat.cluster()
cgm = dega.viz.Clustergram(matrix=mat, width=500, height=500)
```

```python
dega.viz.landscape_clustergram(landscape, cgm)
```

*Output: an interactive widget, shown on the notebook's page.*
