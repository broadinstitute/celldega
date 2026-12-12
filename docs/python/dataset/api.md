# Dataset Module API Reference

## Motivation

Studies compare samples, patients and cohorts, not only cells. A sample can be
described by its cell-type composition, or by the expression signature of one
of its populations, such as its B cells, and samples can group differently in
each space: two samples with the same composition can differ in what their B
cells express. Neither the sample-level observations nor these feature spaces
come off the instrument; they have to be built from cell-level data.

`DatasetCollection` makes the samples the observations, carries their metadata
(such as patient and condition), and stores each feature space calculated for
them as a modality, so the spaces can be clustered and compared side by side.
Like Celldega's other collections, it is a thin wrapper around MuData; see
[Collections](../collection/api.md) for the shared model.

As with AnnData and Scanpy, the data and the logic are separate. A
`DatasetCollection` holds the data, and the functions of `celldega.dataset`
compute on it and add their results to it, the way `sc.tl.leiden(adata)` adds a
column to an AnnData:

| Function | Adds |
| --- | --- |
| `calc_population(dset, adata, category=...)` | a samples × populations composition modality |
| `calc_signature(dset, adata, category=..., value=...)` | a samples × genes modality: the expression of one population in each sample |

## Demo notebooks

- [Compare samples in two feature spaces](../../examples/brief_notebooks/DatasetCollection_Feature_Spaces.ipynb):
  a simulated cohort's samples by cell-type composition, in a Composition view,
  and by their B cells' expression, in a Clustergram.

To compare group composition interactively, see the
[Composition guide](../../visualizations/composition.md).

## Overview

The `dataset` module contains dataset-level modality constructors and
helpers for building MuData-backed `DatasetCollection` objects from cell-level
`AnnData` metadata.

`DatasetCollection` is the dataset-level collection object: its `obs` table is
the canonical dataset/sample axis, and derived feature spaces are stored
directly as MuData modalities in `dset.mod`. The functions of
`celldega.dataset` take the collection and add each feature space to it, so the
result belongs to the collection that owns the dataset axis. Cell-level AnnData
is an input to the constructor and the functions, but it is not stored on the
dataset-level collection.

```python
import celldega as dega

dset = dega.DatasetCollection(
    adata,
    dataset_col="sample_id",
    obs_columns=["patient_id", "condition"],
)

dega.dataset.calc_population(
    dset,
    adata,
    category="cell_type",
    output="proportion",
)

population = dset.mod["population"]

# Compare the samples' composition as stacked bars.
dega.viz.Composition(dset, group_attrs=["condition"])

dega.dataset.calc_signature(
    dset,
    adata,
    category="cell_type",
    value="CD8 T",
    modality_name="cd8_t_expression",
    missing_datasets="nan",
)

cd8_t_expression = dset.mod["cd8_t_expression"]

dset.write("dataset.h5mu")
loaded = dega.DatasetCollection.read("dataset.h5mu")
```

::: celldega.dataset
