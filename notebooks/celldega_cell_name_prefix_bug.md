# Celldega 0.29.1: `cell_name_prefix` drops the dataset, so a multi-dataset Landscape shows the wrong cluster labels

## Summary

A multi-dataset `Landscape` is given one AnnData holding every dataset's cells, with each name prefixed by its dataset
(`w3_cell123`), and `cell_name_prefix=True`. The prefix is meant to tell the Landscape which dataset a label belongs
to, while it still finds the cell in that dataset's DegaFiles under the bare name (`cell123`).

In 0.29.1 the prefix is cut off in Python before the labels are sent, and the browser looks cells up by bare name
only. When the datasets' DegaFiles reuse cell names, which IST DegaFiles do (`cell1`, `cell2`, … in every section),
labels from different datasets collide. Every dataset is then shown with the labels of the last dataset in the
AnnData.

## Environment

- celldega 0.29.1, the latest on PyPI as of 2026-12-07, with Python 3.11 and JupyterLab 4.0.7.
- The data is six DegaFiles datasets (`devbrain_zeiss_w1` … `w6`, IST / DRAGEN, `technology="Xenium"`). Each names
  its cells `cell1 … cellN`, with N between 170k and 223k.

## Intended behaviour

`Landscape(base_url=[...], dataset_names=[...], cell_name_prefix=True, adata=<combined AnnData>)` should:

1. Show each dataset's cells with that dataset's labels, found through the prefixed AnnData names.
2. Keep doing so when the built-in dataset dropdown switches datasets.
3. Leave the DegaFiles unchanged.

## Minimal reproduction (offline, no DegaFiles needed)

```python
import io

import anndata as ad
import numpy as np
import pandas as pd
import celldega as dega

# Two datasets whose DegaFiles both name their cells cell1, cell2, cell3 (as IST DegaFiles do).
# One combined AnnData, obs names prefixed by dataset; the same bare name has different clusters per dataset.
obs = pd.DataFrame(
    {"leiden": pd.Categorical(["0", "1", "2", "2", "0", "1"])},
    index=["dsA_cell1", "dsA_cell2", "dsA_cell3", "dsB_cell1", "dsB_cell2", "dsB_cell3"],
)
adata = ad.AnnData(obs=obs, uns={"leiden_colors": ["#1f77b4", "#ff7f0e", "#2ca02c"]})

landscape = dega.viz.Landscape(
    technology="Xenium",
    base_url=["https://example.invalid/dsA", "https://example.invalid/dsB"],
    dataset_names=["dsA", "dsB"],
    cell_name_prefix=True,
    adata=adata,
    cluster_attr="leiden",
    transform=np.eye(3),
)

sent = pd.read_parquet(io.BytesIO(landscape.meta_cell_parquet))
print(sent.to_string(index=False))

# The front end parses this into one object keyed by cell_id, so a later row overwrites an earlier one.
browser = sent.drop_duplicates("cell_id", keep="last").set_index("cell_id")["leiden"]
for ds in ["dsA", "dsB"]:
    own = adata.obs.loc[adata.obs_names.str.startswith(ds + "_"), "leiden"]
    bare = own.index.str.split("_", n=1).str[1]
    print(f"{ds}: expected {list(own)}  shown {list(browser.reindex(bare))}")
```

Output on 0.29.1:

```
cell_id leiden
  cell1      0
  cell2      1
  cell3      2
  cell1      2
  cell2      0
  cell3      1
dsA: expected ['0', '1', '2']  shown ['2', '0', '1']
dsB: expected ['2', '0', '1']  shown ['2', '0', '1']
```

The payload carries no dataset, and `cell_id` is no longer unique. Every `dsA` cell gets `dsB`'s label.

## Root cause

### Python: the prefix is cut off before sending (`celldega/viz/widget.py`)

In `Landscape.__init__`, with `cell_name_prefix=True`, the AnnData index is mapped to the bare name before the cell
metadata is serialized:

```python
# widget.py:1436-1440 (Landscape.__init__)
if cell_name_prefix_setting:
    # Trim prefix before first underscore from index
    new_index = meta_cell_df.index.map(
        lambda x: x.split("_", 1)[1] if "_" in str(x) else x
    )
    meta_cell_df.index = new_index
pq_meta_cell = _df_to_bytes(meta_cell_df)
```

The same trimming is done in three other places:
- `widget.py:1470`: `umap_df` (UMAP positions).
- `widget.py:1492`: `centroid_df` (the point-cloud centroids from `obsm["spatial"]`).
- `widget.py:6008`: `Yearbook`.

After trimming, `meta_cell_parquet`, `umap_parquet` and the centroids have duplicate `cell_id`s and no column saying
which dataset each row came from.

### Browser: lookups use the bare DegaFiles name (`celldega/static/celldega.js`, minified)

The bundle is minified, so the locations below are given as strings to search for. Each occurs exactly once in
0.29.1's bundle.

1. **Parsing `meta_cell_parquet` into a plain object keyed by `cell_id`**: `a[c]=B.map(C=>C[I])`, inside the parquet
   reader (`WB=async(t,A="__index_level_0__")=>…`). A later row with the same `cell_id` overwrites an earlier one, so
   the last dataset in the AnnData wins.
2. **Looking up labels when the Landscape first loads**: `if(A[t]!==void 0)return A[t];if(e&&typeof t=="string"){let
   j=t.indexOf("_")`. `t` is a DegaFiles cell name (bare). The fallback strips a prefix from that *looked-up* name, the
   reverse of what's needed, so it does nothing for bare DegaFiles names.
3. **Looking up labels on a dataset switch** (`iiA`, the dropdown handler):
   `A.cats.cell_cats=A.cats.cell_names_array.map(b=>A.cats.meta_cell[b]…`. The lookup uses the bare name, with no
   prefix fallback and no dataset index.
4. **The dataset switch stays in the browser**: `A.obs_store.current_dataset_index.set(t)` is the only record of it.
   No widget trait changes, so Python can't respond by sending that dataset's labels.

As a result, the Landscape can't tell `dsA`'s `cell1` from `dsB`'s `cell1`, whichever dataset is shown.

## Impact on real data (the devbrain perm series, 7.1 in the analysis repo)

The combined AnnData has 1,181,635 cells over six datasets. After trimming, those rows share 222,096 distinct names,
and 216,716 names occur in more than one dataset. I decoded `landscape.meta_cell_parquet` as the front end does
(last row wins) and looked up each dataset's cells by bare name. The share shown with their own cluster:

| dataset (in AnnData order) | cells | % shown with own cluster |
|---|---|---|
| w1 | 200,378 | 15.6 |
| w2 | 201,076 | 18.1 |
| w3 | 211,501 | 22.6 |
| w4 | 206,178 | 23.9 |
| w5 | 202,534 | 38.6 |
| w6 (last) | 159,968 | 100.0 |

w1–w4 do only a little better than random labels would; with these cluster sizes, random labels would match about
11% of cells. w5 does better because its highest cell numbers don't occur in w6.

What was verified and what was inferred:
- **Verified in Python:** the payload contents.
- **Inferred from reading the bundle:** the browser's last-row-wins parsing and bare-name lookups. This has not been
  watched in a browser.
- **Unaffected (by the same reading):** gene colouring, which reads each dataset's own DegaFiles.
- **Wrong in w1–w5 as a consequence:**
  - cluster colours;
  - which cells a linked Clustergram's column clicks (`spatial_clustergram`) light up, although the cluster names
    are right;
  - UMAP positions.

## Related issues, from reading the code (not tested)

- **The cluster bar counts come from all datasets together.** `widget.py:1445` runs
  `cluster_counts = obs[cluster_attr].value_counts()` over the combined AnnData, so the bar chart shows totals
  rather than the current dataset's.
- **One `transform` serves every dataset.** It converts drawn neighbourhoods and gates to µm, so their µm
  coordinates are only right for the first dataset when the datasets have different offsets.
- **Dataset names can't contain `_`.** The prefix is cut at the first `_`. Nothing checks that the AnnData prefixes
  match `dataset_names`.

## Suggested fix

1. **Python:** don't strip the prefix from what is sent. Keep the prefixed `cell_id`s in `meta_cell_parquet`,
   `umap_parquet` and the centroids, or add a `dataset` column next to the bare name. Check that the prefixes match
   `dataset_names`, the `short_label` of each `base_urls` entry. Also check that every prefix is followed by a name.
2. **Browser:** when looking up a cell, build the key from the current dataset, for example
   `${base_urls[current_dataset_index].short_label}_${bare_name}`. Do this:
   - on the first load;
   - on every dataset switch (the `iiA` handler), for cluster labels, UMAP positions and other cell attributes;
   - in reverse for selections: the existing strip helper, `miA` (`t.indexOf("_")…substring`), should only strip the
     current dataset's prefix.
3. **Cluster counts:** compute them per dataset, or recount them in the browser after a switch.
4. **Optional:** sync the current dataset index to a widget trait, so Python can respond to a switch.

**How to check the fix:**
- In the reproduction above, each dataset should be shown with its own labels: `dsA` gets `0, 1, 2` and `dsB` gets
  `2, 0, 1`.
- In a browser, switch datasets with the dropdown: the colours should change with the dataset. Clicking a Clustergram
  column should highlight only that cluster's cells in each dataset.

## Workarounds considered (not wanted)

- **Write each dataset's clusters into its DegaFiles `cell_clusters/`** and leave out `adata`. This works with
  0.29.1, but only one clustering fits there, and the user doesn't want the DegaFiles modified.
- **Use one Landscape per dataset behind a Python dropdown.** This shows the labels correctly, but loses the built-in
  dropdown's state carried across datasets.
