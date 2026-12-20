> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/brief_notebooks/Yearbook_Query/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/brief_notebooks/Yearbook_Query.ipynb>.

# Yearbook Query

```python
import celldega as dega
```

```python
base_url = 'https://raw.githubusercontent.com/broadinstitute/celldega_Xenium_V1_Human_Colon_Cancer_P2_CRC_Add_on_FFPE_outs/main/Xenium_V1_Human_Colon_Cancer_P2_CRC_Add_on_FFPE_outs'
```

```python
dega.viz.Landscape(
    technology='Xenium', 
    base_url = base_url
)
```

*Output: an interactive widget, shown on the notebook's page.*

```python
yb = dega.viz.Yearbook(
    base_url=base_url,
    rows=3,
    cols=6,
    portrait_size_um=20
)
yb
```

*Output: an interactive widget, shown on the notebook's page.*
