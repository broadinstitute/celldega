> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/brief_notebooks/Celldega-heatmap/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/brief_notebooks/Celldega-heatmap.ipynb>.

```python
%load_ext autoreload
%autoreload 2
%env ANYWIDGET_HMR=1
```

```text
env: ANYWIDGET_HMR=1
```

```python
# macOS requirement
import os
os.environ['DYLD_LIBRARY_PATH'] = '/opt/homebrew/lib:' + os.environ.get('DYLD_LIBRARY_PATH', '')
```

```python
from ipywidgets import HBox, Layout, GridBox
```

```python
import celldega as dega
from ipywidgets import Widget
```

```python
from clustergrammer2 import Network, CGM2
import pandas as pd
import numpy as np
```

```text
>> clustergrammer2 backend version 0.18.0
```

```python
# generate random matrix
num_rows = 10
num_cols = 10

np.random.seed(seed=100)
mat = np.random.rand(num_rows, num_cols)

# make row and col labels
rows = range(num_rows)
cols = range(num_cols)
rows = ['row-' + str(i) for i in rows]
cols = ['col-' + str(i) for i in cols]

# make dataframe
df = pd.DataFrame(data=mat, columns=cols, index=rows)
df.shape

net = Network(CGM2)
net.load_df(df)
net.cluster()
network = net.viz
```

```python
base_path = 'data/visium-hd_data/Visium_HD_Mouse_Lung_Fresh_Frozen_binned_outputs/square_008um/landscape_files'

df_sig = pd.read_parquet(base_path + '/df_sig_marker.parquet')
df_sig.shape

net = Network(CGM2)
net.load_df(df_sig)
net.filter_N_top(axis='row', N_top=5000)
net.normalize(axis='col', norm_type='umi')
net.normalize(axis='row', norm_type='zscore')
net.cluster()
network = net.viz
```

```python
Widget.close_all()
mat = dega.viz.MatrixNew(network=network, width=500, height=500)
mat
```

*Output: an interactive widget, shown on the notebook's page.*

```python
mat.click_info
```

```text
{'type': 'row_label', 'value': {'name': 'Actc1'}}
```

```python
# # Example: Setting width to 'auto' or a specific value
# mat_1.layout = Layout(width='500px')  # Adjust as needed
# mat_2.layout = Layout(width='500px')  # Adjust as needed
# widgets_side_by_side = HBox([mat_1, mat_2])
# display(widgets_side_by_side)
```
