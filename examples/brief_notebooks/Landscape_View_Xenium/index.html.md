> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/brief_notebooks/Landscape_View_Xenium/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/brief_notebooks/Landscape_View_Xenium.ipynb>.

# Landscape View Xenium

A Landscape of a Xenium Prime ovarian cancer section, drawn in the browser from its [DegaFiles](https://broadinstitute.github.io/celldega/getting-started/file_formats/#degafiles), linked to a Clustergram of its clusters' gene signatures. Click a gene row in the Clustergram to show that gene in the tissue, or a cluster column to show that cluster's cells.

```python
import pandas as pd
import celldega as dega
```

```python
# base_url = 'https://raw.githubusercontent.com/broadinstitute/celldega_Xenium_Prime_Human_Skin_FFPE_outs/main/Xenium_Prime_Human_Skin_FFPE_outs'
base_url = 'https://raw.githubusercontent.com/broadinstitute/celldega_Xenium_Prime_Ovarian_Cancer_FFPE_XRrun_outs_v2/main/Xenium_Prime_Ovarian_Cancer_FFPE_XRrun_outs'
```

```python
landscape = dega.viz.Landscape(
    technology='Xenium',
    base_url = base_url,
    height=500
)
```

```python
df_sig = pd.read_parquet('https://raw.githubusercontent.com/broadinstitute/celldega_Xenium_Prime_Ovarian_Cancer_FFPE_XRrun_outs_v2/main/Xenium_Prime_Ovarian_Cancer_FFPE_XRrun_outs/df_sig.parquet')                  
mat = dega.clust.Matrix(df_sig)
mat.norm(axis='col', by='total')
mat.norm(axis='row', by='zscore')
tmp = mat.cluster()
cgm = dega.viz.Clustergram(matrix=mat, width=500, height=500)
```

```python
dega.viz.landscape_clustergram(landscape, cgm)
```

*Output: an interactive widget, shown on the notebook's page.*

## Use your own data

| To change | What to set |
|---|---|
| The dataset | `base_url`: the folder of DegaFiles that `dega.pre.main` wrote for your data, at an address the browser can read: a GitHub or Hugging Face repository, or a folder on your computer served with [`dega.viz.get_local_server()`](https://broadinstitute.github.io/celldega/examples/brief_notebooks/Landscape_Local_Server/). |
| The signatures | `df_sig.parquet`, written in the same folder: genes as rows, clusters as columns. Any genes-by-groups `DataFrame` works in `dega.clust.Matrix`. |

[Visualize Your Own Data](https://broadinstitute.github.io/celldega/getting-started/your-data/) goes from a platform's output files to DegaFiles, and [From Scanpy & Squidpy](https://broadinstitute.github.io/celldega/getting-started/from-scanpy/) starts from an AnnData you have already clustered.
