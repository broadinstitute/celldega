/* global require */

// A Yearbook of cells from several datasets shows one dataset at a time
// (viz/yearbook_datasets.js): it is drawn again on the dataset picked in the
// dataset menu, each dataset on its own cells of those Python named, else on
// the query or random cells.

const fs = require('fs');
const path = require('path');

// The source of a module, as plain script: its imports come from the modules
// read before it.
const read = (file) =>
  fs
    .readFileSync(path.join(__dirname, '..', file), 'utf8')
    .replace(/^import [\s\S]*?;\n/gm, '')
    .replace(/^export const /gm, 'const ');

const { cells_of_dataset, names_tell_datasets, yearbook_of_datasets } =
  new Function(
    `${read('global_variables/dataset_cells.js')}
     ${read('viz/yearbook_datasets.js')}
     return { cells_of_dataset, names_tell_datasets, yearbook_of_datasets };`
  )();

// Two sections whose cells share names, as IST DegaFiles name them.
const PREFIXED = [
  { url: 'https://host/S1', label: 'S1', cell_name_prefix: 'S1' },
  { url: 'https://host/S2', label: 'S2', cell_name_prefix: 'S2' },
];
const PLAIN = [
  { url: 'https://host/S1', label: 'S1' },
  { url: 'https://host/S2', label: 'S2' },
];
// A dataset whose name, with "_", starts another's.
const NESTED = [
  { url: 'https://host/a', label: 'a', cell_name_prefix: 'a' },
  { url: 'https://host/a_b', label: 'a_b', cell_name_prefix: 'a_b' },
];

// A widget model: values, change listeners, and what was saved.
const make_model = (values = {}) => {
  const listeners = {};
  return {
    values: { cells: [], selected_cells: [], front_end_query: {}, ...values },
    get(name) {
      return this.values[name];
    },
    set(name, value) {
      this.values[name] = value;
      (listeners[`change:${name}`] || []).forEach((listener) => listener());
    },
    save_changes: jest.fn(),
    on(event, listener) {
      (listeners[event] ||= []).push(listener);
    },
    off(event, listener) {
      listeners[event] = (listeners[event] || []).filter((l) => l !== listener);
    },
    count: (event) => (listeners[event] || []).length,
  };
};

// Stands in for viz/yearbook.js: records each Yearbook drawn, and writes back
// the cells it found itself (a query's or random cells), as the Yearbook does.
const make_draw = (model, found = (index) => [`found_in_${index}`]) => {
  const drawn = [];
  const draw = async (index, cells, shown) => {
    const yearbook = {
      index,
      cells,
      shown,
      finalized: false,
      finalize() {
        this.finalized = true;
      },
      update_page: (page) => `${index}:${page}`,
    };
    drawn.push(yearbook);
    if (cells.length === 0 && !shown.keep_empty) {
      yearbook.cells = found(index);
      model.set('cells', yearbook.cells);
    }
    return yearbook;
  };
  return { drawn, draw };
};

const el = () => document.createElement('div');

describe('cells_of_dataset', () => {
  it("keeps a dataset's own cells of obs names, without the prefix", () => {
    const names = ['S1_cell1', 'S2_cell1', 'S2_cell7'];
    expect(names_tell_datasets(names, PREFIXED)).toBe(true);
    expect(cells_of_dataset(names, PREFIXED, 0, 0)).toEqual(['cell1']);
    expect(cells_of_dataset(names, PREFIXED, 1, 0)).toEqual(['cell1', 'cell7']);
  });

  it('gives names that tell no dataset to the dataset they arrived in', () => {
    const names = ['cell1', 'cell2'];
    expect(names_tell_datasets(names, PREFIXED)).toBe(false);
    expect(names_tell_datasets(names, PLAIN)).toBe(false);
    for (const datasets of [PREFIXED, PLAIN]) {
      expect(cells_of_dataset(names, datasets, 1, 1)).toEqual(names);
      expect(cells_of_dataset(names, datasets, 0, 1)).toEqual([]);
    }
  });

  it('has none for a dataset whose prefix is unknown', () => {
    const datasets = [PREFIXED[0], PLAIN[1]];
    expect(cells_of_dataset(['S1_cell1'], datasets, 1, 0)).toEqual([]);
  });

  it('gives a name to the dataset with the longest prefix starting it', () => {
    // "a_b_cell2" is cell2 of "a_b", not b_cell2 of "a" (as Python reads it).
    const names = ['a_cell1', 'a_b_cell2', 'a_bcell3', 'a_b_'];
    expect(cells_of_dataset(names, NESTED, 0, 0)).toEqual([
      'cell1',
      'bcell3',
      'b_',
    ]);
    expect(cells_of_dataset(names, NESTED, 1, 0)).toEqual(['cell2']);
    // The same whichever order the datasets come in.
    const reversed = [...NESTED].reverse();
    expect(cells_of_dataset(names, reversed, 1, 0)).toEqual([
      'cell1',
      'bcell3',
      'b_',
    ]);
    expect(cells_of_dataset(names, reversed, 0, 0)).toEqual(['cell2']);
  });

  it('gives no dataset a name whose prefix two datasets share', () => {
    const shared = [
      { url: 'https://host/1', cell_name_prefix: 'S' },
      { url: 'https://host/2', cell_name_prefix: 'S' },
    ];
    expect(names_tell_datasets(['S_cell1'], shared)).toBe(false);
    // Read as names of the dataset they arrived in, as any other name.
    expect(cells_of_dataset(['S_cell1'], shared, 0, 1)).toEqual([]);
    expect(cells_of_dataset(['S_cell1'], shared, 1, 1)).toEqual(['S_cell1']);
  });

  it('needs a cell name after the prefix', () => {
    expect(names_tell_datasets(['S1_', 'S1'], PREFIXED)).toBe(false);
  });
});

describe('yearbook_of_datasets', () => {
  it('opens on the first dataset, on its query or random cells', async () => {
    const model = make_model();
    const { drawn, draw } = make_draw(model);
    const api = await yearbook_of_datasets({
      model,
      el: el(),
      datasets: PLAIN,
      draw,
    });
    expect(drawn).toHaveLength(1);
    expect(drawn[0].index).toBe(0);
    expect(drawn[0].shown.keep_empty).toBe(false);
    expect(drawn[0].shown.datasets).toBe(PLAIN);
    expect(api.dataset_index()).toBe(0);
  });

  it('draws the dataset picked, finalizing the one shown', async () => {
    const model = make_model();
    const { drawn, draw } = make_draw(model);
    const api = await yearbook_of_datasets({
      model,
      el: el(),
      datasets: PLAIN,
      draw,
    });
    await drawn[0].shown.pick(1);
    expect(drawn[0].finalized).toBe(true);
    expect(drawn).toHaveLength(2);
    expect(drawn[1].index).toBe(1);
    // Its own cells, not the first dataset's: found again in this dataset.
    expect(drawn[1].cells).toEqual(['found_in_1']);
    expect(api.dataset_index()).toBe(1);
    expect(model.get('dataset_index')).toBe(1);
    expect(model.get('current_page')).toBe(0);
    // The API follows the dataset shown.
    expect(api.update_page(3)).toBe('1:3');
  });

  it('does nothing for the dataset shown, or one that is not there', async () => {
    const model = make_model();
    const { drawn, draw } = make_draw(model);
    const api = await yearbook_of_datasets({
      model,
      el: el(),
      datasets: PLAIN,
      draw,
    });
    await api.switch_dataset(0);
    await api.switch_dataset(5);
    expect(drawn).toHaveLength(1);
    expect(drawn[0].finalized).toBe(false);
  });

  it('shows each dataset its own cells of those Python named', async () => {
    const model = make_model({ cells: ['S1_cell1', 'S2_cell1', 'S2_cell7'] });
    const { drawn, draw } = make_draw(model);
    await yearbook_of_datasets({ model, el: el(), datasets: PREFIXED, draw });
    expect(drawn[0].cells).toEqual(['cell1']);
    await drawn[0].shown.pick(1);
    expect(drawn[1].cells).toEqual(['cell1', 'cell7']);
    // Python's list is kept: back on the first dataset, its cell again.
    await drawn[1].shown.pick(0);
    expect(drawn[2].cells).toEqual(['cell1']);
    expect(model.get('cells')).toEqual(['S1_cell1', 'S2_cell1', 'S2_cell7']);
  });

  it('shows none in a dataset with none of the cells Python named', async () => {
    const model = make_model({ cells: ['S1_cell1'] });
    const { drawn, draw } = make_draw(model);
    await yearbook_of_datasets({ model, el: el(), datasets: PREFIXED, draw });
    await drawn[0].shown.pick(1);
    expect(drawn[1].cells).toEqual([]);
    expect(drawn[1].shown.keep_empty).toBe(true);
  });

  it('reads cells Python names later as those of the dataset shown', async () => {
    const model = make_model();
    const { drawn, draw } = make_draw(model);
    await yearbook_of_datasets({ model, el: el(), datasets: PREFIXED, draw });
    await drawn[0].shown.pick(1);
    const names = ['S1_cell3', 'S2_cell4'];
    expect(drawn[1].shown.cells(names)).toEqual(['cell4']);
    model.set('cells', names);
    await drawn[1].shown.pick(0);
    expect(drawn[2].cells).toEqual(['cell3']);
  });

  it("finds a dataset's cells again after a query replaced the named ones", async () => {
    const model = make_model({ cells: ['S1_cell1', 'S2_cell1'] });
    const { drawn, draw } = make_draw(model);
    await yearbook_of_datasets({ model, el: el(), datasets: PREFIXED, draw });
    // A query run in the first dataset writes back its own names.
    model.set('cells', ['cell8', 'cell9']);
    await drawn[0].shown.pick(1);
    expect(drawn[1].shown.keep_empty).toBe(false);
    expect(drawn[1].cells).toEqual(['found_in_1']);
  });

  it('keeps the cells marked for review with their dataset', async () => {
    const model = make_model({ selected_cells: ['cell1'] });
    const { drawn, draw } = make_draw(model);
    await yearbook_of_datasets({ model, el: el(), datasets: PLAIN, draw });
    await drawn[0].shown.pick(1);
    expect(model.get('selected_cells')).toEqual([]);
    model.set('selected_cells', ['cell5']);
    await drawn[1].shown.pick(0);
    expect(model.get('selected_cells')).toEqual(['cell1']);
    await drawn[2].shown.pick(1);
    expect(model.get('selected_cells')).toEqual(['cell5']);
  });

  it('opens on, and follows, the dataset_index Python sets', async () => {
    const model = make_model({ dataset_index: 1 });
    const { drawn, draw } = make_draw(model);
    const api = await yearbook_of_datasets({
      model,
      el: el(),
      datasets: PLAIN,
      draw,
    });
    expect(drawn[0].index).toBe(1);
    model.set('dataset_index', 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(drawn[1].index).toBe(0);
    expect(api.dataset_index()).toBe(0);
    // Out of range: stays on the dataset shown.
    model.set('dataset_index', 7);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(drawn).toHaveLength(2);
  });

  it('holds its place and shows the loading mark while a dataset is drawn', async () => {
    const model = make_model({ height: 600 });
    const element = el();
    const seen = [];
    const loading = jest.fn(() => () => seen.push('removed'));
    const drawn = [];
    const draw = async (index, cells, shown) => {
      seen.push(`draw ${index}: minHeight ${element.style.minHeight}`);
      const yearbook = {
        shown,
        finalize: () => seen.push(`finalize ${index}`),
      };
      drawn.push(yearbook);
      return yearbook;
    };
    await yearbook_of_datasets({
      model,
      el: element,
      datasets: PLAIN,
      draw,
      show_loading: loading,
    });
    await drawn[0].shown.pick(1);
    expect(seen).toEqual([
      'draw 0: minHeight ',
      'finalize 0',
      'draw 1: minHeight 0px',
      'removed',
    ]);
    expect(loading).toHaveBeenCalledWith(element, { height: 600 });
    expect(element.style.minHeight).toBe('');
  });

  it('stops listening and finalizes the dataset shown when closed', async () => {
    const model = make_model();
    const { drawn, draw } = make_draw(model);
    const api = await yearbook_of_datasets({
      model,
      el: el(),
      datasets: PLAIN,
      draw,
    });
    expect(model.count('change:cells')).toBe(1);
    api.finalize();
    api.finalize();
    expect(drawn[0].finalized).toBe(true);
    expect(model.count('change:cells')).toBe(0);
    expect(model.count('change:dataset_index')).toBe(0);
    await api.switch_dataset(1);
    expect(drawn).toHaveLength(1);
  });

  it('draws the dataset shown before again when the one picked fails', async () => {
    const model = make_model();
    const { drawn, draw } = make_draw(model);
    const failing = async (index, ...rest) => {
      if (index === 1) throw new Error('404');
      return draw(index, ...rest);
    };
    const api = await yearbook_of_datasets({
      model,
      el: el(),
      datasets: PLAIN,
      draw: failing,
    });
    await expect(api.switch_dataset(1)).rejects.toThrow('404');
    // The first dataset's Yearbook was finalized for the switch: drawn again.
    expect(drawn).toHaveLength(2);
    expect(drawn[0].finalized).toBe(true);
    expect(drawn[1].index).toBe(0);
    expect(drawn[1].finalized).toBe(false);
    expect(api.dataset_index()).toBe(0);
    expect(model.get('dataset_index')).toBe(0);
    // And it can still be switched.
    expect(api.update_page(2)).toBe('0:2');
  });
});
