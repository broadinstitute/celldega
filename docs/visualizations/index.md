---
hide:
  - toc
---

# Visualizations

<span id="video-tutorial"></span>

<div class="viz-intro-video">
<div style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; max-width: 100%;">
    <iframe src="https://www.youtube.com/embed/IjGsIykVIUE" title="Landscape, Clustergram, and Enrich tutorial in Celldega" loading="lazy" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0;" allowfullscreen></iframe>
</div>
</div>

Celldega's interactive visualizations show where cells are, how gene expression
varies across them, and what the genes that distinguish a group mean. Linked
together, a click in one changes what the others show. The video walks through
a linked Landscape, Clustergram, and Enrich on a Visium HD human colorectal
cancer dataset; follow along in its
[notebook](../examples/tutorial_notebooks/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich.ipynb).

Each visualization below links to its guide, and the live views on this page
have a **play button** that starts a [guided demo](#demos). For desktop
viewing, try [Celldega-App](../getting-started/desktop-app.md).

## Spatial visualizations {#spatial}

Explore cells and neighborhoods in tissue, in 3D, or in an embedding such as a
UMAP.

**Landscape demo.** A whole-transcriptome kidney section. Press the play button
for a guided demo, or click the view to explore it yourself.

<div class="viz-preview" data-wheel-gate>
  <p class="viz-preview-status" role="status">Loading an interactive preview…</p>
  <div id="preview-landscape"></div>
</div>

- **[Landscape](landscape/index.md)**: where are the cell types in the tissue,
  and which cells express a gene?
- **[Yearbook](yearbook.md)**: what do individual cells look like, side by
  side? It also compares whole datasets.
- **[CellCloud](cell-cloud.md)**: how are cells arranged in 3D, in thick tissue
  or aligned serial sections?
- **[NeighborhoodCloud](neighborhood-cloud.md)**: how do tissue neighborhoods
  extend across slices?

## Data visualizations {#data}

Compare measured values across cells, clusters, neighborhoods, or samples.

**Clustergram demo.** The top marker genes of 180 Tabula Sapiens cell types, as
a dot plot. Press the play button for a guided demo, or click the view to
explore it yourself. Data: Tabula Sapiens Consortium, via
[CZ CELLxGENE Discover](https://cellxgene.cziscience.com/collections/e5f58829-1a66-40b5-a624-9046778e74f5)
· [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

<div class="viz-preview" data-wheel-gate>
  <p class="viz-preview-status" role="status">Loading an interactive preview…</p>
  <div id="preview-clustergram"></div>
</div>

- **[Clustergram](clustergram.md)**: which genes distinguish each cell group,
  and which groups are most alike?
- **[Composition](composition.md)**: how do cell-type proportions differ across
  samples, regions, or neighborhoods?

## Information visualization {#info}

Interpret what you find: the genes that distinguish a group, or the views
themselves.

**Enrich demo.** Genes of kidney podocytes, looked up in a cell-type library
through [Enrichr](https://maayanlab.cloud/Enrichr/). Press the play button for a
guided demo, or click a term or a gene.

<div class="viz-preview viz-preview-narrow" data-wheel-gate>
  <p class="viz-preview-status" role="status">Loading an interactive preview…</p>
  <div id="preview-enrich"></div>
</div>

- **[Enrich](enrich.md)**: which biological processes or cell types are
  associated with a set of genes?
- **[Clerk](clerk/index.md)**: what do the visualizations you have linked show?
  An experimental AI tool for exploring and interpreting them.

## Linked visualizations {#linked-visualization}

Connect views of the same dataset, so that a click in one changes what the
others show. [Linked visualizations](linked/index.md) explains how links work
and how to make your own.

**Linked Landscape and Clustergram demo.** A human brain hippocampus section
and its clusters' marker genes. Press the play button to watch the messages the
two views send each other, or click a gene or a cluster in the Clustergram.

<div class="linked-example" data-linked-example="spatial" data-wheel-gate>
  <div data-linked-view="landscape" aria-label="Tissue view of an Atera brain hippocampus section"></div>
  <div data-linked-view="clustergram" aria-label="Clustergram of the section's cluster marker genes"></div>
</div>

- **[Landscape–Clustergram–Enrich](landscape-clustergram-enrich.md)**: tissue
  or a UMAP, expression patterns, and gene-set enrichment.
- **[CellCloud–Clustergram](cell-cloud-clustergram.md)**: cells in 3D and
  expression patterns across cell groups.

## Guided demos {#demos}

A live view with a play button has a guided demo: it walks through what the
visualization does, with a caption for each step and a green circle where a
click or drag would go.

- While a demo plays, the view takes no clicks, drags, scrolling or keys of
  your own.
- **Pause** holds the demo and gives you the view to explore where it stopped.
  **Resume** puts back what you changed and goes on from there.
- **×** stops the demo and gives back the view you had before it, or leaves the
  view as it is if you changed it during a pause. A demo that plays to its end
  puts the view back as it first loaded.
- The play button is gone once pressed. After a demo, a small **Replay** button
  at the lower right of the view plays it again; pointing at it shows the
  demo's sections, and a click on one plays the demo from there.
- The buttons also work from the keyboard.
- On this page, scrolling over a live view scrolls the page until you click the
  view or press its play button. After that, scrolling zooms the view.
- Each live view loads as you near it. On a phone, the first one loads on its
  own and each of the others when you press **Load this live view**.

The guides for [Landscape](landscape/index.md), [Yearbook](yearbook.md),
[CellCloud](cell-cloud.md), [Clustergram](clustergram.md), and
[Enrich](enrich.md) each start with a demo. For more to explore, see the [Gallery](../gallery/index.md) for
interactive examples, the [Example Notebooks](../examples/index.md) for
complete workflows, and the [Python API reference](../python/viz/api.md) for
constructor options and notebook controls.

## Common control panel {#the-control-panel}

Landscape, Yearbook, CellCloud, and NeighborhoodCloud share a control panel above
the view. Clustergram, Composition, and Enrich have their own panels, described on
their pages.

[![Landscape control panel above a kidney tissue view, with numbered callouts](../assets/img/visualizations/index/control_panel.webp)](../assets/img/visualizations/index/control_panel.webp)

*The Landscape control panel over a whole-transcriptome kidney section, showing
glomeruli and tubules. Cells are colored by cluster over the DAPI, boundary, and
RNA image channels.*

| | Control | What it does |
| --- | --- | --- |
| 1 | View and image | The view menu switches between tissue (**SPATIAL**), embedding (**UMAP**, when the data include one), and two-gene (**XY**) views: it shows the current view, and its **▾** lists the others. **IMG** shows or hides the image; each channel button toggles that channel, and its slider sets the channel's brightness. **SNAP** saves a [Snapshot with a memo](snapshots.md), and **PINS** shows [pinned Snapshots](landscape/index.md#pins-points-of-interest) on the tissue (it appears when there are pins). |
| 2 | **CELL** | Shows or hides the cells; the slider sets their size. The bars rank cell clusters by count: click a bar to select that cluster, and shift-click to add more. With more than one cell attribute (`cell_attr`, or cell types named in a linked Clustergram), the attribute the cells are shown by is named above the bars: click it to pick another. |
| 3 | **TRX** | Transcripts and gene expression. Zoomed in, TRX shows or hides individual transcripts and the slider sets their size; zoomed out, the slider sets how strongly cells are colored by a selected gene. The bars rank genes: click one to color cells by its expression. |
| 4 | **NBHD** | Neighborhoods: shows supplied tissue regions, or lets you draw your own. Appears only when neighborhoods are supplied or drawing is turned on. |
| 5 | Gene search | Type one or more gene names, separated by commas, to color cells by expression; clear the box to return to cluster colors. The box below describes the selected gene, from UniProt. |
| 6 | Celldega logo | Opens this visualization's documentation page. |
| 7 | The view | Scroll to zoom, drag to pan, hover over cells and transcripts for details, and click a cell to select its cluster. |

Conventions shared across visualizations:

- **Blue** button text means on; **gray** means off. A faded button is not
  available at the current zoom.
- Scrolling over a Landscape, CellCloud, or Clustergram zooms it instead of
  scrolling the page. Move the pointer off the visualization to scroll the page.
- Hovering shows details in a tooltip, without changing the selection;
  clicking selects. For genes, hovering shows a brief UniProt description and
  clicking shows it in the gene information box.
- The **Celldega logo** in every control panel links to that visualization's
  page in this documentation.

## Two ways to use a visualization

Each visualization, such as a Landscape or a Clustergram, runs in your web
browser. You can use it in two ways:

```text
 Notebook widget (Jupyter or marimo)      JavaScript on a web page
┌────────────────────────────────────┐   ┌────────────────────────────────────┐
│ Python kernel                      │   │ Gallery, standalone web page,      │
│   AnnData, Matrix, your analysis   │   │ or notebook report (no Python)     │
│     │ options        ▲ selections, │   │                                    │
│     ▼ and data       │ drawings    │   │                                    │
│ Browser                            │   │ Browser                            │
│   Landscape ◄─link─► Clustergram   │   │   Landscape ◄─link─► Clustergram   │
└────────────────────────────────────┘   └────────────────────────────────────┘
                   ▲                                        ▲
                   └───────────────────┬────────────────────┘
                                       │
           prepared data (DegaFiles or AnnData Zarr), read over HTTP
```

- **As a notebook widget with a Python back-end.** Create the visualization
  from your analysis in Jupyter or [marimo](https://marimo.io/). The Python
  back-end makes the widget stateful: selections, drawn neighborhoods, and
  annotations are available to your analysis, and Python can update the view.
  Links between widgets, such as a Clustergram click coloring a Landscape, run in
  the browser through the widget framework (`jslink`).

  You can also embed visualizations in notebook **reports**: static HTML pages
  made from pre-executed notebooks saved with their widget state. The
  visualizations and their links stay interactive in the report, without a
  running kernel. The [Example Notebooks](../examples/index.md) on this site are
  shown this way.
- **As JavaScript on a web page, without Python.** The [Gallery](../gallery/index.md)
  pages, standalone pages built with the [JavaScript API](../javascript/index.md),
  and notebook reports all run the same visualizations in the browser. Every
  interaction and browser link works; there is no Python back-end to receive
  selections or annotations.

Each visualization's page describes its interactions, which are the same in
both cases, and then what the widget's Python back-end adds.

## Reading and driving visualizations from code

Every visualization can be read and changed from code as well as by clicking: getters
report what it shows, setters change it as its controls would, and exporters capture it
as an image. The same keys work in Python (`widget.request_state()`,
`widget.apply_state()`, `widget.snapshot()`) and JavaScript; see the
[Viz API](../javascript/viz-api.md).

## Snapshots {#snapshots}

<span id="screenshots"></span>
<span id="pins-points-of-interest"></span>

A **Snapshot** is a captured visualization: a screenshot, a memo of what you
noticed, and the metadata to reopen the view. See [Snapshots](snapshots.md) for
saving, sharing, and reopening them, and
[Pins](landscape/index.md#pins-points-of-interest) for marking them on a
Landscape.
