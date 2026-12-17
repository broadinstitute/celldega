> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/brief_notebooks/Landscape-Clustergram_Visium-HD_Human_Lung_Cancer/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/brief_notebooks/Landscape-Clustergram_Visium-HD_Human_Lung_Cancer.ipynb>.

# Landscape-Clustergram Visium-HD

https://www.10xgenomics.com/datasets/visium-hd-cytassist-gene-expression-libraries-of-human-lung-cancer-if

```python
%load_ext autoreload
%autoreload 2
%env ANYWIDGET_HMR=1
```

```text
env: ANYWIDGET_HMR=1
```

```python
import numpy as np
import pandas as pd
import celldega as dega
from ipywidgets import Widget
```

# Viz

```python
base_url = 'https://raw.githubusercontent.com/broadinstitute/celldega_Visium-HD_Mouse_Lung_Fresh_Frozen/main/LandscapeFiles'
```

```python
Widget.close_all()
landscape_sst = dega.viz.Landscape(
    technology='Visium-HD',
    base_url=base_url,
    square_tile_size=3,
    height=600
)
```

```python
df_sig = pd.read_parquet(f'{base_url}/df_sig.parquet')
meta_gene = pd.read_parquet(f'{base_url}/meta_gene.parquet')
meta_gene['mean_log1p'] = np.log1p(meta_gene['mean'])
```

```python
mat = dega.clust.Matrix(data=df_sig, meta_row=meta_gene, row_attr=['mean_log1p'])
mat.filter(by='var', num=5000, axis='row')
mat.filter(by='mean', num=1000, axis='row')
mat.norm(by='total', axis='col')
mat.norm(by='zscore', axis='row')
mat.cluster()
cgm = dega.viz.Clustergram(matrix=mat, width=500, height=500)
```

```python
dega.viz.landscape_clustergram(landscape=landscape_sst, mat=cgm)
```

*Output: an interactive widget, shown on the notebook's page.*

### Enrichment Analysis: Enrichr

```python
dega.viz.clustergram_enrich(cgm)
```

*Output: an interactive widget, shown on the notebook's page.*
