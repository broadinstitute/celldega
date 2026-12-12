"""Set-level collections: sets of cells (clusters, domains, annotations) as observations.

``SetCollection`` builds one row per set from a cell-level label column, and
keeps a sparse ``sets x cells`` ``membership`` modality recording exactly which
cells are in each set. Like an ``AnnData``, it only holds data: the functions
here compute on it, as Scanpy's tools compute on an ``AnnData``, and add their
results to it.

- ``calc_signature`` (gene or protein signatures) and ``calc_population``
  (composition) summarize each set's cells (``celldega.set.aggregate``).
- ``concat_sets`` stacks the collections of several clusterings or algorithms,
  ``calc_overlap`` measures set-to-set overlap within or between collections,
  ``match_colors`` gives matching sets the same color, for a Yearbook's
  portraits and a Clustergram, and ``calc_dispute`` measures how much the
  sources dispute each cell's reference set, such as a consensus neighborhood
  (``celldega.set.compare``).

See ``celldega.collection`` for the shared collection model.
"""

from celldega.set.aggregate import calc_population, calc_signature
from celldega.set.collection import SetCollection
from celldega.set.compare import calc_dispute, calc_overlap, concat_sets, match_colors


SetCollection.__module__ = __name__


__all__ = [
    "SetCollection",
    "calc_dispute",
    "calc_overlap",
    "calc_population",
    "calc_signature",
    "concat_sets",
    "match_colors",
]
