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
  landscape has no dataset menu: zooming in on a dataset, or clicking it, focuses it.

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
- [ ] **Neighborhoods on every dataset of a group landscape.** `nbhd` polygons
  are drawn on one dataset: Python converts them with the first dataset's
  `micron_to_image_transform`, and the front end places only the other datasets'
  backgrounds, images, cells and labels. Read a `dataset` column of the
  neighborhoods' GeoDataFrame, convert each dataset's polygons with its own
  transform, and place them with that dataset's position in the grid. Until
  then a cohort's niches are shown as a cell attribute (each cell takes its
  hexagon's niche), as the cohort niches example does, and as polygons one
  section at a time.
- [ ] **A linked Clustergram switches the Landscape's cell attribute.** A click
  on a Clustergram axis of cell categories selects that name among the
  categories the Landscape is showing. When the axis names another attribute
  (rows of `leiden` clusters beside a Landscape colored by `niche`), nothing
  matches and the cells disappear; the Landscape should switch to the axis's
  attribute first. Also, a row axis counts as cell categories only when its
  attribute is `leiden`, `cluster`, `cell_type` or `cell_cluster`
  (`is_cell_cluster`); any other name is read as a gene. Accept any attribute
  the Landscape holds.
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
