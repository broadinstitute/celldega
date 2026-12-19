"""``sc.pp.neighbors`` on a dataset large enough to use pynndescent.

Scanpy computes exact neighbors below 8,192 cells (4,096 for other metrics) and
calls pynndescent above. pynndescent 0.7 returns scipy ``csr_array``, which
Scanpy 1.11 cannot read (``'csr_array' object has no attribute 'getnnz'``), so a
smaller test passes while every real dataset fails. Celldega pins
``pynndescent<0.7`` and ``umap-learn<0.6`` (pyproject.toml) until Scanpy reads
``csr_array``; this test fails when an environment resolves a pair that does not
work together.
"""

import numpy as np
import pytest


sc = pytest.importorskip("scanpy")
ad = pytest.importorskip("anndata")

# Scanpy's own threshold for euclidean distances (scanpy/neighbors/__init__.py).
N_CELLS = 8192


def test_neighbors_of_more_cells_than_scanpy_computes_exactly() -> None:
    rng = np.random.default_rng(0)
    adata = ad.AnnData(rng.normal(size=(N_CELLS, 20)).astype("float32"))

    sc.pp.neighbors(adata, n_neighbors=15, use_rep="X")

    assert adata.obsp["connectivities"].shape == (N_CELLS, N_CELLS)
    assert adata.obsp["distances"].shape == (N_CELLS, N_CELLS)
    # Every cell has neighbors.
    assert (np.diff(adata.obsp["distances"].tocsr().indptr) > 0).all()
