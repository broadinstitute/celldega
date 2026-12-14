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
  dataset_name_reader,
  has_dataset_rows,
  set_dataset_cells,
} = new Function(
  `${source}
   return {
     dataset_cell_names,
     dataset_cluster_counts,
     dataset_name_reader,
     has_dataset_rows,
     set_dataset_cells,
   };`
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

  // A linked Clustergram's selection in a Landscape of datasets "a" and "a_b".
  it('gives a name to the dataset with the longest prefix starting it', () => {
    const nested = (index) =>
      make_viz_state({
        base_urls: [
          { url: 'a', label: 'a', cell_name_prefix: 'a' },
          { url: 'b', label: 'a_b', cell_name_prefix: 'a_b' },
        ],
        obs_store: { current_dataset_index: { get: () => index } },
      });
    const selection = ['a_cell1', 'a_b_cell2', 'a_b_cell3', 'a_bcell4'];
    // "a_b_cell2" is cell2 of "a_b": dataset "a" has no cell b_cell2.
    expect(dataset_cell_names(nested(0), selection)).toEqual([
      'cell1',
      'bcell4',
    ]);
    expect(dataset_cell_names(nested(1), selection)).toEqual([
      'cell2',
      'cell3',
    ]);
  });

  it('has none for a dataset without a prefix, among datasets with one', () => {
    // Its cells are not in the AnnData, whatever the other datasets' names
    // read as once cut at their first "_".
    const viz_state = make_viz_state({
      base_urls: [{ url: 'a', cell_name_prefix: 'w1' }, { url: 'b' }],
      obs_store: { current_dataset_index: { get: () => 1 } },
    });
    expect(dataset_cell_names(viz_state, names)).toEqual([]);
  });

  it("reads every prefix a dataset's cells use", () => {
    // Some of the first dataset's obs names carry its short name, some its label.
    const viz_state = (index) =>
      make_viz_state({
        base_urls: [
          {
            url: 'a',
            cell_name_prefix: 'w1',
            cell_name_prefixes: ['w1', 'week_1'],
          },
          { url: 'b', cell_name_prefix: 'w2' },
        ],
        obs_store: { current_dataset_index: { get: () => index } },
      });
    const mixed = ['w1_cell1', 'week_1_cell2', 'w2_cell1', 'week_2_cell9'];
    expect(dataset_cell_names(viz_state(0), mixed)).toEqual(['cell1', 'cell2']);
    expect(dataset_cell_names(viz_state(1), mixed)).toEqual(['cell1']);
  });

  // A Landscape without an AnnData, linked to a Clustergram of single cells:
  // Python found no prefixes, and sends the names they may be.
  describe('with only the names a prefix may be', () => {
    const viz_state = (index, base_urls) =>
      make_viz_state({
        base_urls: base_urls ?? [
          { url: 'a', cell_name_candidates: ['S1', 'sample_1'] },
          { url: 'b', cell_name_candidates: ['S2', 'sample_2'] },
        ],
        obs_store: { current_dataset_index: { get: () => index } },
      });

    it("keeps the dataset on screen's cells, by the longest name", () => {
      const selection = ['sample_1_cell1', 'S1_cell2', 'sample_2_cell1'];
      // Cut at the first "_", "sample_1_cell1" would read as cell "1_cell1".
      expect(dataset_cell_names(viz_state(0), selection)).toEqual([
        'cell1',
        'cell2',
      ]);
      expect(dataset_cell_names(viz_state(1), selection)).toEqual(['cell1']);
    });

    it('reads a single dataset named with a "_"', () => {
      const single = viz_state(0, [
        { url: 'a', cell_name_candidates: ['DS-1', 'Dataset 1', 'sec_1'] },
      ]);
      expect(
        dataset_cell_names(single, ['sec_1_cell1', 'sec_1_cell_2'])
      ).toEqual(['cell1', 'cell_2']);
    });

    it('cuts at the first "_" when no name starts with one of them', () => {
      // The names were never checked against these: as before.
      expect(dataset_cell_names(viz_state(0), ['x_cell_1', 'cell2'])).toEqual([
        'cell_1',
        'cell2',
      ]);
    });

    it('goes by the prefixes Python found where it found any', () => {
      const found = viz_state(0, [
        {
          url: 'a',
          cell_name_prefix: 'w1',
          cell_name_candidates: ['S1', 'sample_1'],
        },
        { url: 'b', cell_name_candidates: ['S2'] },
      ]);
      expect(dataset_cell_names(found, ['w1_cell1', 'S1_cell2'])).toEqual([
        'cell1',
      ]);
    });
  });

  it('leaves names unchanged without cell_name_prefix', () => {
    const viz_state = make_viz_state({ cell_name_prefix: false });
    expect(dataset_cell_names(viz_state, names)).toBe(names);
  });
});

describe('dataset_name_reader', () => {
  it('reads the dataset and the cell of an obs name', () => {
    const read = dataset_name_reader([
      { cell_name_prefix: 'a' },
      { cell_name_prefix: 'a_b' },
      {},
    ]);
    expect(read.known).toBe(true);
    expect(read('a_cell1')).toEqual({ index: 0, cell: 'cell1' });
    expect(read('a_b_cell2')).toEqual({ index: 1, cell: 'cell2' });
    // "a_b_" has no cell after the longer prefix, so it is cell "b_" of "a".
    expect(read('a_b_')).toEqual({ index: 0, cell: 'b_' });
    expect(read('a_')).toBeNull();
    expect(read('other_cell1')).toBeNull();
    expect(read(7)).toBeNull();
  });

  it('gives neither dataset a prefix they share', () => {
    const read = dataset_name_reader([
      { cell_name_prefix: 'a' },
      { cell_name_prefix: 'a' },
      { cell_name_prefix: 'b' },
    ]);
    expect(read('a_cell1')).toBeNull();
    expect(read('b_cell1')).toEqual({ index: 2, cell: 'cell1' });
  });

  it('knows no dataset without prefixes', () => {
    expect(dataset_name_reader([{ url: 'a' }]).known).toBe(false);
    expect(dataset_name_reader([{ url: 'a' }]).candidates).toBe(false);
    expect(dataset_name_reader(undefined).known).toBe(false);
    expect(dataset_name_reader(undefined)('a_cell1')).toBeNull();
  });

  it('says whether it goes by prefixes found or by names they may be', () => {
    const found = dataset_name_reader([
      { cell_name_prefixes: ['a', 'alpha'], cell_name_prefix: 'a' },
    ]);
    expect([found.known, found.candidates]).toEqual([true, false]);
    expect(found('alpha_cell1')).toEqual({ index: 0, cell: 'cell1' });

    const may_be = dataset_name_reader([
      { cell_name_candidates: ['a', 'both'] },
      { cell_name_candidates: ['b', 'both'] },
    ]);
    expect([may_be.known, may_be.candidates]).toEqual([false, true]);
    expect(may_be('b_cell1')).toEqual({ index: 1, cell: 'cell1' });
    // A name two datasets may both carry tells neither.
    expect(may_be('both_cell1')).toBeNull();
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
