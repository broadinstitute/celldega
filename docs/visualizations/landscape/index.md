# Landscape

`Landscape` shows where cells are and what they express: tissue images, cells,
transcripts, and neighborhoods drawn together, or the same cells in a
low dimensional embedding such as a UMAP.

<div class="viz-preview">
  <p class="viz-preview-status" role="status">Loading an interactive preview…</p>
  <div id="preview-landscape"></div>
</div>

*Interactive preview: an Atera whole-transcriptome kidney section. Press the
**play button** for a [guided demo](../index.md#demos) of about two and a half
minutes: from the whole tissue down to single transcripts, then cell clusters,
genes, and a glomerulus, a blood vessel and a tubule. Or explore it yourself:
scroll to zoom, drag to pan, and click a cell cluster or gene. Open a
[larger view](../../gallery/gallery_atera_kidney.md) in the Gallery.*

In spatial data, a Landscape lets you ask where a cell type sits in the tissue,
which cells express a gene, and which cells neighbor each other.

A Landscape is one view, under one camera, of one dataset or of several side by
side (a group landscape). A [Yearbook](../yearbook.md) gives each dataset, or
each analysis of one dataset (a multiverse Yearbook), a portrait of its own; see
[Group landscapes and multiverse Yearbooks](#group-landscapes-and-portraits).

Spatial Landscapes read [DegaFiles](../../getting-started/file_formats.md#degafiles),
loading the image, cell, and transcript tiles needed for the current view. This
page covers the spatial view. [UMAP and XY](umap-xy.md) covers embeddings and
single-cell data, and [Neighborhoods](neighborhoods.md) covers drawing and
using tissue regions and gates.

## Reading a Landscape

Close up, a Landscape layers the microscopy image, each cell's segmentation
boundary and centroid, and every detected transcript. Cells are colored by
cluster, and transcripts by gene. The bar graphs in the control panel summarize
what is in view: the **CELL** bars count cells per cluster, and the **TRX** bars
count transcripts per gene.

[![Close-up of a kidney glomerulus in a Landscape, with numbered callouts](../../assets/img/visualizations/landscape/overview.webp)](../../assets/img/visualizations/landscape/overview.webp)

*A glomerulus in a whole-transcriptome kidney section. Podocytes (cluster 16)
lead the CELL bars and the podocyte gene PODXL leads the TRX bars, because they
are what is in view.*

| | Control | What it does |
| --- | --- | --- |
| 1 | View and image | The view menu (here **SPATIAL**) switches between the tissue, a **UMAP**, and an **XY** view of two genes, when the data have them. The image menu (**IMG**) shows or hides the image, and **SNAP** saves a [Snapshot](../snapshots.md). Each channel button toggles a channel, and its slider sets the channel's brightness. |
| 2 | **CELL** | Shows or hides cells; the slider sets their size. The bars rank clusters by the number of cells in view. |
| 3 | **TRX** | Transcripts and gene expression. Its button and slider depend on the zoom; see [Genes and transcripts](#genes-and-transcripts). The bars rank genes. |
| 4 | Gene search | Color cells by one or more genes. The box below describes the selected gene. |
| 5 | Celldega logo | Opens this page. |
| 6 | The view | Scroll to zoom, drag to pan, hover for details, and click to select. |

The control panel is shared with Yearbook, CellCloud, and NeighborhoodCloud; see
[the control panel](../index.md#the-control-panel).

## Zooming and panning

Scroll to zoom and drag to pan. A Landscape uses **semantic zoom**: what it
draws, and what its controls do, change with the zoom level.

- **Zoomed out**, each cell is a dot colored by cluster or gene expression, over
  the whole tissue.
- **Closer in**, the image appears at higher resolution, and **TRX** can load the
  transcripts and cell boundaries in view on request.
- **Close up**, transcripts and cell boundaries load automatically for the tiles
  in view.

Because a Landscape only loads the tiles in view, it stays responsive even for
datasets with over a billion transcripts. See
[Performance](../../getting-started/index.md#performance).

[![Zooming from a kidney section into a glomerulus until transcripts load](../../assets/img/visualizations/landscape/zoom.webp){ width="880" loading=lazy }](../../assets/img/visualizations/landscape/zoom.webp)

*Scrolling into a glomerulus: cell boundaries and transcripts load as the view
narrows, and the TRX button becomes active.*

Double-clicking does not zoom. The zoom stops slightly beyond the whole tissue
and at about 10 µm across the view; `min_zoom` and `max_zoom` change these
limits.

## Images

**IMG** shows or hides the image. Each channel, such as DAPI or a membrane
stain, has a button to show or hide it and a slider for its brightness. When an
aligned H&E image has been added to the DegaFiles, an **FLR / H&E** selector
next to **IMG** switches between the fluorescence channels and H&E; see
[Add aligned H&E to DegaFiles](../../python/aligned_he.md).

[![Turning image channels off and on and changing the DAPI brightness](../../assets/img/visualizations/landscape/image_channels.webp){ width="880" loading=lazy }](../../assets/img/visualizations/landscape/image_channels.webp)

*Hiding the cells, turning off the boundary and RNA channels, adjusting DAPI
brightness, and restoring them.*

When you select a cluster or gene while zoomed out, the image is hidden so that
the selected cells stand out. It returns when you zoom in close or clear the
selection.

## Cells and clusters

**CELL** shows or hides the cells, and its slider sets their size. Click a
cluster's bar to show only that cluster; click it again to show all clusters.
**Shift-click** more bars to add clusters to the selection. Hover a bar for its
cell count. You can also click a cell in the view to select its cluster.

[![Selecting podocytes and then adding glomerular endothelial cells](../../assets/img/visualizations/landscape/select_clusters.webp){ width="880" loading=lazy }](../../assets/img/visualizations/landscape/select_clusters.webp)

*Selecting podocytes (cluster 16) outlines every glomerulus in the section;
shift-clicking adds glomerular endothelial cells (cluster 20).*

Selecting a cluster clears any gene selection.

## Genes and transcripts

Click a gene's bar, or type its name in the gene search box, to color cells by
its expression. Type several names separated by commas, or **shift-click**
several bars, to color cells by their **combined** (summed) expression; up to the
20 highest-expressed genes are combined. Clear the search box, or type
`cluster`, to return to cluster colors.

With two or more genes selected you are comparing them, so their transcripts get
distinct colors for the comparison (a gene's own color is arbitrary, and two can
look alike). Genes typed in the search box, or sent by a Clustergram, Clerk or
`apply_state`, also turn the gene bars into the comparison's key: just those genes,
in their colors, with their counts in view. Shift-clicked bars keep every bar, since
you're picking from the ranking; shift-clicking a gene on a key removes it from the
comparison. Selecting a single gene, or a cluster, ends the comparison.

[![Searching for NPHS2 and EMCN to color cells by their combined expression](../../assets/img/visualizations/landscape/search_genes.webp){ width="880" loading=lazy }](../../assets/img/visualizations/landscape/search_genes.webp)

*Searching for the podocyte marker NPHS2 and the endothelial marker EMCN lights
up every glomerulus across the section; zooming into one shows the two genes'
individual transcripts.*

### The TRX controls change with the zoom

The **TRX** button and slider are an example of semantic zoom:

| Zoom | TRX button | TRX slider |
| --- | --- | --- |
| Close up | Blue or gray: shows or hides transcripts, which load automatically | Transcript size |
| Closer in | Gray: click to load the transcripts and boundaries in view | Cell expression opacity, once a gene is selected |
| Zoomed out | Faded: transcripts are not available | Cell expression opacity, once a gene is selected |

Zoomed out, a selected gene colors cells, and the slider sets how strongly; the
gene box shows the expression that reaches full color, such as
`Full opacity at ≥ 145`. Close up, the same selection shows only those genes'
transcripts, each colored by gene, and the slider sets their size. Selecting a
gene makes its transcripts larger than they start (the slider slides a third
of the way along), so that a few genes' transcripts show in a view of many
cells; drag the slider further to make them up to three times as large again.

[![Kidney section colored by NPHS2 and EMCN expression, zoomed out](../../assets/img/visualizations/landscape/genes_zoomed_out.webp){ width="880" loading=lazy }](../../assets/img/visualizations/landscape/genes_zoomed_out.webp)

*Zoomed out: cells colored by the combined expression of NPHS2 and EMCN. Every
glomerulus stands out; the fainter signal elsewhere fits EMCN in endothelial
cells outside the glomeruli.*

[![Glomerulus showing NPHS2 and EMCN transcripts over DAPI](../../assets/img/visualizations/landscape/genes_zoomed_in.webp){ width="880" loading=lazy }](../../assets/img/visualizations/landscape/genes_zoomed_in.webp)

*Close up, with cells hidden: NPHS2 transcripts (teal) along the podocytes and
EMCN transcripts (yellow) in the capillaries, two orthogonal markers in one
glomerulus.*

The gene box describes the selected genes using [UniProt](https://www.uniprot.org/)
(human gene symbols). Clicking a transcript selects its gene.

### Sequencing-based spatial data

Sequencing-based technologies such as Visium HD measure expression in a grid of
small bins rather than as individual transcripts. To show this as transcripts,
preprocessing creates one point per count in each bin and adds a small random
offset, or **jitter**, so that a bin's points spread out instead of drawing on
top of each other. Zoomed in, each bin then shows the mix of genes it detected,
in their gene colors, and the same gene controls work as for imaging data. The
positions within a bin are a visual aid, not measured locations.

[![Zooming into Visium HD plasma cells, selecting IGKC, and zooming back out](../../assets/img/visualizations/landscape/visium_hd.webp){ width="880" loading=lazy }](../../assets/img/visualizations/landscape/visium_hd.webp)

*Visium HD colorectal cancer: zooming from the whole section into normal crypts
reveals jittered transcripts, and the TRX bars are led by plasma-cell genes
(IGKC, PIGR, JCHAIN). Selecting IGKC and hiding the H&E shows its transcripts in
the plasma cells around the crypts; zooming out shows IGKC across the section.*

Celldega's preprocessing writes these points with
`pre.write_pseudotranscripts_from_sbg`, whose `jitter` argument sets the range of
the offset; see the [pre API](../../python/pre/api.md). The
[Visium HD colorectal cancer tutorial](../../examples/tutorial_notebooks/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich.ipynb)
explores this dataset with a linked Clustergram and Enrich.

## Spaces and embeddings

The same cells can be shown in more than one **space**: their positions in the
tissue, and a low dimensional **embedding**, such as a UMAP computed from their
expression. Pass an AnnData with `obsm["X_umap"]`, for example from Scanpy, along
with the DegaFiles, and **UMAP** and **SPATIAL** move the cells between the two
spaces. The move is animated so that you can follow the cells. Select a cluster
in one space, then switch to the other to see where those cells are.

[![Pancreas cells moving from the tissue into a UMAP and back, with the islet cluster selected](../../assets/img/visualizations/landscape/spaces.webp){ width="880" loading=lazy }](../../assets/img/visualizations/landscape/spaces.webp)

*Xenium pancreas: zoomed out on the tissue, the cells move into their Scanpy
UMAP. Selecting the islet cluster (9) highlights it in the UMAP, and switching
back to **SPATIAL** shows the islets in the tissue.*

In both spaces, the bar graphs describe the cells in view, so zooming into a
region is a way to **query its neighborhood**: a tissue region in the spatial
view, or a group of similar cells in the UMAP.

The [Scanpy–Squidpy Xenium pancreas tutorial](../../examples/tutorial_notebooks/Scanpy-Squidpy_Xenium_Pancreas.ipynb)
computes this UMAP with Scanpy and passes it to the Landscape. The AnnData's cell
IDs must match the DegaFiles:

```python
adata.obs_names = adata.obs["cell_id"].astype(str)  # Xenium cell IDs
landscape = dega.viz.Landscape(base_url=base_url, adata=adata, cluster_attr="leiden")
```

See [UMAP and XY](umap-xy.md) for more about embeddings.

## Hovering for details

Hover over a cell for its ID and cluster, and its expression when cells are
colored by a gene. Hover over a transcript for its gene, with the protein name
and description from UniProt.

[![Tooltip describing a transcript of NES](../../assets/img/visualizations/landscape/transcript_tooltip.webp){ width="880" loading=lazy }](../../assets/img/visualizations/landscape/transcript_tooltip.webp)

*Hovering a transcript shows its gene, here NES (Nestin), with a description.*

## Single-cell Landscapes

For single-cell RNA-seq, a Landscape needs no DegaFiles. Save your Scanpy
AnnData as an AnnData Zarr store with a CSC copy of the expression matrix, and
the browser reads the cells, their UMAP, and one gene at a time directly from the
store. Add a Clustergram of cell-type marker genes for a linked
Landscape–Clustergram. Spatial data needs one more step, preparing DegaFiles for
the images, transcripts, and boundaries, but single-cell data goes straight from
an AnnData:

```python
import scanpy as sc
import celldega as dega

# Cells: a CSC copy lets the browser read one gene at a time.
adata.layers["counts_csc"] = adata.layers["counts"].tocsc()
adata.write_zarr("cells.zarr")

# Cell-type marker genes as a dot plot, clustered on both axes.
sc.tl.rank_genes_groups(adata, groupby="cell_type")
markers = dega.clust.Matrix(adata, groupby="cell_type")
markers.norm("row", by="zscore")
markers.cluster(view="rank_genes_groups", levels=[1, 3, 5, 10])

landscape = dega.viz.Landscape(
    zarr_url="cells.zarr", zarr_layer="counts_csc", cluster_attr="cell_type"
)
cgm = dega.viz.Clustergram(matrix=markers, rank_dim=3)
dega.viz.spatial_clustergram(landscape, cgm)
```

In a single-cell Landscape, the bars describe the cells in view. As you pan and
zoom, the **CELL** bars count the cells of each type in view, which gives the
local cell-type proportions. With cell-type signatures, the gene bars estimate the
mean expression of the cells in view from those proportions, and **TRX** turns
purple. See
[viewport estimates](umap-xy.md#viewport-cell-types-and-estimated-expression).

Zooming in therefore queries the **local neighborhood** you are looking at, in
data space here just as in tissue space for spatial data: which cell types are
in this part of the UMAP, and which genes characterize them. Click a gene from
those bars, then zoom out to see how localized its expression is.

[![Zooming into the spermatids of the Tabula Sapiens UMAP, selecting their top gene, and zooming out](../../assets/img/visualizations/landscape/single_cell.webp){ width="880" loading=lazy }](../../assets/img/visualizations/landscape/single_cell.webp)

*Tabula Sapiens: zooming into the swirl of spermatids at the top of the UMAP,
the CELL bars narrow to spermatids and spermatocytes, and TRX turns purple.
Selecting the top estimated gene, RGMB-AS1, and zooming out shows its expression
concentrated in the swirl.*

Explore the 1.1-million-cell atlas with its linked marker
[Clustergram in the Gallery](../../gallery/gallery_tabula_sapiens_clustergram.md),
or follow the
[Tabula Sapiens notebook](../../examples/tutorial_notebooks/Tabula_Sapiens_Landscape-Clustergram-Enrich.ipynb)
to build the Landscape, Clustergram, and Enrich from AnnData Zarr stores. The
[Chromium PBMC tutorial](../../examples/tutorial_notebooks/Scanpy_Chromium.ipynb)
walks through the same steps from a Scanpy analysis.

## Multiple datasets

Pass a list of DegaFiles URLs to switch between datasets in one Landscape. The
dataset shown is named under the **IMG** row, above the image channels, with a
▾: click it to list the datasets. Switching keeps the selected clusters, genes,
and view where possible:

```python
landscape = dega.viz.Landscape(
    base_url=["https://host/sample_a", "https://host/sample_b"],
    dataset_names=["Sample A", "Sample B"],
)
```

Each item can also be a dictionary with `url`, `label`, and `short_label`.

[![A Landscape of a colorectal cancer section with its dataset menu, numbered 1, under the IMG row](../../assets/img/visualizations/landscape/dataset_menu.webp){ width="880" loading=lazy }](../../assets/img/visualizations/landscape/dataset_menu.webp)

*Three colorectal cancer sections in one Landscape: the dataset menu (1) names
the section shown, P1, and lists the others.*

Datasets kept in one folder can be given by name instead: `base_url` is the
folder, and each dataset's DegaFiles are in the folder named after it. The
names label the datasets. For DegaFiles kept deeper, `{dataset}` in `base_url`
marks where each name goes:

```python
landscape = dega.viz.Landscape(
    base_url="https://host/cohort",  # https://host/cohort/sample_a, ...
    datasets=["sample_a", "sample_b"],
)
landscape = dega.viz.Landscape(
    base_url="https://host/cohort/{dataset}/degafiles",
    datasets=["sample_a", "sample_b"],
)
```

### Several datasets in one view

To see the datasets together, lay them out side by side with `grid`: a group
landscape, under one camera. Each dataset's name sits above its image, clear of
the data. Zoom in on a dataset to bring it into focus. Only the dataset in focus
loads transcripts and cell boundaries, and a group landscape has no dataset menu. `grid=True` makes the
grid as square as fits; `grid=(rows, cols)` sets it, with `None` for as many as
needed, such as `(None, 3)`. Here one AnnData covering every dataset colors them
all by one result; its obs names start with each dataset's name:

```python
landscape = dega.viz.Landscape(
    base_url=cohort_url,
    datasets=["section_1", "section_2", "section_3"],
    adata=adata,
    cluster_attr="cell_type",
    cell_name_prefix=True,
    grid=True,
)
```

[![Three colorectal cancer sections side by side in one Landscape, colored by CEACAM5](../../assets/img/visualizations/landscape/group_landscape.webp){ width="880" loading=lazy }](../../assets/img/visualizations/landscape/group_landscape.webp)

*A group landscape of the three sections (`grid=(1, 3)`), with every section's
cells colored by CEACAM5 expression.*

Selected genes color every dataset on one scale. Full opacity is set by the
largest expression in any of the datasets (for several genes, the largest
per-cell sum), so equal expression looks the same in each dataset, whichever is
in focus, and the **TRX** slider rescales them all. Newly selected genes load
in every dataset at once, with a loading mark over each dataset while its own
expression loads. The datasets take the genes together once the last one has
loaded, and keep the colors they had until then, so the scale is the same from
the first frame. With one AnnData covering the datasets, another cell
attribute's categories keep one color across the datasets, including
categories the dataset in focus lacks. A click on a cell of any dataset then
selects its category in every dataset at once, without changing the focus, and
the cell bars count the cells of all the datasets. Datasets that each bring
their own clusters come into focus on a click instead, and the bars count the
dataset in focus. The gene bars show each gene's mean expression across the
datasets, weighted by their numbers of cells.

A [Snapshot](../snapshots.md) of a group landscape records its grid and
the dataset in focus, and `dega.viz.from_png` reopens the datasets side by side
on that dataset. From Python, `landscape.apply_state({"dataset": "section_2"})`
brings a dataset into focus by its name or its position (from 0); with a dataset
menu it picks that dataset.

To give each dataset a view of its own instead, with the cameras in step, use a
Yearbook's [portraits of datasets](../yearbook.md#portraits-of-datasets).

### Group landscapes and multiverse Yearbooks {#group-landscapes-and-portraits}

A **Landscape** is one view, under one camera. A **Yearbook** is a page of
portraits: a view for each subject, side by side. Either one can show one
dataset across a multiverse of analysis approaches (the results of different
algorithms or parameters), or several datasets with one result:

| | One dataset, a multiverse of results | Several datasets, one result |
| --- | --- | --- |
| **Landscape** | One view of the dataset. Give the results as `cell_attr` and switch between them with the attribute menu under **CELL**. | A **group landscape**: the datasets side by side in one view (`grid`). Zoom in on one to bring it into focus. |
| **Yearbook**, portraits | A **multiverse Yearbook**: a portrait per result (`multiverse=[...]`), each of the same cells. | A portrait per dataset (a list of `base_url`). |

Portraits of datasets share one camera: pan or zoom one and the others follow.
The Yearbook's original portraits are of cells: different cells of one dataset,
each portrait centered on its own cell.

Working with a cohort takes two steps. First, look across the multiverse on one
dataset of the cohort: run several spatial-domain methods on it, for example,
or one method with several parameters, and decide which works best, which ones
agree, and what consensus to define from them. Then give the whole cohort the
result you chose: run that analysis on every dataset, and compare niches,
cell-type composition, or gene expression across the cohort.

```python
import celldega as dega

# 1. A multiverse Yearbook: the domains of three methods on one section.
yb = dega.viz.Yearbook(
    base_url=section_url,
    adata=section,
    multiverse=["domain_a", "domain_b", "domain_c"],
)

# 2. One result on the cohort: neighborhoods on every section, each in a
#    folder of cohort_url named after it, from one AnnData whose obs names
#    start with each section's name.
sections = ["section_1", "section_2", "section_3"]
landscape = dega.viz.Landscape(  # a group landscape
    base_url=cohort_url,
    datasets=sections,
    adata=adata,
    cluster_attr="neighborhood",
    cell_name_prefix=True,
    grid=True,
)
yb = dega.viz.Yearbook(  # a portrait per section
    base_url=cohort_url,
    datasets=sections,
    adata=adata,
    color="neighborhood",
    cell_name_prefix=True,
)
```

## Pins: points of interest {#pins-points-of-interest}

[Snapshots](../snapshots.md) can also annotate the tissue itself, like pins on a map of places you've
been, each with a photo and a postcard about it. Give a Landscape a collection of
Snapshots and each one becomes a pin at the center of its view. **PINS** shows or
hides them; hovering a pin shows its Snapshot's name and memo, and clicking it opens
its view. Where drawn neighborhoods outline regions, pins mark points of interest
with whatever explanation you write, for your future self or a collaborator.

```python
poi = dega.viz.Snapshots(landscape.snap)          # the Snapshots you saved with SNAP
poi = dega.viz.Snapshots("celldega_files/snapshots")  # or every Snapshot PNG in a folder
poi = dega.viz.Snapshots(["glomerulus.png", "medulla.png"])  # or chosen files

landscape.pins = poi
landscape.show_pins = True  # or press PINS

# Pins can also be pre-loaded when the Landscape is created:
landscape = dega.viz.Landscape(base_url=..., snapshots=poi, show_pins=True)
```

`Snapshots` is a small named collection (`poi.names()`, `poi["Glomerulus"]`,
`poi.add(path, name=...)`, and `poi.card("Glomerulus", landscape=landscape)` for a
postcard chosen by name). While shown, the pins are also listed by name in place of
the image controls; click one to open its view. Snapshots of other data than the
Landscape's are skipped, with a warning. A pin sits in the space its Snapshot shows,
the tissue or the UMAP, and appears while the Landscape shows that space; the list
names them all and marks those in the other space, which opening switches to. On a
[group landscape](#several-datasets-in-one-view) a pin belongs to the dataset its
Snapshot was taken in: it is drawn on that dataset whichever one is in focus, and
where the datasets are shown one at a time it appears with its own dataset (the list
names the dataset of the others). XY
Snapshots aren't pinned (their axes depend on the genes chosen), and Clustergram and
Yearbook Snapshots are shown as cards instead. Pins live in
the widget's state, so opening one works in a saved notebook or static page without a
kernel. In JavaScript, pass `pins` (or `pin_data`) and `show_pins` to
`celldega.landscape(el, {...})`: each pin is `{name, description, target: [x, y],
space, snapshot}`, with `space` `"spatial"` (the default) or `"umap"`, and with
several datasets `dataset`, the index of the one it belongs to.

## Tours

A **tour** is a Landscape that explains itself: an ordered list of **stops**, each
a view of the data with a short caption and, where there is more to say, longer
details. A play button plays the stops in order. The caption stays over the view
while the camera glides to the stop and the stop's settings (genes or clusters,
layers, the space shown) are applied, so a reader is walked through what is
interesting about a dataset without a narrated recording.

### Making a tour

```python
landscape = dega.viz.Landscape(base_url=..., tour="glomeruli", tour_edit=True)
landscape
```

With `tour_edit=True` a bar runs along the bottom of the view. Browse as usual, and
when the view shows something worth explaining:

- **+** adds the view as a stop: the camera, the space, the genes or clusters, the
  layers and the selected cells, as they are.
- Click **[add text]** to write the stop's caption (Enter keeps it, Shift+Enter
  starts a new line), and **[add details]** for a longer description in Markdown.
- Each stop is a segment of the bar. Click a segment to select its stop, and the
  camera glides back to its view.
- Moving the view does not change a stop by itself. While the view is no longer the
  selected stop's, **Cancel** (or Esc, with the pointer over the Landscape) puts the
  camera, the genes or clusters and the layers back to the stop's, and **Save** keeps
  what is shown in the stop.
- The **×** on the selected segment deletes its stop (**Undo** is offered for a few
  seconds), and Alt+← and Alt+→ move it earlier or later.
- **Preview** plays the tour as it is, from its first stop, and returns to the view
  it started from.
- **Save** writes the tour to `celldega_files/tours/glomeruli.json` (set `tour_dir`
  for another folder). It is blue while there is something to save: edits that are
  not in the file yet, or a view to keep in the selected stop.

A tour named for the first time starts empty, and its file is written on the first
Save. `landscape.save_tour()` writes it from Python.

### Giving a tour

```python
landscape = dega.viz.Landscape(base_url=..., tour="glomeruli")

landscape.tour_edit = False  # or switch a Landscape that is making its tour
```

Without `tour_edit` the Landscape shows a large play button named after the tour
("glomeruli tour"). Pressing it plays the stops in order: the camera glides to a
stop, its caption stays up for as long as it takes to read, and the view rests half
a second more before the camera leaves for the next. While it plays:

- the bar shows the stops; hover one for its name and a small picture of its view;
- clicking a stop in the bar pauses the tour there: the stop that is playing at
  once (click it again to go on), another once the camera has reached it;
- the chevron under a caption opens the stop's details, which pauses the tour until
  they are closed; the chevron beside the caption hides the captions;
- **Pause** does the same from the right of the bar: it hands the view over to
  look around, and **Resume** takes the tour up where it was;
- **×** ends the tour. The view is put back as it was before the tour, as it is
  when the tour has played to its end.

`tour` takes a name (a file in `tour_dir`), the path of a tour's `.json` file, or a
tour record. `landscape.tour` reads the tour and replaces it, and
`landscape.tour = None` removes it. A tour is of one Landscape's data: one made on
other data is refused, with a message that says why. A Landscape has one tour at a
time, and several Landscapes of the same data can each give their own.

A [group landscape](#several-datasets-in-one-view) takes a tour too. Each stop keeps
which dataset is in focus, so a tour can start on the whole group, go to one dataset
and on to another.

The tour is kept in the widget's state, so it plays in a saved notebook or a static
page without a kernel (there, Save downloads the file instead). In JavaScript, pass
`tour` (a tour record, or the URL of its file) and `tour_edit` to
`celldega.landscape(el, {...})`.

### The tour file

A tour is one JSON file, written with its keys in a fixed order so that it reads
well in a diff:

```json
{
  "celldega_tour": 1,
  "name": "glomeruli",
  "author": "you",
  "created": "2026-12-23T13:20:25-05:00",
  "updated": "2026-12-23T13:41:02-05:00",
  "celldega_version": "0.31.0",
  "source": {"widget": "Landscape", "base_url": "..."},
  "identity": {"cells": {"count": 399120, "hash": "..."}},
  "stops": [
    {
      "caption": "Podocytes ring each glomerulus",
      "details": "Longer **Markdown**, shown when the reader asks for it.",
      "state": {"space": "spatial", "view": {"target": [30100, 15150, 0], "zoom": -2.2}},
      "thumbnail": "data:image/png;base64,..."
    }
  ]
}
```

`source` and `identity` say which data the tour is of. Each stop's `state` is the
whole of what the Landscape showed (never a difference from the stop before), in
the settings `landscape.apply_state` takes, and its `thumbnail` is a small picture
for the bar. `celldega.viz.tours` reads, checks and writes these files.

### Tours and Snapshots

Tours do not use **SNAP**, and a Snapshot is not needed to make a stop. The two are
related, though: a stop's `state` holds the same replay settings as a
[Snapshot](../snapshots.md)'s, so a Snapshot is a postcard of one view and a tour is
the trip between several.

## Linking to other visualizations

Linked to a [Clustergram](../clustergram.md) with
[`dega.viz.spatial_clustergram`](../../python/viz/api.md), a Landscape responds to
Clustergram clicks: a gene colors cells by its expression, a cluster selects its
cells, and a gene group colors cells by the genes' combined expression. See the
Clustergram's [linking table](../clustergram.md#linking-to-other-visualizations).
Selections made in the Landscape do not change the Clustergram.

## Widget: Python-backed interactions

As a notebook widget, a Landscape also shares state with Python:

- **Selected cells**: `landscape.selected_cells` holds the cells of the selected
  clusters, a drawn neighborhood, or cells highlighted from a linked Clustergram.
  `landscape.get_selected_cells(adata)` returns them as an AnnData.
- **View**: `landscape.landscape_state` is `"spatial"`, `"umap"`, or `"xy"`.
- **Neighborhoods**: drawn regions are available as `landscape.nbhd`; see
  [Neighborhoods](neighborhoods.md).
- **Updates from Python**: `landscape.update_cell_clusters(...)` recolors cells
  with new cluster labels, and `landscape.highlight_cells(...)` highlights cells.

The zoom, pan, slider positions, and selected genes are not sent back to Python
automatically, but you can ask for them, and set them, from code:

```python
# Change what the Landscape shows, as its controls would.
landscape.apply_state({"clusters": ["4", "5"]})          # highlight clusters ([] clears)
landscape.apply_state({"genes": ["MUC2", "TFF3"]})        # color cells by genes ([] = clusters)
landscape.apply_state({"zoom_to": {"clusters": ["4"]}})  # frame a cluster (or {"cells": [...]})
landscape.apply_state({"view": {"target": [x, y], "zoom": 2}})
landscape.apply_state({"reset_view": True})
landscape.apply_state({"space": "umap"})

# Ask what it shows: space, camera, coloring, selection, and the cells per cluster
# and top genes in the current field of view. The reply arrives asynchronously, so
# read it in a later cell.
landscape.request_state()
landscape.latest_state

# Drawn neighborhoods with each one's cell count and cluster mix.
landscape.neighborhood_summary()
```

Layer toggles and sliders are not settable yet.

## Use it from Python

```python
import celldega as dega

landscape = dega.viz.Landscape(
    base_url="https://your-landscape-files-url",
    adata=adata,
    ini_zoom=-5,
)
landscape
```

The optional `adata` supplies cell attributes, cluster colors, and UMAP
coordinates; its `obs_names` must match the DegaFiles cell IDs. The segmentation
shown is chosen when the widget is created, with `segmentation=`.

To add an aligned H&E background to prepared DegaFiles, use
`dega.pre.add_aligned_he("data/DegaFiles", "sample_he.ome.tif",
alignment="sample_he_imagealignment.csv")`, then reload the Landscape. See
[Add aligned H&E to DegaFiles](../../python/aligned_he.md).

For constructor arguments and methods, see the
[Viz API](../../python/viz/api.md#landscape-data-sources-and-controls). For
web pages without Python, see the
[JavaScript API](../../javascript/api.md#visualizations-without-python-landscape-clustergram-enrich-and-link_models).

## Source code

- [Python Landscape widget](https://github.com/broadinstitute/celldega/blob/main/src/celldega/viz/widget.py):
  constructor, AnnData metadata, signatures, and selection/neighborhood methods.
- [Browser initialization](https://github.com/broadinstitute/celldega/blob/main/js/celldega.js)
  and [Landscape renderer](https://github.com/broadinstitute/celldega/blob/main/js/viz/landscape_ist.js).
- [Pseudo-transcripts for sequencing-based data](https://github.com/broadinstitute/celldega/blob/main/src/celldega/pre/sbg_tile.py).

## Screenshot sources

Screenshots and animations show the
[Atera whole-transcriptome kidney DegaFiles](https://github.com/broadinstitute/Celldega_Atera_v1_WTA_Kidney_non_diseased_FFPE)
from the [Atera kidney tutorial](../../examples/tutorial_notebooks/Atera_Kidney_Landscape-Clustergram.ipynb),
the Xenium pancreas DegaFiles and AnnData from the
[Scanpy–Squidpy pancreas tutorial](../../examples/tutorial_notebooks/Scanpy-Squidpy_Xenium_Pancreas.ipynb),
the Visium HD colorectal cancer DegaFiles from the
[Visium HD CRC tutorial](../../examples/tutorial_notebooks/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich.ipynb), the Xenium colorectal cancer DegaFiles of three patients
([P1](https://github.com/broadinstitute/celldega_Xenium_V1_Human_Colon_Cancer_P1_CRC_Add_on_FFPE_outs),
[P2](https://github.com/broadinstitute/celldega_Xenium_V1_Human_Colon_Cancer_P2_CRC_Add_on_FFPE_outs),
[P5](https://github.com/broadinstitute/celldega_Xenium_V1_Human_Colon_Cancer_P5_CRC_Add_on_FFPE_outs)),
and the [Tabula Sapiens atlas](../../gallery/gallery_tabula_sapiens.md)
(Tabula Sapiens Consortium, via CZ CELLxGENE Discover, CC BY 4.0). They were captured with Celldega 0.30.0 using
[`scripts/docs_screenshots/capture.py`](https://github.com/broadinstitute/celldega/tree/main/scripts/docs_screenshots).
