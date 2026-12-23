# Changelog

All notable changes to Celldega are documented here. This project follows
[Keep a Changelog](https://keepachangelog.com/) conventions and
[semantic versioning](https://semver.org/).

## [Unreleased]

### Added

- **Tours.** A Landscape can give a tour of its data: stops that a play button
  plays in order, each a view with a short caption held over it and, where
  there is more to say, longer details in Markdown. The camera glides from one
  stop to the next, and each stop's settings (genes or clusters, layers, the
  space) are applied when it arrives. `Landscape(..., tour="glomeruli",
  tour_edit=True)` makes one in the view itself, with no JSON written by hand:
  browse to something worth showing and press **+** in the bar along the view
  to add it as a stop, click the caption to write it, and add details, select,
  delete (with Undo) and reorder stops there. Moving the view does not change
  a stop by itself: **Cancel** (or Esc) puts the view back to the selected
  stop's, and **Save**, blue while there is something to save, keeps the view
  shown in the stop and writes `celldega_files/tours/glomeruli.json`.
  **Preview** plays the tour as it is. `tour_edit=False` (the default) gives
  the tour: a large play button named after it ("glomeruli tour"), a bar of
  its stops, Pause to look around and Resume to go on, and the view put back
  as it was when the tour ends or is closed. A click on a stop in the bar
  pauses the tour there, as Pause does (the stop playing at once, another once
  the camera has reached it), and so does opening a stop's details. Each stop
  rests half a second after its caption's reading time before the camera
  leaves. `landscape.tour_edit` switches between the two in a
  shown Landscape, `landscape.tour` reads or replaces the tour, and
  `landscape.save_tour()` writes its file; `celldega.viz.tours` reads and
  writes tour files. A tour is of one Landscape's data, and one of other data
  is refused. On a group landscape each stop keeps which dataset is in focus,
  so a tour can go from the whole group to one dataset and on to another. A
  tour is kept in the widget's state, so it plays in a saved notebook or a
  static page without a kernel; in JavaScript, pass `tour` (a tour record or
  the URL of its file) and `tour_edit` to `celldega.landscape(el, {...})`.
  Tours are apart from Snapshots: SNAP is not involved, and a stop keeps the
  same replay settings a Snapshot does.
- `celldega.add_demo` (JavaScript): the guided-demo engine of the docs pages
  now ships in the bundle (`js/ui/viz_demo.js`), and tours play on it.

### Fixed

- Pins on a group landscape are drawn on the dataset their Snapshot was taken
  in, whichever dataset is in focus. A pin was placed in the focused dataset's
  coordinates, so it moved (or left the view) when another dataset took the
  focus. With datasets shown one at a time, a pin appears with its own
  dataset, and the pin list names the dataset of the others.
  `Snapshots.pins()` gives each pin its Snapshot's `dataset`.

### Documentation

- The colorectal cancer cohort tutorial is re-executed on 0.31.0 and shows the
  release's context for a filtered view on a group landscape:
  `dega.nbhd.tissue_context` makes each section's tissue border and each
  cluster's neighborhood from the sections' DegaFiles and the cohort's shared
  clusters, the Landscape takes them as `tissue_border=` and `cluster_nbhd=`,
  and the text says how to bring up the mini map.

## [0.31.0] - 2026-12-20

### Added

- **Mini map.** A Landscape shows a small map above its scale bar while the view
  is panned or zoomed: the tissue's outline and the field of view, in blue. It
  is hidden until the view is first panned or zoomed, and fades when the view
  rests. A click on the scale bar keeps it, and then the
  field of view can be dragged (or put somewhere with a click) to move the
  view. A group landscape shows every dataset's outline, and glides to one
  dataset's alone while the field of view is on that dataset. A UMAP shows the
  embedding's. `mini_map="on"` keeps it from the start and `mini_map="off"`
  turns it off.
- **Tissue border and cell cluster neighborhoods.** Context for a filtered
  view. When clusters are selected or cells are colored by a gene's
  expression, a Landscape draws a thin, half-transparent outline of the tissue
  (white over the image background, dark otherwise). When a gene's expression
  is shown within one cluster (a click on a Clustergram tile), that cluster's
  neighborhood is outlined in its color too (fainter than the tissue border,
  and never for several clusters at once), so that the expression is seen
  against where the cluster and the tissue are. `dega.nbhd.tissue_context`
  makes both as alpha shapes (the tissue's holes included) from an AnnData, a
  list of them, or DegaFiles (`base_url`), for one dataset or the datasets of a
  group landscape; pass them as `tissue_border=` and `cluster_nbhd=`. A
  neighborhood is never coarser than the tissue border. Without them the
  tissue border is a coarse outline computed in the browser from the cell
  centroids; `tissue_border=False` draws none. The mini map shows the same
  tissue border. Outlines of several datasets must say which dataset each is
  in (a `dataset` column, or a list with one entry per dataset), so that one
  dataset's are never drawn over another's.

### Changed

- **Clustergram tiles linked to a Landscape.** A click on a tile shows the
  gene's expression in that cluster's cells. A click on the same tile again now
  goes back to the default view (no gene, no cluster filter). After a tile, a
  click on its gene's label shows the gene in all cells, and a click on its
  cluster's label shows the cluster; before, either went back to the default
  view.

### Fixed

- Double-clicking the label of a Clustergram column that was already selected
  reordered the rows but let the column go in a linked Landscape. A
  double-click now keeps (or makes) the column selected. A label click also
  waits 350 ms for a second click, up from 250 ms, so that a slower
  double-click is not taken for two single clicks.
- Clicking tiles one after another in the same cluster of a linked Clustergram
  let the cluster filter go on every other click, which showed the gene's
  expression in all cells. The cluster now stays while the gene changes.
- Attributes added to a `Matrix` after it was made (columns joined to
  `meta_col` and named in a new `col_attr` list) reach the Clustergram under
  their names.

### Documentation

- The two colorectal cancer cohort notebooks are re-executed on 0.30.1, and the
  Landscape guide describes the group landscape as it is now: dataset names
  above the images, a click that selects a category in every dataset, and bars
  that cover all the datasets. Their card images and the guide's group
  landscape screenshot are captured again.

## [0.30.1] - 2026-12-19

Fixes found while building two public Xenium cohorts with 0.30.0: group
landscapes, pre-processing of older and read-only Xenium bundles, a dependency
that broke `sc.pp.neighbors`, and DegaFiles kept in a private S3 bucket.

### Fixed

#### Group landscapes

- **Labels no longer cover the tissue.** Each dataset's label sits in a strip
  above its image, which the layout reserves above every row. A long name is
  cut with an ellipsis to the width its dataset has at the current zoom.
- **The first click on another dataset's cell selects its cluster.** The click
  only brought that dataset into focus, so selecting took a second click. With
  one AnnData covering the datasets, the cluster is now selected at once, in
  every dataset, and nothing takes focus (a dataset still takes focus when
  zoomed in on, or from the dataset menu). Datasets with clusters of their own
  take focus and select the cluster in one click.
- **The bars describe every dataset.** The cluster and attribute bars counted
  the focused dataset's cells and changed with the focus; they now count the
  cells of all the datasets shown. The gene bars show each gene's mean over all
  of them, weighted by cells.
- **Bringing a dataset into focus no longer shows a loading mark each time.**
  The switch downloaded the dataset's parameters, image size, gene metadata
  (twice), cells and clusters at every change of focus. It now reuses what the
  group landscape already read and downloads each of these files once.
- **Each dataset uses its own micron-to-image transform.** Only the first
  dataset's `micron_to_image_transform.csv` was read. A gate or neighborhood
  drawn on a dataset now comes back in that dataset's microns, with its
  dataset's position in a `dataset` column of `nbhd` and `nbhd_polygons`;
  neighborhoods passed in can name their dataset the same way.

#### Landscape

- **A transform that cannot be read says what follows.** When Python could not
  read `base_url` (a path only the browser resolves, a private bucket), the
  Landscape fell back to the identity with a short warning, and drawn gates
  came back in pixels. The warning now says so and how to fix it, and
  `transform=` also takes the path of the file or of the DegaFiles folder, or a
  list with one transform per dataset.
- **Private S3 buckets:** with `creds`, Python reads the transform from the
  bucket too.

#### Pre-processing (`dega.pre.main`)

- **The input bundle is only read.** `pre.main` ran `gzip`, `unzip` and `tar`
  inside a Xenium bundle and hid their errors, so it failed on read-only
  inputs (an S3 mount, a shared instrument folder) and on symlinked bundles
  with `CalledProcessError ... exit status 1`. It now reads `cells.parquet`
  (else `cells.csv.gz`) directly, reads `analysis.tar.gz` and
  `cell_feature_matrix.tar.gz` from the archive or unpacks them into a
  temporary folder, and takes a bundle as downloaded, with its archives
  packed.
- **Older Xenium layouts:** the root-level `morphology_focus.ome.tif` and
  `morphology_mip.ome.tif` of Xenium Onboard Analysis 1.x and Xenium Ranger
  1.6 are found before the Z-stack `morphology.ome.tif`, which failed with
  `Expected ... 'CYX' or 'YX', got 'ZYX'`. A bundle with only the Z-stack is
  tiled from its maximum projection. The layout is found per bundle, so a
  cohort can mix versions.
- **Problems are reported before anything is written:** a missing pyvips (with
  the install command, instead of `'NoneType' object has no attribute 'Image'`
  after the cells and expression were written), a missing input file, and
  `image_tile_layer="all"` asked of a single-channel image ("use
  `image_tile_layer='dapi'`"). A failed image step no longer leaves its
  full-size intermediate image behind.
- A pandas `PerformanceWarning` while writing the cluster signatures is gone.

#### Dependencies

- **`sc.pp.neighbors` on 8,192 cells or more:** a fresh install resolved
  pynndescent 0.7 or newer, whose results Scanpy 1.11 cannot read
  (`'csr_array' object has no attribute 'getnnz'`). Celldega now requires
  `pynndescent<0.7` and `umap-learn<0.6`.
- **`pip install "celldega[pre]"` is enough for pre-processing:** the extra
  installs pyvips 3 with a libvips binary, so no system libvips is needed.

### Added

- **`dega.viz.aws_creds()`:** the kernel's temporary AWS credentials in the
  form a widget's `creds` takes, to draw DegaFiles kept in a private S3
  bucket. It uses `botocore`, which the new `aws` extra installs
  (`pip install "celldega[aws]"`); installing `boto3` separately can break the
  environment's `botocore` pin.
- **`cell_feature_matrix.h5` in the DegaFiles:** `pre.main` copies a Xenium
  bundle's file, so a notebook can build its AnnData from the DegaFiles alone
  (`copy_cell_feature_matrix=False` leaves it out).
- **Readers for a Xenium bundle as delivered:** `pre.read_xenium_cells`,
  `pre.read_xenium_clusters` and `pre.xenium_folder`.

### Documentation

- **DegaFiles on a Manifold bucket:** Celldega on Manifold shows how to put
  DegaFiles in a project's bucket and draw them, one section or a group
  landscape, with `creds=dega.viz.aws_creds()`, with what to know about expiring
  credentials, saved widget state and the workbench mount, and a
  troubleshooting table.
- **Installation:** the `pre` and `aws` extras, and a note to install into a
  fresh environment when upgrading from a version before 0.30.
- **Spatial cohort tutorial:** a cluster is called by a patient from its share
  of each section weighted by the section's size, so that in a cohort of
  unequal groups a cluster is not called by the largest group only because
  that group is large. No cluster's call changes in this cohort.
- **Cloud Usage:** a new section under Getting Started covers running Celldega
  on cloud platforms. Celldega on Manifold shows how to create a Celldega
  environment in a workbench, run the notebook prepared for your data, update
  Celldega there, and download your data with temporary AWS credentials; the
  guide to segmentation on Terra.bio moves here too.
  The Technologies page no longer describes the two platforms.
- The Usage page is now part of Getting Started: preparing DegaFiles is step 3
  of the Quick Start, followed by hosting and sharing prepared data and the
  notebook, web page and desktop options. The old address redirects there.
- **Visualizations page:** now a short page of live demos that routes to each
  visualization's guide. The Landscape, Clustergram and Enrich demos sit under
  the spatial, data and information headings, and the linked
  Landscape–Clustergram demo under Linked visualizations. The tutorial video is
  at the top, above the introduction, and Clerk is listed with Enrich. Each
  view loads as you near it (on a phone, the first loads on its own and the
  others when asked), and the scroll wheel scrolls the page over a view until
  you click it. How a demo's buttons work is explained once, under Guided
  demos.
- **Enrich demo:** the Enrich guide starts with a live Enrich of kidney podocyte
  genes and a guided demo (terms, selecting one, another library, a gene).
- **Snapshots** have their own page. Pins and the comparison of group
  landscapes and multiverse Yearbooks are now in the Landscape guide, and the
  Landscape and Yearbook guides start with their demos.
- **Spatial cohort tutorial:** a new notebook shows three Xenium colorectal
  cancer sections, clustered together, in one linked view: a group landscape
  colored by the shared clusters, a Clustergram of their marker genes with a
  bar marking the clusters found in one patient, and Enrich. Its AnnData is
  read from Hugging Face, and it ends with what to change for another cohort.
- **Spatial cohort niches tutorial:** a second notebook on the same three
  sections names the shared clusters with twelve high-level cell types from
  marker genes (the markers and each cluster's score are in two tables), tiles
  each section with hexagons, keeps the hexagons of all three in one
  `NeighborhoodCollection`, and clusters them by cell-type composition into
  nine niches with tentative names (tumor core, lymphoid aggregate, vascular
  stroma and others). The niches are shown across the cohort in a group
  landscape (each cell takes its hexagon's niche) linked to a Clustergram of
  niches by cell types, and as hexagons on one section beside the niches'
  composition.
- **Example Notebooks page:** now a gallery, with a card, a line of description
  and an image for each notebook, grouped by what the notebooks show instead of
  by tutorials and brief notebooks: Spatial transcriptomics, Spatial cohorts,
  3D spatial transcriptomics, Neighborhoods and niches, Single-cell,
  Multi-omics, Cell sets, Clerk and Your own data. A list at the top names each
  group and what its notebooks show. The three Yearbook reviews of kidney cells
  are among the spatial transcriptomics examples, and the 3D visualization
  card shows its CellCloud alone and larger. The navigation has the same
  groups. The notebooks' files and addresses have not moved.
- **Multi-omics tutorials:** the CST Lung Cancer PTM and Flex CITE-seq PBMC
  tutorials are listed, under Multi-omics. The CST tutorial is re-executed with
  Celldega 0.30.0. Both now run with MuData 0.3 and 0.4: MuData 0.4 (Python
  3.12 and later) replaced `mudata.set_options` with `mudata.settings`, so a
  fresh install stopped at that line. The CITE-seq gallery page links its
  tutorial again.
- **Landing page:** the Landscape holds its height while it loads, so the text
  under it no longer jumps, and the list under the introduction links the
  Visualizations page.
- **Landing page demo:** the Atera kidney demo has one more part before "Try it
  yourself". "Beyond the Landscape" says that Celldega also has linked data and
  information visualizations, such as the Clustergram, and analysis methods and
  data structures for neighborhoods and cohorts, and points to the
  documentation.
- **Notebooks for AI agents:** each example notebook's page links a plain-text
  copy (`index.html.md` beside the page: the notebook's text, code and short
  outputs, a few kilobytes instead of tens of megabytes, with absolute links),
  and `llms.txt` lists the notebooks by those copies, each described by its
  card on the Example Notebooks page. That page explains how to adapt a
  notebook to your data, with or without an agent, and
  `python scripts/notebook_markdown.py <notebook>` prints the copy in a
  checkout. The Chromium PBMC, Landscape View Xenium, Atera kidney ectopic
  expression review and three Atera Landscape-Matrix notebooks end with a
  "Use your own data" section, and
  Landscape View Xenium, Custom Segmentation and UMAP-Cluster Pancreas Xenium
  start by saying what they show.
- **Example notebooks re-executed with Celldega 0.30.0** in a clean
  environment, so their saved widgets load the 0.30.0 front end: the Atera
  kidney, hippocampus, breast cancer and colorectal cancer tutorials, Visium HD
  colorectal cancer, Scanpy-Squidpy Xenium pancreas, the Broad-Allen mouse brain
  visualization, Chromium PBMC, Tabula Sapiens, and the shorter notebooks on
  Landscapes, kidney cell reviews, gradient neighborhoods, the Clerk case and
  collections. The Atera kidney tutorial no longer embeds a copy of the
  JavaScript bundle in four of its widgets, which roughly halves its page.
  CellCloud Thick MERFISH and Landscape-Heatmap Visium-HD no longer carry
  development-only setup, and Custom Segmentation now shows its Landscape
  (its saved output had no widget state).
- **Atera breast cancer neighborhood exploration:** the notebook now runs on
  its own. It used to stop unless the main tutorial's processed AnnData was on
  disk; it now reads the cells' names and UMAP coordinates from the AnnData
  hosted on Hugging Face, fetching about 15 MB of the 5 GB file. It is
  re-executed with Celldega 0.30.0 and gives the same niches and footprints as
  before.
- **Desktop App:** the page covers Celldega-App 0.8.0, which uses Celldega
  0.30.0: the guided demo on its start screen, the Clerk case and group
  landscape examples, and Ask Clerk, with what Clerk needs and what a question
  sends. The Clerk guide and its hosting notes say that the app now hosts
  Clerk.

## [0.30.0] - 2026-12-15

### Breaking

- **`celldega.set` and `celldega.dataset` follow AnnData and Scanpy:** a
  `SetCollection` or `DatasetCollection` only holds data, and the functions of
  its module compute on it and add their results to it.
  `calc_signature(sets, adata, ...)`, `calc_population(sets, adata, ...)` and
  `calc_overlap(sets, other=None, ...)` replace the methods of the same names,
  with the same arguments and results: `clust.calc_signature(adata, ...)`
  becomes `dega.set.calc_signature(clust, adata, ...)`, and
  `dset.calc_population(adata, ...)` becomes
  `dega.dataset.calc_population(dset, adata, ...)` (also `calc_signature`).
  `NeighborhoodCollection` already worked this way, with the functions of
  `celldega.nbhd`. `concat_sets` now names a collection without a `name` by its
  `set_col` (it was `set0`, `set1`, ...), and raises an error when two
  collections would share a name.

### Added

- **`celldega.enrich(el, options)` for web pages:** an Enrich panel without
  Python, linked to a Clustergram and a Landscape with `link_models`, as
  `spatial_clustergram(..., enrich=True)` links them in a notebook.
- **A Clustergram with several matrices:** `Clustergram(matrix={"Gene
  expression": expression, "Neighborhood enrichment": enrichment})` shows
  different matrices about the same objects (for example clusters by genes, and
  clusters by clusters) in one Clustergram, switched with a small MAT dropdown or
  `active_matrix`, in the browser with no kernel needed. Each matrix keeps its own
  zoom, order and marker level; cell-type labels follow the clusters onto every
  axis of clusters. The web page API takes `clustergram(el, {matrices: [{name,
  url}]})`.
- **`Matrix(description=...)`:** what a matrix's values are and how to read them,
  saved with `write_zarr`, shown when hovering its name in the dropdown, and read
  by Clerk.
- **Clerk reads every matrix:** with each question Clerk gets the list of the
  Clustergram's matrices with their descriptions, the one on screen as before,
  and the others summarized from their Matrix objects (a clusters by clusters
  matrix whole). Its views and actions can switch matrices (`"matrix": name`), a
  gene link switches to the matrix that has the gene, and marker lookups work
  whichever matrix is shown.
- **Selecting cells by their spatial neighbors:** `Selector.neighbors(column,
  value)` counts (or, with `stat="fraction"`, shares) each cell's neighbors in a
  category, from a neighbor graph in `adata.obsp` such as Squidpy's. Clerk is told
  when its AnnData has one and can select, for example, a cluster's cells touching
  another cluster for the Yearbook; the graph's values stay in the kernel.
- **Stacks, rows and columns, drawn by Celldega:** `dega.viz.Stack([landscape,
  yearbook])` (or `dega.viz.stack`) puts several widgets of one kind (spatial
  views, data, or information panels) in one place with a small switch
  (LANDSCAPE | YEARBOOK), one shown at a time; `dega.viz.Row` and `Column` put
  widgets side by side or one under another. Celldega draws them itself, so they
  need no ipywidgets boxes, layouts or links, and a widget's `layout` sizes its
  place. `spatial_clustergram` takes a Stack in place of a spatial widget and links
  the Clustergram, Enrich and Clerk to each widget in it; a sidecar Clerk and an
  Enrich share a stack (CLERK | ENRICH) in the room the row leaves (240 to 480
  px). Hidden widgets stay rendered, a widget comes forward when a link, pin or
  Snapshot opens a view in it or when Clerk changes it, and it all works without
  a kernel (the web page API has `stack(el, labels)`). A Clerk link brings
  forward the widget it changes (a gene link shows the Landscape in place of a
  Yearbook), and **Return** shows what was shown before. A stack keeps the width
  of the widget it shows, so a row too wide for the notebook scrolls instead of
  cutting it off. Clerk notes a hidden view instead of capturing it.
  `Enrich(width=0)` fills its column.
- **Captions:** `dega.viz.caption(text, views, landscape=..., clustergram=...)`
  is a paragraph under a figure whose gene, cluster and view links change the
  figure: a Clerk panel in caption mode (`Clerk(mode="caption")`), with no AI and
  no kernel needed. Views can be Clerk-style settings or Snapshots.
- **Relations matched by name:** `collection.add_relation(key, values,
  labels=...)` stores a square relation between a collection's observations (such
  as Squidpy's neighborhood enrichment z-scores between a SetCollection's sets),
  matching rows and columns by name rather than position, which a tool's own
  order would otherwise silently mislabel.
- **Multiverse Yearbook:** `Yearbook(base_url=url, adata=adata,
  multiverse=[...])` views one dataset across a multiverse of analysis
  approaches: a portrait per cell attribute, each showing the whole dataset
  colored by one result, such as clusterings at several resolutions or the
  domains of several spatial-domain methods. Each portrait is titled with its
  attribute and category count (a dict, `multiverse={title: attribute}`, titles
  them), and hovering a cell lists its category in every portrait. A list of
  several `color` attributes means the same. Match the attributes' colors first
  (`dega.set.match_colors`), since categories of different runs are unrelated.
  Transcripts and cell boundaries are drawn in every portrait, so the portraits
  share half the tiles one Landscape loads at a time (50) rather than each
  loading as many, which could crash the page: two portraits load them under 13
  tiles in view each, three under 8 and four under 6 (at least 5, however many
  portraits).
- **Yearbook portraits of datasets:** `Yearbook(entity="dataset")` shows a
  whole dataset in each portrait instead of a cell, and its portraits share one
  camera: pan or zoom one and they all follow, each on its own dataset. Several
  datasets, a list of `base_url`, show one portrait per dataset, such as the
  sections of a cohort: only the dataset in focus loads transcripts and
  boundaries, and zooming in on another, or clicking one of its cells, focuses
  it. `multiverse` or several datasets imply `entity="dataset"`; the grid is as
  square as fits unless `rows` or `cols` set it. A portrait of a dataset works
  like a Landscape, and `spatial_clustergram` links it to a Clustergram in the
  browser, as it links a Landscape. A Snapshot of a multiverse Yearbook, or of
  portraits of datasets, records what its portraits show (`entity`, the
  attributes and their titles, the datasets and the grid), and
  `dega.viz.from_png` reopens it as the same Yearbook, on the dataset that was
  in focus.
- **Yearbook cells from several datasets:** `Yearbook(base_url=[...],
  entity="cell")` shows portraits of cells from one dataset at a time. The
  dataset shown is named under the IMG row; picking another there, or setting
  `dataset_index`, shows that dataset's cells, found again by the query (or at
  random). With `cell_name_prefix`, `cells` and `selection` name cells of any
  dataset, and each dataset shows its own. The cells checked for review are
  kept per dataset.
- **Landscape grids:** `Landscape(grid=True)`, or `grid=(rows, cols)` with
  `None` for as many as needed, lays several datasets (a list of `base_url`s)
  out side by side under one camera, a group landscape: only the focused one
  loads transcripts and boundaries, and zooming in on another, or clicking it,
  focuses it. The web page API takes `landscape(el, {grid: [rows, cols]})`.
  Selected genes color every dataset's cells on one scale: full opacity is set
  by the largest expression (of several genes, the largest per-cell sum) in any
  of the datasets, so equal expression looks the same in each, whichever is in
  focus, and the TRX slider rescales them all. Newly selected genes load in
  every dataset at once, with a loading mark over each dataset while its own
  expression loads, and the datasets take the genes together once every one
  has loaded: until then each keeps the colors it had, so none is drawn on a
  scale that a later dataset would change. A dataset without the genes does
  not hold the others back, and the wait ends after 20 seconds, or sooner while
  `apply_state` or a view being opened has less time left: the datasets that
  have loaded are then colored and the change acknowledged, before it could be
  reported as timed out. A dataset whose request failed is not colored as if
  it expressed nothing: it is asked again after 3 and after 10 seconds while
  the genes stay selected, and after that when the genes are selected again.
  Shown by
  another cell attribute of an AnnData covering the datasets, every dataset's
  categories have a color, also those the focused dataset lacks. A Yearbook's
  portraits of datasets do the same, each mark in its dataset's portrait. A
  Snapshot of a group landscape records its grid and the dataset in focus, and
  `dega.viz.from_png` (or `celldega.from_png` on a web page) reopens the
  datasets side by side on that dataset.
- **The dataset a Landscape shows is a setting:** `apply_state({"dataset":
  "P2"})` (a dataset's name, or its position from 0) shows another dataset of a
  Landscape of several, in Python and on a web page: it brings the dataset into
  focus in a group landscape or a Yearbook of datasets, and picks it in the
  dataset menu otherwise. It is applied before the other settings of a
  request, which are then about that dataset. A saved view records the dataset
  it was taken of and opens on it; before, a view of any dataset but the first
  was refused as not matching the loaded data. `get_state({available: true})`
  lists the `datasets`. Clerk is not offered the setting: its requests are
  checked against the dataset shown, so it asks you to bring another into view.
- **Datasets by name:** `Landscape(base_url=folder, datasets=["P1", "P2"])`,
  and the same for a `Yearbook`, finds each dataset's DegaFiles in the folder
  under its name, or where its name replaces `{dataset}` in `base_url`
  (`"https://host/cohort/{dataset}/degafiles"`). The names label the datasets
  and are the prefixes `cell_name_prefix` looks for.
- **Dispute:** `dega.set.calc_dispute(sets, reference, adata=adata)` counts,
  for each cell, the sources that dispute its reference set, such as its
  consensus neighborhood: those that pair the cell's set with another reference
  set, or with none. `adata.obs["dispute"]` gets the counts as categories
  (`"0"`, `"1"`, ...), colored from no dispute to the most dispute found
  (viridis), for a Yearbook portrait or the Landscape's attribute menu under
  CELL.
- **Consensus sets across Yearbook portraits:** a linked Clustergram selection
  that spans the portraits' attributes shows each portrait its own categories,
  so a branch of a domain-by-domain overlap Clustergram shows each method's
  member domains in that method's portrait. Sets named `<source>::<set>`, as
  `celldega.set.concat_sets` names them, go to their source's portrait
  (`graphst::3` to the portrait of `graphst` or `domain_graphst`), so methods
  that reuse domain ids work too. A portrait none of the sets belong to, such as
  the consensus neighborhoods' (left out of the Clustergram because they are
  made from the domains in it), shows the neighborhoods the selected domains are
  paired with, one or several, from the Clustergram category track named after
  its attribute (the `key_added` of `match_colors`). Without such a track, a
  portrait of an attribute the Clustergram doesn't compare keeps all its cells,
  for reference, while the portraits of the sources it compares (such as
  clusterings at several resolutions) show only their own selected sets.
- **Matching colors:** `dega.set.match_colors(sets, reference, adata=adata)`
  colors sets so that the sets that match across sources look alike, in every
  portrait of a Yearbook and in a Clustergram, for example the domains of
  several methods, or the clusters of several Leiden resolutions
  (`reference="leiden_1"`). Each source's sets are paired
  one to one with the reference's sets (such as consensus sets) by the
  intersection over union of their cells and take their partner's color; sets
  with no partner get colors of their own, shared with the matching sets of
  other sources. The colors are written to `adata.uns[f"{column}_colors"]`, and
  `sets.obs` records each set's color and partner.
- **Regions of nearby cells:** `dega.nbhd.find_regions(adata, cells)` links the
  given cells (a mask, or ids such as a `celldega.select` selection's) that lie
  within a radius of each other (default three times `dega.nbhd.cell_spacing`,
  the median distance to a cell's nearest neighbor) and returns each connected
  group of at least `min_cells` as a region: its outline, size, center, area,
  elongation (round, or a band or vessel), cells and, with `groupby`, the
  composition of all the cells inside it.
- **Clerk finds structures in the tissue:** with an AnnData that has cell
  positions (`Clerk(adata=...)` or a linked Landscape's), Clerk can look up where
  cells chosen by a `celldega.select` query gather (`lookup.regions`, run in the
  kernel with `find_regions`), reads each region's size, center, shape and
  cluster mix (never cell values or positions), and shows one with
  `"zoom_to": {"region": "R1"}` or `"selected_cells": {"region": "R1"}`. Cited
  views keep the region's cells. With a Landscape of several datasets, Clerk is
  told which dataset is shown, and a region of another dataset is refused by
  name (cells are found by name in the dataset shown, and datasets may reuse
  cell names).
- **Sending Snapshots to Clerk:** in a widget linked to Clerk, SNAP's dialog has
  SEND TO CLERK. The Snapshot is saved in Clerk's folder and waits, with its
  note, above Clerk's question box (× removes one); several go with the next
  question, which shows them, and Clerk receives each image, note and the state
  of the view when it was taken. `clerk.attach(path_or_snapshot, note)` does the
  same from Python; at most `Clerk.MAX_ATTACHMENTS` (6) wait at a time. A sent
  Snapshot of a multiverse Yearbook, or of portraits of datasets, is described
  to Clerk as what it is: its portraits (the attributes and their titles, or
  the datasets), then the view they share.

### Changed

- **The Yearbook's query box matches its control panel:** CLUSTER and GENE
  inputs over QUERY | CLEAR in the panel's capitals, with the page controls in
  one line under them (◀ 1 / 8 ▶ START MID END) instead of a column of their
  own. QUERY is blue while the boxes hold a query not yet run and gray once it
  has. On a web page, `celldega.yearbook` also gives `get_replay_state`,
  `apply_state` and `get_state`, as the Landscape and Clustergram do, and
  `update_zoom(zoom)`.
- **The Celldega logo stays in the control panel's top-right corner:** small,
  in the Landscape, CellCloud, Yearbook and Clustergram, whatever the panel's
  width; a panel narrower than its controls scrolls them under it.
- **Clerk's settings come from one table** (`celldega.clerk.settings`): the
  list in its prompt, the settings a request may hold and the settings a cited
  view may hold are generated from it, and a test fails when a widget gains an
  `apply_state` key the table lacks. Clerk is now told each setting's limits
  and the names the session has (the Landscape's clusters, views, cell
  attributes and label sets, and the Clustergram's columns), and it is offered
  settings it could not use before: `cell_attribute`, `xy`, `layers`,
  `image_source` and `channels` on the Landscape, `order`, `crop`, `dendrogram`
  and `selection` on the Clustergram, and `sliders`, `selected_cells`, the
  Clustergram's camera (`view`) and `annotations`: Clerk can set everything the
  setters take. A request is refused when it would change or clear a Clustergram
  label the scientist set. Cited views and captions may also set
  `cell_attribute`, `xy` and `sliders`. Clerk now also reads the Landscape's
  sliders and selected-cell count, and the Clustergram's camera, crop and
  dendrogram cut. While cells are shown by another attribute, Clerk is told to
  send `cell_attribute` with that attribute's category names (`clusters` alone
  names the clusters), and a refusal for leaving it out says so.
- **`apply_state(changes, dry_run=True)`** on a Landscape or Clustergram checks
  a change and returns what it would do, without changing anything.
- **A saved view says whether transcripts were loaded on demand:** its
  `layers` have `transcripts_on_demand`, true when a click on TRX had loaded
  transcripts and cell boundaries at intermediate zoom. A view saved at
  intermediate zoom without them now reopens without them; before, it reopened
  as if TRX had been clicked, loading every tile in view. `layers:
  {"transcripts": true}` alone still loads them there, as do views saved
  before the flag, and `transcripts_on_demand` can be set on its own.
- **A Landscape's state says what a close-up view has loaded:** zoomed in far
  enough for single transcripts and cell boundaries, `get_state().viewport` has
  `close_up`, the numbers of `transcripts` and `cell_boundaries` loaded for the
  view (both 0 until its tiles arrive), so a script can wait for them before
  describing or capturing the view.
- **`set_view(view)`** on a Landscape (web page API) moves the camera at once,
  as one frame of an animation, without loading what the views passed through
  hold; `apply_state({view})` ends the move and loads the view it rests on.
- **`pick({x, y, radius, layers})`** on a Landscape (web page API) says what it
  draws at a place in its view: the nearest transcript (by its gene) or cell (by
  its name) within `radius` pixels, and where it is drawn.
- **Selected genes' transcripts are larger, and can be made larger still:**
  selecting a gene now slides the TRX slider to twice the size it did (a radius
  of two image pixels, so that a few genes' transcripts show in a view of many
  cells), and the slider, which ended there, goes on to three times that. The same
  holds with transcripts loaded on demand at intermediate zoom, where both sizes
  are three times larger. `apply_state`'s `sliders: {trx: {size}}` takes the
  same range (a selection sets 200; up to 600 close up), a size set that way is
  not overridden by the slide a selection starts, and one set while zoomed out
  now reaches the transcripts. The Yearbook's TRX slider keeps its range.
- **Compared genes' colors are easier to tell apart:** the colors given to two
  or more selected genes were well separated only for the first four (the
  fifth was close to the first, and the next four were pastels). The first
  four are unchanged; the rest were chosen again by measurement, so that any
  two of the first ten differ clearly, also for red-green color-blind viewers.
  A gene selected again within a second of leaving the gene bars no longer
  keeps a faded label there.
- **`get_state({available: true})`** on a Landscape adds what its setters can be
  given: its views, cluster names, cell attributes and image sources. The state
  of a Landscape of several datasets names the one shown (`dataset`: its
  `index`, `name` and the `total`).
- **The Clerk engine protocol is version 2:** `run_turn` asks its host to
  `correct` the model after a refused `apply`, which may return `applied`
  changes with its error (see the hosting guide).
- **The linking helpers return a Celldega `Row` or `Column`** instead of an
  ipywidgets `HBox` or `VBox` (`spatial_clustergram`, `landscape_yearbook`,
  `landscape_yearbook_clustergram`, `clustergram_enrich`, `landscape_clerk`).
  `.children` still lists their widgets, and `.widgets` lists those in their
  stacks too, such as the Clerk and Enrich beside a Clustergram.
- **anndata 0.12.7 or later** is required. Earlier 0.12 releases install
  beside pandas 3 but cannot write its strings, so in an environment that
  already had pandas 3, writing an AnnData, MuData or Zarr store failed;
  anndata 0.12.7 keeps pandas below 3.
- **The attribute the cells are shown by is named under CELL**, in small text
  above the cell bars, with a ▾ to pick another, in the Landscape and the
  Yearbook. It replaces the ▾ beside the CELL button, and shows only when there
  is more than one attribute to pick from.
- **The dataset shown is named under the IMG row**, in small text above the
  image channels, with a ▾ to pick another, in a Landscape of several datasets
  shown one at a time. It replaces the dropdown box at the end of the IMG row,
  so that row no longer widens with the datasets' names; the image channels
  give up one line of height instead.
- **Clustergram clicks replace a linked Yearbook's query** instead of adding to
  it: a cluster's column shows a random sample of its cells, a gene's row the
  cells expressing it most, and a tile (now outlined in blue until the next
  click) the cluster's cells ranked by the gene. The query's other settings, such
  as `max_cells`, stay. A row of clusters (as in a clusters-by-clusters matrix)
  names a cluster, not a gene.

- **The Yearbook's query box and page controls lead its control panel**, and show
  the query it opened with, so a narrow Yearbook (e.g. one sharing a stack with a
  Landscape) keeps them in view; its gene search scrolls instead.

- **A reopened Clerk conversation continues with its model and effort** (unless
  the Clerk was given its own), as it does with its context.

- **Clerk's links open a saved view in a resized widget** (e.g. a narrower
  Landscape or shorter Clustergram since the case was saved), showing the same
  place, as its links in saved notebooks and web pages already did.

- **Clerk** now shows Claude the Yearbook's portraits: when a Yearbook is shown, its
  image goes with the Landscape's screenshot (alone when the Yearbook stands in the
  Landscape's place in a stack), so Clerk can read cell shapes and where transcripts
  sit, for example to judge whether a gene's signal is spillover from a neighboring
  cell. Before, Clerk saw only the Yearbook's query and cell list.

- **Clerk labels the views it cites "Clerk-Fig 1A"** instead of "Fig 1A", so a
  conversation shown in a paper or slide isn't read as citing that document's own
  figures. Conversations saved earlier show the new label, in the panel and in
  exported reports.

- **Pre-releases load their own front end from the CDN:** an alpha, beta or
  release candidate installed from PyPI (e.g. `0.30.0a1`) loads the matching npm
  bundle (`celldega@0.30.0-alpha.1`) instead of embedding the local one in every
  widget; editable checkouts keep using their local build.

### Fixed

- **A gene whose expression fails to load is no longer shown as expressed by no
  cell.** A failed request (a server error, a dropped connection) used to be
  kept as a gene with zero expression, for as long as the page stayed open. A
  failure is now told apart from a gene no cell expresses: the Landscape says
  which genes it could not load ("Select again to retry"), keeps nothing of the
  failed request, and asks again when the gene is selected again.
- **A tile without a file is no longer logged as an error.** A tile at a
  dataset's edge can hold transcripts and no cell boundaries, and so have no
  cell-boundary file: the Landscape and the Yearbook drew nothing there, as
  they should, and logged "Unexpected error occurred" for the server's 404. A
  request that fails otherwise is still logged.
- **The Yearbook's TRX and CELL buttons** no longer raise an error when they
  turn their layer back on: they hid the neighborhoods, which a Yearbook does
  not have.
- **Clerk is told when a view change fails.** A request Clerk could not carry
  out (an unknown cluster or setting, a gene the Landscape lacks) used to end
  the turn with only "Couldn't do that" for you, and Clerk went on believing
  the view had changed. Clerk now hears what went wrong and what did change,
  and gets one chance to correct the request or say what it couldn't do. A
  request it repeats is reported instead of ending the turn without a word,
  and problems it wasn't told about go with your next question. Clerk is also
  told that the lookups sent with a refused change were not run.
- **Clerk's request is checked whole before any of it is applied.** A request
  with a valid Clustergram change and an invalid Landscape one used to change
  the Clustergram and then fail. Lookup counts that aren't numbers are
  refused instead of raising an unexpected error, and Landscape cluster names
  are checked where they are known (the browser highlights nothing for a name
  it doesn't have, without an error). When one widget's browser refuses its
  part, the conversation and Clerk both get what the other widget changed.
- **Clerk and a Clustergram with several matrices:** selecting rows, columns or
  a dendrogram group of a matrix other than the first was checked against the
  first matrix's names and refused.
- **Clerk can select a dendrogram group in a request** (`dendrogram_group`), as
  in a cited view; it was offered only for views and refused in a request.
- **Clerk reads what its actions produced:** the summary of an analysis
  notebook that Claude Code ran, and the cell types it recorded, now go to
  Clerk with the next question (only the one-line label did).
- **Clerk is told what the Clustergram's value table leaves out** (it holds 25
  rows and 20 columns), and which rows it asked about did not fit.
- **Widgets open with what they draw first:** a Landscape colored by a column
  other than `leiden` (such as `cluster_attr="dispute"`) could list category
  codes (1, 2, 6, ...) in its legend and draw no cells, and a Landscape's
  neighborhoods (`nbhd=`, `nbhd_edit=True`), a Yearbook's attributes, or a
  Clustergram's manual categories could be missing. Some front ends draw a
  widget before the updates sent after it opened arrive (JupyterLab with
  jupyter-server-documents sends a cell's outputs apart from its widget
  messages); these are now in the state each widget opens with.

- **A Landscape of several datasets with one AnnData (`cell_name_prefix=True`)**
  shows each dataset's own cell categories, UMAP positions, centroids and
  cluster counts, on first load and after switching datasets. Before, wherever
  the datasets' DegaFiles reuse cell names (IST DegaFiles name theirs `cell1`,
  `cell2`, ... in every section), every dataset showed the last one's. The
  `"<dataset>_"` prefix of each obs name is now matched to a dataset's name
  (`dataset_names`, or a `base_url` entry's `short_label` or `label`) instead of
  cut at the first `_`, so dataset names may contain `_`, and cells a linked
  Clustergram selects stay in the dataset on screen. Where one dataset's name
  starts another's (`a` and `a_b`), the longest name that starts an obs name is
  its dataset's, in the browser as in Python. When no obs name starts
  with a dataset's name, names are still cut at the first `_`, with a warning if
  there are several datasets. The Yearbook and CellCloud read the prefixes the
  same way. A dataset whose cells use several prefixes (its name and its
  label, say) has them all read in the browser, and a widget made without an
  AnnData (`cell_name_prefix=True` for a linked Clustergram's cell names)
  records the names a prefix may be, so those names are split the same way.
- **Switching datasets keeps the image hidden when IMG is off.** The image and
  its black background came back with the next dataset, in the dataset menu
  and in a group landscape's change of focus, while IMG stayed gray.
- **Switching datasets draws the cells with an AnnData's UMAP.** With one
  AnnData for several datasets that has a UMAP (`obsm["X_umap"]`), the dataset
  switched to drew no cells, while its transcripts and boundaries still loaded:
  in a group landscape on zooming in on another dataset, and in the dataset
  menu on picking one. The cell layer kept the last dataset's id, so its
  animated positions were not rebuilt for the new cells.

- **Tooltips above the map's overlays:** the Landscape's tooltip was drawn
  under the scale bar, and under the titles and frames of a Yearbook's
  portraits of datasets.
- **Clustergram rows of cell clusters show their whole names:** set names such
  as `graphst::3` (from `concat_sets`) read in full. Only rows of features hide a
  stacked matrix's `::modality` suffix (`CDH1::rna` shows as `CDH1`); before,
  every row of a domain-by-domain overlap read as its source (`graphst`).

- **Saved views of a Clustergram's other matrices open again:** its matrices share
  the selected rows and columns, so a view of one (e.g. neighborhood enrichment)
  could record genes selected on another and then fail with "unknown rows names".
  Views now record only their own matrix's names, and ones saved before open
  without the others'.

- **`Matrix.write_zarr`** no longer fails when an axis's index is named like one
  of its attribute columns (as a SetCollection's sets are).

- **Clustergram:** long column labels (sub-cluster names, or a label annotated
  as "4 (Normal)") shrink to fit the column label area instead of being cut off
  at the top, down to a legible floor; short labels keep their size. A matrix
  cropped to a few rows likewise keeps its row labels small enough to fit,
  instead of growing them until each was shortened to "…".

- **Clerk:** the panel keeps its hidden parts hidden when the page around it
  styles forms or buttons, so a docs notebook no longer shows the report-name
  form.

- **Yearbook:** the Celldega logo sits in the gene search row, as in the
  Landscape, instead of at the control panel's right edge, where a panel narrower
  than its controls (e.g. 600 px) slid them under it. A saved Yearbook view (a
  Clerk link, a pin, a Snapshot) opens in a Yearbook with another grid or canvas
  size, for example one given more rows: the same cells, paged for this grid.

- **Clerk:** a sidecar panel no longer runs 5 px past its column, which cut off
  the end of its toolbar.

- **Yearbook:** portraits of cells near a dataset's edge no longer request tiles
  outside the dataset, which failed and were logged as errors.

### Documentation

- **Group landscapes and multiverse Yearbooks:** the Visualizations overview
  explains when to use a Landscape (one view; of several datasets, a group
  landscape) or a Yearbook (portraits: a view each), for one dataset across a
  multiverse of analyses (a multiverse Yearbook) or several datasets with one
  result, and how a cohort analysis goes from the first to the second. The Landscape
  guide covers `grid`.
- Gallery pages put all their text above the visualization; long notes fold
  into collapsible blocks.
- The Atera kidney Clerk case is listed in the gallery, reading its case folder
  from Hugging Face, and a brief notebook (`Atera_Kidney_Clerk_Case`) reopens
  the same case in Python, its Landscape and a Yearbook sharing a stack (TISSUE |
  CELLS) beside the Clustergram, and Clerk and Enrich sharing one (CLERK | ENRICH).
- **Linked visualizations:** a new guide explains how links work whichever
  visualizations are connected (what each sends and responds to, the Python
  helpers, layouts, and `link_models` on a web page). The Landscape–Clustergram–Enrich
  guide is now an example under it, with a live, linked Landscape and Clustergram
  of a brain section side by side in the page's column, and a demo showing the
  messages each link carries between them.
- **Demos in the visualization guides:** the play button on the live previews of
  the Landscape, CellCloud, Yearbook and Clustergram guides walks through each
  guide's interactions with captions, then puts the view back. A dot shows each
  click, drag, pan and zoom where a person would make it; a bar along the bottom
  grows a segment a section, names a section when pointed at and plays it when
  clicked. While a demo plays, or puts the view back, the visualization takes
  no input of the visitor's own (clicks, drags, scrolling, pinching, touches,
  keys on its controls), in every view of a linked demo. **Pause** holds the
  demo where it is (caption, camera move, loading, progress) and gives the
  visualization to the visitor to explore as the demo left it: to hover, zoom,
  pan and select in. **Resume** asks the visualization for its settings, puts
  back the ones the visitor changed, and goes on from where the demo paused.
  The × alone stops a demo (a click on the view or Escape does not) and gives
  back the view from before it, unless the visitor changed the view during a
  pause, which then stays as they left it. Both buttons work from the
  keyboard. The large play button is gone once
  pressed: after a demo, a small **Replay** button at the lower right of the
  view plays it again, and pointing at it (or reaching it with the keyboard)
  unfolds the sections beside it, where a click on one plays the demo from
  there. A zoom keeps the place the dot scrolls at under the dot, as turning a
  wheel at a pointer does, so a place zoomed in on from the whole tissue stays
  in view all the way.
- **The Landscape demo and the landing page show the Atera kidney section:**
  the Landscape guide's demo, about two and a half minutes long, goes from the
  whole tissue to cells with their transcripts and boundaries (it says how many
  transcripts the view loaded, once they have), then closer to single
  transcripts, where it points at one and the Landscape shows its tooltip. It
  pans between two regions while the outlined bar charts of the current
  viewport change, hides the transcripts with TRX and selects cell clusters
  from the bars, shows them again and selects genes, drags the TRX slider to
  enlarge the transcripts further, colors the whole tissue by expression,
  looks for T cells with a search for two of their marker genes (`TRAC, CD8A`)
  and zooms in where their summed expression is strongest, visits a
  glomerulus, a blood vessel and a tubule (AQP2 with CA12, which highlights the
  tubule's intercalated cells), adjusts the DAPI slider, and ends on the whole
  tissue. The
  landing page shows the same Landscape, in place of the Xenium one, with the
  same demo.
- The Landscape and Yearbook guides show the dataset menu, a group landscape and a
  multiverse Yearbook.

### Validation

- **Browser tests** (`tests/browser`, see its README): notebooks run in a live
  JupyterLab and are checked in headless Chrome with Playwright, for stacks and
  rows, captions, a Clustergram of several matrices, group landscapes (loading
  marks for cells and for a selected gene, focus by click and zoom, a
  Snapshot reopened on the dataset in focus, and the cells of a dataset
  switched to with one AnnData's UMAP), the attribute menu under CELL,
  the dataset menu under IMG, a multiverse Yearbook, and Yearbook portraits of
  datasets (each with its Snapshot reopened). They run only with
  `CELLDEGA_BROWSER_TESTS=1` (install the `browser-tests` extra), so `pytest`
  and CI skip them. While a notebook opens, its kernel is asked again for the
  answer JupyterLab asks for once; a notebook whose kernel never answers, or
  never starts a cell, gets a new kernel and runs again from its first cell;
  and a cell whose widget drew before its model arrived is run again. A run's
  summary lists the notebooks that needed any of this, and a failure reports
  each cell's prompt, output text and the page's errors beside the screenshot.
- **Browser tests of the docs' demos** (`tests/browser/test_docs_demos.py`):
  the built docs site is served and driven with a real mouse and keyboard, for
  the Landscape demo on its guide and on the landing page, at desktop and phone
  widths (the first zoom drawing transcripts and cell boundaries, the bar
  charts changing after the pan, the selections, the final overview), the lock
  on the visitor's input, Pause and Resume during a caption, a camera move and
  loading, exploring during a pause (scrolling, selecting, hovering a
  transcript for its tooltip) and the view put back on Resume, the × while
  playing and while paused, every other demo's lock, and a gene whose request
  fails with HTTP 503 and loads when asked for again.

## [0.30.0a1] - 2026-11-25

First alpha of 0.30.0, for trying the features above: a Clustergram with several
matrices (e.g. gene expression and Squidpy neighborhood enrichment of the same
clusters) and Clerk reasoning across them, selecting cells by their spatial
neighbors, stacks, captions, and `add_relation`. See [0.30.0] for the full notes,
including the fixes since 0.29.1.

## [0.29.1] - 2026-11-23

Fixes that make the features released in 0.29.0 work as intended, mostly in
Clerk, Yearbook and linked views, with documentation for people and AI agents
getting started.

### Fixed

#### Clerk

- Saved conversations reopen with their cell-type labels, both yours and
  Clerk's, on the Clustergram, including conversations saved in the earlier
  format. `Clerk.cell_types()` lists the labels and who set them, and exported
  reports include `cluster_labels.csv`.
- Clerk and manual labels share one Clustergram category. Without a
  Clustergram, Clerk's cell types become a label set on the Landscape.
- Evidence links (genes, clusters, cited views and **Show this view**) work
  without a running kernel, for example in a saved notebook or on a docs page.
  The panel then opens read-only.
- **Show this view** restores the Clustergram before the Landscape, so a saved
  crop or dendrogram selection no longer overrides the genes the Landscape was
  saved with. A question whose Landscape view didn't change shows the earlier
  view.
- Restoring a saved dendrogram selection no longer opens the manual category
  editor.
- A widget that a link leaves alone can no longer block the link, and a later
  link saves the views the first one left alone.
- Reopened conversations show pins for their questions' views.
- Shift-clicking a gene or cluster link no longer selects text.

#### Yearbook

- Portraits no longer flash the previous cells or colors while a query or a new
  page loads.
- The control panel matches the Landscape's: the **CELL ▾** menu shows cells by
  clusters, per-cell attributes or label sets, shared with a linked
  Clustergram, with colors from `uns`.

#### Landscape and gallery pages

- A Landscape on a gallery page (with no widget model) loads again; it failed
  with `model.on is not a function`.
- Gene information falls back to UniProt search when the EBI service fails, and
  retries a failed lookup later.
- The cell tooltip names the attribute the cells are shown by.
- Hovering or focusing a pin in the **PINS** list shows the pin's card (its name,
  memo and a preview of its view), as hovering the pin on the tissue does; the
  list only had a plain text tooltip.

### Changed

- The Landscape and Yearbook image controls are one dropdown (**IMG**, **FLR**,
  **H&E** or **NONE**), and the view mode is a dropdown that follows the view.
- `Yearbook(genes=[...])` highlights genes' transcripts from Python, as typing
  them into the gene search box does.
- Web pages, including the docs gallery, show the pulsing Celldega loading mark
  while a visualization loads, as notebooks do: `landscape()`, `clustergram()`
  and `clerk()` take a `loading_label` (or `loading: false`), and the positional
  `landscape_ist` and `yearbook` show it too.
- A saved Clerk case can be reopened from a URL, such as a case folder on
  Hugging Face: `Clerk(clerk_files=<URL>)`, `open_case` and `load_conversation`
  read a saved conversation's `.json`, or a case folder's
  `conversations/conversation.json`.
- `celldega.qc` is in development: it is hidden from the documentation, and
  `qc_segmentation` and `orthogonal_expression_calc` warn when called.

### Documentation

- `help(celldega)` and each module's docstring map its widgets and functions,
  with examples on the main entry points. The docs site publishes `llms.txt`,
  an index for AI agents, and the repository has an `AGENTS.md` brief.
- New motivation for collections (entities above the single cell: sets of
  cells, neighborhoods and datasets), `nbhd`, `pre` (including work with the
  SpatialData developers on tiled points and shapes) and `select`. The `align`
  docs now describe stacking serial sections in 3D.
- New tutorials: reviewing a low-quality cell filter and reviewing ectopic
  expression with `select` and Yearbook on the Atera kidney dataset.
- New demo notebooks on simulated data: a DatasetCollection in two feature
  spaces with a Composition view, comparing two clusterings and set signatures
  as a dot plot with SetCollection, and hexagonal niches with
  NeighborhoodCollection. Each Python API page lists its demo notebooks below
  its motivation.

## [0.29.0] - 2026-11-16

This release adds the **Viz API** (read and change visualizations from code),
**Snapshots** (saved views as annotated PNGs, cards and pins), and **Clerk**, an
experimental AI tool for exploring and interpreting visualizations.

### Added

#### Viz API

- Read and change visualizations from code, the same in Python and JavaScript:
  getters (`get_state` / `request_state`), setters (`apply_state`), and exporters
  (`capture_raster` / `request_raster`) for Landscape, CellCloud, NeighborhoodCloud
  and Clustergram; `Enrich.request_state`. See [Viz API](docs/javascript/viz-api.md).
- `data_revision` on Landscape, Clustergram and the standalone JavaScript
  constructors; `dega.viz.fingerprint_dataset` computes one for a local dataset.

#### Snapshots

- Saved views: `snapshot()` / `restore_snapshot()` capture the image, observations
  and complete supported replay settings, and restore them after checking the data
  (cell, gene and cluster names, or a Clustergram's row and column names, plus an
  optional `data_revision`) and canvas size.
- A Snapshot is one PNG with its record embedded, plus a readable Markdown memo:
  the **SNAP** button (in the Landscape's image row, beside the Clustergram's CROP,
  and in the Yearbook's image row), `widget.snapshot(description, name=...)`, and
  `dega.viz.snapshot(...)` for linked widgets. A named Snapshot's file is its name
  (saving the name again replaces it); unnamed ones are named after the data and the
  time. Empty areas are white by default (`background=`).
- `widget.snap`: the Snapshots saved through a widget, by name.
- `dega.viz.Snapshot`: a postcard of a Snapshot (image, name, memo) whose **Show this
  view** opens its view in a linked Landscape, Clustergram or Yearbook; cards linked
  to the same viewer show which one is open. Open one by name, from the viewer's
  `snap` or its `snapshot_dir`.
- `dega.viz.Snapshots`: a collection of Snapshots from a folder, PNG paths or a
  viewer's `snap`, with `card(name)`, `save(folder)` and `pins()`.
- Pins: `Landscape(snapshots=...)` or `landscape.pins` marks each Snapshot at the
  center of its view on the tissue or the UMAP, like notes on a map. **PINS** shows
  them and lists them by name; hover a pin for its name, memo and a preview, and click
  it to open its view. Only Snapshots of the same data are pinned.
- Reopen a Snapshot as an interactive visualization from its recorded data links:
  `dega.viz.from_png(path)` and `widget.restore_png(path)`, and in JavaScript
  `celldega.from_png`, `read_png` and `screenshot_png`.
- The Celldega mark over a visualization while it loads: while widgets fetch their
  data, while a Landscape opens a saved view, and while a Yearbook pages or runs a
  query.

#### Clerk (experimental)

Clerk is a proof of concept: its features, API and saved formats may change between
releases without deprecation. See the [Clerk guide](docs/visualizations/clerk/index.md).

- `dega.viz.Clerk` and `celldega.clerk`: ask Claude about the visualizations you link
  to it (`link_clerk`, or `spatial_clustergram(..., clerk=...)`): a Landscape,
  Clustergram, Enrich panel and Yearbook. It runs through your own Claude account and
  the local `claude` command-line tool; Celldega never handles credentials.
- Clerk reads what the linked widgets show (the Landscape's image and state, the
  Clustergram's rows, columns and dendrogram groups, Enrich results, Yearbook
  portraits) and can change them: highlight clusters, color cells by genes, zoom,
  move the Clustergram's marker level, or choose the Yearbook's cells. Answers cite
  views you open with a click (**RETURN** goes back to yours); genes, clusters and
  dendrogram groups in them are links.
- Lookups: ranked marker genes, Enrichr (drawn in the conversation like the Enrich
  panel, with a library picker and a link to Enrichr) and PubMed. Results are cached,
  in the conversation and on disk (`clerk_files/lookup_cache`).
- Tentative cell types: Clerk records them (`clerk.findings_df()`,
  `clerk.write_cell_types(adata, ...)`) and offers to label the Clustergram's columns.
- Single cells: with a linked Yearbook, Clerk can show a cluster's cells ranked by a
  gene, or select cells with `celldega.select` from a single-cell AnnData you give it
  (`Clerk(adata=...)`: an AnnData, or an `.h5ad` / `.zarr` path or URL). The
  AnnData's values are never sent to the model.
- Analysis notebooks: Clerk drafts a notebook for new analysis (when you ask, or when
  you accept its suggestion), which you run yourself or have Claude Code run in a
  separate, restricted process; the results come back to Clerk to interpret.
- The record: **Report** (`clerk.export()`) writes `report.html`, `report.ipynb`,
  `record.json`, each view as a Snapshot, and `findings.csv`, in a folder named after
  the report (`-2` if the name is taken). **Save** / **Open** save and reopen a
  conversation. `Clerk(clerk_files=...)` reopens a case (the most recent in a
  `clerk_files` folder) without Claude, with its views as pins on the Landscape, to
  read back through or keep working on. Briefings start Clerk from earlier work.
- A conversation continues in one session: each new question sends only the linked
  views that changed since Clerk last saw them, and earlier evidence is read from the
  API's cache. Model and reasoning-effort pickers sit next to **Ask**.
- `celldega.clerk.run_turn`: the bounded question workflow, for hosting Clerk outside
  a notebook (see [Hosting](docs/visualizations/clerk/hosting.md)).

#### Other

- Comparing genes: with two or more genes selected in a Landscape or Yearbook, their
  transcripts get distinct colors, and genes typed in the search box (or sent from a
  Clustergram, Clerk or `apply_state`) turn the gene bars into the comparison's key.
- Clustergram column labels turn blue when a linked Landscape highlights those
  clusters; shift-click column and row labels to highlight several.
- `celldega.select.query_from_dict` and `sampler_from_dict` rebuild queries and
  samplers from their `to_dict()` form.
- `CELLDEGA_LOCAL_ESM=serve` serves a local bundle once over HTTP for development,
  instead of inlining it into every widget.

### Changed

- The Landscape's SPATIAL / UMAP / XY buttons are one menu, with SNAP beside it, and
  the Landscape's control text matches the Clustergram's size, so the controls fit
  one row.
- The **PIC** button is now **SNAP**, and screenshots are Snapshots
  (`widget.screenshot()` and `dega.viz.screenshot()` remain as aliases).
- With no `xy_genes`, the XY view starts with the two genes with the highest
  whole-dataset mean expression.
- Long Clustergram row labels are shortened with "…" to fit, keeping their start.

### Fixed

- Requests sent from Python right after displaying a widget (`apply_state`,
  `snapshot`, state reads) were lost while it loaded its data; they're now applied
  once it has rendered.
- Transcripts show again when zooming in after a view was set from code.
- Opening a saved view restores whether the background image is shown, and the scale
  bar follows views set from code.
- IMG slider values are kept per dataset when switching datasets in the dropdown.
- Focusing a gene from a linked Clustergram or Enrich sets it exactly, so the
  Landscape's gene search and gene bars stay in sync when transcripts are shown.
- Turning on neighborhood mode no longer errors in gene-less point clouds.

### Documentation

- Clerk guide and API reference, and how to host the Clerk workflow.
- Snapshots and pins in the visualizations overview, with why to use them.
- Atera gallery examples (Landscapes loaded from GitHub DegaFiles, with linked
  Clustergrams) and H&E tutorials.

## [0.28.2] - 2026-11-08

### Changed

- The Landscape and Yearbook image source selector now sits in the view-mode
  row beside **SPATIAL**, **IMG** and **XY**, as a text dropdown labelled
  **FLR** / **H&E**. It is hidden in the XY view, like the image channels.

## [0.28.1] - 2026-11-05

### Fixed

- `viz.get_local_server` answers single HTTP `Range` requests with
  `206 Partial Content`, so packed row-group DegaFiles load from a local server.
  It previously returned the whole file for every range request, which made the
  row-group readers download each chunk file in full and fail.

## [0.28.0]

### Breaking

- Neighborhood calculations are now functions that take a neighborhood
  GeoDataFrame and cell-level AnnData/MuData: `nbhd.calc_nbhd_by_pop`,
  `calc_nbhd_by_gene`, `calc_nbhd_overlap`, `calc_nbhd_bordering`,
  `calc_nbhd_transcript_assignment`, and `calc_gradient`. They replace the
  `NeighborhoodCollection.calc_*` methods. `NeighborhoodCollection` now only
  stores results (`add_mod`, `add_relation`, `obs`), and
  `NeighborhoodCollection.subset` replaces the `drop_missing` argument. The
  collection, `select`, and `align` modules remain in Celldega.
- `Matrix(collection=...)` is now `Matrix(mdata=...)`.
- Removed `align.write_alignment_point_cloud` and `align.write_nbhd_cloud`; use
  `pre.write_point_cloud_dataset` and `pre.write_nbhd_cloud_dataset`.
- Removed per-gene alpha shapes (`iter_gene_alpha_shapes*`,
  `alpha_shape_gene_expression_by_slice`, `pre.write_gene_shapes*`); use the
  gene cell scatter (`pre.write_gene_cell_scatter`) instead.

### Added

- **Yearbook review selection:** check cells in Yearbook, keep the selection
  across pages and queries, and read the selected IDs from
  `Yearbook.selected_cells`.
- **Compact CellCloud data:** export CellCloud data as indexed Parquet DegaFiles
  or AnnData Zarr (`pre.write_point_cloud_zarr`), with optional coordinate
  rounding. Gene expression loads on demand.
- **Embedding Landscapes:** improved single-cell UMAP support and a new
  two-gene expression XY view with linear/log axes and animated transitions
  between layouts.
- **Viewport summaries:** cell-type counts and signature-based gene-expression
  estimates update as you pan and zoom in UMAP/XY.
- **Neighborhoods across views:** draw (including freehand), save, restore, and
  select polygons in spatial, UMAP, and XY views, and read the selected cells
  from Python.
- **AnnData Zarr Landscapes:** `Landscape(zarr_url=...)` reads single-cell
  metadata, UMAP coordinates, and per-gene expression directly in the browser.
- **On-disk Matrix:** `Matrix.write_zarr` / `Matrix.read_zarr` save and restore
  clustered Matrices as AnnData Zarr (local or HTTPS), including dot sizes,
  metadata, dendrograms, colors, axis entities, and marker rankings.
- **Single-cell analysis:** marker dot plots with `Matrix(adata, groupby=...)`,
  detection-fraction filtering with `Matrix.filter_by_size`, and
  `Composition(adata, groupby=...)` from cell-level data.
- **Aligned H&E:** `pre.add_aligned_he` adds an aligned H&E image to existing
  DegaFiles; Landscape and Yearbook switch between fluorescence and H&E.
- **Browser APIs:** render and link Landscapes and Clustergrams without Python,
  including from saved Matrix Zarr stores.
- `nbhd.stamp_z` and `nbhd.read_transcripts` are public (formerly the private
  `_stamp_z` and `_get_gdf_trx`).
- `get_local_server(file_server_root=...)` serves files from a chosen
  directory.
- New docs: Chromium PBMC Landscape-Clustergram-Enrich tutorial, Broad-Allen 3D
  mouse brain tutorials and gallery, Tabula Sapiens and CITE-seq PBMC gallery
  pages, and an Atera kidney Yearbook review example; updated file-format and
  API guides.

### Changed

- Improved Landscape/Yearbook gene and cluster multiselection, gene search,
  tooltips, sliders, and transcript loading at intermediate zoom.
- UMAP orientation now matches Scanpy/CELLxGENE; UMAP/XY points scale with zoom,
  and you can no longer zoom out past the full embedding.
- Requires `zarr>=3,<4` and adds an `fsspec[http]` dependency for reading
  Zarr stores over HTTPS. JavaScript dependencies and CI tooling are updated.
- Improved Windows support for development.

### Fixed

- Cluster colors and selections are correct when Parquet categorical
  dictionaries change between Arrow record batches.
- Cell polygons no longer appear garbled after zooming out and back in.
- CellCloud expression transparency is correct when cells are viewed from
  behind, and points refresh after genes are selected from Python.
- By-slice alpha shapes use the cluster colors from `uns`.
- Fixed bugs in linked selections, expression loading, viewport updates,
  metadata handling, and Clustergram layouts.

## [0.27.0]

### Added

- Pre-processing supports 10x Atera output bundles, detected by
  `experiment.spatial` and processed as technology `"Xenium"`. Cells,
  centroids, boundaries, the cell-by-gene matrix, the default
  `leiden_res_1.0` clustering, and transcripts are read directly from
  `cells.zarr.zip`, `cell_feature_matrix.zarr.zip`, and
  `transcripts.zarr.zip`; no flat-file export or unzipping step is needed.
  Transcripts are streamed one spatial grid chunk at a time (QV ≥ 20) into
  the disk-backed tiler, so they are never fully loaded into memory.
- Atera morphology images are tiled from the per-channel
  `morphology_2d/ch*.ome.tif` files, with the same scaling as Xenium.
- `landscape_parameters.json` records `microns_per_pixel` for Atera
  landscapes, read from `experiment.spatial`.
- `dega.nbhd.calc_gradient` is public: it builds gradient bands as a
  `GeoDataFrame` directly from geometries, without a `NeighborhoodCollection`.
- `Composition` accepts `row_entity` and `col_entity` so populations and
  groups can link to a Landscape's cell attributes or neighborhoods.
- Atera kidney and breast cancer gallery entries and tutorial notebooks, and
  an Atera pre-processing brief notebook.

### Fixed

- Xenium and Atera morphology image tiles are no longer too dim. Every channel
  is stretched to 8-bit at its instrument "Suggested LUT max" from the
  OME-XML, or, for bundles without one, the 99.9th percentile of tissue pixels.
  Either value is multiplied by the viewer's default image gain (5×), so the
  default slider shows each channel at that level and lowering the slider
  reveals brighter structure. The per-channel scaling is recorded under
  `image_scaling` in `landscape_parameters.json`. Newer
  `morphology_focus/*0000*.ome.tif` naming is detected. Re-run pre-processing
  into a fresh directory (or delete `pyramid_images/`) to regenerate tiles.
- `meta_gene.parquet` standard deviations were divided by the number of genes
  instead of the number of cells; `std` values now match NumPy for every
  technology. Sparse non-zero proportions are also computed correctly.
- Landscape: cells outside an AnnData subset are hidden in boundary and
  expression views, and an empty metadata selection shows no cells instead of
  all of them.
- Landscape: switching datasets keeps the rebuilt cell data, so the zoomed-in
  cell bars update for the new dataset.

### Changed

- `imagecodecs>=2024.6.1` is required (NumPy 2 support for morphology TIFFs).

## [0.26.1]

### Fixed

- `CellCloud` now accepts `cell_size` in Python to set the default cell
  diameter in microns (10 by default). The CELL slider multiplies it from
  0–2×, starting at 1×; Python changes preserve the slider's multiplier.
- CellCloud and NeighborhoodCloud can rotate continuously past the OrbitView
  poles; neighborhood shape ordering follows the camera through full turns.
- Updated the thick MERFISH notebook to demonstrate the corrected controls
  and load the rebuilt frontend in the documentation preview.

## [0.26.0]

### Breaking

- `Matrix` construction now always preserves supplied values. The bundled
  `process()` pipeline and the `filter_genes`, `norm_col`, `norm_row`, and
  `disable_processing` constructor arguments are removed (passing them raises
  `TypeError`); transform explicitly with `filter()` and `norm()` before
  clustering.
- Marker rankings are calculated and persisted only by `SetCollection`; `Matrix`
  consumes rankings attached to its input. `Matrix.marker_ranks`,
  `Matrix.set_marker_ranks()`, and the `rank_genes_groups` /
  `rank_genes_groups_kwargs` arguments of `Matrix.downsample_to()` are removed.
- `Matrix.cluster()` now returns the `Matrix` itself (for chaining) instead of
  the documented visualization dict; read `mat.viz` if you need that structure.
- `SetCollection.calc_signature(rank_genes_groups=True)` no longer lets Scanpy
  silently rank `adata.raw` when it exists: it ranks the aggregated `layer`, or
  `adata.X`, with `use_raw=False`. Marker results change for AnnData objects
  carrying `.raw`; pass `rank_genes_groups_kwargs={"use_raw": True}` to keep the
  old behavior. By default (`rank_genes_groups_layer=None`) a raw-count source
  is log-normalized on the fly (`log1p(normalize_total(counts))`, as Scanpy
  recommends) before ranking; an already-normalized source is ranked as-is.
- Clustergram/Enrich linking is now entirely browser-side (`jslink`), so live
  and static (documentation) notebooks behave identically. The Python observers
  that mirrored selections into `Enrich.gene_list` are gone; a kernel-side
  change to `Clustergram.selected_genes` no longer updates Enrich.
- The unimplemented `SetCollection.to_nbhd()` stub (it only raised
  `NotImplementedError`) is removed; geometry graduation remains planned.

### Added

- `SetCollection.calc_signature` can store fraction expressing as a layer on the
  expression signature via `fraction_expressing_layer`, and can rank a different
  expression source via `rank_genes_groups_layer` (including normalized `X`).
- `calc_signature` prints the expression source used for aggregation, fraction
  expressing, and marker ranking (`verbose=False` silences it), and warns when
  the aggregated source has non-integer values, i.e. does not look like raw
  counts. It also warns when `rank_genes_groups_layer` is passed without
  `rank_genes_groups=True`.
- `Matrix(..., size_by_layer=...)` can use a layer on the color modality as its
  dot-size channel.
- `calc_signature(rank_genes_groups=True)` also stores each feature's
  best-scoring set in `var[f"{set_col}_marker"]` (e.g. `leiden_marker`), a
  gene-level grouping derived from the cell clustering. Select it with
  `Matrix(..., row_attr=["leiden_marker"])`, alongside `col_attr=["leiden"]`, to
  color rows and columns with the shared per-set palette.
- Clustergram column-label clicks send Enrich only genes above
  `Clustergram.top_gene_min_value` (default `0`, i.e. enriched in that column
  after row z-scoring; `None` disables).
- Clustergram category bars (ROW/COL) have a source dropdown listing every
  categorical attribute passed via `col_attr`/`row_attr`, plus the manual
  category once it exists; blue marks a clickable picker.
- Hovering a Clustergram category (tile or control-panel bar) now also outlines
  the matching tiles and bar in dark gray, so light colors still read.
- Docs: new Atera breast cancer and Visium HD human colorectal cancer
  Landscape + Clustergram + Enrich tutorials (SetCollection signatures, marker
  views, cluster/marker coloring, interactive annotation). The notebook sidebar
  toggle has a sidebar icon that reflects its direction, and is also available
  on gallery example pages.

### Changed

- `Matrix.cluster(view=...)` is now the canonical clustering entry point;
  `clust()` and `views=` remain deprecated compatibility aliases.
- The secondary quantitative channel is now named `size_matrix` and configured
  with `set_size_matrix()` / `size_by_layer`. `dot_mat`, `set_dot_matrix()`, and
  `dot_plot` remain deprecated compatibility aliases.
- `Matrix.cut_tree()` replaces `Matrix.to_cluster()` (kept as a deprecated
  alias) and requires exactly one of `n_clusters` or `threshold`.
- `spatial_clustergram(width=...)` now sizes only the spatial widget. The
  Clustergram panel fits the Clustergram's canvas (`width` + ~100px for
  labels), widened to at least 550px so its control bar (including gene search)
  is never clipped.
- Clustergram control panel redesign: a compact ROW / COL grid with an order
  dropdown (CLUST, SUM, VAR, INI; shows CUSTOM after a label reorder) and the
  dendrogram slider on each axis row, then DIM (precomputed views only),
  CROP | UNDO and PROP | UNIT. Axes are labeled ROW/COL rather than by entity
  name. Optional rows drop out without shifting the layout.
- The Celldega logo now sits inside the gene search bar (Clustergram,
  Landscape, CellCloud, NeighborhoodCloud), freeing control-panel width; gene
  info boxes are narrower.
- Changing the DIM (rank view) level keeps each axis's order (SUM, VAR, INI,
  attribute and label reorders) instead of resetting to CLUST. A column order
  keyed on a gene falls back to CLUST only if that gene leaves the view.
- Clustergram category bars match the Landscape's bar plots (12px headers,
  15px bars, 13px labels).
- Enrich: the "View full results on Enrichr" link is blue, and the logo has a
  little space from the library dropdown.
- The manual-category dialog closes when you click elsewhere in the
  Clustergram.
- Clustergram tooltips appear after a 0.1 s dwell, and control-panel category
  bar hovers apply after 150 ms (with a short clear delay) to stop flicker.

### Fixed

- `Matrix.write_dega_files()` raised `AttributeError` when called without
  `name=`; it now falls back to the matrix's name (or data hash).
- `SetCollection.read()` from `.h5mu` now restores `set_col`, `name`,
  `element_type`, and `source`.
- A Clustergram with both static and manual categories failed to render
  ("error in render function"): the manual-category bar breakdown called
  methods the manual-category store does not have.
- Manual categories now appear in the category bars immediately (with their
  chosen colors) and survive switching the bar's source.
- The manual-category editor keeps one color for a new category while you type
  its name, instead of allocating a new color on every keystroke.
- `calc_signature(layer=..., rank_genes_groups_kwargs={"use_raw": True})`
  raised instead of ranking `adata.raw`; an explicit `use_raw=True` no longer
  inherits the aggregation layer (explicit marker layers with `use_raw=True`
  are still rejected, and a missing `adata.raw` now raises a clear error).
- Automatic log-normalized marker ranking kept no feature metadata, so options
  such as `mask_var="highly_variable"` failed; `adata.var` is now preserved.
- Mouse-wheel gestures over the Clustergram (including the empty corner left of
  the column labels) and over any widget control panel (Landscape, Clustergram,
  CellCloud, NeighborhoodCloud) no longer scroll the page; scrollable boxes in
  the panels (bar plots, gene info) still scroll.

## [0.25.1]

### Performance

- Improved linked **Clustergram → Landscape/CellCloud gene-selection performance**.
  - Avoids clearing `selected_cells` when no individual cells are selected, preventing an unnecessary full cell-layer rebuild.
  - Removes redundant explicit cell and transcript layer refreshes after linked gene selection.
  - Uses the existing `selected_cats` subscription as the canonical cell-layer update path, reducing duplicate deck.gl updates during gene selection.
- Retains selection-keyed cell-layer IDs to ensure updated binary color buffers are reliably uploaded to deck.gl.

### Fixes

- Preserves correct cell coloring when switching genes through linked Clustergram interactions.
- Avoids redundant deck.gl `setProps` calls while retaining the buffer invalidation behavior required for binary cell attributes.

### Validation

- Validated with 2D `Landscape` datasets using gene and cluster selections from both the Clustergram and Landscape controls.
- Includes additional JavaScript tests covering linked gene-selection update behavior.
- This release will also be used to evaluate the performance improvements on very large 3D `CellCloud` datasets.

## [0.25.0] - 2026-09-29

Major Clustergram-focused release adding interactive matrix filtering, reduced-dimensionality views, full dendrogram tree visualization, tighter Enrich integration, and a broad round of visualization and lifecycle improvements.

### Added

- **Interactive Clustergram crop filtering** — a new `CROP` / `UNDO` workflow lets users drag-select a region of the matrix and filter to the selected rows and columns. Double-clicking a dendrogram branch can also crop directly to that hierarchical cluster. Cropping updates the matrix, labels, annotations, dendrograms, and category summaries together, and gene-row crops propagate to linked Enrich and spatial views. Crop filtering can be used within an active reduced-dimensionality view. ([#251](https://github.com/broadinstitute/celldega/pull/251))

- **Reduced-dimensionality Clustergram views** — `Matrix.clust(views=..., levels=...)` can now precompute filtered views using `"rank_genes_groups"`, `"var"`, `"sum"`, or `"mean"`. Each level is independently re-biclustered on both axes rather than simply hiding rows, and is exposed through a new `RANK` / `VAR` / `SUM` / `MEAN` slider in the Clustergram. The complete matrix remains available as the `all` view. `Clustergram.rank_dim` can also select a view programmatically. ([#334](https://github.com/broadinstitute/celldega/pull/334))

- **Marker ranking support for dimensionality filtering** — `Matrix.downsample_to(..., rank_genes_groups=True)`, `Matrix.set_marker_ranks(...)`, and `SetCollection.calc_signature(..., rank_genes_groups=True)` can compute or preserve differential-expression rankings for marker-driven Clustergram views. Existing `AnnData.uns["rank_genes_groups"]` results are recognized automatically. ([#334](https://github.com/broadinstitute/celldega/pull/334))

- **Full dendrogram tree and rising-water cut visualization** — adjusting a dendrogram cutoff slider now temporarily displays the complete row or column tree over the matrix, together with a watershed-style blue region showing the portion of the hierarchy merged below the current linkage threshold. The preview follows matrix zoom and pan, supports reduced `RANK` views and cropped layouts, and can be dismissed immediately with Escape. ([#342](https://github.com/broadinstitute/celldega/pull/342))

- **Clustergram row search and shared gene information** — gene rows can be searched and focused directly in the Clustergram. UniProt-backed gene names and descriptions are now shared across Clustergram row tooltips, Enrich, and Landscape transcript tooltips. ([#251](https://github.com/broadinstitute/celldega/pull/251))

- **Programmatic Clustergram matrix slices** — new `request_matrix_slice`, `request_matrix_slice_async`, and `matrix_slice_result` interfaces expose row, column, and cell slices from the live browser-side matrix. `matrix_dataframe()` provides access to the backing Python matrix when available. ([#251](https://github.com/broadinstitute/celldega/pull/251))

### Changed

- **Enrich visualization and interaction improvements** — Enrich now reports the source and size of its input gene set, provides a `CLEAR` action, respects its configured widget height, contains scrolling within the widget, and provides richer term and gene hover information including combined score, p-values, odds ratio, gene overlap, and UniProt gene information. Async enrichment updates now guard against stale results replacing a newer request. ([#251](https://github.com/broadinstitute/celldega/pull/251))

- **Improved Clustergram ↔ Enrich linking** — column, crop, and dendrogram selections can populate Enrich while preserving the source of the selection; selecting an enriched term highlights its member genes in the Clustergram; and selecting a gene in Enrich focuses the corresponding Clustergram row and linked spatial view. Single row-label selections no longer overwrite an existing enrichment gene set. ([#251](https://github.com/broadinstitute/celldega/pull/251), [#334](https://github.com/broadinstitute/celldega/pull/334))

- **Enrichment gene selection adapts to filtered views** — genes sent from a Clustergram column to Enrich are now selected from the currently visible rows and scale with the visible dimensionality using `top_gene_percent`, capped by `top_n_genes`. This avoids selecting nearly an entire reduced `RANK` view as the enrichment gene set. ([#334](https://github.com/broadinstitute/celldega/pull/334))

- **Widget lifecycle and cleanup were consolidated** — Celldega widgets now share explicit replacement and teardown behavior, with more complete cleanup of model listeners, timers, WebGL resources, observable stores, and asynchronous Parquet/WASM reader handles when widgets are closed or replaced. ([#340](https://github.com/broadinstitute/celldega/pull/340))

- **Tutorial documentation updated** — the documentation now links the Xenium `Preprocess DegaFiles and Viz Pancreas` workflow in place of the older Visium-HD preprocessing tutorial. ([#331](https://github.com/broadinstitute/celldega/pull/331))

### Fixed

- **Cosine clustering with zero or duplicate rows** — zero vectors now have well-defined cosine distances, numerical roundoff is constrained to valid distances, and the same behavior is used for both full matrices and reduced views. This also fixes dendrogram behavior around zero-distance/duplicate merges. ([#340](https://github.com/broadinstitute/celldega/pull/340), [#342](https://github.com/broadinstitute/celldega/pull/342))

- **Clustergram metadata could become stale after adding categories** — `Matrix.make_viz()` now rebuilds node metadata so newly-added row or column attributes are included correctly in the visualization. ([#251](https://github.com/broadinstitute/celldega/pull/251))

- **Clustergram visualization and interaction fixes** — numerous fixes improve filtered matrix layout, dendrogram visibility and interaction, label highlighting, row focus, tooltips, reorder animations, zoom/pan behavior, and cleanup when widgets are re-rendered or replaced. Dedicated regression coverage was added for crop filtering, dimensionality views, dendrogram cutting, zero-distance trees, row search, tooltips, and widget lifecycle. ([#251](https://github.com/broadinstitute/celldega/pull/251), [#334](https://github.com/broadinstitute/celldega/pull/334), [#340](https://github.com/broadinstitute/celldega/pull/340), [#342](https://github.com/broadinstitute/celldega/pull/342))

## [0.24.2] - 2026-08-12

Patch release fixing missing/generic documentation links on the visualization
widgets.

### Fixed

- **Visualization widgets were missing a link to their specific
  documentation.** The Celldega logo shown in the Landscape and Yearbook
  control panels linked only to the docs homepage; it now links to each
  widget's own documentation page and shows a "Documentation" tooltip on
  hover. Clustergram and Enrich, which had no logo/documentation link at all,
  now have one too.

## [0.24.1] - 2026-08-06

Patch release fixing a NumPy binary-incompatibility crash on import in
environments that already had NumPy 1.x installed.

### Fixed

- **`import celldega` failed with `ValueError: numpy.dtype size changed`** in
  environments with a preinstalled NumPy 1.x (e.g. a conda base). The `numpy>=1.23`
  floor introduced in 0.24.0 was satisfied by the existing 1.x, so it was left in
  place while NumPy-2-built wheels (`h5py`, `anndata`, ...) were installed,
  producing a dtype-ABI mismatch. The floor is now a hard `numpy>=2`, forcing the
  runtime NumPy to match the wheels.

## [0.24.0] - 2026-08-06

Removes Scanpy from the default install path and modernizes the spatial-data
stack. Cluster/gene coloring is now generated without Scanpy, several viral
(GPL) and unused dependencies are dropped, and a fresh-environment install no
longer fails on `pkg_resources`.

### Added

- **`scanpy` optional extra** — Scanpy is now installed only via
  `pip install celldega[scanpy]`, needed solely for
  `celldega.clust.Matrix.downsample_to()` (already behind a lazy import with a
  clear error message).

### Changed

- **Cluster and gene coloring no longer depend on Scanpy.** The color palettes
  in `Landscape`/`Clustergram` widgets and in `pre` (`_create_cluster_colors`,
  `make_meta_gene`) and neighborhood gradients (`_ring_colors`) are now built
  from a deterministic `colorsys` HSV generator instead of triggering a
  `sc.pl.umap` call to populate `adata.uns[...]_colors`. Widgets no longer mutate
  the caller's `AnnData`.
- **`qc.orthogonal_expression_calc` returns data instead of plotting.** It now
  returns `(results, orthogonal_summary)` DataFrames rather than rendering
  Seaborn/Matplotlib figures, so callers can plot with any library.
- **Modernized the spatial-data stack** — `spatialdata>=0.7.2,<0.8`,
  `spatialdata-io>=0.7.1`, `ome-zarr>=0.12.2`, and `zarr>=3` (with `open_zarr`
  migrated to the Zarr v3 storage API). `numpy>=2` is now required by the updated
  stack.

### Removed

- **Dropped viral/copyleft dependencies** `igraph` (GPL-2.0-or-later) and
  `leidenalg` (GPL-3.0-or-later), plus the `pytest-html` dev dependency
  (MPL-2.0) — none were imported by celldega.
- **Dropped unused runtime dependencies** `squidpy`, `dask`, and `datashader`
  (not imported by celldega; `dask`/`datashader` remain available transitively
  through `spatialdata`). Scanpy moved to an optional extra (see Added).

### Fixed

- **Fresh-environment install failed with `ModuleNotFoundError: pkg_resources`**
  ([#292]). The old `spatialdata` pin held back `xarray_schema`, which imports
  `pkg_resources` (removed in setuptools 82+). Bumping to `spatialdata>=0.7.2`
  drops `xarray_schema` entirely, fixing the import at its root.

[#292]: https://github.com/broadinstitute/celldega/issues/292

## [0.23.1] - 2026-08-05

Fixes a batch of `Yearbook` selection, coloring, and layout bugs so that
querying or clicking a gene behaves like `Landscape`, and the portrait grid
fills its container instead of leaving dead space.

### Fixed

- **Yearbook portraits all showed the same cell** — portrait centering read
  `spatial.cell_scatter_data_objects`, an array-of-objects buffer that stopped
  being populated when cell centroids moved to flat typed arrays. Every lookup
  missed, so every portrait fell back to the landscape center and a multi-cell
  selection rendered the same location repeatedly. Centering now reads the flat
  `cell_scatter_data` position buffer via `cell_name_to_index_map` (handles both
  2- and 3-coordinate data).
- **Cell polygons vanished when a gene was selected** — `get_path_color` treated
  `selected_cats` as a cluster filter, but selecting a gene stores the gene name
  there; no cluster category matched, so every polygon's alpha dropped to 0. The
  cluster filter is now applied only to `selected_cats` entries that are real
  cluster categories, so a gene selection leaves all cell boundaries visible and
  cluster-colored (matching `Landscape`).
- **Selecting a gene didn't recolor the cell centroids** — the 2D (scatterplot)
  Yearbook refreshed only the point-cloud code path, cloning the layer id without
  rebuilding its color buffer, so centroids kept their stale cluster colors. Gene
  selections now rebuild the scatterplot data, turning centroids red with opacity
  scaled by expression, as in `Landscape`.
- **Querying a gene didn't focus its transcripts** — the query flow assigned
  `genes.selected_genes` directly, leaving `genes.selected_gene_ids` (the set the
  transcript layer reads) stale, so the queried gene's transcripts were never
  emphasized over the rest. Query handling now force-sets the selection through a
  path that keeps that set in sync, dimming non-selected transcripts.
- **Clicking a gene/cluster bar didn't update the bar highlight** — the bar fill
  baked selection opacity into its color on data re-render, while a click updated
  group opacity; the two mechanisms fought and left the coloring stale. Both
  paths now share one group-opacity highlight — the selected bar is full opacity
  and bold, the rest dimmed.
- **Dead space below the Yearbook portrait grid** — the deck canvas and root
  container used a fixed height, so a width-limited grid (many columns) left a
  large gap under the last row. They are now sized to the actual grid height.

### Added

- **Gene-bar focus on Yearbook query** — running a gene query in the control
  panel now scrolls the gene bar graph to that gene and highlights it, so the
  gene of interest is visible without manual scrolling.

## [0.22.0] - 2026-08-04

Lets a manually-placed landmark carry as much (or as little) influence as
an automated cluster centroid when fitting a serial-slice alignment.

### Added

- **`calc_alignment_transform(..., manual_landmark_weight=...)`** — controls
  how a landmark with no cell count (e.g. one placed with
  `celldega.viz.Landmark`) is weighted when `weight_by_adjacent_counts=True`
  (the default). Its count is filled in from the automated counts sharing
  that fit step: their mean (`"equal"`, default — as much influence as a
  typical automated landmark), min (`"less"`), or max (`"greater"`).
  Previously a manual landmark was always pinned to a flat, neutral weight
  of `1.0` regardless of the automated centroids around it — often far
  below a real cluster's weight, so manually-added landmarks barely
  influenced the fit.
- **`source` column on landmark tables** — `calc_landmarks` now tags every
  row `"automated"`; `celldega.viz.Landmark` tags every row it creates
  `"manual"`. Threaded through `calc_alignment_transform`/
  `align_serial_slices` into `landmarks_aligned` for provenance.
- **`calc_landmarks(..., label_prefix="C-")`** — cluster centroid labels are
  now prefixed (cluster `"0"` becomes landmark label `"C-0"`) so they can't
  collide with `Landmark`'s own auto-numbered manual labels (plain
  integers) once the two tables are concatenated. Pass `""` to disable.

## [0.21.3] - 2026-08-03

Fixes a `NeighborhoodCloud` + linked `Clustergram` bug and generalizes the
linking helper beyond `Landscape`.

### Fixed

- **`NeighborhoodCloud` Clustergram links didn't recolor the cloud** —
  clicking a gene row or cluster column in a Clustergram linked via
  `landscape_clustergram`/`spatial_clustergram` updated the gene bar graph
  and selection state, but never `NeighborhoodCloud`'s own coloring.
  `NeighborhoodCloud`'s gene/cluster coloring lives in dedicated layers
  (`nbhd_cloud_shapes_layer` / `nbhd_cloud_cell_layer`), not the generic
  per-cell path `Landscape`/`CellCloud` share, and the shared
  Clustergram-click handler only ever refreshed that generic (inert, for
  this technology) path. It now routes to `NeighborhoodCloud`'s own
  selection functions instead.

- **`NeighborhoodCloud` couldn't show "meta-clusters"** — a Clustergram
  column-dendrogram cut selecting more than one cluster column silently did
  nothing for a linked `NeighborhoodCloud` (single-cluster selection only).
  `nbhd_cloud.selected_cluster_ids` now holds every selected cluster at
  once; `NeighborhoodCloud`'s shapes/cell layers highlight and load real
  cell centroids for the whole group, keeping each cluster's own color.

- **Dendrogram trapezoids animated on every redraw, not just the
  composition PROP/COUNTS toggle** — cutting the dendrogram at a different
  linkage threshold (the "slice" that produces contiguous clusters),
  reordering rows/columns, or switching viz mode all reused the same
  transition config as the PROP/COUNTS toggle, so trapezoids visibly
  morphed/slid around for redraws where the leaf groupings themselves had
  changed (not just repositioned) — reading as random appearing/sliding
  shapes rather than a meaningful animation. `update_dendro_layer_data` /
  `refresh_composition_dendro` now take an explicit `animate` flag
  (default `false`, instant snap); only the composition PROP/COUNTS toggle
  handler passes `true`.

### Added

- **`dega.viz.spatial_clustergram`** — generalizes `landscape_clustergram`
  to any of celldega's spatial widgets (`Landscape`, `CellCloud`,
  `NeighborhoodCloud`, or `Yearbook`), not just `Landscape`.
  `landscape_clustergram` still works exactly as before, now a thin alias.

## [0.21.2] - 2026-07-31

Standardizes `neighborhood-cloud`'s per-gene DegaFile writers on `AnnData`
as the single source of gene expression, and adds a cheap `AnnData`-native
cell-scatter writer for genes without a precomputed alpha shape.

### Added

- **`write_gene_cell_scatter`** — writes a capped, top-expressing cell
  scatter per gene (no alpha shape) directly from an already-loaded
  `adata.X` column, mirroring `write_gene_shapes_streaming`'s `AnnData`
  sourcing. Lets "browse any gene" scale to a much larger gene list than
  curated gene-nbhds, without requiring a per-gene `cbg/<gene>.parquet`
  file on disk first.

### Removed

- **`write_gene_shapes_from_cbg`, `write_gene_cell_scatter_from_cbg`** — the
  per-gene-`cbg/`-file writers are gone; `write_gene_shapes_streaming` and
  `write_gene_cell_scatter` now cover both use cases directly from an
  `AnnData`, since `neighborhood-cloud` DegaFiles are always built from one.

## [0.21.1] - 2026-07-31

Bug-fix release for `NeighborhoodCloud`'s beneath-view transparency artifact
(viewing the alpha-shape stack from one side showed lower slices as almost
fully transparent, since disabling WebGL depth testing to fix a worse
tearing artifact left draw order fixed regardless of camera angle).

### Fixed

- **Beneath-view transparency** — the neighborhood-cloud shapes layer now
  reorders its polygons whenever the camera crosses from viewing the
  Z-stack from above to below (or back), so the slice nearest the camera
  always draws last and correctly reads as "in front," regardless of which
  side you're viewing from. Detected cheaply from the OrbitView's live
  `rotationX` sign (a small deadband prevents flicker near the horizon) —
  no full per-frame depth sort or order-independent transparency needed,
  since the geometry is a small number of near-planar, Z-stacked slices.
- **Intra-slice neighborhood stacking** — within one slice, larger-area
  neighborhoods now consistently draw first and smaller ones last (on top),
  regardless of camera side, so a small neighborhood isn't visually
  swallowed by a larger one jittered onto a nearby Z in the same slice.
  Applied from the very first frame (not just after the first camera-side
  flip) and to newly-selected gene shapes immediately, not only to shapes
  already on screen when a flip happens.
- **Reorder latency** — the camera-side check now runs on deck.gl's raw,
  undebounced view-state callback instead of behind the existing 200ms
  debounce (which exists to protect heavier 2D-tile/viewport-bar work that
  neighborhood-cloud doesn't do) — the check itself is a cheap sign compare
  on nearly every call, and only resorts the (small) shapes array at the
  rare moment the camera actually crosses sides.

## [0.21.0] - 2026-07-30

Adds dedicated 3D-orbit widgets — `CellCloud` and `NeighborhoodCloud` — and a
new `neighborhood-cloud` DegaFiles writer, so 3D point-cloud and
neighborhood-cloud visualizations move off the `Landscape` widget onto their
own entry points. Direct new usage to `CellCloud` for point-cloud
visualizations of 3D data, and to `NeighborhoodCloud` for visualizations of
very large 3D datasets (precomputed, per-slice alpha-shape neighborhoods that
stay cheap to load regardless of cell count).

### Added

- **`celldega.viz.CellCloud`** — a dedicated widget for 3D point-cloud
  visualization, replacing `Landscape(technology="point-cloud")`. Reads a
  `cell_cloud.json` manifest (falling back to `landscape_parameters.json` for
  DegaFiles written before the rename, so existing datasets keep rendering).
- **`celldega.viz.NeighborhoodCloud`** — a dedicated widget for the
  `neighborhood-cloud` technology, replacing
  `Landscape(technology="neighborhood-cloud")`. Shows a bounded, precomputed
  alpha-shape neighborhood per cluster/slice at low zoom — cheap to load in
  full regardless of dataset size — and streams in real cells only when
  zoomed into a slice. Reads a `neighborhood_cloud.json` manifest with the
  same fallback behavior as `CellCloud`.
- **`_SpatialWidget`** — an internal base class shared by `Landscape`,
  `CellCloud`, and `NeighborhoodCloud`, holding the trait surface and
  AnnData→parquet plumbing common to every celldega spatial widget.
- **`celldega.align.write_nbhd_cloud`** — a one-call writer that turns an
  aligned 3D `AnnData` into a `neighborhood-cloud` DegaFiles directory,
  mirroring `write_alignment_point_cloud`'s ergonomics: computes per-slice
  alpha-shape neighborhoods, writes cluster shapes, and optionally computes
  and writes gene-nbhd expression (`compute_gene_nbhds=True`) for coloring
  neighborhoods by gene. Reports progress by default (`progress_every`).
- **`celldega.nbhd.alpha_shape_cell_clusters_by_slice`** gained a
  `progress_every` parameter (off by default) for reporting progress on
  large, many-slice datasets.

### Changed

- **JS `is_point_cloud_technology` renamed to `is_orbit_technology`** — the
  predicate now covers both the `point-cloud` and `neighborhood-cloud`
  technology families, which share the same 3D-orbit camera behavior.

## [0.20.0] - 2026-07-29

Adds a new `Clustergram` body encoding — `dotplot` — and a new dedicated
`Composition` widget for comparing category proportions/counts across groups
as stacked bars, plus a control-panel restyle shared by both widgets and a
round of dendrogram/hover-interaction polish that touches both.

### Added

- **`Clustergram.viz_mode`** — `"heatmap"` (opacity ∝ value, default) or
  `"dotplot"` (opacity from the main matrix, size from a secondary matrix — the
  classic "percent expressing" dot plot). Animates live.
- **`Matrix.set_dot_matrix`** / **`SetCollection.calc_signature(aggregate="fraction")`**
  — attach and compute the dot-plot secondary size channel. `Matrix(collection=...,
  color_by=..., size_by=...)` builds both directly from a collection, no manual
  DataFrame wrangling needed (`dot_plot=` is accepted as an alias for `size_by=`,
  since `size_by` isn't limited to "fraction expressing" — any per-cell magnitude
  works, e.g. a significance score).
- **`dega.viz.Composition`** — a `Clustergram` subclass for count/proportion
  comparison across groups: each group renders as a bottom-anchored stacked bar,
  each category a colored segment, with a global (cross-bar-consistent) stacking
  order, double-click-to-reorder, cross-bar hover highlight, and a `PROP`/`COUNTS`
  toggle. `composition_col_weights` carries `DatasetCollection.calc_population`'s
  true per-group cell counts so `COUNTS` mode reflects real dataset-size
  differences even though the displayed matrix is proportions. Vertical-only zoom
  keeps every group column visible while zooming into small populations.
- **`SetCollection.calc_population`** now carries the source `AnnData`'s category
  color palette (e.g. `uns["cell_type_colors"]`) onto the modality — `Composition`
  picks this up automatically from a `DatasetCollection`/`SetCollection` alone, no
  separate `adata=` needed in the common case.
- **Row dendrogram in `Composition`** — dynamically positioned from the rightmost
  bar's actual (non-uniform) segment geometry, so clusters of co-regulated
  populations across datasets are visible the same way a regular `Clustergram`
  row dendrogram would show them. Recomputes on reorder/normalize/weight changes.
  Both dendrograms' trapezoids animate their shape on resize.
- **Dendrogram hover/click highlight** — hovering (after a short dwell delay,
  matching every other hover-highlight in the widget) or clicking a dendrogram
  trapezoid dims every row/column *not* covered by it, in both `Clustergram` and
  `Composition`.
- **Composition row/column label hover** — hovering a row or column label
  cross-highlights it the same way hovering its bar segment does (`Composition`
  only).
- Two new example notebooks: `Clustergram_Visual_Encodings.ipynb` and
  `Composition_Population_Proportions.ipynb`.

### Changed

- Clustergram control-panel buttons restyled across the board: capitalized text,
  no border/background — active/inactive state shown by text color alone
  (blue/gray); axis-name labels are fixed-width, colon-suffixed, and non-clickable.
- `viz_mode="composition"` is now only settable on a `Composition` instance
  (`TraitError` on a plain `Clustergram`) — the composition body was always
  designed to be reached through the dedicated widget, which handles the matrix
  shape and reorder semantics it needs.
- **`SetCollection.calc_signature`** now requires an explicit `modality_name`
  (previously defaulted to `"expression"`/`"fraction"`/the feature type), so it's
  always clear which modality a given call produces.
- Composition-mode row labels are hidden when their segment is too short to fit
  one line of text, and reveal themselves as you zoom in on rows (previously
  always shown, however small, which cut off badly for small populations or in
  `COUNTS` mode).
- Column dendrogram trapezoids in `Composition` account for the gap between
  bars (previously overshot each bar slightly).

### Fixed

- `Matrix.set_dot_matrix` wasn't transposing `AnnData` input, silently
  misaligning the dot-plot size channel to zero for that input type.
- A hover-highlight (composition bars, dendrogram, or categorical attribute
  tiles) could get stuck showing its last state after the mouse left the
  widget, if a pending delayed-highlight timer fired after the fact. Also
  traced to, and fixed: the widget container's CSS width didn't account for
  the deck.gl canvas's own rendering buffer, so content at the far right edge
  (the row dendrogram) could fall outside the box the browser tracked mouse
  events against.

### Removed

- `Clustergram.viz_mode="size"` (square size ∝ value, full opacity) — never
  released; `"dotplot"` covers the same "size encodes a value" idea via a
  proper secondary matrix. `StackedBar` (deprecated alias for `Composition`) —
  also never released.

[0.20.0]: https://github.com/broadinstitute/celldega/compare/0.19.0...0.20.0

## [0.19.0] - 2026-07-29

Introduces `celldega.align`, a new module for registering serial 3D tissue
slices into a shared coordinate frame, and `celldega.viz.Landmark`, an
interactive widget for manually marking and reviewing corresponding landmark
points across slices. Also fixes an `AnnData`-mutation bug and a cell-metadata
keying bug in `Landscape`/`Yearbook` that could silently break cluster
coloring for any `cluster_attr` (not just `leiden`).

### Added

- **`celldega.align`** — registration of serial 3D tissue slices into a
  shared coordinate frame. `calc_landmarks` derives per-slice landmarks from
  shared cluster labels (or accepts manually-placed ones);
  `calc_alignment_transform` chain-walk fits a rigid Procrustes or non-rigid
  thin-plate-spline transform outward from a reference slice, returning a
  reusable, persistable `SerialAlignmentTransform` (`.save()`/`.load()`,
  `.apply_to_points()`); `align_serial_slices` applies a fitted transform to a
  set of `AnnData`, aligning `obsm["spatial"]` and assigning each slice a `Z`
  coordinate (`z_space` or explicit `z_coord`).
- **Anti-overfit TPS controls** — `area_regularization` and
  `shape_regularization` (both `[0, 1]`) on `fit_transform_tps` /
  `calc_alignment_transform`, applied as a post-fit SVD correction that pulls
  the warp's global area and proportions toward rigid while leaving local
  deformation intact (`1`/`1` makes the global part rotation-only). Both are
  persisted through `save`/`load` and `uns["align_serial_slices"]`.
- **`celldega.align.plot_alignment`** (also `transform.plot()`) — a before/after
  2D scatter to sanity-check a fit at a glance.
- **`celldega.align.write_alignment_point_cloud`** — writes aligned 3D cell
  centroids into a point-cloud DegaFiles as named alignment variants
  (`cell_metadata_<name>.parquet`), registered under a new `"alignments"` key
  in `landscape_parameters.json`. Appends to an existing DegaFiles (positions
  only, reusing clusters/genes) or creates a fresh one (clusters from
  `obs[cluster_key]`, plus gene expression when `adata` carries it).
- **`Landscape(alignment="<name>")`** — a new argument for point-cloud
  technology that loads a named alignment's positions
  (`cell_metadata_<name>.parquet`) while clusters/genes keep loading from
  their normal paths, so alignments can be swapped without a dropdown.
- **`celldega.viz.Landmark`** — an interactive widget for manually marking
  corresponding landmark points across slices. Two side-by-side panels (any
  slice swappable into either via dropdowns) with MARK / MODIFY / SAVE / DEL,
  per-landmark rename + color, and per-slice rotation. Centroids are colored by
  an optional `cluster_key` and streamed over the widget comm channel (no
  bucket reads). Emits `.landmarks` in the exact shape `calc_landmarks`
  produces, so manual and automatic landmarks concatenate; `landmarks=`
  reloads a prior table for review/extension. Includes keyboard shortcuts for
  MARK/SAVE/CANCEL/DELETE (scoped to the widget so Jupyter's command-mode
  shortcuts like `m`/`a`/`b`/`d d` don't fire over it, with focus following the
  mouse/click), and Z-pagination (prev/next slice buttons with a slice-id
  indicator) that preserves the current zoom/pan across a slice swap.

### Fixed

- **`AnnData` mutation in `Landscape`/`Yearbook`** — both widgets called
  `adata.obs.set_index(..., inplace=True)` and, when a cluster's colors were
  missing, ran `sc.pl.umap(adata, ...)` just to harvest the `<attr>_colors` it
  writes back — silently mutating the caller's `AnnData` in both its index and
  `uns`. Cell metadata is now derived from a non-mutated view of `obs`, and
  missing colors fall back to a deterministic HSV palette instead of a scanpy
  plotting call.
- **Cluster attribute lockin / mismatch on cell metadata keying** — cell
  metadata was keyed by an `adata.obs["cell_id"]` column (when present) rather
  than `adata.obs_names`. When that column's values didn't exactly match
  `obs_names` (e.g. a reordered `"cell__slice"` form), every cell silently
  mismatched the DegaFiles `cell_metadata` `name` column, so cluster coloring
  (`leiden` or any other `cluster_attr`) resolved to "N.A." and point-cloud
  cells were culled. Cell metadata is now always keyed by `obs_names`, the
  canonical AnnData cell identifier.
- **Gene panel shown for gene-less datasets** — the `Landscape` gene bar-graph
  and gene search are now hidden when a dataset has no gene expression (e.g. a
  point-cloud DegaFiles written without `cbg/`), instead of rendering an empty
  panel.
- **Unsigned `landscape_parameters.json` fetch with private-bucket creds** —
  `set_landscape_parameters` accepted an `aws` client (for SigV4-signed S3
  requests) but never actually used it, always issuing a plain unsigned
  `fetch`. Against a private bucket this 403s, and the XML error body then
  fails `response.json()` with a confusing `SyntaxError: Unexpected token
  '<'`. Now `set_landscape_parameters` uses `aws.fetch(...)` when creds are
  provided (matching the pattern already used for parquet/arrow requests) and
  throws a clear error on a non-2xx response instead of trying to parse it as
  JSON. Also fixes `landscape_h_e.js`, which never passed `viz_state.aws`
  through to this call at all.
- **Widget crash on gene-less datasets** — `set_meta_gene`/
  `set_color_dict_gene` called `.getChild(...)` directly on the result of a
  failed `meta_gene.parquet` fetch (e.g. point-cloud datasets with no
  expression data), throwing `TypeError: n.getChild is not a function` and
  aborting the entire `Landscape` render. Both now go through the same
  null-safe `table_accessors` helpers already used for cluster metadata, so
  a missing `meta_gene.parquet` degrades to an empty gene list instead of
  crashing.
- **`Landmark` modify-mode drag on the left panel** — disabling camera-pan on
  both panels while modifying a landmark stopped deck.gl from dispatching drag
  events to the left view at all, so a marker on that side couldn't be
  refined. Pan is now correctly disabled on both views without blocking drags.
- **TPS regularization validation** — `fit_transform_tps` accepted any
  `area_regularization`/`shape_regularization` `>= 0`, even though only
  `[0, 1]` is meaningful; validation now enforces that range. `degree` was
  also missing from the persisted `uns["align_serial_slices"]` metadata, so a
  reloaded transform lost its fitted TPS degree.

[0.19.0]: https://github.com/broadinstitute/celldega/compare/0.18.1...0.19.0

## [0.18.1] - 2026-07-15

### Fixed

- **Pinned `numpy<2`** — the previously unconstrained `numpy` dependency let
  pip resolve numpy 2.x in environments that already had numpy1-ABI binary
  wheels (e.g. `h5py`) installed, causing `ValueError: numpy.dtype size
  changed, may indicate binary incompatibility` on `import celldega`.

## [0.18.0] - 2026-06-26

Adds a set-level Collection entity, harmonizes the collection feature-calculation
API, adds programmatic dendrogram cutting, lets linked views color cells by any
attribute, and makes widget-bearing docs notebooks dramatically smaller by loading
the front-end bundle from a CDN. ([#307](https://github.com/broadinstitute/celldega/pull/307))

### Added

- **`dega.set.SetCollection`** — a MuData-backed set-level entity (sets as `obs`,
  elements/cells as a sparse `membership` `var` modality) for clustering results,
  spatial-domain algorithm outputs, and manual annotations. Methods: `calc_signature`
  (gene by default; `feature_type` selects a `MuData` modality, e.g. protein),
  `calc_population`, `calc_overlap` (square set-by-set relation on self, rectangular
  modality across collections), and `concat_sets`; plus a stubbed `to_nbhd`. A
  preferred per-set color is stored in `obs["color"]` and reused by the Clustergram
  and Landscape.
- **`Matrix.to_cluster` / `Clustergram.to_cluster`** — cut a dendrogram into flat
  cluster labels (`fcluster`); the Clustergram reads the front-end slider via a new
  `dendro_cut` trait.
- `SetCollection` docs page, a `SetCollection_Cluster_Space` example notebook, and a
  CONTRIBUTING section on rendering docs notebooks with embedded widget state.

### Changed

- **Harmonized collection API (breaking)** — the entity prefix is dropped now that
  the instance carries it: `calc_dataset_signature`/`calc_nbhd_by_gene` →
  `calc_signature`; `*_by_pop` → `calc_population`; `calc_nbhd_overlap` →
  `calc_overlap`; `calc_nbhd_bordering` → `calc_bordering`;
  `calc_nbhd_transcript_assignment` → `calc_transcript_assignment`.
- **Widget front-end loading** — anywidgets load `celldega.js` from jsdelivr via a
  small `_esm` shim instead of inlining the ~10 MB bundle once per widget, so saved
  widget state stays small (`CELLDEGA_LOCAL_ESM=1`/`ANYWIDGET_HMR` keep the local
  bundle for development).
- Linked Clustergram↔Landscape/Yearbook views color cells by the Clustergram's
  `col_entity` attribute instead of a hard-coded `"leiden"`; `Landscape`/`Yearbook`
  gained a `cluster_attr` kwarg, and `calc_signature` stamps `uns["axis_entities"]`
  so a `Matrix` over a signature auto-infers its linking attribute.

### Fixed

- `Matrix.viz` is now deep-copied from the default, fixing `linkage` state leaking
  across `Matrix` instances.
- Linked-view helpers wrote to the removed `Yearbook.query` trait (now
  `front_end_query`), so cluster/gene selections were silently dropped.
- `Landscape`/`Yearbook` `cell_attr` selection no longer raises when a default
  column is absent; passing `meta_cluster` as a `DataFrame` no longer raises a
  double-`pop` `KeyError`.

## [0.16.0] - 2026-06-18

This release introduces two major capabilities — a MuData-backed **Collection
API** for higher-order biological entities and a composable **select/sampling
layer** over AnnData — along with row-group Parquet storage, a uv-based
developer environment, and assorted fixes.

### Added

- **`dega.select` module** — a composable query and sampling layer over AnnData
  (`Selector`, `Attribute`, `Query`, `Selection`, and `Random`/`QuantileBin`/
  `Gaussian`/`Rank`/`Stratified` samplers), with a safe deterministic preview
  guard for large unsampled queries. ([#300](https://github.com/broadinstitute/celldega/pull/300))
- **`dega.collection.CelldegaCollection`** — a typed, MuData-backed base class
  for modeling biological entities above the single cell. ([#303](https://github.com/broadinstitute/celldega/pull/303))
- **`dega.dataset.DatasetCollection`** — dataset/sample/patient-level entities
  built by binning cells over a column, with `calc_dataset_by_pop` and
  `calc_dataset_signature` feature modalities. ([#303](https://github.com/broadinstitute/celldega/pull/303))
- **`NeighborhoodCollection`** — spatially constructed neighborhoods carrying
  feature modalities, relations (`calc_nbhd_overlap`, `calc_nbhd_bordering`),
  geometry, and a micron-to-pixel transformation matrix. ([#303](https://github.com/broadinstitute/celldega/pull/303))
- **`Yearbook(selection=...)`** — drive the portrait grid from a
  `select.Selection`, a selection dict, or a plain list of cell ids; the
  JSON-ready selection is stored for provenance. ([#300](https://github.com/broadinstitute/celldega/pull/300))
- Row-group Parquet storage mode for tiled data. ([#289](https://github.com/broadinstitute/celldega/pull/289))
- Atera visualization notebook and support. ([#298](https://github.com/broadinstitute/celldega/pull/298))
- uv-based developer setup (`scripts/setup.sh`) on a standalone CPython, which
  resolves the Anaconda/GLib runtime crash with the geo wheels and registers a
  "Python (dega)" Jupyter kernel.
- New API documentation pages (`collection`, `dataset`, `select`) and example
  notebooks (DatasetCollection and NeighborhoodCollection population space,
  Custom Segmentation).

### Changed

- `Landscape(nbhd=...)` now accepts a `NeighborhoodCollection` directly, and
  `Matrix` auto-infers row/column entities from collection metadata. ([#303](https://github.com/broadinstitute/celldega/pull/303))
- **Breaking:** the Yearbook browser-query trait was renamed `query` →
  `front_end_query` to disambiguate it from the `dega.select` query module. The
  old `query=` argument still works but emits a `DeprecationWarning`. ([#300](https://github.com/broadinstitute/celldega/pull/300))
- **Breaking:** `LandscapeFiles` renamed to `DegaFiles`, including
  `path_landscape_files` → `path_dega_files`. ([#303](https://github.com/broadinstitute/celldega/pull/303))

### Removed

- **Breaking:** the legacy `NBHD` class. Its feature/relation logic moved onto
  `NeighborhoodCollection`, and construction is now done with module functions
  (`alpha_shape`, `generate_hextile`, ...). ([#303](https://github.com/broadinstitute/celldega/pull/303))

### Fixed

- Enrich → Clustergram syncing in the `landscape_clustergram` view. ([#290](https://github.com/broadinstitute/celldega/pull/290))
- Yearbook width bug and documentation updates. ([#288](https://github.com/broadinstitute/celldega/pull/288))

### Known issues

- `import celldega` can fail with `ModuleNotFoundError: No module named
  'pkg_resources'` on fresh installs that resolve setuptools >= 82, because the
  pinned `spatialdata_io~=0.1.0` pulls an older `spatialdata`/`xarray_schema`
  that still imports the removed `pkg_resources`. Workaround: install
  `setuptools<82`. ([#292](https://github.com/broadinstitute/celldega/issues/292))

[0.16.0]: https://github.com/broadinstitute/celldega/compare/0.15.0...0.16.0
