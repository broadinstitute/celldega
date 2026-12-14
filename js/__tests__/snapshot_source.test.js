/* global require */

// Where a saved view's data came from, and what constructs it again
// (viz/source.js, viz/snapshot.js): a Yearbook of datasets is drawn as a
// Landscape is, so its saved views are a Landscape's and its source a
// Yearbook's (viz/from_png.js and Python's from_png read it).

const fs = require('fs');
const path = require('path');

// The source of a module, as plain script: its imports come from the modules
// read before it.
const read = (file) =>
  fs
    .readFileSync(path.join(__dirname, '..', file), 'utf8')
    .replace(/^import [\s\S]*?;\n/gm, '')
    .replace(/^export const /gm, 'const ');

const { landscape_source, png_panel, yearbook_datasets_source } = new Function(
  `const CELLDEGA_VERSION = 'test';
   const read_png = null;
   ${read('viz/source.js')}
   ${read('viz/snapshot.js')}
   ${read('viz/from_png.js')}
   return { landscape_source, png_panel, yearbook_datasets_source };`
)();

// A widget model reads a trait it lacks as undefined.
const make_model = (values) => ({ get: (key) => values[key] });

// A multiverse Yearbook: one dataset, a portrait per attribute.
const multiverse = (extra = {}) => ({
  global_base_url: 'https://host/ds',
  model: make_model({
    base_url: 'https://host/ds',
    entity: 'dataset',
    color: ['coarse', 'fine', 'domains'],
    color_labels: { coarse: 'Leiden 0.5', fine: 'Leiden 2' },
    cluster_attr: 'coarse',
    cell_attr: ['coarse', 'fine', 'domains'],
    num_rows: 2,
    num_cols: 3,
    width: 0,
    height: 800,
    meta_cell_parquet: { byteLength: 12 },
  }),
  // The grid drawn: three portraits fit one row of the grid asked for.
  panels: { kind: 'attrs', grid: { rows: 1, cols: 3 } },
  ...extra,
});

describe('yearbook_datasets_source', () => {
  it('names the Yearbook and what gives its portraits', () => {
    const source = yearbook_datasets_source(multiverse(), {
      width: 900.4,
      height: 800,
    });

    expect(source.widget).toBe('Yearbook');
    expect(source.options).toMatchObject({
      entity: 'dataset',
      color: ['coarse', 'fine', 'domains'],
      color_labels: { coarse: 'Leiden 0.5', fine: 'Leiden 2' },
      num_rows: 1,
      num_cols: 3,
      base_url: 'https://host/ds',
      cluster_attr: 'coarse',
      height: 800,
    });
    // The whole canvas: the saved view's viewport is one portrait's.
    expect(source.canvas).toEqual({ width: 900, height: 800 });
    // Its attributes came from an AnnData in memory.
    expect(source.requires_data).toBe(true);
    expect(source.base_url).toBe('https://host/ds');
  });

  it('gives a portrait per dataset its datasets and grid', () => {
    const base_urls = [
      { url: 'https://host/a', label: 'A' },
      { url: 'https://host/b', label: 'B' },
    ];
    const source = yearbook_datasets_source({
      global_base_url: 'https://host/b',
      model: make_model({ entity: 'dataset', base_urls, color: [] }),
      panels: { kind: 'datasets', grid: { rows: 1, cols: 2 } },
    });

    expect(source.widget).toBe('Yearbook');
    expect(source.options).toEqual({
      base_urls,
      entity: 'dataset',
      num_rows: 1,
      num_cols: 2,
    });
    // No colors, titles or canvas size to record.
    expect(source).not.toHaveProperty('canvas');
    expect(source.requires_data).toBe(false);
  });

  it('reads the grid asked for where no panels are drawn', () => {
    // A 3D point cloud has one orbiting camera, and no grid of panels.
    const source = yearbook_datasets_source(multiverse({ panels: null }));
    expect(source.options.num_rows).toBe(2);
    expect(source.options.num_cols).toBe(3);
  });

  it('leaves a Landscape a Landscape', () => {
    const source = landscape_source(multiverse());
    expect(source.widget).toBe('Landscape');
    expect(source.options).not.toHaveProperty('entity');
    expect(source.options).not.toHaveProperty('color');
    expect(source.options).not.toHaveProperty('grid');
  });
});

describe('landscape_source', () => {
  const base_urls = [
    { url: 'https://host/a', label: 'A' },
    { url: 'https://host/b', label: 'B' },
    { url: 'https://host/c', label: 'C' },
  ];
  const landscape = (values) => ({
    global_base_url: 'https://host/b',
    model: make_model({ technology: 'Xenium', base_urls, ...values }),
  });

  it('records the grid several datasets are laid out in', () => {
    // A widget's model holds the shape; a web page's also the option as given.
    for (const values of [
      { grid_shape: [2, 2] },
      { grid_shape: [2, 2], grid: true },
    ]) {
      const source = landscape_source(landscape(values));
      expect(source.widget).toBe('Landscape');
      expect(source.options).toEqual({
        technology: 'Xenium',
        base_urls,
        grid: [2, 2],
      });
    }
  });

  it('records none for datasets shown one at a time', () => {
    for (const values of [{}, { grid_shape: [] }, { grid: false }]) {
      const { options } = landscape_source(landscape(values));
      expect(options).not.toHaveProperty('grid');
    }
  });
});

describe('png_panel', () => {
  const identity = { cells: { count: 2, hash: 'abc' } };
  const view = (kind, source) => ({
    schema: 'celldega.view',
    version: 2,
    kind,
    state: {},
    identity,
    viewport: { width: 300, height: 800 },
    source,
  });

  it('opens a Landscape from its recorded source', () => {
    const record = {
      widgets: [
        {
          snapshot: view('landscape', {
            widget: 'Landscape',
            options: { base_url: 'https://host/ds', technology: 'Xenium' },
          }),
        },
      ],
    };
    const { options, saved } = png_panel(record);
    expect(saved.kind).toBe('landscape');
    expect(options).toEqual({
      base_url: 'https://host/ds',
      technology: 'Xenium',
      width: 300,
      height: 800,
    });
  });

  it('opens several datasets side by side in their grid', () => {
    const base_urls = [{ url: 'https://host/a' }, { url: 'https://host/b' }];
    const record = {
      widgets: [
        {
          snapshot: view('landscape', {
            widget: 'Landscape',
            options: { base_urls, technology: 'Xenium', grid: [1, 2] },
          }),
        },
      ],
    };
    expect(png_panel(record).options).toMatchObject({
      base_urls,
      grid: [1, 2],
    });
    // Other datasets given: the grid recorded stays, to lay those out.
    const moved = [{ url: 'https://other/a' }, { url: 'https://other/b' }];
    expect(png_panel(record, { base_urls: moved }).options).toMatchObject({
      base_urls: moved,
      grid: [1, 2],
    });
  });

  // Constructing a Landscape from them would show another visualization.
  it.each([
    ['of datasets, named by the browser', 'landscape', { widget: 'Yearbook' }],
    ['of datasets, named by Python', 'landscape', { widget: 'Landscape' }],
    ['of cells', 'yearbook', { widget: 'Yearbook' }],
  ])('refuses a Yearbook %s', (_name, kind, browser_source) => {
    const record = {
      widgets: [
        {
          snapshot: view(kind, {
            ...browser_source,
            options: { base_url: 'https://host/ds', technology: 'Xenium' },
          }),
          // What Python's widget_source records beside the saved view.
          source: { widget: 'Yearbook', options: { entity: 'dataset' } },
        },
      ],
    };
    expect(() => png_panel(record)).toThrow(/Yearbook.*dega\.viz\.from_png/);
  });
});
