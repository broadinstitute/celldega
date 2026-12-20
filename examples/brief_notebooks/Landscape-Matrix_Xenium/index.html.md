> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/brief_notebooks/Landscape-Matrix_Xenium/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/brief_notebooks/Landscape-Matrix_Xenium.ipynb>.

# Landscape-Matrix Xenium

```python
%load_ext autoreload
%autoreload 2
%env ANYWIDGET_HMR=1
```

```text
env: ANYWIDGET_HMR=1
```

```python
import pandas as pd
import celldega as dega
```

# iST Landscape View

```python
base_url = 'https://raw.githubusercontent.com/broadinstitute/celldega_Xenium_Prime_Human_Skin_FFPE_outs/main/Xenium_Prime_Human_Skin_FFPE_outs'
```

Make Landscape Widget

```python
landscape_ist = dega.viz.Landscape(
    technology='Xenium',
    ini_zoom = -4.5,
    ini_x=6000,
    ini_y=8000,
    base_url = base_url,
    height = 700,
    width= 600
)
```

Make Matrix widget

```python
file_path = 'https://raw.githubusercontent.com/broadinstitute/celldega_Xenium_Prime_Human_Skin_FFPE_outs/main/Xenium_Prime_Human_Skin_FFPE_outs/df_sig.parquet'
df = pd.read_parquet(file_path)
network = dega.clust.hc(df)
mat = dega.viz.Matrix(network=network, width=500, height=500)
```

# Landscape-Matrix View

```python
dega.viz.landscape_matrix(landscape_ist, mat)
```

*Output: an interactive widget, shown on the notebook's page.*
