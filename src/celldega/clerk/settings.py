"""The view settings Clerk may use, per widget: one table.

A widget's ``apply_state`` accepts the keys in its ``APPLY_STATE_KEYS``. Each has an
entry here that says what Clerk is told about it and where Clerk may use it: in a
``celldega-actions`` block (a change the scientist sees now) and in a cited view (a
link in an answer; also what a caption's view may set). A key Clerk is not told about
is listed with the reason, so a key added to a widget fails a test until it is placed
here. The settings lists in Clerk's prompts (:func:`describe`), the keys a request
may hold (:data:`ACTION_KEYS`) and the keys a view may hold (:data:`VIEW_KEYS`) all
come from this table, so what Clerk is offered and what is accepted cannot drift
apart.

Examples use placeholders (cluster "A", GENE1), never real names: see
:mod:`celldega.clerk.prompts`.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass


#: Most names of one kind listed for Clerk (clusters, columns, attributes).
MAX_NAMES = 200


@dataclass(frozen=True)
class Setting:
    """One view setting.

    Attributes:
        key: The ``apply_state`` key.
        text: What Clerk is told: how to write it, what it does and its limits
            (empty when Clerk is not told about it).
        actions: Whether a ``celldega-actions`` block may hold it.
        views: Whether a cited view (or a caption's view) may hold it.
        needs: What the session must have for Clerk to be told about it: one of
            ``"matrices"`` (a Clustergram with several), ``"xy"`` (an XY view),
            ``"image_sources"`` (a second image) or ``""``.
        withheld: Why Clerk is not told about it, or may not use it somewhere.
        resolved: Not an ``apply_state`` key: Clerk turns it into ones that are.
    """

    key: str
    text: str = ""
    actions: bool = True
    views: bool = True
    needs: str = ""
    withheld: str = ""
    resolved: bool = False


SETTINGS: dict[str, tuple[Setting, ...]] = {
    "landscape": (
        Setting(
            "dataset",
            actions=False,
            views=False,
            withheld="Clerk asks the scientist to bring another dataset into view: its "
            "requests are checked against the dataset shown (cluster names, regions), "
            "which a switch within a request would change",
        ),
        Setting("clusters", '"clusters": ["A"] highlights clusters ([] clears the selection).'),
        Setting(
            "genes",
            '"genes": ["GENE1", "GENE2"] colors cells by genes, at most 20 ([] returns to '
            "cluster colors).",
        ),
        Setting(
            "zoom_to",
            '"zoom_to": {"clusters": ["A"]} frames those clusters\' cells ({"region": "R1"} '
            'frames a region from a regions lookup, {"cells": ["<cell name>"]} cells by '
            "name); in the spatial view only.",
        ),
        Setting(
            "view",
            '"view": {"target": [x, y], "zoom": z} moves the camera, in the coordinates and '
            "zoom the Landscape state gives.",
        ),
        Setting("reset_view", '"reset_view": true returns to the starting view.'),
        Setting("space", '"space" switches the view: {spaces}.'),
        Setting(
            "cell_attribute",
            '"cell_attribute": "<name>" shows cells by another cell attribute or label set '
            '("" for the clusters); "clusters" and "zoom_to" then name its categories.',
        ),
        Setting(
            "xy",
            '"xy": {"genes": ["GENE1", "GENE2"], "scale": "log1p"} sets the axes of the XY '
            'view (one or two genes; scale "linear" or "log1p"); use it with "space": "xy".',
            needs="xy",
        ),
        Setting(
            "layers",
            '"layers": {"image": false} shows or hides any of image, cells, transcripts '
            "and neighborhoods (true or false each).",
        ),
        Setting(
            "image_source",
            '"image_source": "he" shows the H&E image, "primary" the other one.',
            needs="image_sources",
        ),
        Setting(
            "channels",
            '"channels": {"<channel>": {"visible": true, "intensity": 50}} shows, hides or '
            "brightens (0 to 100) an image channel the Landscape state lists.",
        ),
        Setting(
            "sliders",
            '"sliders": {"cell": 40, "nbhd": 50, "trx": {"size": 200, "opacity": 100}} sets '
            "the CELL slider (cell size, 0 to 100), the NBHD slider (neighborhood opacity, 0 "
            "to 100) and the TRX slider's transcript size (selecting a gene sets 200; up to 600) and opacity (0 "
            "to 150; past 100 it dims cells for genes many cells express highly); give only "
            "the ones to change. The Landscape state lists their current values.",
        ),
        Setting(
            "selected_cells",
            '"selected_cells": {"region": "R1"} selects a region\'s cells (from a regions '
            'lookup), which the Landscape then highlights; ["<cell name>", ...] selects cells '
            "by name, [] clears the selection. It replaces the scientist's selection.",
            views=False,
            withheld="a selection can hold thousands of names; a view frames a region with "
            "zoom_to instead",
        ),
    ),
    "clustergram": (
        Setting(
            "matrix",
            '"matrix": "<name>" shows one of its matrices ({matrices}); the other settings '
            "then apply to it.",
            needs="matrices",
        ),
        Setting(
            "marker_level",
            '"marker_level": 25 sets the markers per cluster (the DIM slider; it snaps to the '
            'nearest level the Clustergram state lists), "all" shows every row.',
        ),
        Setting("mode", '"mode": "heatmap" or "dotplot".'),
        Setting(
            "size",
            '"size": "prop" sizes dots by their second value (often the fraction of cells '
            'expressing), "unit" draws them full size.',
        ),
        Setting("focus_gene", '"focus_gene": "GENE1" zooms to a row ("" clears it).'),
        Setting(
            "order",
            '"order": {"row": "clust", "col": "rank"} reorders an axis: "clust" (clustered), '
            '"rank" (by sum), "rankvar" (by variance), "ini" (as loaded) or "alpha" '
            "(alphabetical).",
        ),
        Setting(
            "crop",
            '"crop": {"row": ["GENE1", "GENE2"]} shows only those rows (likewise "col"); null '
            "for an axis shows all of it again.",
        ),
        Setting(
            "dendrogram",
            '"dendrogram": {"row": 35, "col": 65} cuts a dendrogram at a height (percent, 0 to '
            "100); the groups and their names change with the cut.",
            views=False,
            withheld="a view pins the cut through dendrogram_group",
        ),
        Setting(
            "selection",
            '"selection": {"rows": ["GENE1"], "cols": ["A"]} selects rows and/or columns by name.',
            views=False,
            withheld="a view selects through dendrogram_group",
        ),
        Setting(
            "dendrogram_group",
            '"dendrogram_group": {"axis": "col", "name": "<group name as the Clustergram '
            'state lists it>"} selects a dendrogram group, e.g. one you discuss.',
            resolved=True,
        ),
        Setting(
            "categories",
            '"categories": {"values": {"A": "<cell type>"}} labels columns, only when the '
            "scientist asks you to label them.",
            views=False,
            withheld="an edit, not a view",
        ),
        Setting(
            "view",
            '"view": {"target": [x, y], "zoom": [x_zoom, y_zoom]} moves the heatmap camera, '
            "in the units the Clustergram state gives for its camera (zoom 0 shows the whole "
            "matrix); to go to rows or columns by name, use focus_gene or crop.",
        ),
        Setting(
            "annotations",
            '"annotations": {"col": {"attribute": "<name>", "values": {"A": "<label>"}, '
            '"colors": {"<label>": "#1f77b4"}}} replaces an axis\'s labels ("row" likewise; '
            "null clears the axis), only when the scientist asks; labels the scientist set "
            "must stay as they are.",
            views=False,
            withheld="an edit, not a view",
        ),
    ),
}

#: Settings that exclude each other in one change, per widget.
EXCLUSIVE = {"landscape": ("zoom_to", "view", "reset_view")}


def _keys(where: str) -> dict[str, tuple[str, ...]]:
    return {
        widget: tuple(setting.key for setting in settings if getattr(setting, where))
        for widget, settings in SETTINGS.items()
    }


#: Settings a ``celldega-actions`` block may hold, per widget.
ACTION_KEYS = _keys("actions")
#: Settings a cited view (or a caption's view) may hold, per widget.
VIEW_KEYS = _keys("views")


def told(widget: str, where: str = "actions", have: Sequence[str] = ()) -> tuple[str, ...]:
    """The settings Clerk is told about for ``widget``, in ``"actions"`` or ``"views"``.

    Args:
        widget: ``"landscape"`` or ``"clustergram"``.
        where: ``"actions"`` or ``"views"``.
        have: What the session has, of ``Setting.needs``. A setting that needs
            something is left out without it; ``("*",)`` keeps them all.

    Returns:
        tuple[str, ...]: The settings' keys, in the table's order.
    """
    return tuple(
        setting.key
        for setting in SETTINGS[widget]
        if setting.text
        and getattr(setting, where)
        and (not setting.needs or "*" in have or setting.needs in have)
    )


def _listed(names: Sequence, total: int | None = None, limit: int = MAX_NAMES) -> str:
    names = [str(name) for name in names]
    total = len(names) if total is None else int(total)
    shown = ", ".join(names[:limit])
    more = total - min(len(names), limit)
    return shown + (f", +{more} more" if more > 0 else "")


def describe(widget: str, available: Mapping | None = None) -> list[str]:
    """The lines telling Clerk how to change ``widget``: its settings, their limits,
    where each may be used, and the names this session has for them.

    Args:
        widget: ``"landscape"`` or ``"clustergram"``.
        available: What the session has. For a Landscape, its browser's list
            (``spaces``, ``clusters``, ``cell_attributes``, ``image_sources``; see
            ``get_landscape_available`` in the front end). For a Clustergram,
            ``matrices`` (names, when several) and ``columns`` (every column name).

    Returns:
        list[str]: Prompt lines.
    """
    available = dict(available or {})
    spaces = [str(space) for space in available.get("spaces") or []]
    matrices = [str(name) for name in available.get("matrices") or []]
    have = [
        *(["xy"] if "xy" in spaces or not spaces else []),
        *(["image_sources"] if available.get("image_sources") else []),
        *(["matrices"] if len(matrices) > 1 else []),
    ]
    fill = {
        "spaces": " or ".join(f'"{space}"' for space in spaces or ("spatial", "umap", "xy")),
        "matrices": ", ".join(f'"{name}"' for name in matrices),
    }
    title = widget.title()
    lines = [
        f"To change the {title} the scientist sees, only when they ask or when seeing it "
        f'helps them, put any of these in "{widget}": {{...}}:'
    ]
    in_actions = told(widget, "actions", have)
    in_views = set(told(widget, "views", have))
    for setting in SETTINGS[widget]:
        if setting.key not in in_actions:
            continue
        text = setting.text
        for name, value in fill.items():
            text = text.replace("{" + name + "}", value)
        if setting.key not in in_views:
            text += " (Not in a cited view.)"
        lines.append(f"- {text}")
    exclusive = [key for key in EXCLUSIVE.get(widget, ()) if key in in_actions]
    if len(exclusive) > 1:
        lines.append(
            "Use at most one of " + ", ".join(exclusive[:-1]) + f" and {exclusive[-1]} at a time."
        )
    lines.append(f"The {title} takes no other settings.")
    if widget == "landscape":
        clusters = available.get("clusters") or {}
        if clusters.get("names"):
            attribute = str(clusters.get("attribute") or "")
            # "clusters" alone names the clusters (and returns to showing them).
            what = (
                f"The categories of {attribute} (what its cells are shown by now; to name "
                f'them in "clusters" or "zoom_to", send "cell_attribute": "{attribute}" too)'
                if attribute
                else "Its clusters"
            )
            total = clusters.get("total", len(clusters["names"]))
            lines.append(f"{what} ({total}): " + _listed(clusters["names"], total))
        options = available.get("cell_attributes") or []
        if options:
            kinds = {"cell": "a cell attribute", "labels": "a label set"}
            lines.append(
                "Cells can be shown by: "
                + "; ".join(
                    f'"{option.get("value", "")}" ('
                    + (kinds.get(option.get("kind")) or f"the clusters, {option.get('label')}")
                    + ")"
                    for option in options[:MAX_NAMES]
                )
                + "."
            )
    else:
        columns = available.get("columns") or []
        if columns:
            whose = "The columns of the matrix on screen" if len(matrices) > 1 else "Its columns"
            lines.append(f"{whose} ({len(columns)}, whether or not in view): " + _listed(columns))
    return lines


def view_settings_summary() -> str:
    """One sentence naming the settings a cited view may use, for the system prompt
    (their forms are in the guide sent with each question, see :func:`describe`)."""
    return (
        "; ".join(
            f"{widget.title()} settings: " + ", ".join(told(widget, "views", ("*",)))
            for widget in SETTINGS
        )
        + "."
    )
