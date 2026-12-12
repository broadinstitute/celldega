/* global require */

// One AnnData describing a Landscape's several datasets (cell_name_prefix):
// the dataset on screen shows its own rows, found by DegaFiles cell names that
// other datasets reuse (global_variables/dataset_cells.js).

const fs = require('fs');
const path = require('path');

const source = fs
  .readFileSync(
    path.join(__dirname, '../global_variables/dataset_cells.js'),
    'utf8'
  )
  .replace(/^export const /gm, 'const ');
const {
  dataset_cell_names,
  dataset_cluster_counts,
  has_dataset_rows,
  set_dataset_cells,
} = new Function(
  `${source}
   return { dataset_cell_names, dataset_cluster_counts, has_dataset_rows, set_dataset_cells };`
)();

// Two datasets whose DegaFiles both name their cells cell1..cell3.
const make_viz_state = (extra = {}) => {
  const meta_cell = [
    { cell1: ['0'], cell2: ['0'], cell3: ['1'] },
    { cell1: ['2'], cell2: ['2'], cell3: ['0'] },
  ];
  const umap = [{ cell1: [1, 1] }, { cell1: [9, 9] }];
  return {
    cell_name_prefix: true,
    base_urls: [
      { url: 'a', label: 'w1', cell_name_prefix: 'w1' },
      { url: 'b', label: 'w2', cell_name_prefix: 'w2' },
    ],
    cells_by_dataset: { meta_cell, umap, centroids: null },
    cats: {
      meta_cell: meta_cell[0],
      meta_cell_attr: ['leiden'],
      inst_cell_attr: 'leiden',
    },
    umap: { umap: umap[0] },
    centroids3d: { centroids: {} },
    obs_store: { current_dataset_index: { get: () => 0 } },
    ...extra,
  };
};

describe('set_dataset_cells', () => {
  it("shows the dataset's own metadata and UMAP positions", () => {
    const viz_state = make_viz_state();
    set_dataset_cells(viz_state, 1);
    expect(viz_state.cats.meta_cell.cell1).toEqual(['2']);
    expect(viz_state.umap.umap.cell1).toEqual([9, 9]);
    // No centroids were sent, so they are left alone.
    expect(viz_state.centroids3d.centroids).toEqual({});

    set_dataset_cells(viz_state, 0);
    expect(viz_state.cats.meta_cell.cell1).toEqual(['0']);
  });

  it('gives a dataset without AnnData rows no metadata', () => {
    const viz_state = make_viz_state();
    set_dataset_cells(viz_state, 5);
    expect(viz_state.cats.meta_cell).toEqual({});
  });

  it('leaves ungrouped data as it is', () => {
    const viz_state = make_viz_state({ cells_by_dataset: null });
    const before = viz_state.cats.meta_cell;
    set_dataset_cells(viz_state, 1);
    expect(viz_state.cats.meta_cell).toBe(before);
  });
});

describe('dataset_cluster_counts', () => {
  it('counts the cells of the dataset on screen', () => {
    const viz_state = make_viz_state();
    expect([...dataset_cluster_counts(viz_state)]).toEqual([
      ['0', 2],
      ['1', 1],
    ]);
    set_dataset_cells(viz_state, 1);
    expect([...dataset_cluster_counts(viz_state)]).toEqual([
      ['2', 2],
      ['0', 1],
    ]);
  });

  it('keeps the counts Python sent for ungrouped data', () => {
    expect(
      dataset_cluster_counts(make_viz_state({ cells_by_dataset: null }))
    ).toBeNull();
  });
});

describe('dataset_cell_names', () => {
  const names = ['w1_cell1', 'w2_cell1', 'w1_cell3', 'other_cell2'];

  it("keeps only the dataset on screen's cells, without their prefix", () => {
    expect(dataset_cell_names(make_viz_state(), names)).toEqual([
      'cell1',
      'cell3',
    ]);
    const second = make_viz_state({
      obs_store: { current_dataset_index: { get: () => 1 } },
    });
    expect(dataset_cell_names(second, names)).toEqual(['cell1']);
  });

  it('cuts at the first "_" when no dataset prefix was found', () => {
    const viz_state = make_viz_state({ base_urls: [{ url: 'a' }] });
    expect(dataset_cell_names(viz_state, ['x_cell_1', 'cell2'])).toEqual([
      'cell_1',
      'cell2',
    ]);
  });

  it('leaves names unchanged without cell_name_prefix', () => {
    const viz_state = make_viz_state({ cell_name_prefix: false });
    expect(dataset_cell_names(viz_state, names)).toBe(names);
  });
});

describe('has_dataset_rows', () => {
  it('finds rows in any dataset', () => {
    // eslint-disable-next-line no-sparse-arrays -- dataset 0 has no rows
    expect(has_dataset_rows([, { cell1: [1, 2] }])).toBe(true);
    expect(has_dataset_rows([{}, undefined])).toBe(false);
    expect(has_dataset_rows(null)).toBe(false);
  });
});
