> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/brief_notebooks/Visium-HD_Landscape_Mouse_Lung_FF/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/brief_notebooks/Visium-HD_Landscape_Mouse_Lung_FF.ipynb>.

# Mouse Lung FF

```python
import celldega as dega
```

```python
base_url = 'https://raw.githubusercontent.com/broadinstitute/celldega_Visium-HD_Mouse_Lung_Fresh_Frozen/main/LandscapeFiles'

landscape_sst = dega.viz.Landscape(
    technology='Visium-HD', 
    base_url=base_url, 
    ini_x=3000, 
    ini_y=4000, 
    ini_z=0, 
    ini_zoom=-3, 
    square_tile_size=3,
    # width=500
)
landscape_sst
```

*Output: an interactive widget, shown on the notebook's page.*
