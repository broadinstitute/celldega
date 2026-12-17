# Snapshots

<span id="screenshots"></span>

**Snapshot** is Celldega's name for a captured visualization that combines three parts:

- **Screenshot**: a raster image of what the visualization showed at capture time.
- **Memo**: a description of what you noticed and why it matters, supplied through
  `description`.
- **Reproducibility metadata**: the data source and identity, supported view settings,
  observed state, author, capture time and renderer version needed to interpret the
  observation and revisit its view.

The screenshot is the visual component of a Snapshot. The complete artifact keeps
that image together with its explanation and context. Like **Landscape**, **Snapshot**
names a specific Celldega concept. Its goal is to **preserve an interactive observation
as reproducible visual evidence**.

Think of a Snapshot as a postcard: a picture of a place in your data, with an
explanation of why it matters and a way to return. The in-memory capture and its PNG
export are both Snapshots. Python saves a PNG and a human-readable Markdown companion:

- `<name>.png`: the image, with your description, who made it and when, the Celldega version, each
  widget's saved view (`snapshot`, with its replay settings in `snapshot.state`), its
  observed state (`observed_state`), what was in view (cell counts per cluster, top
  genes), and the data it came from (dataset name, base URL or AnnData Zarr URL,
  AnnData shape, the Matrix's source) embedded in its metadata;
- `<name>.md`: the description, the image, provenance and code to reopen the view.

The PNG alone carries the saved view; the Markdown companion is for readers and is
not needed for replay.

## Why Snapshots: annotating what you find

Celldega already lets you annotate a dataset's molecular side: label clusters with
cell types, group genes, and draw neighborhoods around regions of tissue. Much of
what you notice while exploring is a particular view, though: a ring of cells around
a structure, two genes that meet at a boundary, an odd patch at one zoom level. A
drawn region doesn't capture that well, and an ordinary screenshot loses it: the
image keeps no record of the dataset, the settings, or how to get back to it.

Snapshots are annotations of that kind. Each one keeps the view's spatial evidence,
your explanation, and the settings to reopen it, inside the PNG itself, so the context
travels with the image. You can take them yourself with **SNAP**, and
[Clerk](clerk/index.md) takes them while it explores. Put together, they make
something you can share instead of a narrated screen recording:

- a notebook of free text and Snapshot cards, each card linked to a live
  visualization so clicking it opens that view;
- a Landscape with [pins](landscape/index.md#pins-points-of-interest) marking points of interest, each
  pin opening the Snapshot behind it.

The spatial evidence then sits beside the molecular annotations, such as cell type
labels and marker genes, in a form a collaborator can open and check.

The idea isn't limited to tissue. Pins also go on a UMAP, so a single-cell dataset
(an AnnData Zarr in a Landscape) can be an annotated embedding. Snapshots of a
Clustergram or a Yearbook have no map to pin to, but make the same cards: a heatmap
view, or a page of cells, with your notes and a link back.

## Save and reopen a Snapshot

Save one from a widget's control panel with **SNAP**: it captures the view, then asks
for a name and a memo of what you're looking at and why it's interesting. Or
from Python, on a Landscape, Clustergram, Yearbook, CellCloud or NeighborhoodCloud. In a web
page without a notebook kernel, SNAP downloads a PNG with the replay state and
description embedded:

```python
landscape.snapshot(
    name="Glomerulus",
    description="Podocyte-like cells ring each glomerulus; the ring breaks where ...",
    path="figures/",            # a folder, or a file like "figures/fig2a.png"
)
# A linked row (or several widgets) becomes one image, side by side:
dega.viz.snapshot(linked, description="...", path="figures/fig2.png")
```

The image arrives from the browser after the cell finishes, so the call's output shows
"Capturing…" and then a preview with the saved path. Without a path, Snapshots go to
`celldega_files/snapshots/` (or `widget.snapshot_dir`). This export directory can be
kept out of version control or shared as a collection of evidence. Areas the
visualization leaves empty are white, so the image looks the same in light and dark
viewers; pass `background="black"` (any CSS color) or `background=None` for
transparency.

The PNG records links, not data: a widget's `base_url` or `zarr_url`, and a Matrix's
Zarr source when it was opened with `Matrix.read_zarr`, plus constructor options. An
object passed in memory, such as `adata=adata` or a Matrix built in the notebook, has
no path to record (`read_h5ad` keeps none). The PNG stores its shape and marks it as
needed again when reopening. The whole record is typically a few KB.

Record what Python can't see, such as the AnnData file a widget was made from, once per
widget; it's added to every Snapshot of it, including SNAP ones. This is a note for
readers: reopening still needs the object passed back.

```python
landscape.snapshot_metadata = {"adata": "data/kidney.h5ad", "notebook": "review.ipynb"}
```

Reopen the image as an interactive visualization:

```python
view = dega.viz.from_png("figures/fig2a.png")
display(view)
# In a later cell: None while pending, else applied/apply_error.
view.get_apply_result(view.apply_request_id)
```

The original data must still be available. Supply `matrix=mat` or `adata=adata`
when the original view used an in-memory object; constructor options can point to
a relocated source. For a composite Snapshot, `panel=1` opens the second widget.
Use `widget.restore_png(path)` to restore into a widget that already has its data.
See [Portable Snapshots](../javascript/saved-views.md#reopen-a-png-as-an-interactive-visualization)
for browser usage, validation and restoration limits.

Inspect the embedded record with `dega.viz.load_snapshot(path)` and discover a
folder's PNG records with `dega.viz.load_snapshots(folder)`. A folder of Snapshots
works as a scrapbook of what you found along the way, reusable by people and
application agents: [Clerk](clerk/index.md) can read it as a briefing or add
its own.

### What a Snapshot restores

The saved view records what data it shows (cell, gene and cluster names, or a
Clustergram's row and column names). Image and state are captured together.
`widget.restore_snapshot(...)` checks the schema, data identity and canvas size
before changing the view; see [Portable Snapshots](../javascript/saved-views.md)
for reopening exports and declaring an exact data revision.

Records are marked `restoration: "partial"`. They preserve the image and provenance,
and `from_png` can load a recorded source into a fresh widget, but not every control
is restored. See
[replay coverage and limitations](../javascript/viz-api.md#replaying-supported-settings).

## Postcards in a notebook

Saving with **SNAP** or `widget.snapshot(name="...")` also adds the capture to the
viewer's `snap` dictionary. Names are preserved exactly; repeated names receive
` (2)`, ` (3)`, etc. Use `list(landscape.snap)` to see them. The collection is local
to that Python instance; the PNG and Markdown files persist on disk.

After the capture finishes, display a postcard in a later notebook cell:

```python
from celldega.viz import Snapshot

Snapshot(landscape=landscape, snapshot="Glomerulus")
```

The card shows a static PNG, its name and memo. **Snapshot metadata** expands the
provenance and replay settings. The blue **Show this view** link restores the linked
viewer and reports any failure. Several cards can point to the same viewer; place
them between Markdown cells to explain an analysis step by step.

```python
# A file is also usable after restarting the kernel; link the newly displayed viewer.
Snapshot("figures/glomerulus.png", landscape=landscape)
Snapshot(clustergram=cgm, snapshot="Markers")
Snapshot(yearbook=yb, snapshot="Interesting cells")

# An unlinked postcard, including an ordinary PNG with your own caption:
Snapshot("figures/overview.png", name="Overview", description="Start here.")
# Or the in-memory image and state from request_snapshot():
Snapshot(landscape.latest_snapshot, landscape=landscape)
```

Cards embed their PNG and text in notebook widget state and do not load the dataset
or visualization renderer. Save notebook widget state to keep them when sharing a
notebook. Navigation needs a live kernel and the linked viewer displayed. Ordinary
PNGs have no replay metadata, so they show no navigation link. For a composite PNG,
`panel=1` chooses the second viewer's state; the card still displays the composite.

Navigation accepts a different viewer size by default (`allow_resize=False` requires
the original size), but always checks data identity. Yearbook Snapshots preserve the
actual ordered cells, page, zoom, checked cells, colors and supported layer controls;
the grid layout must match. The original data must remain available.

## Pins on a Landscape

Snapshots can also annotate the tissue itself: give a Landscape a collection of
Snapshots and each one becomes a pin at the center of its view, which opens the
Snapshot when clicked. See
[Pins: points of interest](landscape/index.md#pins-points-of-interest) in the
Landscape guide.

## Earlier names

The former `screenshot()`, `load_screenshot()`, `load_screenshots()`,
`screenshot_dir` and `screenshot_metadata` spellings remain compatibility aliases.
