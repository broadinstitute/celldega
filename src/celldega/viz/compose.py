"""Composing widgets: rows, columns and stacks, drawn by Celldega.

``Row([landscape, cgm])`` puts widgets side by side, ``Column([...])`` one under
another, and ``Stack([landscape, yearbook])`` in one place with a small switch
(LANDSCAPE | YEARBOOK) that shows one at a time. Celldega draws them itself from the
widgets' state, so they need no ipywidgets boxes, layouts or links. The linking
helpers (``spatial_clustergram`` and the others) return a Row or Column and take a
Stack wherever they take a spatial widget::

    spatial = dega.viz.Stack({"Tissue": landscape, "Cells": yearbook})
    dega.viz.spatial_clustergram(spatial, cgm, enrich=True, clerk=True)

A stack holds one kind of widget (:data:`KINDS`): spatial views (Landscape, Yearbook,
CellCloud, NeighborhoodCloud), data (Clustergram) or information panels (Clerk,
Enrich). The widgets it hides stay rendered, so switching back is instant and keeps
their view. A widget comes forward on its own when a saved view is opened in it (a
Snapshot card, a pin or a Clerk link), and Clerk brings forward the widget it
changes. Switching runs in the browser, so it works without a kernel too.

A widget's ``layout`` (width, height, flex, ...) sizes its place in a row, column or
stack, as in an ipywidgets box; changing it later resizes the place.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from contextlib import suppress
from typing import Any
import weakref

from ipywidgets import Layout, widget_serialization
import traitlets

from ._widget_lifecycle import CelldegaWidget
from .widget import _WIDGET_ESM


#: The kinds of widget, by what they show. A stack holds one kind.
KINDS = ("spatial", "data", "info")

#: The ``layout`` properties that size a widget's place, and their CSS names.
_LAYOUT_CSS = {
    "width": "width",
    "height": "height",
    "min_width": "min-width",
    "max_width": "max-width",
    "min_height": "min-height",
    "max_height": "max-height",
    "flex": "flex",
    "align_self": "align-self",
    "overflow": "overflow",
    "padding": "padding",
}

#: Every live stack, so Clerk can bring forward the widget it changes.
_STACKS: weakref.WeakSet = weakref.WeakSet()


def view_kind(widget: Any) -> str | None:
    """What a widget shows: ``"spatial"``, ``"data"`` or ``"info"``; None for others.

    A Stack is of the kind of the widgets it holds.
    """
    if isinstance(widget, Stack):
        return widget.kind
    kind = getattr(type(widget), "view_kind", None)
    return kind if kind in KINDS else None


def fills_row(widget: Any) -> bool:
    """Whether a widget fills the room a row leaves (its layout grows), like a
    sidecar Clerk; such a widget doesn't keep a fixed width."""
    flex = str(getattr(getattr(widget, "layout", None), "flex", None) or "").split()
    try:
        return bool(flex) and float(flex[0]) > 0
    except ValueError:
        return False


def _css(layout: Layout | None) -> dict[str, str]:
    """The CSS of the sizing properties set on ``layout``."""
    css = {}
    for name, prop in _LAYOUT_CSS.items():
        value = getattr(layout, name, None)
        if value not in (None, ""):
            css[prop] = str(value)
    return css


class _Arrangement(CelldegaWidget):
    """Celldega widgets drawn together by Celldega: a Row, Column or Stack."""

    _esm = _WIDGET_ESM

    children = traitlets.List(traitlets.Instance(CelldegaWidget)).tag(
        sync=True, **widget_serialization
    )
    #: The CSS of each widget's place, from its ``layout``.
    child_css = traitlets.List(traitlets.Dict()).tag(sync=True)
    #: The CSS of this widget's own place, from its ``layout``.
    own_css = traitlets.Dict({}).tag(sync=True)

    def __init__(self, children: Iterable[Any], **kwargs):
        children = list(children)
        for child in children:
            if not isinstance(child, CelldegaWidget):
                raise TypeError(
                    f"a {type(self).__name__} holds Celldega widgets, not "
                    f"{type(child).__name__}; put other widgets beside it with an "
                    "ipywidgets HBox or VBox"
                )
        super().__init__(children=children, **kwargs)
        self._watch([self, *self.children])
        self.observe(self._rewatch_children, names="children")
        self._update_css()

    @property
    def widgets(self) -> list:
        """Every widget in this layout, in order, with the layouts in it opened (e.g.
        the Clerk and Enrich of a stack in a row)."""
        found: list = []
        for child in self.children:
            found += child.widgets if isinstance(child, _Arrangement) else [child]
        return found

    def _place_css(self, child: Any) -> dict[str, str]:
        """The CSS of ``child``'s place."""
        return _css(child.layout)

    def _update_css(self, _change: Any = None) -> None:
        self.child_css = [self._place_css(child) for child in self.children]
        self.own_css = _css(self.layout)

    # Sizes follow the widgets' layouts, including a layout replaced later.
    def _watch(self, widgets: Iterable[Any]) -> None:
        for widget in widgets:
            widget.observe(self._new_layout, names="layout")
            widget.layout.observe(self._update_css, names=list(_LAYOUT_CSS))

    def _unwatch(self, widgets: Iterable[Any]) -> None:
        for widget in widgets:
            with suppress(ValueError):
                widget.unobserve(self._new_layout, names="layout")
            with suppress(ValueError):
                widget.layout.unobserve(self._update_css, names=list(_LAYOUT_CSS))

    def _new_layout(self, change: dict) -> None:
        if isinstance(change["old"], Layout):
            with suppress(ValueError):
                change["old"].unobserve(self._update_css, names=list(_LAYOUT_CSS))
        change["new"].observe(self._update_css, names=list(_LAYOUT_CSS))
        self._update_css()

    def _rewatch_children(self, change: dict) -> None:
        self._unwatch(change["old"] or [])
        self._watch(change["new"] or [])
        self._update_css()


class Row(_Arrangement):
    """Celldega widgets side by side (a Stack counts as one), drawn by Celldega.

    Each widget's ``layout`` sizes its place, as in an ipywidgets ``HBox``; the row's
    own ``layout`` sizes the row (e.g. ``Layout(width="100%", overflow="auto hidden")``
    scrolls a row wider than the notebook sideways).

    Args:
        children: The widgets, left to right.
        **kwargs: Widget options, such as ``layout``.

    Example::

        dega.viz.Row([landscape, cgm])
    """

    component = traitlets.Unicode("Row").tag(sync=True)


class Column(_Arrangement):
    """Celldega widgets one under another, drawn by Celldega.

    Each widget's ``layout`` sizes its place, as in an ipywidgets ``VBox``.

    Args:
        children: The widgets, top to bottom.
        **kwargs: Widget options, such as ``layout``.

    Example::

        dega.viz.Column([dega.viz.Row([landscape, cgm]), yearbook])
    """

    component = traitlets.Unicode("Column").tag(sync=True)


class Stack(_Arrangement):
    """Several widgets of one kind in one place, one shown at a time.

    A switch above them names each widget (LANDSCAPE | YEARBOOK) and shows the one
    clicked. The others stay rendered, so switching back is instant and keeps their
    view. A widget comes forward when a saved view is opened in it (a Snapshot card,
    a pin or a Clerk link), and when Clerk changes it.

    A stack holds one kind of widget: spatial views (Landscape, Yearbook,
    CellCloud, NeighborhoodCloud), data (Clustergram) or information panels (Clerk,
    Enrich). Give it to :func:`~celldega.viz.spatial_clustergram` in place of a
    spatial widget to link the Clustergram to each widget in it.

    In a row, a stack is as wide as the widget it shows. A stack of widgets that
    fill the room the row leaves (a sidecar Clerk and the Enrich beside it) fills
    that room, and they fill the stack.

    Args:
        views: ``{label: widget}``, in switch order; or a list of widgets, labeled
            by their type (e.g. "Landscape").
        selected: The label (or index) of the widget shown first; the first by
            default.
        **kwargs: Widget options, such as ``layout``.

    Raises:
        ValueError: For fewer than two widgets, or widgets of different kinds.
        TypeError: For a widget that isn't one of Celldega's views or panels.

    Example::

        spatial = dega.viz.Stack({"Tissue": landscape, "Cells": yearbook})
        dega.viz.spatial_clustergram(spatial, cgm, enrich=True, clerk=True)
    """

    component = traitlets.Unicode("Stack").tag(sync=True)
    labels = traitlets.List(traitlets.Unicode(), default_value=[]).tag(sync=True)
    #: The index of the widget shown; the switch and Python both set it.
    selected = traitlets.Int(0).tag(sync=True)

    def __init__(
        self,
        views: Mapping[str, Any] | Sequence[Any],
        *,
        selected: str | int | None = None,
        **kwargs,
    ):
        items = _labeled(views)
        if len(items) < 2:
            raise ValueError("a stack needs at least two widgets")
        _check_kinds(items)
        labels = list(items)
        widgets = list(items.values())
        kwargs.setdefault("layout", _stack_layout(widgets))
        super().__init__(widgets, labels=labels, selected=_index(labels, selected), **kwargs)
        # A stack made again of the same widgets (e.g. a cell run again) replaces
        # the old one, which would otherwise still tell Clerk what's hidden.
        for old in list(_STACKS):
            if any(view is widget for view in old.children for widget in widgets):
                _STACKS.discard(old)
        _STACKS.add(self)

    @property
    def kind(self) -> str | None:
        """What the stacked widgets show: ``"spatial"``, ``"data"`` or ``"info"``."""
        return view_kind(self.children[0]) if self.children else None

    @property
    def views(self) -> dict[str, Any]:
        """The widgets by label, in switch order."""
        return dict(zip(self.labels, self.children, strict=False))

    @property
    def shown(self) -> str:
        """The label of the widget shown."""
        return self.labels[self.selected]

    def show(self, view: str | Any) -> None:
        """Show a widget, by its label or the widget itself."""
        if isinstance(view, str):
            if view not in self.labels:
                raise KeyError(f"no view {view!r} in this stack; choose one of {self.labels}")
            index = self.labels.index(view)
        else:
            index = next((i for i, w in enumerate(self.children) if w is view), None)
            if index is None:
                raise KeyError("that widget is not in this stack")
        self.selected = index

    def holds(self, widget: Any) -> bool:
        """Whether ``widget`` is one of the stacked widgets."""
        return any(view is widget for view in self.children)

    def _place_css(self, child: Any) -> dict[str, str]:
        # A widget's place in a stack is the stack's: its share of a row is the
        # stack's own layout (see _stack_layout).
        css = {k: v for k, v in _css(child.layout).items() if k not in ("flex", "align-self")}
        if fills_row(child):
            for prop in ("width", "min-width", "max-width"):
                css.pop(prop, None)
            css["width"] = "100%"  # it fills the stack's width
        return css

    def close(self) -> None:  # pragma: no cover - front-end cleanup depends on JS
        """Close the stack (not its widgets)."""
        _STACKS.discard(self)
        super().close()


def _labeled(views: Mapping[str, Any] | Sequence[Any]) -> dict[str, Any]:
    """``{label: widget}`` from a mapping, or a list labeled by the widgets' types."""
    if isinstance(views, Mapping):
        return {str(label): widget for label, widget in views.items()}
    items: dict[str, Any] = {}
    for widget in views:
        label = type(widget).__name__
        while label in items:
            label += "'"
        items[label] = widget
    return items


def _check_kinds(items: Mapping[str, Any]) -> None:
    """A stack holds Celldega's views and panels, all of one kind."""
    for label, widget in items.items():
        if isinstance(widget, _Arrangement):
            raise TypeError(f"a stack holds widgets, not a {type(widget).__name__} ({label!r})")
        if view_kind(widget) is None:
            raise TypeError(
                f"a stack holds Celldega's views and panels, not {type(widget).__name__} "
                f"({label!r})"
            )
    kinds = {view_kind(widget) for widget in items.values()}
    if len(kinds) > 1:
        described = ", ".join(
            f"{type(widget).__name__} is {view_kind(widget)}" for widget in items.values()
        )
        raise ValueError(f"a stack holds one kind of widget (spatial, data or info): {described}")


def _index(labels: Sequence[str], selected: str | int | None) -> int:
    """The index of the widget shown first."""
    if selected is None:
        index = 0
    elif isinstance(selected, int):
        index = selected
    elif selected in labels:
        index = list(labels).index(selected)
    else:
        raise KeyError(f"no view {selected!r} in this stack; choose one of {list(labels)}")
    if not 0 <= index < len(labels):
        raise IndexError("selected is out of range")
    return index


def _stack_layout(widgets: Sequence[Any]) -> Layout:
    """How a stack sits in a row: as wide as the widget it shows, or, when one of its
    widgets fills the room the row leaves (a sidecar Clerk, an Enrich beside it),
    filling that room within the same bounds."""
    filling = next((w for w in widgets if fills_row(w)), None)
    if filling is None:
        # Never narrower than the widget shown: a row too wide for the notebook
        # scrolls sideways instead of cutting it off.
        return Layout(flex="0 0 auto")
    room = filling.layout
    return Layout(flex=room.flex, min_width=room.min_width, max_width=room.max_width)


def stack(
    views: Mapping[str, Any] | Sequence[Any],
    *,
    selected: str | int | None = None,
) -> Stack:
    """Put several widgets of one kind in one place with a small switch; one is shown
    at a time. The same as :class:`Stack`.

    Args:
        views: ``{label: widget}``, in switch order; or a list of widgets, labeled
            by their type (e.g. "Landscape").
        selected: The label (or index) of the widget shown first; the first by default.

    Returns:
        Stack: Display it, or give it to ``spatial_clustergram``; ``.show(label)``
        switches.

    Example::

        spatial = dega.viz.stack([landscape, yearbook])  # LANDSCAPE | YEARBOOK
    """
    return Stack(views, selected=selected)


def bring_forward(widget: Any) -> None:
    """Show ``widget`` in every stack that holds it (a no-op otherwise)."""
    for each in list(_STACKS):
        if each.holds(widget):
            each.show(widget)


def remember_shown(widgets: Iterable[Any]) -> list[tuple[Stack, int]]:
    """What each stack holding one of ``widgets`` shows now, to show it again with
    :func:`show_again` (e.g. after following Clerk's links, which switch stacks)."""
    wanted = [w for w in widgets if w is not None]
    return [(each, each.selected) for each in list(_STACKS) if any(each.holds(w) for w in wanted)]


def show_again(remembered: Iterable[tuple[Stack, int]]) -> None:
    """Show what :func:`remember_shown` recorded."""
    for each, index in remembered:
        each.selected = index


def is_hidden(widget: Any) -> bool:
    """Whether a stack is showing another widget in this one's place (or the
    widget's own layout hides it)."""
    for each in list(_STACKS):
        children = list(each.children)
        shown = children[each.selected] if 0 <= each.selected < len(children) else None
        if each.holds(widget) and shown is not widget:
            return True
    layout = getattr(widget, "layout", None)
    return getattr(layout, "display", None) == "none"
