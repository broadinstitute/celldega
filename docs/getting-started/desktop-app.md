# Celldega-App

[Celldega-App](https://github.com/broadinstitute/celldega-app) lets you explore
prepared spatial and single-cell data on your desktop. Open a local or remote
dataset, compare a Landscape with its linked Clustergram, inspect cell
portraits in a Yearbook, or ask [Clerk](#ask-clerk) about what the views show.
Viewing gallery examples and saved Clustergrams needs no notebook or Python
installation.

The current build is **[0.8.0](https://github.com/broadinstitute/celldega-app/releases/tag/v0.8.0)**
(released December 16, 2026), using Celldega 0.30.0.
[Download the latest build](https://github.com/broadinstitute/celldega-app/releases/latest).

![Tabula Sapiens UMAP and cell-type marker Clustergram linked in one Celldega-App window](https://raw.githubusercontent.com/broadinstitute/celldega-app/de78faf4389b03874ff9a9d0e7340ef5ee444a26/docs/screenshots/tabula-sapiens-linked.png)

*Tabula Sapiens in one window: selecting a gene or cell-type column in the
Clustergram updates the UMAP. Use **Separate window** when you want more space
for the Clustergram while retaining linked selections. The screenshots on this
page were [captured in 0.7.1](#screenshot-and-data-sources).*

## New in 0.8.0

- **Ask Clerk.** [Clerk](#ask-clerk), Celldega's AI tool for interpreting its
  visualizations, opens in a pane beside a Landscape or a Clustergram.
- **Guided demo.** The start screen plays the
  [tour of an Atera kidney Landscape](#play-the-guided-demo) from this
  documentation.
- **Two new examples:** a saved Clerk conversation beside the views it is
  about, and a group landscape of three colon cancer sections. See
  [Try a gallery dataset](#try-a-gallery-dataset).
- **Celldega 0.30.0** for both JavaScript and Python, up from the 0.28 alpha.
  Landscapes, Clustergrams and Yearbooks have Celldega's current controls,
  including **SNAP**, which saves a view as a [Snapshot](../visualizations/snapshots.md).
- **Analysis in installed builds.** The app's Python scripts now ship where
  Python can read them, so setting up the analysis runtime, generating a
  Clustergram and **Make DegaFiles…** run from an installed build.

The [release notes](https://github.com/broadinstitute/celldega-app/releases/tag/v0.8.0)
list every change.

## Download and install

Choose an installer from the current release:

| Platform | 0.8.0 download |
| --- | --- |
| macOS, Apple Silicon and Intel | [Universal DMG](https://github.com/broadinstitute/celldega-app/releases/download/v0.8.0/Celldega-App-0.8.0-universal.dmg) |
| Windows | [Windows installer](https://github.com/broadinstitute/celldega-app/releases/download/v0.8.0/Celldega-Setup.exe) |

The app is unsigned, so macOS and Windows warn about it the first time it is
opened. See the app's [installation instructions](https://github.com/broadinstitute/celldega-app#install)
for how to open it and other platform details, or the
[latest release page](https://github.com/broadinstitute/celldega-app/releases/latest)
for subsequent builds and available installers.

### Updating from an earlier build

The app does not update itself: install the new build as above. On macOS,
first quit Celldega and move the old copy from Applications to the Trash; your
list of recent datasets is kept.

An analysis runtime set up by an earlier build is reported as out of date,
because 0.8.0 uses Celldega 0.30.0. The app offers to rebuild it, and
**File → Analysis Runtime…** does the same at any time.

## Play the guided demo

The start screen opens on a guided demo: the tour of an Atera kidney Landscape
that the [Landscape guide](../visualizations/landscape/index.md) plays, from
the whole section down to single transcripts. Press the play button to start
it. Pause at any point to explore the view yourself, then resume or replay the
tour; **Open full size** carries on in the viewer.
[Guided demos](../visualizations/index.md#demos) explains the buttons.

The start screen shows a picture until play is pressed, so the app opens
without using the network. Playing streams the dataset from GitHub.

## Try a gallery dataset

1. Open Celldega-App and choose **Atera Kidney** to explore cells in tissue.
2. Choose **Tabula Sapiens** for the atlas UMAP, or
   **Tabula Sapiens — linked Landscape + Clustergram** for the UMAP and
   cell-type marker Clustergram together.
3. Search for a gene or select a cell-type column to explore the relationship
   between the cells and expression patterns.

Two examples show more than a single view:

- **Atera Kidney — Clerk case** is a saved conversation with Clerk beside the
  Landscape and Clustergram it is about, the same case as the
  [Clerk gallery page](../gallery/gallery_clerk_atera_kidney.md). Click a gene,
  a cluster or **Show this view** in the conversation and the views follow.
  **Clerk in a separate window** opens the conversation in a window of its own,
  still linked to the views. The case is read-only: it needs neither Python nor
  Claude, and nothing is sent anywhere.
- **Colon Cancer — group Landscape** shows three sections side by side under
  one camera, a [group landscape](../visualizations/landscape/index.md#several-datasets-in-one-view).
  Zoom in on a section, or click one of its cells, to bring it into focus.

These examples stream prepared data from GitHub or Hugging Face. The first
load may take a moment while metadata and visualization data arrive.

![Celldega-App start screen with public gallery examples and actions for opening datasets or saved Clustergrams](https://raw.githubusercontent.com/broadinstitute/celldega-app/de78faf4389b03874ff9a9d0e7340ef5ee444a26/docs/screenshots/gallery.png)

*The start screen provides public examples, **Open Dataset…**,
**Open Clustergram…**, and **Make DegaFiles…**. This capture is of 0.7.1; in
0.8.0 the guided demo sits above the examples, and the list includes the two
examples above.*

## Open your own dataset

Choose **Open Dataset…** and select a local DegaFiles directory or enter its
remote HTTP(S) URL. The directory should contain `landscape_parameters.json`;
see [DegaFiles preparation and hosting](index.md#prepare-degafiles-from-instrument-output).
Optionally attach an analyzed AnnData `.h5ad` to use its cell annotations or
generate a grouped-expression Clustergram.

![Open Dataset form with a DegaFiles folder or URL, an optional AnnData file, and optional S3 credentials](https://raw.githubusercontent.com/broadinstitute/celldega-app/de78faf4389b03874ff9a9d0e7340ef5ee444a26/docs/screenshots/open-dataset.png)

*Use **Browse…** for a local directory or AnnData file, or paste the prepared
dataset's remote URL.*

## Generate and save a Clustergram

With an AnnData attached, choose **Clustergram…** and select **Linked in this
window** or **Clustergram in a separate window**. The app offers to provision
its matching Python analysis runtime when needed. Use **File → Analysis
Runtime…** to set it up or rebuild an older runtime. **Make DegaFiles…** also
uses that runtime to prepare raw Xenium or MERSCOPE output.

Generated results appear under **Saved Clustergrams** and can be reopened after
quitting without rerunning the analysis. **Save Matrix…** exports the complete
Matrix Zarr folder, and **Open Clustergram…** opens a saved folder. The saved
object retains matrix values, dot sizes, metadata, colors, dendrograms, and
precomputed views; see [Matrix storage](../python/clust/api.md#saving-matrix-inputs-and-clustered-objects).
Browser zoom, crops, and unsaved manual edits are not a saved session snapshot.

## Ask Clerk

**Ask Clerk**, in a Landscape's or a Clustergram's toolbar, opens
[Clerk](../visualizations/clerk/index.md), Celldega's AI tool for interpreting
its visualizations, in a pane beside the views. Clerk is experimental: check
what it tells you against the data.

Ask about what the views show, such as what a cluster is or which genes mark
the cells in view. Clerk answers from the views. While it does, it can look up
a cluster's markers in the Clustergram, test gene lists against Enrichr, search
PubMed, and change the views to show what it means: color the cells by a gene,
highlight a cluster, or zoom the Clustergram to a gene. The genes, clusters and
views an answer cites are links that do the same.

- **Return** puts the views back as you had them.
- **Stop** ends the answer in progress.
- **Save** writes the conversation to a file, and **Open** reads it again, in
  the app or in a notebook; see
  [Saving and reopening a conversation](../visualizations/clerk/index.md#saving-and-reopening-a-conversation).

### What Clerk needs

Clerk reaches Claude through the command-line tool of
[Claude Code](https://claude.com/claude-code) and the login that tool already
has. The app needs no API key, and never sees or stores the login. Clerk's pane
says which of these is missing:

- **The analysis runtime** (**File → Analysis Runtime…**). Clerk's workflow is
  Celldega's own (`celldega.clerk`) and runs in Python.
- **Claude Code, signed in.** Install it and run `claude` once in a terminal.
  [Requirements and logging in](../visualizations/clerk/index.md#requirements-and-logging-in)
  covers the Claude plans that include it.

### What a question sends

Each question goes to Claude under your own Claude account and counts toward
its usage. It carries:

- your question and the conversation so far;
- a screenshot of the Landscape;
- a summary of the views: the clusters and genes in view with their counts and
  levels, and the Clustergram's row and column names, groups and displayed
  values. A Clustergram is sent as this summary, not as a picture.

While answering, Clerk may send gene lists to Enrichr and search terms to
PubMed. Nothing about your data is sent before you ask. Do not ask about data
that you may not share with those services.

### Not in the app yet

Clerk in a notebook has these, and the app does not yet: labeling the
Clustergram with the cell types Clerk proposes (they are recorded in the
conversation), analysis notebooks, reports, region lookups, the Yearbook, and
sending Snapshots with a question. The [Clerk guide](../visualizations/clerk/index.md)
describes each.

## What the app covers

The app covers 2D spatial and UMAP/XY Landscapes, Clustergrams, and Yearbooks.
For 3D spatial views, use the notebook
[CellCloud](../visualizations/cell-cloud.md) or
[NeighborhoodCloud](../visualizations/neighborhood-cloud.md) guides.

## Screenshot and data sources

These original [app screenshots](https://github.com/broadinstitute/celldega-app/tree/de78faf4389b03874ff9a9d0e7340ef5ee444a26/docs/screenshots)
were captured on macOS on November 3, 2026, using app 0.7.1 and
Celldega.js 0.28.0-alpha.4. They have not been retaken for 0.8.0, so they do
not show the guided demo, the two new examples, **Ask Clerk** in the toolbars,
or the controls that came with Celldega 0.30.0. The **Development** badge
identifies the clean source profile used for the captures. The image links are
pinned to that revision; [capture metadata](https://github.com/broadinstitute/celldega-app/blob/de78faf4389b03874ff9a9d0e7340ef5ee444a26/docs/screenshots/manifest.json)
records their versions and dimensions.

Tabula Sapiens data are from the **Tabula Sapiens Consortium**, distributed via
[CZ CELLxGENE Discover](https://cellxgene.cziscience.com/collections/e5f58829-1a66-40b5-a624-9046778e74f5)
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
See the [Tabula Sapiens gallery](../gallery/gallery_tabula_sapiens_clustergram.md#data-source-and-license)
for the dataset version, processing notes, and publication citation.
