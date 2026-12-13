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
- [ ] **Portraits of cells across a cohort.** Lay the datasets out in one shared
  space under the hood, as the grid does, center each portrait on its cell, and
  load the image, transcript and boundary tiles of every dataset in view, not only
  the focused one's. A bar along the top of each portrait shows the cell's value
  for the attribute chosen under CELL (usually its cluster, or its dataset).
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
