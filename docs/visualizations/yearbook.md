# Yearbook

`Yearbook` shows a grid of cell **portraits**: small, zoomed-in views of the
tissue, each centered on one cell. Use it to compare many individual cells side
by side, such as the cells with the highest expression of a gene or a sample of
a cluster, and to mark cells for review.

<div class="viz-preview">
  <p class="viz-preview-status" role="status">Loading an interactive preview…</p>
  <div id="preview-yearbook"></div>
</div>

*Interactive preview: kidney cells with the highest expression of the podocyte
marker NPHS2, from an Atera whole-transcriptome kidney section. Press the
**play button** for a [guided demo](index.md#demos), or explore it yourself:
page through the portraits, scroll to zoom them together, or query another gene
or cluster.*

A Yearbook's portraits can also show whole datasets: a
[multiverse Yearbook](#multiverse-yearbook) lets you view one dataset across a
multiverse of different analysis approaches, and
[portraits of datasets](#portraits-of-datasets) compare the datasets of a
cohort. Where a [Landscape](landscape/index.md) is one view under one camera, a
Yearbook is a page of portraits; see
[Group landscapes and multiverse Yearbooks](landscape/index.md#group-landscapes-and-portraits).

## Reading a Yearbook

Each portrait shows the image, cell boundaries, and transcripts around one cell,
using the same layers and colors as a [Landscape](landscape/index.md). The
portraits share one zoom level, so cells of different sizes are compared at the
same scale.

[![A Yearbook of kidney podocytes with numbered callouts](../assets/img/visualizations/yearbook/overview.webp)](../assets/img/visualizations/yearbook/overview.webp)

*Podocytes (cluster 16) ranked by their expression of NPHS2.*

| | Control | What it does |
| --- | --- | --- |
| 1 | Query | Find cells by **CLUSTER**, **GENE**, or both; see [Querying cells](#querying-cells). |
| 2 | Pages | Under the query box: move between pages of portraits. |
| 3 | Image | **IMG** shows or hides the image, and **SNAP** saves a [Snapshot](snapshots.md); each channel button toggles a channel, and its slider sets the channel's brightness. |
| 4 | **CELL** | Shows or hides the cells; the slider sets their size. The bars count the clusters of the cells shown; click a bar to show only that cluster's cells. |
| 5 | **TRX** | Shows or hides transcripts; the slider sets their size. Click a gene's bar, or shift-click several, to show only those genes' transcripts. Two or more genes get distinct colors, and typed genes turn the bars into their key (see [Genes and transcripts](landscape/index.md#genes-and-transcripts)). |
| 6 | Gene search | Choose genes by name, as in a Landscape. |
| 7 | Celldega logo | Opens this page. |
| 8 | Portrait | One cell, centered. Hover a cell for its ID and cluster. |
| 9 | Review checkbox | Marks the cell for review; see [Marking cells for review](#marking-cells-for-review). |

## Zooming and panning

Scroll over any portrait to zoom **all** portraits together; each stays centered
on its own cell. Drag a portrait to look around its cell; the view re-centers
when you zoom or change pages. Double-clicking does not zoom.

## Querying cells

The query box, at the left of the control panel, finds cells in the browser,
without Python:

- **Cluster only**: a random sample of that cluster's cells.
- **Gene only**: all cells, ranked by their expression of the gene, highest
  first; the portraits are colored by its expression.
- **Cluster and gene**: that cluster's cells, ranked by the gene.

Type a cluster or gene, choosing from the suggestions, and click **QUERY** or
press ++enter++. The status beside the buttons reports how many cells were
found. **CLEAR** empties the boxes without changing the portraits.

[![Querying glomerular endothelial cells by EMCN, zooming out, and checking cells across pages](../assets/img/visualizations/yearbook/query_review.webp){ width="880" loading=lazy }](../assets/img/visualizations/yearbook/query_review.webp)

*Querying cluster 20, the glomerular endothelium, ranked by the endothelial
marker EMCN, finds 3,967 cells. Zooming out shows each cell's glomerulus;
checking cells on two pages and returning to the start shows that the checks
are kept.*

## Paging

Under the query box, the page indicator shows the current page and the total,
such as `1 / 8`. Use ◀ and ▶ to move one page, or **START**, **MID**, and
**END** to jump.

## Marking cells for review

Click a portrait's checkbox, at its bottom right, to mark or unmark its cell.
Checked portraits have a blue border. The checks belong to the cells, not the
page, so they are kept when you change pages or run another query. Build a
review set this way, such as possible doublets or segmentation errors, and read
it in Python.

## Widget: Python-backed interactions

As a notebook widget, a Yearbook shares its state with Python:

- **Review set**: `yb.selected_cells`, or `yb.get_selected_cells(adata)` for an
  AnnData of the checked cells. Set `yb.selected_cells = []` to clear every
  checkbox.
- **Portraits**: `yb.cells` lists the cells being shown, and `yb.front_end_query`
  the last query run in the browser.
- **Pages and zoom**: `yb.current_page`, `yb.zoom_level`, and the methods
  `next_page()`, `prev_page()`, and `go_to_page(n)`.

```python
reviewed_ids = yb.get_selected_cells()  # same IDs as yb.selected_cells
adata.obs["yearbook_review"] = adata.obs_names.isin(reviewed_ids)

# Or get a copy of the marked cells for downstream work.
reviewed = yb.get_selected_cells(adata)

# Clear every review checkbox, including those on other pages.
yb.selected_cells = []
```

A Yearbook linked to a Clustergram with
[`dega.viz.spatial_clustergram`](../python/viz/api.md), or to a Landscape with
`dega.viz.landscape_yearbook`, updates its query through Python, so these links
need a running kernel. Each Clustergram click replaces the query: a cluster's column
shows a random sample of its cells, a gene's row the cells expressing it most, and a
tile (outlined in blue) the cluster's cells ranked by the gene; the query's other
settings, such as `max_cells`, stay.

## Choosing which cells to show

There are three ways to choose which cells `Yearbook` displays, in increasing
order of power:

1. **An explicit id list**: `cells=["cell_1", "cell_2", ...]`.
2. **A back-end selection**: `selection=...`, accepting a
   [`celldega.select.Selection`](../python/select/api.md), a JSON-ready
   selection dict, or a plain id list. This is the recommended way to drive
   the grid from a Python `AnnData` object.
3. **A front-end query**: `front_end_query=...`, evaluated in the browser
   against the dataset's DegaFiles, needing only a `base_url` and no Python
   `AnnData`.

Use `selected_cells=` to initialize the review checkboxes. The selected list
stores original cell IDs independently of the current page and query.

## Usage

```python
import celldega as dega

yb = dega.viz.Yearbook(
    base_url="https://your-landscape-files-url",
    front_end_query={"gene": "NPHS2", "max_cells": 50},
    rows=2,
    cols=4,
)
yb
```

To highlight genes in every portrait, pass `genes`: only those genes' transcripts
are shown, each in its own color, as if typed into the gene search box. For
example, `genes=["EMCN", "NPHS2"]` shows an endothelial marker beside a podocyte
marker found in endothelial cells.

For constructor arguments, see the [Viz Module API reference](../python/viz/api.md).

## Multiverse Yearbook {#multiverse-yearbook}

The multiverse Yearbook lets you view one dataset across a multiverse of
different analysis approaches. Each portrait shows the whole dataset rather
than a cell, colored by one result: pass the cell attributes (`adata.obs`
columns) as `multiverse`, such as clusterings at several resolutions or the
domains of several spatial-domain methods. Each portrait shows the same cells
colored by one attribute and is titled with the attribute and its number of
categories. Hovering a cell lists its category in every portrait.

```python
import celldega as dega

yb = dega.viz.Yearbook(
    base_url=degafiles_url,
    adata=adata,
    multiverse=["leiden_0.5", "leiden_1", "banksy_domain"],
)
```

A dictionary titles the portraits:
`multiverse={"Leiden 0.5": "leiden_0.5", "BANKSY": "banksy_domain"}`.

Categories from different runs don't correspond: cluster 3 of one clustering
has nothing to do with cluster 3 of another, so shared colors would suggest
links that aren't there. Match the colors to a reference first with
[`dega.set.match_colors`](../python/set/api.md#matching-colors):

```python
# Clusterings at three resolutions, colored alike where their clusters match.
resolutions = ["leiden_0.5", "leiden_1", "leiden_2"]
clusterings = dega.set.concat_sets(
    [dega.SetCollection(adata, set_col=column) for column in resolutions]
)
dega.set.match_colors(clusterings, reference="leiden_1", adata=adata)
yb = dega.viz.Yearbook(base_url=degafiles_url, adata=adata, multiverse=resolutions)
```

[![A multiverse Yearbook of a pancreas section: three portraits titled Leiden 0.2, Leiden 0.5 and Leiden 1](../assets/img/visualizations/yearbook/multiverse.webp){ width="880" loading=lazy }](../assets/img/visualizations/yearbook/multiverse.webp)

*One Xenium pancreas section across Leiden clusterings at resolutions 0.2, 0.5
and 1, with colors matched to resolution 1.*

A multiverse Yearbook shows whole datasets, so it does not take `cells`,
`selection`, or `front_end_query`.

## Portraits of datasets

Several datasets make a portrait each, to compare the datasets of a cohort:
pass the datasets' names as `datasets` and the folder that holds them as
`base_url`, or a list of `base_url`, such as its sections. Each portrait shows
one dataset, titled with its name.

```python
# The sections of a cohort, each in a folder of cohort_url named after it, and
# one AnnData whose obs names start with each section's name (cell_name_prefix).
yb = dega.viz.Yearbook(
    base_url=cohort_url,
    datasets=["section_1", "section_2", "section_3"],
    adata=adata,
    color="cell_type",
    cell_name_prefix=True,
)
```

`multiverse`, or several datasets, set `entity="dataset"` on their own, so
`entity` rarely needs to be given. A Yearbook shows one of them at a time: not
several datasets across a multiverse, and not cells in several colors.

In a multiverse Yearbook and in portraits of datasets, the portraits share one
camera: pan or zoom one and every portrait follows, each on its own dataset.
Each portrait works like a [Landscape](landscape/index.md), with the same
control panel, gene search, and bars. With several datasets, only the dataset
in focus (its title in bold) loads transcripts and cell boundaries; zoom in on
another, or click one of its cells, to bring it into focus. A multiverse
Yearbook draws them in every portrait, so its portraits share half the tiles
one Landscape loads at a time: the more portraits, the further in they load.
The grid is as square as fits unless `rows` or `cols` set it, and it is not
paged. Portraits of several datasets color genes and cell attributes as a
[group landscape](landscape/index.md#several-datasets-in-one-view) does: on one
expression scale, and with one color per category in every dataset. Newly
selected genes show in every portrait together, once each dataset has loaded
them; a loading mark covers a portrait while its dataset loads.

A [Snapshot](snapshots.md) of a multiverse Yearbook, or of portraits of
datasets, records what its portraits show, and `dega.viz.from_png` reopens it as
the same Yearbook, on the dataset that was in focus. Pass the AnnData again
where its attributes came from one: `dega.viz.from_png(path, adata=adata)`.

A Clustergram linked with [`dega.viz.spatial_clustergram`](../python/viz/api.md)
works as it does with a Landscape, in the browser without a kernel. Its clusters
show in every portrait. In a Clustergram of the overlaps of several methods'
domains, a group of domains shows each method's domains in that method's
portrait (see [consensus sets](../python/set/api.md#consensus-sets-across-yearbook-portraits)).
To lay several datasets out side by side in one view instead, a group landscape
under a single camera, use a Landscape's
[`grid`](landscape/index.md#several-datasets-in-one-view).

## Cells from several datasets

Portraits of cells come from one dataset at a time. To review cells across a
cohort, give the datasets with `entity="cell"`: the Yearbook names the dataset
shown under the **IMG** row, with a ▾, and picking another shows that
dataset's cells. Each dataset opens on the current query (a cluster's cells,
or the cells ranked by a gene), else on random cells.

```python
yb = dega.viz.Yearbook(
    base_url=cohort_url,
    datasets=["section_1", "section_2", "section_3"],
    entity="cell",
    front_end_query={"gene": "EPCAM"},
)
yb.dataset_index = 1  # show section_2 from Python
```

With one AnnData whose obs names start with each dataset's name
(`cell_name_prefix=True`), `cells` and `selection` can name cells of any
dataset: each dataset shows its own cells of the list, and none when it has
none of them. The cells checked for review are kept per dataset, and
`selected_cells` holds those of the dataset shown.

## Examples

The [Atera kidney tutorial](../examples/tutorial_notebooks/Atera_Kidney_Landscape-Clustergram.ipynb)
includes a Yearbook for inspecting individual cells alongside a Landscape. The
[Atera kidney Yearbook review](../examples/brief_notebooks/Atera_Kidney_Yearbook_Review.ipynb)
uses `dega.select` to build a candidate queue, inspect portraits across pages,
and retrieve checked cell IDs for follow-up.
Two short tutorials use the same dataset to check analysis decisions by eye:
[review a low-quality cell filter](../examples/brief_notebooks/Atera_Kidney_Low_Quality_Review.ipynb)
before applying it, and
[review ectopic expression](../examples/brief_notebooks/Atera_Kidney_Ectopic_Expression_Review.ipynb)
to judge whether it looks like spillover from neighboring cells.

## Screenshot sources

The screenshots and animation show the
[Atera whole-transcriptome kidney DegaFiles](https://github.com/broadinstitute/Celldega_Atera_v1_WTA_Kidney_non_diseased_FFPE),
and, for the multiverse Yearbook, the Xenium pancreas DegaFiles with the
[hosted Scanpy AnnData](https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/blob/main/Xenium_V1_human_Pancreas_FFPE_outs.h5ad),
captured with Celldega 0.30.0 using
[`scripts/docs_screenshots/capture.py`](https://github.com/broadinstitute/celldega/tree/main/scripts/docs_screenshots).
