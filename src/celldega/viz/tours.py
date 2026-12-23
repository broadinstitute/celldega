"""Tours: stops over a live Landscape, saved as JSON.

A tour is an ordered set of stops. Each stop is a saved view of the Landscape (its
whole replay settings, as ``Landscape.get_replay_state`` gives them in the browser),
a short caption and optional longer details in Markdown. A :class:`Landscape` plays
one from a play button over its view (``Landscape(tour="name")``) or makes one in
the bar along the bottom of its view (``tour_edit=True``)::

    {
      "celldega_tour": 1,
      "name": "glomeruli",
      "author": "you",
      "created": "2026-12-23T12:00:00-05:00",
      "updated": "2026-12-23T12:30:00-05:00",
      "celldega_version": "0.31.0",
      "source": {...},      # where the data came from, as a Snapshot records it
      "identity": {...},    # what the data is: the browser compares it before playing
      "stops": [
        {"caption": "...", "details": "Markdown", "state": {...},
         "thumbnail": "data:image/png;base64,..."}
      ]
    }

Every stop holds a whole view, never a change from the stop before it, so stops can
be reordered, deleted and played from any one of them. A Snapshot maps onto a stop:
its name is a caption, its memo the details, its saved state the stop's.

These helpers read, check and write that file; they need no widget.
"""

from __future__ import annotations

from datetime import datetime
import json
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit


#: The version of the tour record this Celldega writes and reads.
TOUR_VERSION = 1
#: Where a tour named without a path is kept, beside ``celldega_files/snapshots``.
DEFAULT_DIR = "celldega_files/tours"

# The order a tour's file holds its keys in, its stops last, so that tours compare
# well in git. Keys not listed here follow, in the order they were given.
_TOUR_KEYS = (
    "celldega_tour",
    "name",
    "author",
    "created",
    "updated",
    "celldega_version",
    "source",
    "identity",
    "identity_dataset",
)
_STOP_KEYS = ("caption", "details", "state", "thumbnail")
_LOOPBACK = {"localhost", "127.0.0.1", "::1"}


def tour_path(tour: str | Path, tour_dir: str | Path | None = None) -> Path:
    """The file of a tour: a name in the tour folder, or a path ending in ``.json``.

    Args:
        tour: A tour's name (``"glomeruli"``), or the path of its ``.json`` file.
        tour_dir: The folder for a tour given by name (default
            ``celldega_files/tours``).

    Returns:
        pathlib.Path: ``<tour_dir>/<name>.json``, or the path given.
    """
    if isinstance(tour, Path) or str(tour).lower().endswith(".json"):
        return Path(tour)
    name = str(tour).strip()
    if not name or any(sep in name for sep in ("/", "\\")) or name in (".", ".."):
        raise ValueError(f"tour takes a tour's name or the path of its .json file, not {tour!r}.")
    return Path(tour_dir if tour_dir is not None else DEFAULT_DIR) / f"{name}.json"


def empty_tour(name: str = "tour") -> dict:
    """A tour with no stops yet: what ``tour_edit=True`` starts from."""
    return {"celldega_tour": TOUR_VERSION, "name": str(name or "tour"), "stops": []}


def validate_tour(tour: dict) -> None:
    """Check that ``tour`` is a tour record this Celldega reads.

    Raises:
        ValueError: If it is not, saying what is wrong with it.
    """
    if not isinstance(tour, dict) or "celldega_tour" not in tour:
        raise ValueError("Not a Celldega tour (it has no celldega_tour version)")
    if tour["celldega_tour"] != TOUR_VERSION:
        raise ValueError(
            f"Unsupported tour version {tour['celldega_tour']!r}; this Celldega reads "
            f"version {TOUR_VERSION}."
        )
    stops = tour.get("stops")
    if not isinstance(stops, list):
        raise ValueError("A tour's stops must be a list")
    for number, stop in enumerate(stops, start=1):
        if not isinstance(stop, dict) or not isinstance(stop.get("state"), dict):
            raise ValueError(f"Stop {number} has no saved view (its state)")
        for key in ("caption", "details"):
            if not isinstance(stop.get(key, ""), str):
                raise ValueError(f"Stop {number}'s {key} must be text")


def read_tour(path: str | Path) -> dict:
    """Read and check a tour's JSON file.

    Returns:
        dict: The tour record.

    Raises:
        FileNotFoundError: If there is no such file.
        ValueError: If the file is not a tour this Celldega reads.
    """
    path = Path(path)
    try:
        tour = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise ValueError(f"{path} is not a tour: it is not JSON ({exc})") from exc
    try:
        validate_tour(tour)
    except ValueError as exc:
        raise ValueError(f"{path}: {exc}") from exc
    return tour


def _ordered(record: dict, keys: tuple[str, ...]) -> dict:
    out = {key: record[key] for key in keys if record.get(key) is not None}
    out.update({key: value for key, value in record.items() if key not in keys})
    return out


def _version() -> str:
    try:
        from celldega import __version__
    except Exception:  # pragma: no cover - a partial install
        return "unknown"
    return __version__


def write_tour(tour: dict, path: str | Path, *, author: str = "you") -> Path:
    """Write a tour's JSON file, with its keys in one order and indented.

    The file says when the tour was first written (``created``, kept from the tour
    or from the file it replaces) and last written (``updated``), who by and with
    which Celldega. The same tour written twice differs only in ``updated``.

    Args:
        tour: The tour record (checked with :func:`validate_tour`).
        path: The ``.json`` file to write; its folder is made if need be.
        author: Who made the tour, unless the tour says.

    Returns:
        pathlib.Path: The file written.
    """
    validate_tour(tour)
    path = Path(path)
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    created = tour.get("created")
    if not created and path.exists():
        try:
            created = json.loads(path.read_text(encoding="utf-8")).get("created")
        except (OSError, ValueError, AttributeError):
            created = None
    record = {
        **tour,
        "author": tour.get("author") or author,
        "created": created or now,
        "updated": now,
        "celldega_version": _version(),
    }
    stops = [_ordered(stop, _STOP_KEYS) for stop in record.pop("stops")]
    ordered = {**_ordered(record, _TOUR_KEYS), "stops": stops}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(ordered, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path


def data_url(url) -> str:
    """A data URL as two Landscapes of the same data name it.

    Local data is served from this computer on a port that changes from one session
    to the next, so a local address is compared without its port.
    """
    text = str(url or "").rstrip("/")
    parts = urlsplit(text)
    if parts.hostname in _LOOPBACK:
        return urlunsplit((parts.scheme, "localhost", parts.path, parts.query, ""))
    return text


def source_values(source: dict) -> dict:
    """A tour's ``source`` as one dict: its options, then what it says beside them."""
    if not isinstance(source, dict):
        return {}
    options = source.get("options") if isinstance(source.get("options"), dict) else {}
    return {**options, **{key: value for key, value in source.items() if key != "options"}}


def listed_urls(values: dict) -> list[str]:
    """The datasets a source (or a Landscape's own options) lists, in their order."""
    return [
        data_url(entry.get("url", "") if isinstance(entry, dict) else entry)
        for entry in values.get("base_urls") or []
    ]


def dataset_urls(values: dict) -> set[str]:
    """Every data URL a source (or a Landscape's own options) names."""
    urls = [data_url(values.get(key)) for key in ("base_url", "zarr_url")]
    return {url for url in [*urls, *listed_urls(values)] if url}
