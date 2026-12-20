# Group landscapes and multiverse Yearbooks: plans

Planning notes for Celldega's 2D cohort views, started 2026-12-12. A Landscape is
one view, under one camera; of several datasets side by side, it is a group
landscape. A Yearbook is a page of portraits: a view each. Either shows one dataset
across a multiverse of analysis approaches (the results of different algorithms or
parameters; in a Yearbook, a multiverse Yearbook) or several datasets with one
result. Checked items are built; unchecked items are planned.

## The workflow

Working with a cohort takes two steps:

1. **Look across the multiverse on one dataset.** Run several spatial-domain
   methods, or clusterings at several resolutions, on one dataset of the cohort.
   Decide which works best, which ones agree, and what consensus to define from
   them: a multiverse Yearbook (a portrait per method), a Clustergram of their
   overlap, `set.match_colors`, and `set.calc_dispute` for where the consensus is
   contested.
2. **Give the cohort the chosen result.** Run that analysis on every dataset and
   compare niches, cell-type composition or gene expression across the cohort: a
   group landscape (`grid`), or a portrait per dataset.

Building the multiverse views gives the cohort views too. The group landscape
also fills a gap in the `DatasetCollection` workflow: a cohort's attributes can be
computed and compared, but the only view of a whole cohort so far is 3D (aligned
sections in a CellCloud or NeighborhoodCloud), and most cohorts are 2D.

## Built (0.30.0)

- [x] Landscape `grid`: several datasets side by side under one camera; only the
  dataset in focus loads transcripts and cell boundaries.
- [x] Yearbook portraits of datasets (`entity="dataset"`): a multiverse Yearbook
  (one dataset once per attribute of `multiverse`, titled by a dict), or a portrait
  per dataset, under one camera.
- [x] Portraits of cells from several datasets, one dataset at a time
  (`entity="cell"` with several datasets): the dataset menu under the IMG row, or
  `dataset_index`, draws the Yearbook again on the dataset picked
  (`js/viz/yearbook_datasets.js`). This is the middle ground to "portraits of
  cells across a cohort" below: no page mixes datasets, so the Yearbook's
  one-dataset loading stays as it is.
- [x] The dataset menu is a name with a ▾ under the IMG row, like the attribute
  under CELL (`js/ui/text_menu.js`), so the IMG row does not widen.
- [x] Datasets by name: `datasets=[...]` in a folder `base_url`, or a `{dataset}`
  template.
- [x] `set.match_colors`, and `set.calc_dispute` per cell.
- [x] Loading marks: each dataset of a group landscape shows the Celldega mark
  while its cells or genes' expression load, or while it takes focus. A group
  landscape has no dataset menu: zooming in on a dataset focuses it. A click on a
  cell selects its category (0.30.1); with clusters of its own, the dataset takes
  focus first.

## Context (0.31.0): plans

Started 2026-12-20. The theme of 0.31.0 is context: where the view is in the
tissue, where the tissue ends, and where a cluster's cells are, so that a
filtered view (one cluster, one gene) can be reasoned about spatially.

- [x] **Mini map** above the scale bar (`mini_map="auto" | "on" | "off"`): the
  tissue's outline and the field of view. It shows while the view moves; a click
  on the scale bar pins it, and pinned, the field of view can be dragged. It
  stays hidden until the view is first panned or zoomed. A group landscape
  shows every dataset's outline and glides to one dataset's alone while the
  field of view is on it; a UMAP shows the embedding's
  (`js/utils/mini_map.js`, `js/viz/landscape_outlines.js`).
- [x] **Tissue border** (`tissue_border`): an alpha shape of the whole tissue,
  holes included, drawn over the cells of a filtered view (clusters selected, or
  cells colored by a gene) and in the mini map. Passed from Python, else a
  coarse outline computed in the browser from the cell centroids
  (`js/utils/tissue_outline.js`).
- [x] **Cell cluster neighborhoods** (`cluster_nbhd`): an alpha shape of each
  cluster's cells, never coarser than the tissue border. A cluster's
  neighborhood is outlined in its color only while a gene's expression is shown
  within that cluster; clusters selected on their own already show where they
  are. Never computed in the browser. `dega.nbhd.tissue_context` makes both
  from an AnnData (or one per dataset), or from DegaFiles. The terms are generic
  on purpose: the algorithm behind either can change (3D, say).
- [ ] **Borders and neighborhoods in the DegaFiles.** Written at
  pre-processing for the default clustering, with a one-call backfill for
  existing DegaFiles (it needs only the cell metadata), and read by the front
  end without an argument.
- [ ] **A cohort's borders and neighborhoods in a `DatasetCollection`.** The
  natural home for each dataset's tissue border and for the neighborhoods of
  clusters shared across a cohort: one `NeighborhoodCollection` per dataset
  (each with its own transform, so its own physical space) rather than one
  merged table. A Landscape would take the collection and send each dataset's
  shapes with its position. Until then a `dataset` column or a list per dataset
  does this, and shapes that do not name their dataset are refused.
- [ ] **Mini map and scale bar in SNAP images** when the mini map is pinned.
- [ ] **A Yearbook mini map**: the portraits of the page as rectangles on one
  tissue outline.
- [ ] **Images in a filtered view.** At low zoom a filtered view (a cluster or a
  gene selected) hides the image layers, and keeps them only at high zoom; the
  images fade in and out quickly.
- [ ] **Cohort zoom: a level above the dataset.** Zoomed out on a large group
  landscape (for example 43 mouse brain sections), datasets draw as a tissue
  border and translucent cluster alpha shapes read from the DegaFiles, on a
  white background with no images; cells load for the datasets zoomed in on.
  The cell bars count the cohort, then the datasets in view, then the view. The
  levels are then cohort, dataset (today's low zoom) and close-up.
- [ ] **A cohort panel** in the image controls' place at cohort zoom (images are
  off there), swapped automatically with a small menu to override. Without
  dataset attributes: a bar per dataset, its width the number of cells. With
  dataset attributes (a future `DatasetCollection` argument): a bar per value
  of an attribute, counting datasets (15 healthy, 15 disease), as the cell bars
  count cells. Not built in 0.31.0 unless there is time.
- [ ] **Docs**: the new level of semantic zoom, once the above has been tested.

### How far the group landscape scales (notes, 2026-12-20)

An opinion formed while building the mini map and the borders, not a full audit
of the group landscape. It holds up for small cohorts (about 3 to 10 datasets)
and will not reach cohorts of 30 to 43 datasets as it is.

What limits scale:

- Every dataset's cells are loaded and drawn. The three colorectal cancer
  sections are about 890,000 cells; a cohort of 43 slices would be several
  million points before the view has moved.
- Each dataset brings its own requests, layers and placement, so loading time
  and memory grow with the number of datasets.
- Tissue borders and cluster neighborhoods travel in the widget's state as
  JSON (about 644 KB for one breast cancer dataset). Storing them in the
  DegaFiles and reading them when needed (above) removes this.

What makes it fragile:

- The dataset in focus is a special case: it sits at its own coordinates, with
  a rotation, and the others are placed around it. Anything spatial (borders,
  mini map, fitting the view) has to know the grid's placement and the shift
  made when the focus changes.
- State is refreshed from several places. The outlines hook into the datasets'
  redraw, the change of focus, the change of view kind, and a guard while
  datasets switch. A new layer of per-dataset geometry needs the same hooks,
  and a missed one shows a stale or misplaced overlay, not an error.
- Selection is a few shared fields that many interactions toggle, so what a
  click does depends on the click before it (the Clustergram tile and label
  fixes of 0.31.0 were all of this kind).

What to do:

- [ ] **One function for where a dataset is placed**, called by everything
  spatial, so that a new layer needs no refresh hooks of its own. Before the
  cohort zoom level.
- [ ] The cohort zoom level (above) is the fix for scale, not a patch: at low
  zoom draw borders and neighborhoods only, and load cells only for the
  datasets in the field of view. A cohort then costs its shapes, not its
  cells.

## Planned

- [ ] **Reorder a group landscape on the fly.** Order the datasets of a group
  landscape, or a Yearbook's portraits of datasets, by an attribute: a cell population's share
  (B cells), a dataset annotation (disease type), or a metric. Open question: the
  UI. Options: a sort menu in the control panel, the column order of a linked
  Composition or Clustergram of the datasets, or a Python call only.
- [ ] **A group landscape of a DatasetCollection.** Build a Landscape grid, or
  portraits, from a `DatasetCollection`: its datasets' DegaFiles and labels, with
  its `obs` (dataset annotations, `dataset.calc_population` results) to title and
  order them.
- [ ] **Cohort-level Yearbook search.** `celldega.select` queries that span a
  cohort, feeding a Yearbook of cells from every dataset.
- [ ] **Portraits of cells across a cohort.** A page of portraits whose cells
  come from any dataset of the cohort, each portrait looking at its cell's own
  dataset, with a bar along its top showing the cell's value for the attribute
  chosen under CELL (usually its cluster, or its dataset). See the design notes
  below. Built so far: one dataset at a time, chosen in the dataset menu.
- [ ] **Saved views across datasets.** A Snapshot of a Yearbook of cells restores
  in the dataset it was taken in; restoring it while another dataset shows is
  refused (its cells differ). Switch to the Snapshot's dataset first, then
  restore. The same for Clerk's evidence links.
- [ ] **`dataset_index` for the Landscape.** A Yearbook of cells keeps the dataset
  shown in a synced trait; a Landscape of several datasets keeps it in the browser
  only, so Python cannot switch it and a reopened notebook starts on the first.
- [ ] **Cells by universes.** A grid with cells as rows and the attributes of a
  multiverse as columns: each cell's neighborhood under every analysis. Today
  `multiverse` with `cells`, `selection` or `front_end_query` raises an error.
- [ ] **A multiverse handed over.** When the tool that ran the analyses records
  the attributes it wrote, a multiverse Yearbook opens on them in one step, such as
  `Yearbook(base_url=..., adata=adata, multiverse=run.attributes)`.
- [ ] **Pages for large cohorts.** Page through portraits of datasets (dozens of
  serial sections), as portraits of cells are paged.
- [ ] **Both axes.** Rows of datasets and columns of results, to compare methods
  across a cohort.
- [ ] **Neighborhoods and sets as entities.** Portraits of neighborhoods or sets.
  Needs a NeighborhoodCollection that may span several datasets.
- [ ] **Neighborhoods on every dataset of a group landscape** (proposed for
  0.30.1). `nbhd` polygons are drawn on one dataset: Python converts them with
  the first dataset's `micron_to_image_transform` (`nbhd_geojson`), and the
  front end places only the other datasets' backgrounds, images, cells and
  labels (`landscape_datasets.js`). Until then a cohort's niches are shown as a
  cell attribute (each cell takes its hexagon's niche), as the cohort niches
  example does, and as polygons one section at a time. The plan:
    - **One collection, each dataset in its own space.** `nbhd` stays one
      `NeighborhoodCollection` (or GeoDataFrame) for the cohort. A `dataset`
      column names each polygon's dataset, and its geometry is in that
      dataset's own microns, as the cells of a cohort AnnData are
      (`obs["dataset"]`, names `<dataset>_<neighborhood>`). No new argument:
      `Landscape(base_url=..., datasets=[...], grid=..., nbhd=hexagons)`.
      Without the column, a grid keeps today's behavior and says which dataset
      the polygons were drawn on.
    - **Python:** keep `dataset` on each feature and convert each dataset's
      polygons with that dataset's transform (or send microns and let the front
      end convert, which also serves gallery pages: it already holds every
      dataset's transform).
    - **Front end:** split the features by dataset. The focused dataset's go to
      `nbhd_layer` as today; each other dataset gets the same layer under its
      `dataset_matrix`, as its cells do (`dataset_cell_layer`), re-split when
      the focus moves. Selection is by name (`selected_nbhds`, `cat`), so one
      click selects a niche in every dataset, and the NBHD bar lists the
      categories of all of them.
    - **Left for later:** editing polygons (`nbhd_edit`) outside the focused
      dataset, and polygons sent as binary tables rather than GeoJSON, which a
      large cohort needs (15,510 hexagons are about 5 MB of GeoJSON).
- [ ] **A linked Clustergram switches the Landscape's cell attribute** (bug, for
  0.30.1; reported on the cohort niches example, 2026-12-17: clicking a
  cell-type row did not show the cells by cell type). A click on a Clustergram
  axis of cell categories selects that name among the categories of the
  Landscape's clusters
  (`show_clicked_attribute` returns to `cluster_attr` first). When the axis
  names another attribute the Landscape holds (rows of `cell_type` beside a
  group landscape whose clusters are `niche`), nothing matches and the cells
  disappear until a category of the clusters is clicked. Switch to the
  attribute whose categories hold the clicked names (`show_cell_attribute`),
  then select. Also, a row axis counts as cell categories only when its
  attribute is `leiden`, `cluster`, `cell_type` or `cell_cluster`
  (`is_cell_cluster`); any other name is read as a gene. Accept any attribute
  the Landscape holds. The cohort niches example then links both axes of its
  niches-by-cell-types Clustergram with no change to the notebook.
- [ ] **A group landscape keeps its cell attribute when the focus moves** (bug,
  for 0.30.1; reported on the cohort niches example, 2026-12-17, and reproduced
  on 0.30.0). Choose another attribute in the CELL menu (`cell_type`, where the
  clusters are `niche`), then zoom in on a dataset other than the one in focus:
  the cells, legend and bars go back to the clusters. Zooming in brings that
  dataset into focus, and `switch_dataset` resets the attribute before it loads
  the dataset's cells and bars ("The new dataset is shown by its clusters":
  `reset_cell_attribute`, and the model's `cell_attribute` set to `''`, in
  `js/ui/switch_dataset.js`). Zooming in on the dataset already in focus keeps
  the attribute. Fix: remember the attribute shown, and once the new dataset's
  categories and cluster metadata have loaded, show it again
  (`show_cell_attribute`) when that dataset has it, as every dataset of one
  AnnData does; clear the model's `cell_attribute` only when it does not. Test
  with a Jest case for the switch and a browser case on a group landscape with
  two cell attributes.
- [ ] **Cluster shapes at low zoom (level of detail).** In a large group
  landscape (the 43 sections of the Broad-Allen mouse brain, side by side) a
  cell is smaller than a pixel. Draw each dataset's cell clusters as alpha
  shapes until the view is close enough for cells, as transcripts and
  boundaries appear only when zoomed in. A Landscape option (a name such as
  `overview="shapes"`), not a new widget. Notes:
    - It is the 2D counterpart of NeighborhoodCloud, which already draws the
      alpha shapes of each section's clusters in 3D and reads them from
      DegaFiles. Read the same files, so one set of cluster shapes per dataset
      serves both.
    - It builds on neighborhoods across a group landscape (above): the same
      per-dataset polygon layers, shown by zoom instead of by the NBHD button.
    - Shapes carry their cluster's name, so Clustergram links and the legend
      select them as they select cells. A gene could color each shape by its
      cluster's mean expression, with no per-cell expression loaded.
    - Open: shapes hide mixing (overlapping clusters need an order and an
      opacity), the zoom at which to change over, and whether CellCloud and
      NeighborhoodCloud become one widget with a level of detail. Decide the
      last once the 2D version exists: then cells and shapes are two levels of
      detail in both 2D and 3D.
- [ ] **A Clerk demo for the docs.** A guided demo (`viz_demo.js`) that replays
  a saved Clerk conversation beside a Landscape and Clustergram: the question
  appears, then the saved answer, then the demo clicks a view it cites. Nothing
  is sent to an AI on a docs page, so the demo says it is a saved conversation.
  The Atera kidney case on Hugging Face already holds "What cell types are
  these clusters?" (distal nephron and collecting duct); a question about one
  structure in view (a collecting duct and its intercalated cells) has to be
  asked in a notebook and saved to the case first. Needs demo steps that drive
  the Clerk panel, which the player does not have yet.
- [ ] **Dispute per hextile, shown.** `calc_dispute` already takes sets of
  hextiles; show it on hextile neighborhoods, with domains computed on hextiles
  from raw transcripts rather than segmented cells.
- [ ] **Numeric cell attributes in the CELL menu.** Color cells by a continuous
  `obs` column, such as a score, with a color ramp; today the menu offers
  categories only.
- [ ] **`datasets` in the JavaScript API.** `landscape(el, {base_url, datasets})`
  for gallery pages; Python builds the URLs today.

## Design notes: portraits of cells across a cohort

Written 2026-12-12, before any of it is built.

**How the Yearbooks draw today.** A Yearbook of cells gives each portrait its own
deck.gl view, centered on its cell. Images are a tile layer per portrait, drawn only
in that portrait (`layerFilter` in `js/viz/yearbook.js`). Cells, boundaries and
transcripts are one shared layer each, holding the tiles that cover every portrait
on the page and drawn in every view: each view sees only the area around its own
cell, which works because there is one dataset. A Yearbook of several datasets
(`base_url=[...]`) stacks them at one center, and a filter draws each dataset's
layers only in that dataset's portrait (`make_panel_layer_filter` in
`js/viz/yearbook_panels.js`).

**The approach.** Combine the two: a view per portrait, as now, and each dataset on
the page drawn by layers of its own, shown only in the portraits whose cell comes
from it. Each portrait looks at its dataset at that dataset's own coordinates, so no
offsets are needed (portraits already have their own views, unlike the group
landscape, which offsets datasets because it has one view). Shared cell, boundary
and transcript layers cannot hold several datasets: their coordinates overlap, so a
portrait would show every dataset's transcripts around the same point.

**What is new: loading per dataset.** The Yearbook of cells loads everything from
one `base_url`: it works out the page's tiles in one dataset's tile grid, then loads
transcripts and boundaries from that URL into the shared layers
(`update_trx_layer_data` and `update_path_layer_data`, called from
`update_all_portraits`). A cohort page groups its portraits by dataset and loads
each dataset's tiles from its own URL, with its own parameters (tile size, image
format, technology), into its own layers. The group landscape already loads
images, cells and genes' expression per dataset (`js/viz/landscape_datasets.js`);
transcripts and boundaries per dataset are the missing piece, and with them the
group landscape could also show transcripts and boundaries in every dataset in
view, not only the focused one.

**Other things to settle.**

- Choosing cells: Python can already pick cells across a cohort from one AnnData
  whose cell names carry their dataset's prefix (`celldega.select`,
  `cell_name_prefix=True`). The front end's queries (a cluster's random cells, a
  gene's top cells) search one dataset's cells and would search every dataset's.
- Genes: a cohort's datasets may have different gene panels, so transcripts and
  the gene bar match genes by name.
- Paging: a page loads only the datasets of its cells, and the next page may need
  others.
- Python: `Yearbook(entity="cell")` with several datasets raises today
  (`_check_yearbook_entity` in `widget.py`).

**Effort.** Most of the work is the loading: `yearbook.js` is about 1,400 lines, and
its transcript and boundary loaders assume one dataset. The drawing (views and
filters) mostly exists, and the attribute bar is small.
