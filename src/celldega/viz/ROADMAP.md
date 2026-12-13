# Group photos and portraits: plans

Planning notes for Celldega's 2D cohort views, started 2026-12-12. A Landscape is a
group photo: one view, under one camera. A Yearbook is a page of portraits: a view
each. Either shows one dataset in different outfits (several analyses) or several
datasets in the same outfit (one analysis). Checked items are built; unchecked items
are planned.

## The workflow

Working with a cohort takes the same steps as comparing analyses of one dataset:

1. **Compare outfits on one dataset.** Run several spatial-domain methods, or
   clusterings at several resolutions, on one dataset of the cohort. Decide which
   works best, which ones agree, and what consensus to define from them: a Yearbook
   portrait per method, a Clustergram of their overlap, `set.match_colors`, and
   `set.calc_dispute` for where the consensus is contested.
2. **Dress the cohort in the chosen outfit.** Run that analysis on every dataset and
   compare niches, cell-type composition or gene expression across the cohort: a
   Landscape group photo (`grid`), or a portrait per dataset.

Building the domain-comparison views gives the cohort views too. The group photo
also fills a gap in the `DatasetCollection` workflow: a cohort's attributes can be
computed and compared, but the only view of a whole cohort so far is 3D (aligned
sections in a CellCloud or NeighborhoodCloud), and most cohorts are 2D.

## Built (0.30.0)

- [x] Landscape `grid`: several datasets side by side under one camera; only the
  dataset in focus loads transcripts and cell boundaries.
- [x] Yearbook portraits of datasets (`entity="dataset"`): one dataset once per
  `color`, or a portrait per dataset, under one camera.
- [x] Datasets by name: `datasets=[...]` in a folder `base_url`, or a `{dataset}`
  template.
- [x] `set.match_colors`, and `set.calc_dispute` per cell.
- [x] Loading marks: each dataset of a group photo shows the Celldega mark while
  its cells or genes' expression load, or while it takes focus. A group photo has
  no dataset menu: zooming in on a dataset, or clicking it, focuses it.

## Planned

- [ ] **Reorder a group photo on the fly.** Order the datasets of a group photo, or
  a Yearbook's portraits of datasets, by an attribute: a cell population's share
  (B cells), a dataset annotation (disease type), or a metric. Open question: the
  UI. Options: a sort menu in the control panel, the column order of a linked
  Composition or Clustergram of the datasets, or a Python call only.
- [ ] **A group photo of a DatasetCollection.** Build a Landscape grid, or
  portraits, from a `DatasetCollection`: its datasets' DegaFiles and labels, with
  its `obs` (dataset annotations, `dataset.calc_population` results) to title and
  order them.
- [ ] **Cohort-level Yearbook search.** `celldega.select` queries that span a
  cohort, feeding a Yearbook of cells from every dataset.
- [ ] **Portraits of cells across a cohort.** A page of portraits whose cells
  come from any dataset of the cohort, each portrait looking at its cell's own
  dataset, with a bar along its top showing the cell's value for the attribute
  chosen under CELL (usually its cluster, or its dataset). See the design notes
  below.
- [ ] **Pages for large cohorts.** Page through portraits of datasets (dozens of
  serial sections), as portraits of cells are paged.
- [ ] **Both axes.** Rows of datasets and columns of analyses, to compare methods
  across a cohort.
- [ ] **Neighborhoods and sets as entities.** Portraits of neighborhoods or sets.
  Needs a NeighborhoodCollection that may span several datasets.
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
offsets are needed (portraits already have their own views, unlike the group photo,
which offsets datasets because it has one view). Shared cell, boundary and
transcript layers cannot hold several datasets: their coordinates overlap, so a
portrait would show every dataset's transcripts around the same point.

**What is new: loading per dataset.** The Yearbook of cells loads everything from
one `base_url`: it works out the page's tiles in one dataset's tile grid, then loads
transcripts and boundaries from that URL into the shared layers
(`update_trx_layer_data` and `update_path_layer_data`, called from
`update_all_portraits`). A cohort page groups its portraits by dataset and loads
each dataset's tiles from its own URL, with its own parameters (tile size, image
format, technology), into its own layers. The group photo already loads images,
cells and genes' expression per dataset (`js/viz/landscape_datasets.js`);
transcripts and boundaries per dataset are the missing piece, and with them the
group photo could also show transcripts and boundaries in every dataset in view,
not only the focused one.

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
