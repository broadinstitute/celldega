/* global require */

const fs = require('fs');
const path = require('path');

const load = (file, names) => {
  const source = fs
    .readFileSync(path.join(__dirname, file), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');
  return new Function(`${source}\nreturn { ${names} };`)();
};

const { make_options_model, link_models } = load(
  '../utils/options_model.js',
  'make_options_model, link_models'
);
const { LANDSCAPE_DEFAULTS, landscape_model_values, yearbook_landscape_model } =
  load(
    '../viz/landscape_options.js',
    'LANDSCAPE_DEFAULTS, landscape_model_values, yearbook_landscape_model'
  );

describe('make_options_model', () => {
  it('stores values and fires change events like a widget model', () => {
    const model = make_options_model({ rank_dim: 10 });
    const changes = [];
    const listener = () => changes.push(model.get('rank_dim'));
    model.on('change:rank_dim', listener);

    expect(model.get('rank_dim')).toBe(10);
    expect(model.get('unset')).toBeNull();
    model.set('rank_dim', 25);
    model.set('rank_dim', 25); // unchanged: no event
    model.off('change:rank_dim', listener);
    model.set('rank_dim', 50);
    expect(changes).toEqual([25]);
    expect(model.get('rank_dim')).toBe(50);
  });

  it('links a Clustergram click to a Landscape update trigger', () => {
    const cgm = make_options_model();
    const ls = make_options_model();
    const triggers = [];
    ls.on('change:update_trigger', () =>
      triggers.push(ls.get('update_trigger'))
    );
    const unlink = link_models(cgm, 'click_info', ls, 'update_trigger');

    const click = { type: 'row_label', value: { name: 'CD79B' } };
    // Clustergrams reset click_info first so a repeated click still changes it.
    cgm.set('click_info', null);
    cgm.set('click_info', click);
    unlink();
    cgm.set('click_info', { type: 'col_label', value: { name: '3' } });
    // The reset reaches the Landscape too, which ignores a null trigger.
    expect(triggers).toEqual([null, click]);
  });
});

describe('landscape_model_values', () => {
  test('accepts a CellCloud Zarr store and preserves its alignment options', () => {
    expect(
      landscape_model_values({
        technology: 'point-cloud',
        zarr_url: 'https://example.org/cells.zarr',
        alignment: 'neighborhood',
      })
    ).toMatchObject({ technology: 'point-cloud', alignment: 'neighborhood' });
  });
  it('follows the Python widget defaults', () => {
    const values = landscape_model_values({
      zarr_url: 'https://example.org/pbmc.zarr',
      cluster_attr: 'cell_type',
      ini_zoom: -4.5,
    });
    expect(values).toMatchObject({
      ...LANDSCAPE_DEFAULTS,
      zarr_url: 'https://example.org/pbmc.zarr',
      technology: 'Chromium',
      cluster_attr: 'cell_type',
      cell_attr: ['leiden', 'cell_type'],
      ini_zoom: -4.5,
      height: 600,
    });
    expect(
      landscape_model_values({ base_url: 'https://example.org/dega' })
    ).toMatchObject({ technology: 'Xenium', cell_attr: ['leiden'] });
  });

  it('rejects two data sources and spatial Zarr technologies', () => {
    expect(() =>
      landscape_model_values({ zarr_url: 'a.zarr', base_url: 'dega' })
    ).toThrow(/not both/);
    expect(() =>
      landscape_model_values({ zarr_url: 'a.zarr', technology: 'Xenium' })
    ).toThrow(/Chromium/);
  });

  it('lays several datasets out with grid, and points one to a Yearbook', () => {
    const base_urls = ['a', 'b', 'c'].map((url) => ({ url, label: url }));
    expect(landscape_model_values({ base_urls, grid: true })).toMatchObject({
      grid_shape: [2, 2],
    });
    expect(
      landscape_model_values({ base_urls, grid: [1, 0] }).grid_shape
    ).toEqual([1, 3]);
    expect(() => landscape_model_values({ base_urls, grid: [1, 2] })).toThrow(
      /room for 2/
    );
    expect(() =>
      landscape_model_values({ base_url: 'a', cell_attr: ['x'], grid: true })
    ).toThrow(/Yearbook/);
    expect(landscape_model_values({ base_urls }).grid_shape).toEqual([]);
  });
});

describe('yearbook_landscape_model', () => {
  it("reads the Landscape's defaults for what a Yearbook lacks", () => {
    const yearbook = make_options_model({ entity: 'dataset', height: 800 });
    const model = yearbook_landscape_model(yearbook);

    expect(model.get('entity')).toBe('dataset');
    expect(model.get('height')).toBe(800);
    // A web page's model reads missing values as null, a widget's as undefined.
    expect(model.get('ini_zoom')).toBe(0);
    expect(model.get('region')).toEqual({});
    expect(model.get('min_zoom')).toBeNull();
    expect(model.get('pixel_width')).toBeNull();
    const widget = yearbook_landscape_model({ get: () => undefined });
    expect(widget.get('landscape_state')).toBe('spatial');
    expect(widget.get('pixel_width')).toBeUndefined();
  });

  it("is the Yearbook's model otherwise: its values, events and messages", () => {
    const yearbook = make_options_model({ selected_clusters: [] });
    yearbook.send = jest.fn();
    const model = yearbook_landscape_model(yearbook);
    const seen = [];
    model.on('change:selected_clusters', () =>
      seen.push(yearbook.get('selected_clusters'))
    );

    model.set('selected_clusters', ['3']);
    model.send({ event: 'raster' });
    expect(seen).toEqual([['3']]);
    expect(yearbook.get('selected_clusters')).toEqual(['3']);
    expect(yearbook.send).toHaveBeenCalledWith({ event: 'raster' });
  });
});

describe('standalone clustergram()', () => {
  // The constructor, from celldega.js, with its loaders and renderer stubbed.
  const source = fs.readFileSync(
    path.join(__dirname, '../celldega.js'),
    'utf8'
  );
  const constructors = (
    rendered,
    show_loading = () => () => {},
    draw = null
  ) => {
    // From the helper the model uses (just above it) to the loaders below.
    const start = source.indexOf('const manual_category_values = (');
    const end = source.indexOf(
      '/**\n * Load and render a Clustergram from DegaFiles'
    );
    return new Function(
      'make_options_model',
      'matrix_viz',
      'network_from_zarr',
      'networkFromDegaFiles',
      'show_loading',
      'LOADING_DELAY_MS',
      // landscape() sits between them in the file; it is never called here.
      `${source.slice(start, end).replace('const landscape = async', 'const _landscape = async')}
       return { clustergram };`
    )(
      make_options_model,
      draw ??
        (async (model) => {
          rendered.push(model);
          return {};
        }),
      async () => ({ row_nodes: [], col_nodes: [] }),
      async () => ({ row_nodes: [], col_nodes: [] }),
      show_loading,
      150
    );
  };

  test('the loading mark shows while it loads, with its label, then goes', async () => {
    const remove = jest.fn();
    const show_loading = jest.fn(() => remove);
    const el = document.createElement('div');
    let finish;
    const drawn = new Promise((resolve) => {
      finish = resolve;
    });
    const { clustergram } = constructors([], show_loading, () => drawn);
    const loading = clustergram(el, {
      network: { row_nodes: [], col_nodes: [] },
      height: 400,
      loading_label: 'Loading cell-type signatures…',
    });
    await Promise.resolve();
    expect(show_loading).toHaveBeenCalledWith(el, {
      height: 500, // the matrix and its margins
      label: 'Loading cell-type signatures…',
      delay: 150,
    });
    expect(remove).not.toHaveBeenCalled();
    finish({});
    await loading;
    expect(remove).toHaveBeenCalledTimes(1);

    // Off on request; and a failed load still removes it.
    show_loading.mockClear();
    await constructors([], show_loading).clustergram(el, {
      network: { row_nodes: [], col_nodes: [] },
      loading: false,
    });
    expect(show_loading).not.toHaveBeenCalled();
    const failing = constructors([], show_loading, async () => {
      throw new Error('no data');
    });
    await expect(
      failing.clustergram(el, { network: { row_nodes: [], col_nodes: [] } })
    ).rejects.toThrow('no data');
    expect(remove).toHaveBeenCalledTimes(2);
  });

  test('a declared data_revision and the source reach the model saved views read', async () => {
    const rendered = [];
    const { clustergram } = constructors(rendered);
    const network = { row_nodes: [], col_nodes: [] };
    const viz = await clustergram(null, {
      network,
      data_revision: 'release-1',
    });
    expect(viz.model.get('data_revision')).toBe('release-1');
    await clustergram(null, { url: 'https://example.org/m.zarr' });
    expect(rendered[1].get('url')).toBe('https://example.org/m.zarr');
    expect(rendered[1].get('data_revision')).toBe('');
    await clustergram(null, {
      base_url: 'https://example.org/dega',
      name: 'leiden',
    });
    expect(rendered[2].get('url')).toBe('');
    expect(rendered[2].get('base_url')).toBe('https://example.org/dega');
    expect(rendered[2].get('name')).toBe('leiden');
  });

  test('saved labels turn on their category axes, so they are drawn', async () => {
    // e.g. a saved Clerk case's cell types (columns) and marker genes (rows).
    const rendered = [];
    const { clustergram } = constructors(rendered);
    const manual_cat = {
      col: { cell_type: { values: { 16: 'Podocyte' }, colors: {} } },
      row: {},
    };
    const viz = await clustergram(null, {
      network: { row_nodes: [], col_nodes: [] },
      manual_cat,
    });
    expect(JSON.parse(viz.model.get('manual_cat'))).toEqual(manual_cat);
    expect(viz.model.get('manual_col_cat')).toBe('cell_type');
    expect(viz.model.get('manual_row_cat')).toBe('');
    expect(JSON.parse(viz.model.get('manual_cat_config'))).toEqual({
      row: null,
      col: { attribute: 'cell_type' },
    });
    // Without labels, no axis is turned on.
    await clustergram(null, { network: { row_nodes: [], col_nodes: [] } });
    expect(rendered[1].get('manual_col_cat')).toBe('');
  });
});
