/* global require */

// A gene's expression that fails to load is not expression of zero. Through
// the fetch path itself (read_parquet/get_arrow_table.js,
// read_parquet/gene_expression_columns.js, global_variables/cell_exp_array.js
// and select_genes.js), with only `fetch` and the Parquet decoder stood in for:
// a server's answers are HTTP responses, as a browser gets them.

const fs = require('fs');
const path = require('path');

const read = (file) =>
  fs
    .readFileSync(path.join(__dirname, '..', file), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export (const|function) /gm, '$1 ');

// What the server answers each request with, in turn (the last one repeats):
// a status, and for 200 the gene's table as {cell: value}.
const answers = {};
const requested = [];
const logged = [];

const response_of = (answer, gene) => {
  if (answer === 'offline') throw new TypeError('Failed to fetch');
  const [status, cells] = answer;
  return {
    ok: status >= 200 && status < 300,
    status,
    // A Parquet file, stood in for by JSON bytes (see arrayBufferToArrowTable).
    arrayBuffer: async () =>
      new TextEncoder().encode(
        cells === 'unreadable' ? '<html>' : JSON.stringify({ gene, cells })
      ).buffer,
  };
};

const fetch = jest.fn(async (url) => {
  requested.push(url);
  const gene = url.match(/\/cbg\/(.+)\.parquet$/)[1];
  const queue = answers[url];
  if (!queue) return response_of([404], gene);
  return response_of(queue.length > 1 ? queue.shift() : queue[0], gene);
});

const {
  fetch_arrow_table,
  get_arrow_table,
  update_cell_exp_array,
  select_genes,
  revert_gene_selection,
} = new Function(
  'fetch',
  'logged',
  `
  const options = { fetch: { cache: 'no-store' } };
  const handleAsyncError = (error, context) => logged.push([error, context]);
  // The decoder: bytes to a table with the columns a gene's file has (the cell
  // index, then the gene's counts); bytes that are no table reject.
  const arrayBufferToArrowTable = async (buffer) => {
    const { gene, cells } = JSON.parse(new TextDecoder().decode(buffer));
    const columns = {
      __index_level_0__: Object.keys(cells),
      [gene]: Object.values(cells),
    };
    return {
      schema: { fields: Object.keys(columns).map((name) => ({ name })) },
      getChild: (name) => ({ toArray: () => columns[name] }),
    };
  };
  // The selection's setters, as plain assignments.
  const update_cat = (cats, cat) => {
    cats.cat = cat;
  };
  const force_set_selected_cats = (cats, selected, obs_store) => {
    cats.selected_cats = selected;
    obs_store.selected_cats.set(selected);
  };
  const force_set_selected_genes = (genes, selected, obs_store) => {
    genes.selected_genes = selected;
    obs_store.selected_genes.set(selected);
  };
  const set_gene_comparison = () => {};
  ${read('read_parquet/get_arrow_table.js')}
  ${read('read_parquet/gene_expression_columns.js')}
  ${read('global_variables/cell_exp_array.js')}
  ${read('global_variables/select_genes.js')}
  return {
    fetch_arrow_table, get_arrow_table, update_cell_exp_array, select_genes,
    revert_gene_selection,
  };
  `
)(fetch, logged);

const observable = (value) => ({
  get: () => value,
  set: jest.fn((next) => {
    value = next;
  }),
});

// A Landscape of three cells, colored by cluster, cluster 1 selected.
const make_viz_state = () => {
  const names = ['a', 'b', 'c'];
  const viz_state = {
    global_base_url: '/data',
    seg: { version: 'default' },
    vector_name_integer: false,
    aws: null,
    genes: {
      gene_names: ['G', 'H'],
      meta_gene: { G: { max: 20 }, H: { max: 4 } },
      selected_genes: [],
    },
    cats: {
      cat: 'cluster',
      selected_cats: ['1'],
      cell_names_array: names,
      cell_name_to_index_map: new Map(names.map((name, i) => [name, i])),
    },
    obs_store: {
      deck_check: observable({}),
      selected_genes: observable([]),
      selected_cats: observable(['1']),
    },
  };
  // As viz/landscape_ist.js sets it.
  viz_state.cats.on_expression_error = jest.fn(() =>
    revert_gene_selection(viz_state)
  );
  return viz_state;
};

const load = (viz_state, genes) =>
  update_cell_exp_array(
    viz_state.cats,
    viz_state.genes,
    viz_state.global_base_url,
    genes,
    'default',
    false,
    null
  );

const byte = (exp, max) =>
  Math.round((Math.log1p(exp) / Math.log1p(max)) * 255);

beforeEach(() => {
  Object.keys(answers).forEach((url) => delete answers[url]);
  requested.length = 0;
  logged.length = 0;
  fetch.mockClear();
});

describe('the fetch helpers', () => {
  test('fetch_arrow_table rejects with the status; get_arrow_table reads a failure as no table', async () => {
    answers['/data/cbg/G.parquet'] = [[503]];
    await expect(
      fetch_arrow_table('/data/cbg/G.parquet', {}, null)
    ).rejects.toMatchObject({
      message: 'Request failed with status 503',
      status: 503,
    });
    expect(logged).toHaveLength(0);
    // For optional files: nothing, and the failure logged.
    expect(await get_arrow_table('/data/cbg/G.parquet', {}, null)).toEqual([]);
    expect(logged).toHaveLength(1);
    expect(logged[0][1].url).toBe('/data/cbg/G.parquet');
  });

  test('a signed request goes through the client given', async () => {
    const aws = {
      fetch: jest.fn(async () => response_of([200, { a: 1 }], 'G')),
    };
    const table = await fetch_arrow_table('/data/cbg/G.parquet', {}, aws);
    expect(aws.fetch).toHaveBeenCalledWith('/data/cbg/G.parquet');
    expect(fetch).not.toHaveBeenCalled();
    expect(table.getChild('G').toArray()).toEqual([1]);
  });
});

describe('a request for expression that fails', () => {
  test('an HTTP 503, then a successful response: nothing is kept of the failure, and the next request loads', async () => {
    answers['/data/cbg/G.parquet'] = [[503], [200, { a: 5, c: 20 }]];
    const viz_state = make_viz_state();
    const { cats } = viz_state;

    expect(await load(viz_state, ['G'])).toBe(false);
    expect(requested).toEqual(['/data/cbg/G.parquet']);
    // Not expression of zero: no array, no max, nothing in the cache.
    expect(cats.cell_exp_array).toBeUndefined();
    expect(cats.cell_exp_raw).toBeUndefined();
    expect(cats.cell_exp_genes).toBeUndefined();
    expect(cats.expression_cache.size).toBe(0);
    expect(cats.exp_error).toMatchObject({
      genes: ['G'],
      message:
        'could not load the expression of G: Request failed with status 503',
    });
    expect(cats.exp_error.error).toMatchObject({ gene: 'G', status: 503 });
    expect(cats.on_expression_error).toHaveBeenCalledTimes(1);
    expect(cats.loading_genes).toBe(0);

    // Asked again: fetched again (not answered from a cache), and loaded.
    expect(await load(viz_state, ['G'])).toBe(true);
    expect(requested).toEqual(['/data/cbg/G.parquet', '/data/cbg/G.parquet']);
    expect(fetch).toHaveBeenLastCalledWith('/data/cbg/G.parquet', {
      cache: 'no-store',
    });
    expect(cats.exp_error).toBeNull();
    expect(Array.from(cats.cell_exp_raw)).toEqual([5, 0, 20]);
    expect(Array.from(cats.cell_exp_array)).toEqual([byte(5, 20), 0, 255]);
    // Now kept: a third request is answered without the server.
    expect(await load(viz_state, ['G'])).toBe(true);
    expect(requested).toHaveLength(2);
  });

  test.each([
    ['a 500', [[500]], /status 500/],
    ['a 429', [[429]], /status 429/],
    ['a 403', [[403]], /status 403/],
    ['no connection', ['offline'], /Failed to fetch/],
    ['a body that is no table', [[200, 'unreadable']], /G/],
  ])('%s is a failure too', async (_what, queue, reason) => {
    answers['/data/cbg/G.parquet'] = queue;
    const viz_state = make_viz_state();
    expect(await load(viz_state, ['G'])).toBe(false);
    expect(viz_state.cats.exp_error.message).toMatch(reason);
    expect(viz_state.cats.expression_cache.size).toBe(0);
    expect(viz_state.cats.cell_exp_raw).toBeUndefined();
  });

  test('a 404 is a gene the dataset has no file for: no expression, and that is kept', async () => {
    const viz_state = make_viz_state();
    const { cats } = viz_state;
    expect(await load(viz_state, ['G'])).toBe(true);
    expect(cats.exp_error).toBeNull();
    expect(cats.on_expression_error).not.toHaveBeenCalled();
    expect(Array.from(cats.cell_exp_raw)).toEqual([0, 0, 0]);
    expect(Array.from(cats.cell_exp_array)).toEqual([0, 0, 0]);
    expect(await load(viz_state, ['G'])).toBe(true);
    expect(requested).toHaveLength(1);
  });

  test('one gene of several fails: none is shown, and the ones that loaded are not fetched again', async () => {
    answers['/data/cbg/G.parquet'] = [[200, { a: 5, c: 20 }]];
    answers['/data/cbg/H.parquet'] = [[503], [200, { b: 4 }]];
    const viz_state = make_viz_state();
    const { cats } = viz_state;
    expect(await load(viz_state, ['G', 'H'])).toBe(false);
    expect(cats.exp_error.genes).toEqual(['G', 'H']);
    expect(cats.exp_error.message).toMatch(/expression of H/);
    expect(cats.cell_exp_raw).toBeUndefined();
    expect([...cats.expression_cache.keys()]).toEqual(['/data|default|G']);

    expect(await load(viz_state, ['G', 'H'])).toBe(true);
    expect(requested).toEqual([
      '/data/cbg/G.parquet',
      '/data/cbg/H.parquet',
      '/data/cbg/H.parquet',
    ]);
    expect(Array.from(cats.cell_exp_raw)).toEqual([5, 4, 20]);
  });

  test('a failure a newer selection replaced is that selection’s business', async () => {
    let fail;
    const held = new Promise((_, reject) => {
      fail = () => reject(new TypeError('Failed to fetch'));
    });
    answers['/data/cbg/H.parquet'] = [[200, { b: 4 }]];
    fetch.mockImplementationOnce(() => held);
    const viz_state = make_viz_state();
    const { cats } = viz_state;

    const older = load(viz_state, ['G']);
    expect(await load(viz_state, ['H'])).toBe(true);
    fail();
    expect(await older).toBe(false);
    expect(cats.exp_error).toBeNull();
    expect(cats.on_expression_error).not.toHaveBeenCalled();
    expect(cats.cell_exp_genes).toEqual(['H']);
  });
});

describe('selecting genes whose expression fails to load', () => {
  test('from cluster colors: back to them, with the cluster selected before, and the cells redrawn', async () => {
    answers['/data/cbg/G.parquet'] = [[503], [200, { a: 5, c: 20 }]];
    const viz_state = make_viz_state();
    const { cats, genes, obs_store } = viz_state;

    await select_genes(viz_state, ['G']);
    expect(cats.cat).toBe('cluster');
    expect(genes.selected_genes).toEqual([]);
    expect(cats.selected_cats).toEqual(['1']);
    // The selection in progress had marked the layers stale: redrawn.
    expect(obs_store.selected_cats.set).toHaveBeenLastCalledWith(['1']);
    expect(obs_store.selected_genes.set).toHaveBeenLastCalledWith([]);
    expect(cats.exp_error.message).toMatch(/503/);

    // Selected again: shown.
    await select_genes(viz_state, ['G']);
    expect(cats.cat).toBe('G');
    expect(genes.selected_genes).toEqual(['G']);
    expect(cats.selected_cats).toEqual(['G']);
    expect(Array.from(cats.cell_exp_array)).toEqual([byte(5, 20), 0, 255]);
    expect(cats.exp_error).toBeNull();
  });

  test('added to genes that are shown: those stay shown and selected', async () => {
    answers['/data/cbg/G.parquet'] = [[200, { a: 5, c: 20 }]];
    answers['/data/cbg/H.parquet'] = [[503]];
    const viz_state = make_viz_state();
    const { cats, genes } = viz_state;
    await select_genes(viz_state, ['G']);
    const shown = Array.from(cats.cell_exp_array);

    await select_genes(viz_state, ['G', 'H']);
    expect(cats.cat).toBe('G');
    expect(genes.selected_genes).toEqual(['G']);
    expect(cats.selected_cats).toEqual(['G']);
    expect(genes.gene_subset).toEqual({ genes: ['G'], total: 1 });
    expect(Array.from(cats.cell_exp_array)).toEqual(shown);
  });

  test('nothing to put back while cells are colored by cluster', () => {
    const viz_state = make_viz_state();
    expect(revert_gene_selection(viz_state)).toBeNull();
    expect(viz_state.obs_store.selected_cats.set).not.toHaveBeenCalled();
  });

  test('a gene set before its expression loaded (a linked click) is cleared with it', () => {
    const viz_state = make_viz_state();
    const { cats, genes } = viz_state;
    // As a linked Clustergram's gene click leaves them while it loads.
    Object.assign(cats, { cat: 'G', selected_cats: ['G'] });
    genes.selected_genes = ['G'];
    expect(revert_gene_selection(viz_state)).toEqual([]);
    expect(cats.cat).toBe('cluster');
    expect(cats.selected_cats).toEqual([]);
    expect(genes.selected_genes).toEqual([]);
  });
});
