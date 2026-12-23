"""Interactive, linkable widgets for Jupyter, and helpers to link and save them.

Widgets:

- ``Landscape``: the tissue (image, cells, transcripts, neighborhoods) from
  DegaFiles or an AnnData Zarr store, or a UMAP of the same cells.
- ``Clustergram``: an interactive clustered heatmap of a ``celldega.clust.Matrix``.
- ``Yearbook``: a paged grid of cell portraits, often fed by ``celldega.select``,
  or of whole datasets (``entity="dataset"``): one dataset in several colors, or
  several datasets, under one camera.
- ``Composition``: category counts or proportions compared across groups.
- ``CellCloud`` / ``NeighborhoodCloud``: 3D orbit views of cells and of
  neighborhood alpha shapes, for example aligned serial sections.
- ``Enrich``: Enrichr gene-set enrichment of a gene list, such as a Clustergram's rows.
- ``Clerk``: an AI tool that reads the linked widgets and answers questions with Claude.
- ``Landmark``: marks corresponding points across serial sections.

Linking: ``spatial_clustergram`` (a spatial widget beside a Clustergram, with
optional ``enrich`` and ``clerk``), ``landscape_yearbook``,
``landscape_yearbook_clustergram``, ``clustergram_enrich``, ``link_clerk`` and
``landscape_clerk``. Linked widgets share selections: clicking a gene or cluster
in a Clustergram colors the Landscape, and cells drawn on a Landscape come back
to Python.

Composing: ``Row`` and ``Column`` put widgets side by side or one under another,
and ``Stack`` puts several of one kind in one place, one shown at a time (e.g. a
Landscape and a Yearbook). Celldega draws them itself; the linking helpers return
them and take a Stack in place of a spatial widget.

Private data: ``aws_creds`` returns the kernel's temporary AWS credentials for a
widget's ``creds``, to draw DegaFiles kept in a private S3 bucket.

Saving views: ``snapshot`` saves a PNG with a memo and the state to recreate it;
``from_png`` rebuilds the view from that PNG; ``load_snapshots`` reads a folder of
them. Widgets report their current view as ``latest_state``; ``Landscape``,
``Clustergram``, ``Composition`` and the 3D views also take ``apply_state`` to
set it from code.

Tours: a ``Landscape`` plays a tour, stops (saved views, each with a caption and
optional details) that a play button over the view plays in order
(``Landscape(tour="name")``), and makes one in a bar along its view
(``tour_edit=True``). A tour is a JSON file (``celldega.viz.tours``: ``read_tour``,
``write_tour``), kept in ``celldega_files/tours`` by default.
"""

import contextlib
import json
from typing import Any
import weakref

from ipywidgets import Layout, jsdlink, jslink

from ._transforms import aws_creds
from .caption import caption
from .cloud import CellCloud, NeighborhoodCloud
from .compose import Column, Row, Stack, fills_row, stack
from .landmark_widget import Landmark
from .local_server import get_local_server, get_proxy_server
from .reopen import from_png
from .screenshots import (
    Screenshot,
    load_screenshot,
    load_screenshots,
    load_snapshot,
    load_snapshots,
    screenshot,
    snapshot,
)
from .snapshot_widget import Snapshot, Snapshots
from .snapshots import fingerprint_dataset
from .widget import _MANUAL_FILL_VALUE, Clerk, Clustergram, Composition, Enrich, Landscape, Yearbook


def _clustergram_col_attr(cgm: "Clustergram", default: str = "leiden") -> str:
    """The cell attribute a Clustergram's columns represent (e.g. ``leiden``, ``cell_type``).

    Read from the Clustergram's ``col_entity`` (``{"entity": ..., "attr": ...}``) so
    linked Landscape/Yearbook queries color cells by whatever attribute the columns
    actually encode, rather than assuming ``leiden``.
    """
    raw = getattr(cgm, "col_entity", None)
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, TypeError):
            raw = None
    if isinstance(raw, dict):
        return raw.get("attr") or default
    return default


def _pixel_height(value: str | int, fallback: int = 700) -> int:
    """Return a widget-compatible pixel height from a CSS pixel value."""
    try:
        pixels = int(str(value).strip().removesuffix("px"))
    except ValueError:
        return fallback
    return pixels if pixels > 0 else fallback


# Narrowest panel that fits the Clustergram control panel: the order/dendrogram
# grid (~170px), then the ROW/COL category bars and the search column, which
# narrow from ~210px and ~150px to ~120px and ~100px. Narrower scrolls the
# controls (the canvas itself sets the panel width above this).
_CLUSTERGRAM_MIN_PANEL_WIDTH = 400


# The front end draws the deck canvas at ``width + 100`` (room for labels; see
# js/deck-gl/matrix/deck_mat.js), plus a 1px border on each side.
_CLUSTERGRAM_CANVAS_PADDING = 102


def _columns_are_clusters(mat: Clustergram) -> bool:
    """Whether a Clustergram's columns are clusters of cells (not genes, single cells
    or neighborhoods), so the Landscape's highlighted clusters name its columns."""
    entity = getattr(mat, "col_entity", None) or {"entity": "cell", "attr": "leiden"}
    if isinstance(entity, str):
        try:
            entity = json.loads(entity)
        except ValueError:
            entity = {"entity": entity}
    if not isinstance(entity, dict):
        return False
    return entity.get("entity", "cell") == "cell" and entity.get("attr") != "name"


def _clustergram_panel_width(mat: Clustergram) -> str:
    """Panel width for a Clustergram: its full canvas, but never narrower than its controls."""
    canvas = int(mat.width or 0) + _CLUSTERGRAM_CANVAS_PADDING
    return f"{max(canvas, _CLUSTERGRAM_MIN_PANEL_WIDTH)}px"


def spatial_clustergram(
    spatial: "Landscape | CellCloud | NeighborhoodCloud | Yearbook | Stack",
    mat: Clustergram,
    width: str = "600px",
    height: str = "700px",
    *,
    enrich: bool | Enrich = False,
    row_enrich: bool = True,
    col_enrich: bool = False,
    enrich_kwargs: dict | None = None,
    cluster_attr: str | None = None,
    clerk: "bool | Clerk" = False,
    clerk_layout: str = "sidecar",
    clerk_kwargs: dict | None = None,
) -> "Row | Column":
    """
    Display a spatial widget and a `Clustergram` widget side by side, linked
    so that clicking a Clustergram row/column updates the spatial widget.

    Works with any of celldega's spatial widgets: `Landscape`, `CellCloud`,
    `NeighborhoodCloud`, or `Yearbook`, and with a `Stack` of them (e.g. a
    Landscape and a Yearbook in one place), linking the Clustergram to each.
    `Landscape`/`CellCloud`/
    `NeighborhoodCloud`, and a `Yearbook` of datasets (``entity="dataset"``),
    share an ``update_trigger`` trait and are linked via a front-end ``jslink``
    (no round-trip through Python). A `Yearbook` of cells is instead linked by
    observing the Clustergram's ``click_info`` in Python and translating it into
    a ``front_end_query`` (same mechanism as `landscape_yearbook_clustergram`):
    a column (cluster) shows a random sample of its cells, a row (gene) the
    cells expressing it most, and a tile the cluster's cells ranked by the gene.

    Args:
        spatial (Landscape | CellCloud | NeighborhoodCloud | Yearbook | Stack): The
            spatial widget to link, or a `Stack` of spatial widgets to link each of.
        mat (Clustergram): A `Clustergram` widget.
        width (str): The width of the spatial widget (of each widget in a
            `Stack`). The Clustergram panel is
            sized to the Clustergram's canvas (its ``width`` plus ~100px for
            labels), widened if needed so its control panel fits.
        height (str): The total height of the spatial widget, including its
            control bar, and the default height of the `Enrich` widget. The
            Clustergram's ``height`` sets only its canvas; its controls and
            dendrogram add about 200px, so ``Clustergram(height=<height - 200>)``
            lines the two up (e.g. the 700px default with ``height=500``). The
            row stretches every widget to the tallest one.
        enrich (bool | Enrich): If True, create an `Enrich` widget (250 px wide;
            beside a sidecar Clerk, as wide as it and sharing a stack with it:
            CLERK | ENRICH); if an `Enrich` instance is provided, use it directly.
            If False, no enrichment widget is shown. Ignored for a lone `Yearbook`
            of cells.
        row_enrich (bool): If True (default), run enrichment analysis when
            row dendrogram clusters are selected.
        col_enrich (bool): If True, run enrichment analysis when column
            dendrogram clusters are selected.
        enrich_kwargs (dict | None): Optional kwargs passed to `Enrich` when
            `enrich=True`.
        cluster_attr (str | None): The cell attribute (``adata.obs`` column)
            a clicked cluster refers to. Only used when `spatial` is a
            `Yearbook`; defaults to the Clustergram's own ``col_entity``
            attribute (see `_clustergram_col_attr`).
        clerk (bool | Clerk): If True, create a `Clerk`; if a `Clerk` is given,
            use it. Either way it is linked (:func:`link_clerk`) to the spatial
            widget, the Clustergram and any `Enrich` here (a `Yearbook` of datasets
            is not linked: Clerk reads the Clustergram and Enrich; a Yearbook of
            cells in a `Stack` is, so Clerk can show cells in it). If False, no
            Clerk.
        clerk_layout (str): ``"sidecar"`` (default) adds Clerk to the end of the
            row as a narrow column the row's height: it takes the room the row
            leaves (240-480 px), and the views keep their widths. With an `Enrich`,
            the two share that place in a stack (CLERK | ENRICH); an `Enrich` of
            your own wider than that place (e.g. the 650 px default) stays in the
            row beside Clerk. A row wider than the notebook scrolls sideways.
            ``"wide"`` puts Clerk full width under the row.
        clerk_kwargs (dict | None): Optional kwargs passed to `Clerk` when
            `clerk=True`, e.g. ``{"context_info": "..."}``.

    Returns:
        Row: The widgets side by side; with ``clerk_layout="wide"``, a Column with
        that row above the Clerk.

    Example::

        landscape = dega.viz.Landscape(base_url=degafiles_url, adata=adata)
        mat = dega.clust.Matrix(adata, groupby="leiden")
        mat.cluster()
        cgm = dega.viz.Clustergram(matrix=mat)
        dega.viz.spatial_clustergram(landscape, cgm, enrich=True)

        # A Landscape and a Yearbook in one place (TISSUE | CELLS), both linked:
        spatial = dega.viz.Stack({"Tissue": landscape, "Cells": yearbook})
        dega.viz.spatial_clustergram(spatial, cgm, enrich=True, clerk=True)
    """
    if clerk_layout not in ("sidecar", "wide"):
        raise ValueError("clerk_layout must be 'sidecar' or 'wide'")
    if isinstance(spatial, Stack) and spatial.kind != "spatial":
        raise ValueError(
            f"spatial_clustergram takes a Stack of spatial widgets, not of {spatial.kind} widgets"
        )
    clerk_widget = _clerk_for_layout(clerk, clerk_layout, height, clerk_kwargs)

    if _is_cell_yearbook(spatial):
        attr = cluster_attr or _clustergram_col_attr(mat)
        _link_clustergram_to_spatial(mat, spatial, attr)

        mat.layout = Layout(width=width)
        spatial.layout = Layout(width="100%", height=height)

        if clerk_widget is not None:
            # A Yearbook has no raster for Clerk; it still reads the Clustergram.
            _link_clerk_once(clerk_widget, clustergram=mat)
        return _with_clerk([spatial, mat], clerk_widget, clerk_layout)

    members = list(spatial.children) if isinstance(spatial, Stack) else [spatial]
    attr = cluster_attr or _clustergram_col_attr(mat)
    for widget in members:
        _link_clustergram_to_spatial(mat, widget, attr)

    # Layouts
    mat.layout = Layout(width=_clustergram_panel_width(mat))
    for widget in members:
        widget.layout = Layout(width=width, height=height)

    enrich_widget: Enrich | None = None
    if isinstance(enrich, Enrich):
        enrich_widget = enrich
    elif enrich:
        config = dict(enrich_kwargs or {})
        config.setdefault("gene_list", [])
        sidecar = _sidecar_width(clerk_widget, clerk_layout)
        config.setdefault("width", 250 if sidecar is None else sidecar)
        config.setdefault("height", _pixel_height(height))
        enrich_widget = Enrich(**config)
        if sidecar == 0 and not enrich_widget.width:
            # Beside a Clerk filling the room the row leaves: so does Enrich.
            enrich_widget.layout = _sidecar_layout()

    if enrich_widget is not None:
        _link_clustergram_to_enrich(
            mat,
            enrich_widget,
            row_enrich=row_enrich,
            col_enrich=col_enrich,
        )
        # Browser-native and persisted with saved widget state: Enrich gene
        # clicks follow the same route in Jupyter and static documentation.
        for widget in members:
            if not _is_cell_yearbook(widget):
                jslink((enrich_widget, "focused_gene"), (widget, "focused_gene"))

    children = [spatial, mat]
    if enrich_widget is not None:
        children.append(enrich_widget)

    if clerk_widget is not None:
        # Clerk captures a Landscape's view (a Yearbook of datasets is not one) and
        # shows cells in a Yearbook of cells.
        landscape = next((w for w in members if not isinstance(w, Yearbook)), None)
        yearbook = next((w for w in members if _is_cell_yearbook(w)), None)
        _link_clerk_once(
            clerk_widget,
            landscape=landscape,
            clustergram=mat,
            enrich=enrich_widget,
            yearbook=yearbook,
        )
        if clerk_layout == "sidecar":
            _fit_row_beside_clerk([spatial, mat, enrich_widget])
    return _with_clerk(children, clerk_widget, clerk_layout, enrich=enrich_widget)


def _is_cell_yearbook(widget: Any) -> bool:
    """Whether ``widget`` is a Yearbook of cells (linked through its query)."""
    return isinstance(widget, Yearbook) and widget.entity == "cell"


def _link_clustergram_to_spatial(mat: Clustergram, widget: Any, attr: str) -> None:
    """Link a Clustergram to one spatial widget.

    A Yearbook of cells follows its clicks through its query, in Python (a column
    shows a sample of the cluster's cells); the others share ``update_trigger``
    through a front-end ``jslink``.
    """
    if _is_cell_yearbook(widget):
        _link_clustergram_to_yearbook(mat, widget, attr)
        if _columns_are_clusters(mat):
            _link_clustergram_labels(mat, widget)  # its cell types (menu under CELL)
        return
    jslink((mat, "click_info"), (widget, "update_trigger"))
    # Clusters highlighted in the Landscape (by its bars, a Clustergram click or a
    # Clerk link) show as blue column labels when the columns are those clusters.
    if widget.has_trait("selected_clusters") and _columns_are_clusters(mat):
        jsdlink((widget, "selected_clusters"), (mat, "highlighted_cols"))
    # Its column categories (cell types) name the Landscape's clusters too.
    if hasattr(widget, "set_labels") and _columns_are_clusters(mat):
        _link_clustergram_labels(mat, widget)


#: A sidecar Clerk (and an Enrich beside it) fills the room the row leaves, between
#: these widths (px); the stack of the two does the same.
CLERK_SIDECAR_MIN_WIDTH = 240
CLERK_SIDECAR_MAX_WIDTH = 480
#: Room under a sidecar row for its horizontal scrollbar, when it's wider than the notebook.
ROW_SCROLLBAR_PADDING = "0 0 14px 0"


def _clerk_for_layout(
    clerk: "bool | Clerk", layout: str, height: str, kwargs: dict | None
) -> "Clerk | None":
    """The Clerk to show (created if asked for), sized for its layout."""
    if isinstance(clerk, Clerk):
        widget = clerk
    elif clerk:
        widget = Clerk(**dict(kwargs or {}))
    else:
        return None
    if layout == "sidecar":
        widget.height = _pixel_height(height)  # the row's height
        if widget.width:
            # A width the caller set is kept as is.
            widget.layout = Layout(flex="0 0 auto")
        else:
            widget.layout = _sidecar_layout()
    else:
        widget.width = 0  # the full width of the notebook
    return widget


def _sidecar_layout() -> Layout:
    """A narrow column that fills the room a row leaves, within bounds: a sidecar
    Clerk, an Enrich beside it, or a stack of the two (:func:`stack`)."""
    return Layout(
        flex=f"1 1 {CLERK_SIDECAR_MIN_WIDTH}px",
        min_width=f"{CLERK_SIDECAR_MIN_WIDTH}px",
        max_width=f"{CLERK_SIDECAR_MAX_WIDTH}px",
    )


def _sidecar_width(clerk: "Clerk | None", layout: str) -> int | None:
    """The width (px) for an `Enrich` beside a sidecar Clerk, so the two can share a
    stack (:func:`stack`) without the row shifting when it switches: the Clerk's own
    width, or 0 (filling the room with it) when Clerk fills the room the row leaves.
    None without a sidecar Clerk."""
    if clerk is None or layout != "sidecar":
        return None
    return int(clerk.width or 0)


def _fit_row_beside_clerk(widgets: list) -> None:
    """Beside a sidecar Clerk, the views keep their full widths; only Clerk (and an
    Enrich sharing its room) flexes.

    A row wider than the notebook scrolls sideways (see :func:`_with_clerk`) rather
    than squeezing the views.
    """
    for widget in widgets:
        if widget is not None and not fills_row(widget):
            layout = widget.layout
            widget.layout = Layout(width=layout.width, height=layout.height, flex="0 0 auto")


def _link_clerk_once(clerk: "Clerk", **widgets) -> None:
    """Link only what this Clerk isn't linked to yet (it may come pre-linked)."""
    linked = getattr(clerk, "_linked_widgets", None) or {}
    fresh = {k: w for k, w in widgets.items() if w is not None and linked.get(k) is not w}
    if fresh:
        link_clerk(clerk, **fresh)


def _fits_sidecar(enrich: "Enrich", clerk: "Clerk") -> bool:
    """Whether an `Enrich` fits the place of a sidecar Clerk, to share a stack with it.

    A Clerk filling the room the row leaves takes ``CLERK_SIDECAR_MAX_WIDTH`` at
    most, and so does the stack: a wider `Enrich` (a caller's own, such as one of
    the default width) would not fit in it, and stays in the row beside Clerk.
    """
    if not fills_row(clerk) or fills_row(enrich):
        return True
    return int(enrich.width or 0) <= CLERK_SIDECAR_MAX_WIDTH


def _with_clerk(
    children: list, clerk: "Clerk | None", layout: str, *, enrich: "Enrich | None" = None
) -> "Row | Column":
    """The row of ``children``, with a Clerk at its end (a sidecar, sharing a stack
    with an ``enrich`` that fits its place: CLERK | ENRICH) or under it."""
    if clerk is None:
        return Row(children)
    if layout == "sidecar":
        side = clerk
        if (
            enrich is not None
            and any(w is enrich for w in children)
            and _fits_sidecar(enrich, clerk)
        ):
            children = [w for w in children if w is not enrich]
            side = Stack([clerk, enrich])
        # Wider than the notebook, the row scrolls sideways, with room for the
        # scrollbar under it, rather than squeezing the views.
        return Row(
            [*children, side],
            # Exactly the output's width, so this row (not the output) scrolls.
            layout=Layout(width="100%", overflow="auto hidden", padding=ROW_SCROLLBAR_PADDING),
        )
    return Column([Row(children), clerk])


def landscape_clustergram(
    landscape: Landscape,
    mat: Clustergram,
    width: str = "600px",
    height: str = "700px",
    *,
    enrich: bool | Enrich = False,
    row_enrich: bool = True,
    col_enrich: bool = False,
    enrich_kwargs: dict | None = None,
) -> Row:
    """Deprecated alias for :func:`spatial_clustergram`, kept for backward
    compatibility. Prefer `spatial_clustergram`, which also works with
    `CellCloud`, `NeighborhoodCloud`, and `Yearbook`.
    """
    return spatial_clustergram(
        landscape,
        mat,
        width,
        height,
        enrich=enrich,
        row_enrich=row_enrich,
        col_enrich=col_enrich,
        enrich_kwargs=enrich_kwargs,
    )


def _link_clustergram_to_enrich(
    cgm: Clustergram,
    enrich: Enrich,
    *,
    row_enrich: bool = True,
    col_enrich: bool = False,
) -> None:
    cgm.row_enrich_enabled = row_enrich
    cgm.col_enrich_enabled = col_enrich
    if hasattr(cgm, "_record_category_colors"):
        cgm._record_category_colors({"In term": "#2f74ff", "Out of term": "#ffffff"})

    # The whole Clustergram <-> Enrich interaction runs in the browser, so it
    # behaves identically with a live kernel and in a static notebook export.
    # The Clustergram front end decides which selections become enrichment
    # gene sets (honoring row/col_enrich_enabled) and writes them to
    # ``enrichment_genes``; Enrich CLEAR/manual lists flow back through the
    # same bidirectional link and update the bold enrichment-gene labels.
    jslink((cgm, "enrichment_genes"), (enrich, "gene_list"))
    jsdlink((cgm, "enrichment_source_label"), (enrich, "source_label"))
    jslink((enrich, "focused_gene"), (cgm, "focused_gene"))
    jsdlink((enrich, "term_genes"), (cgm, "highlighted_genes"))


def clustergram_enrich(
    cgm: Clustergram,
    *,
    row_enrich: bool = True,
    col_enrich: bool = False,
) -> Row:
    """
    Display a `Clustergram` widget and an `Enrich` widget side by side.

    Args:
        cgm (Clustergram): A `Clustergram` widget.
        row_enrich (bool): If True (default), run enrichment analysis when
            row dendrogram clusters are selected.
        col_enrich (bool): If True, run enrichment analysis when column
            dendrogram clusters are selected.

    Returns:
        Row: Both widgets, side by side.

    Example::

        cgm = dega.viz.Clustergram(matrix=mat)
        dega.viz.clustergram_enrich(cgm)  # enrich the genes of a selected row dendrogram group
    """
    cgm.layout = Layout(width="600px")

    enrich = Enrich(gene_list=[], width=250, height=700)

    _link_clustergram_to_enrich(
        cgm,
        enrich,
        row_enrich=row_enrich,
        col_enrich=col_enrich,
    )

    return Row([cgm, enrich], layout=Layout(width="1000px"))


def landscape_yearbook(
    landscape: Landscape,
    yearbook: Yearbook,
    width: str = "100%",
    height: str = "400px",
    cluster_attr: str = "leiden",
) -> Column:
    """
    Display a `Landscape` widget above a `Yearbook` widget with linked queries.

    When the user clicks on a cluster in the Landscape, the Yearbook automatically
    updates to show cells from that cluster. When a gene is selected, cells are
    ranked by gene expression.

    Args:
        landscape (Landscape): A `Landscape` widget.
        yearbook (Yearbook): A `Yearbook` widget.
        width (str): The width of the widgets.
        height (str): The height of each widget.
        cluster_attr (str): The cell attribute (``adata.obs`` column) a clicked
            cluster value refers to (default ``"leiden"``). If the click payload
            carries its own ``attr`` it takes precedence, so linked Clustergrams
            over non-leiden sets (cell types, domains) color the right cells.

    Returns:
        Column: The Landscape above the Yearbook.

    Example::

        landscape = dega.viz.Landscape(base_url="...", adata=adata)
        yearbook = dega.viz.Yearbook(base_url="...", rows=2, cols=4)
        display = dega.viz.landscape_yearbook(landscape, yearbook)
    """

    # Link Landscape update_trigger to Yearbook query
    def _on_update_trigger(change):
        info = change["new"] or {}
        click_type = (info.get("type") or "").lower()
        value = info.get("value") or {}
        attr = value.get("attr") or cluster_attr

        current_query = dict(yearbook.front_end_query or {})

        if click_type == "col_label":
            # Cluster selected
            cluster_name = value.get("name", "")
            if cluster_name:
                current_query["cluster"] = {"attr": attr, "value": str(cluster_name)}
                yearbook.front_end_query = current_query
        elif click_type == "row_label":
            # Gene selected
            gene_name = value.get("name", "")
            if gene_name:
                current_query["gene"] = gene_name
                yearbook.front_end_query = current_query
        elif click_type == "col_dendro":
            # Multiple clusters selected via dendrogram
            selected_names = value.get("selected_names", [])
            if selected_names and len(selected_names) == 1:
                current_query["cluster"] = {"attr": attr, "value": str(selected_names[0])}
                yearbook.front_end_query = current_query

    landscape.observe(_on_update_trigger, names="update_trigger")

    # Layouts
    landscape.layout = Layout(width=width, height=height)
    yearbook.layout = Layout(width=width, height=height)

    return Column([landscape, yearbook])


def _link_clustergram_labels(cgm: Clustergram, widget) -> None:
    """Offer a Clustergram's column categories (e.g. cell types named in its
    category editor, or Clerk's) to a Landscape or Yearbook as label sets, so the
    attribute menu under its CELL can show cells by them. Kept up to date as they're edited;
    linking the same pair again does nothing.
    """
    linked = getattr(widget, "_label_clustergrams", None)
    if linked is None:
        linked = widget._label_clustergrams = []
    if any(other is cgm for other in linked):
        return
    linked.append(cgm)
    owned: set[str] = set()

    def sync(_change=None):
        payload = cgm.manual_cat_dict.get("col") or {}
        names = set()
        for attribute, spec in payload.items():
            spec = spec or {}
            values = {
                cluster: label
                for cluster, label in (spec.get("values") or {}).items()
                if label not in (None, "", _MANUAL_FILL_VALUE)
            }
            if values:
                widget.set_labels(str(attribute), values, spec.get("colors"))
                names.add(str(attribute))
        for gone in owned - names:
            widget.set_labels(gone, None)
        owned.clear()
        owned.update(names)

    cgm.observe(sync, names="manual_cat")
    sync()


def _clicked_kind(value: dict, default: str) -> str | None:
    """Whether a clicked Clustergram label, dendrogram group or tile side names a
    ``"gene"`` or a ``"cluster"`` of cells (None for anything else, e.g. single cells
    or neighborhoods). A click that doesn't say (an older payload) is ``default``."""
    entity = value.get("entity")
    if entity is None:
        return default
    if entity == "gene":
        return "gene"
    if entity in ("cell", "cell_cluster") and value.get("attr") != "name":
        return "cluster"
    return None


def _link_clustergram_to_yearbook(cgm: Clustergram, yearbook: Yearbook, attr: str) -> None:
    """Show what is clicked in a Clustergram in a Yearbook, through its
    ``front_end_query``: a cluster (a column) shows a random sample of its cells, a
    gene (a row) the cells expressing it most, and a tile both (the cluster's cells,
    ranked by the gene). Each click replaces the query's cluster and gene, so the
    two never mix by accident; its other settings (e.g. ``max_cells``) stay.

    Shared by `spatial_clustergram` (Yearbook branch) and
    `landscape_yearbook_clustergram`.
    """

    def show(cluster=None, gene=None):
        query = {
            key: value
            for key, value in (yearbook.front_end_query or {}).items()
            if key not in ("cluster", "gene")
        }
        if cluster is not None:
            query["cluster"] = {"attr": attr, "value": str(cluster)}
        if gene is not None:
            query["gene"] = str(gene)
        yearbook.front_end_query = query

    def named(name) -> bool:
        return name is not None and str(name) != ""

    def _on_click_info(change):
        info = change["new"] or {}
        click_type = (info.get("type") or "").lower()
        value = info.get("value") or {}
        on_cols = click_type.startswith("col")

        if click_type in ("col_label", "row_label"):
            kind = _clicked_kind(value, "cluster" if on_cols else "gene")
            if kind and named(value.get("name")):
                show(**{kind: value["name"]})
        elif click_type == "mat_value":
            # A gene by a cluster (either way round): the cluster's cells by the gene.
            parts = {}
            for side, default in (("row", "gene"), ("col", "cluster")):
                clicked = value.get(side) or {}
                kind = _clicked_kind(clicked, default)
                if kind and named(clicked.get("name")):
                    parts.setdefault(kind, clicked["name"])
            if set(parts) == {"cluster", "gene"}:
                show(**parts)
        elif click_type.startswith(("col_dendro", "row_dendro")):
            names = [name for name in value.get("selected_names") or [] if named(name)]
            kind = _clicked_kind(value, "cluster" if on_cols else "gene")
            if kind == "cluster" and len(names) == 1:
                show(cluster=names[0])
            elif kind == "gene" and names:
                show(gene=names[0])  # a group of genes: ranked by the first

    cgm.observe(_on_click_info, names="click_info")


def landscape_yearbook_clustergram(
    landscape: Landscape,
    yearbook: Yearbook,
    cgm: Clustergram,
    width: str = "600px",
    height: str = "400px",
    cluster_attr: str | None = None,
) -> Column:
    """
    Display a `Landscape` and `Clustergram` side by side, with a `Yearbook` below.

    All three widgets are linked:
    - Clustergram clicks update both Landscape and Yearbook
    - Gene selections rank cells in Yearbook by expression
    - Cluster selections filter cells in Yearbook

    Args:
        landscape (Landscape): A `Landscape` widget.
        yearbook (Yearbook): A `Yearbook` widget.
        cgm (Clustergram): A `Clustergram` widget.
        width (str): The width of each widget in the top row.
        height (str): The height of each widget.

    Returns:
        Column: The Landscape and Clustergram side by side, the Yearbook below.

    Example::

        landscape = dega.viz.Landscape(base_url="...", adata=adata)
        yearbook = dega.viz.Yearbook(base_url="...", rows=2, cols=4)
        cgm = dega.viz.Clustergram(matrix=mat)
        display = dega.viz.landscape_yearbook_clustergram(landscape, yearbook, cgm)
    """
    # Link clustergram click_info to landscape update_trigger
    jslink((cgm, "click_info"), (landscape, "update_trigger"))

    # Attribute the Clustergram's columns encode (e.g. leiden, cell_type, domain)
    attr = cluster_attr or _clustergram_col_attr(cgm)

    # Link Clustergram to Yearbook
    _link_clustergram_to_yearbook(cgm, yearbook, attr)

    # Layouts
    landscape.layout = Layout(width=width, height=height)
    cgm.layout = Layout(width=width, height=height)
    yearbook.layout = Layout(width="100%", height=height)

    return Column([Row([landscape, cgm]), yearbook])


def _feed_landscape_raster_to_clerk(
    landscape: Landscape, clerk: Clerk, *, capture_on_select: bool = True
) -> None:
    """Wire a Landscape's raster capture into a Clerk's image evidence.

    Copies the captured PNG and its exact view state (zoom/pan) into the Clerk, and
    (optionally) requests a fresh capture whenever the Landscape selection changes so the
    attached raster reflects what the user is inspecting.
    """

    def _copy_raster(change):
        png = change["new"] or ""
        if png:
            # Preview first: the panel redraws when ``has_image`` flips.
            clerk.image_thumb_b64 = landscape.raster_thumb or ""
            clerk.image_b64 = png

    def _copy_view_state(change):
        vs = change["new"] or {}
        if vs:
            clerk.image_view_state = dict(vs)

    landscape.observe(_copy_raster, names="raster_png")
    landscape.observe(_copy_view_state, names="raster_view_state")

    if capture_on_select:

        def _capture(_change):
            with contextlib.suppress(Exception):
                landscape.request_raster()

        landscape.observe(_capture, names="update_trigger")

    # Request an initial capture so the first question can include an image.
    with contextlib.suppress(Exception):
        landscape.request_raster()


def _feed_clustergram_genes_to_clerk(cgm: Clustergram, clerk: Clerk) -> None:
    """Wire a Clustergram's selected genes into a Clerk's ``gene_list`` evidence."""

    def _on_selected_genes(change):
        clerk.gene_list = list(change["new"] or [])

    cgm.observe(_on_selected_genes, names="selected_genes")


def _feed_clustergram_clusters_to_clerk(cgm: Clustergram, clerk: Clerk) -> None:
    """Keep the clusters Clerk links in its messages in step with the Clustergram's
    columns, which the browser fills in once the Clustergram is drawn."""

    def _on_col_names(_change):
        if clerk._linked_widgets.get("clustergram") is cgm:
            clerk._refresh_cluster_links()

    cgm.observe(_on_col_names, names="col_names")


def link_clerk(
    clerk: Clerk,
    *,
    landscape: Landscape | None = None,
    clustergram: Clustergram | None = None,
    enrich: Enrich | None = None,
    yearbook: Yearbook | None = None,
    capture_on_select: bool = True,
) -> Clerk:
    """Link a standalone `Clerk` to whichever widgets you pass -- the integration point.

    Clerk stands alone and only sees the widgets you pass it. Widgets are modular and
    swappable: pass any subset. The usual case is ``Landscape`` + ``Clustergram`` +
    ``Enrich``. Each question from the chat box captures the linked views as they are
    at that moment:

    - ``landscape`` -> a screenshot of the current view (+ zoom/pan view state) in
      ``clerk.image_b64`` / ``clerk.image_view_state``.
    - ``clustergram`` -> a snapshot of what's on screen (``Clustergram.request_state``),
      plus any genes named in the question; its selected genes also flow into
      ``clerk.gene_list``.
    - ``enrich`` -> the enrichment results on screen (``Enrich.request_state``). Clerk
      then stops fetching its own Enrichr terms.

    - ``yearbook`` -> the portraits on screen (its query, page and cells, and an
      image), shown with the question. Clerk can also choose which cells it shows: a
      cluster ranked by a gene (the Yearbook's own query), or, given a single-cell
      AnnData (``Clerk(adata=...)``: an AnnData, or a link to one), any selection
      ``celldega.select`` can make.

    This only wires state; lay the widgets out however you like. Returns ``clerk`` for
    chaining.

    Args:
        clerk (Clerk): The Clerk widget to link.
        landscape (Landscape | None): Source of raster / view-state evidence.
        clustergram (Clustergram | None): Source of matrix and gene-list evidence.
        enrich (Enrich | None): Source of enrichment-result evidence.
        yearbook (Yearbook | None): Source of single-cell portrait evidence: a
            Yearbook of cells (``entity="cell"``).
        capture_on_select (bool): Re-capture the Landscape raster on each selection.

    Raises:
        ValueError: For a Yearbook of datasets, whose portraits Clerk cannot choose.

    Example::

        clerk = dega.viz.Clerk()
        dega.viz.link_clerk(clerk, landscape=landscape, clustergram=cgm)
        clerk
    """
    if yearbook is not None and yearbook.entity != "cell":
        raise ValueError(
            "Clerk shows cells in a Yearbook of cells (entity='cell'), not a Yearbook "
            f"of {yearbook.entity}s."
        )
    # Remember linked widgets so later features (set-state, evidence sharing) can find
    # them without re-plumbing.
    linked = dict(getattr(clerk, "_linked_widgets", {}) or {})
    if clustergram is not None:
        _feed_clustergram_genes_to_clerk(clustergram, clerk)
        linked["clustergram"] = clustergram
    if landscape is not None:
        _feed_landscape_raster_to_clerk(landscape, clerk, capture_on_select=capture_on_select)
        linked["landscape"] = landscape
    if enrich is not None:
        linked["enrich"] = enrich
        clerk.fetch_enrichr = False  # read the Enrich panel's results instead
    if yearbook is not None:
        linked["yearbook"] = yearbook
    clerk._linked_widgets = linked
    # Their SNAP buttons can send Snapshots to this Clerk (Clerk.attach). A caption
    # takes no questions, so it neither offers SEND TO CLERK nor takes the place of
    # the Clerk a widget sends to.
    if getattr(clerk, "mode", "conversation") != "caption":
        for widget in (landscape, clustergram, yearbook):
            if widget is not None and hasattr(widget, "clerk_linked"):
                widget._clerk_ref = weakref.ref(clerk)
                widget.clerk_linked = True
    # Evidence links (genes, clusters, cited views and screenshots) also reach the
    # Landscape and Clustergram in the browser, for a saved notebook or docs page
    # without a kernel.
    view_links = getattr(clerk, "_view_links", None)
    if view_links is None:
        view_links = clerk._view_links = {}
    for name, widget in (("landscape", landscape), ("clustergram", clustergram)):
        if widget is None or not getattr(type(widget), "_JS_VIEW_LINK", False):
            continue
        for old in view_links.pop(name, ()):
            old.unlink()
        view_links[name] = (
            jsdlink((clerk, f"{name}_request"), (widget, "view_request")),
            # The widget's answer comes back, so the panel can send the next request.
            jsdlink((widget, "view_result"), (clerk, f"{name}_result")),
        )
    if clustergram is not None:
        _feed_clustergram_clusters_to_clerk(clustergram, clerk)
        clerk._refresh_cluster_links()  # if it's already drawn
    # The Clustergram's cell types (Clerk's and yours) on Clerk's other views.
    cgm = linked.get("clustergram")
    if cgm is not None and _columns_are_clusters(cgm):
        for name in ("landscape", "yearbook"):
            if hasattr(linked.get(name), "set_labels"):
                _link_clustergram_labels(cgm, linked[name])
    if hasattr(clerk, "_restore_annotations") and (
        clustergram is not None or landscape is not None or yearbook is not None
    ):
        # A reopened case's cell types and labels, on widgets linked after it opened.
        clerk._restore_annotations()
        if landscape is not None or yearbook is not None:
            clerk._share_cell_types()  # without a Clustergram: as a label set
    if landscape is not None and getattr(clerk, "_case", None) is not None:
        clerk._pin_case()  # a reopened case's views, as pins on this Landscape
    return clerk


def landscape_clerk(
    landscape: Landscape,
    clerk: Clerk,
    width: str = "600px",
    height: str = "650px",
    *,
    capture_on_select: bool = True,
) -> Row:
    """Convenience layout: a `Landscape` beside a portrait `Clerk`, wired via
    :func:`link_clerk`.

    For anything else, call :func:`link_clerk` and arrange the widgets yourself.

    Args:
        landscape (Landscape): A `Landscape` widget.
        clerk (Clerk): A `Clerk` widget.
        width (str): Width of the Landscape widget.
        height (str): Height of both widgets.
        capture_on_select (bool): Re-capture the raster on each Landscape selection.

    Returns:
        Row: Both widgets side by side.
    """
    link_clerk(clerk, landscape=landscape, capture_on_select=capture_on_select)
    landscape.layout = Layout(width=width, height=height)
    clerk.layout = Layout(height=height)
    return Row([landscape, clerk])


__all__ = [
    "CellCloud",
    "Clerk",
    "Clustergram",
    "Column",
    "Composition",
    "Enrich",
    "Landmark",
    "Landscape",
    "NeighborhoodCloud",
    "Row",
    "Screenshot",
    "Snapshot",
    "Snapshots",
    "Stack",
    "Yearbook",
    "aws_creds",
    "caption",
    "clustergram_enrich",
    "from_png",
    "get_local_server",
    "get_proxy_server",
    "landscape_clerk",
    "landscape_clustergram",
    "landscape_yearbook",
    "landscape_yearbook_clustergram",
    "link_clerk",
    "load_screenshot",
    "load_screenshots",
    "load_snapshot",
    "load_snapshots",
    "screenshot",
    "snapshot",
    "spatial_clustergram",
    "stack",
]
