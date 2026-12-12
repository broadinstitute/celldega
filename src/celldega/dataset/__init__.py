"""Dataset-level collections: samples or datasets as observations, in several feature spaces.

``DatasetCollection`` makes one row per sample (from a cell-level ``AnnData``
column such as ``sample_id``) and stores each feature space calculated for the
samples as an ``AnnData`` modality that clusters in a Clustergram. As with
``AnnData`` and Scanpy, the collection only holds data and the module's
functions compute on it, adding their results to it:

- ``calc_population(dset, adata, category=...)``: cell-type composition,
  samples x populations, for a Composition view.
- ``calc_signature(dset, adata, category=..., value=...)``: the expression of
  one population in each sample (such as each sample's B cells), samples x
  genes.

See ``celldega.collection`` for the shared collection model.
"""

from celldega.dataset.aggregate import calc_population, calc_signature
from celldega.dataset.collection import DatasetCollection


DatasetCollection.__module__ = __name__


__all__ = [
    "DatasetCollection",
    "calc_population",
    "calc_signature",
]
