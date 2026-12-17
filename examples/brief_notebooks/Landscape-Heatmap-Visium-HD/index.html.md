> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/brief_notebooks/Landscape-Heatmap-Visium-HD/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/brief_notebooks/Landscape-Heatmap-Visium-HD.ipynb>.

# Landscape-Heatmap Visium-HD

A Visium HD mouse brain Landscape linked to a Clustergram (a clustered heatmap) of its clusters' gene signatures.

```python
import pandas as pd
import celldega as dega
```

```python
base_url = 'https://raw.githubusercontent.com/broadinstitute/celldega_Visium_HD_mouse_brain/main/Visium_HD_mouse_brain'
```

```python
landscape_visium = dega.viz.Landscape(
    technology='Visium-HD',
    base_url=base_url,
    height=600,
    max_tiles_to_view = 10
)
```

```python
file_path = f'{base_url}/df_sig.parquet'
df_sig = pd.read_parquet(file_path)
top_genes = df_sig.sum(axis=1).sort_values(ascending=False).index.tolist()[:5000]
df_sig = df_sig.loc[top_genes]
```

```python
mat = dega.clust.Matrix(data=df_sig)
mat.norm(axis='col', by='total')
mat.norm(axis='row', by='zscore')
mat.cluster()
cgm = dega.viz.Clustergram(matrix=mat, width=500, height=500)
```

```python
dega.viz.landscape_clustergram(landscape_visium, cgm)
```

*Output: an interactive widget, shown on the notebook's page.*
