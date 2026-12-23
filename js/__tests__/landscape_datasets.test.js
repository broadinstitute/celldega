/* global require */

// Dataset comparison: a Landscape with `grid` and several datasets
// (`base_urls`) lays them out side by side under one camera. The dataset in
// focus is the Landscape as usual; the others are drawn beside it
// (viz/landscape_datasets.js).

const fs = require('fs');
const path = require('path');

const { Matrix4 } = require('@math.gl/core');

const read = (file) =>
  fs
    .readFileSync(path.join(__dirname, '..', file), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export (const|function) /gm, '$1 ');

// Network stand-ins, set for each test.
const shims = {};

const api = new Function(
  'Matrix4',
  'shims',
  `
  class Layer {
    constructor(props) {
      this.props = { visible: true, ...props };
      this.id = props.id;
    }
    clone(props) {
      return new this.constructor({ ...this.props, ...props });
    }
  }
  class SolidPolygonLayer extends Layer {}
  class TextLayer extends Layer {}
  class TileLayer extends Layer {}
  const options = { fetch: {} };
  const create_get_tile_data = () => () => null;
  const create_render_tile_sublayers = () => () => null;
  const create_simple_render_tile_sublayers = () => () => null;
  const hexToRgb = (hex) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const set_landscape_parameters = (...args) =>
    shims.set_landscape_parameters(...args);
  const get_image_dimensions = (...args) => shims.get_image_dimensions(...args);
  const get_arrow_table = (...args) => shims.get_arrow_table(...args);
  // A gene's expression is fetched with the variant that reports failures.
  const fetch_arrow_table = (...args) => shims.get_arrow_table(...args);
  // A gene's table (cbg/<gene>.parquet), read as its cells and their values.
  const getGeneExpressionColumns = (table) => table;
  const show_loading = (...args) => shims.show_loading(...args);
  const set_cell_names_array = (cats, table) => {
    cats.cell_names_array = table.names;
  };
  const set_cell_name_to_index_map = (cats) => {
    cats.cell_name_to_index_map = new Map(
      cats.cell_names_array.map((name, i) => [name, i])
    );
  };
  const get_scatter_data = (table) => ({
    length: table.names.length,
    attributes: { getPosition: { value: table.positions, size: 2 } },
  });
  const set_cell_cats = (cats, table) => {
    cats.cell_cats = table.clusters;
  };
  const getRowKeyArray = (table) => table.names;
  const getTableColumnArray = (table, column) => table[column + 's'];
  ${read('utils/rotation.js')}
  ${read('global_variables/image_info.js')}
  ${read('global_variables/cell_exp_array.js')}
  // Just what cell_attributes.js uses of d3: a hue per position.
  const d3 = {
    rgb: (color) => {
      const [r, g, b] = String(color).match(/\\d+/g).map(Number);
      return { r, g, b };
    },
    interpolateRainbow: (t) => 'rgb(' + Math.round(t * 200) + ', 10, 20)',
  };
  ${read('global_variables/dataset_cells.js')}
  ${read('global_variables/cell_attributes.js')}
  ${read('deck-gl/layers/cell_color.js')}
  ${read('deck-gl/core/views.js')}
  ${read('viz/yearbook_panels.js')}
  // The selection's setters, as plain assignments (global_variables/cat.js,
  // selected_genes.js, gene_comparison.js).
  const update_cat = (cats, cat) => {
    cats.cat = cat;
  };
  const force_set_selected_cats = (cats, selected, obs_store) => {
    cats.selected_cats = selected;
    obs_store?.selected_cats?.set?.(selected);
  };
  const force_set_selected_genes = (genes, selected, obs_store) => {
    genes.selected_genes = selected;
    obs_store?.selected_genes?.set?.(selected);
  };
  const set_gene_comparison = () => {};
  const refresh_layer = () => {};
  ${read('global_variables/select_genes.js')}
  ${read('viz/landscape_datasets.js')}
  // The Landscape's setters and the Snapshot API, each in a scope of its own
  // (their private names are theirs).
  const { apply_landscape_state } = (() => {
    const get_landscape_layers = () => ({});
    const validate_landscape_layers = () => {};
    const apply_landscape_layers = async () => [];
    ${read('viz/landscape_state.js')}
    return { apply_landscape_state };
  })();
  const { wait_for_operation_by, create_snapshot_api } = (() => {
    const CELLDEGA_VERSION = 'test';
    const model_source = () => ({ options: {} });
    ${read('viz/snapshot.js')}
    return { wait_for_operation_by, create_snapshot_api };
  })();
  return {
    apply_landscape_state, wait_for_operation_by, create_snapshot_api,
    select_genes, revert_gene_selection,
    Layer, TileLayer, build_rotation_state, rotated_size, layout_datasets,
    dataset_center, dataset_matrix, dataset_shift, ini_dataset_grid, dataset_grid_view,
    grid_frame_size, dataset_grid_extent, refocus_dataset_grid, dataset_categories,
    fit_label_strip, fitted_label, label_zoom_changed,
    on_dataset_cell_click, group_gene_counts, load_group_gene_counts,
    dataset_cluster_counts,
    dataset_cell_colors, dataset_grid_layers, dataset_at, zoomed_in_dataset,
    on_dataset_grid_view, dataset_tooltip_html, dataset_loading,
    dataset_screen_rect, make_dataset_loading_marks, shared_expression_max,
    load_expression_beside, awaiting_expression, expression_lag,
    expression_wait_ms, wait_for_gene_colors, EXPRESSION_WAIT_MS,
    update_cell_exp_array, rescale_cell_exp_array, cell_exp_display_max,
    set_cell_attribute, reset_cell_attribute,
  };
`
)(Matrix4, shims);

const {
  Layer,
  TileLayer,
  build_rotation_state,
  rotated_size,
  layout_datasets,
  dataset_center,
  dataset_matrix,
  dataset_shift,
  ini_dataset_grid,
  dataset_grid_view,
  grid_frame_size,
  dataset_grid_extent,
  fit_label_strip,
  fitted_label,
  label_zoom_changed,
  on_dataset_cell_click,
  group_gene_counts,
  load_group_gene_counts,
  dataset_cluster_counts,
  refocus_dataset_grid,
  dataset_categories,
  dataset_cell_colors,
  dataset_grid_layers,
  dataset_at,
  zoomed_in_dataset,
  on_dataset_grid_view,
  dataset_tooltip_html,
  dataset_loading,
  dataset_screen_rect,
  make_dataset_loading_marks,
  shared_expression_max,
  load_expression_beside,
  awaiting_expression,
  expression_lag,
  expression_wait_ms,
  wait_for_gene_colors,
  EXPRESSION_WAIT_MS,
  apply_landscape_state,
  wait_for_operation_by,
  create_snapshot_api,
  select_genes,
  revert_gene_selection,
  update_cell_exp_array,
  rescale_cell_exp_array,
  cell_exp_display_max,
  set_cell_attribute,
  reset_cell_attribute,
} = api;

const RED = [255, 0, 0];
const GREEN = [0, 255, 0];
const BLUE = [0, 0, 255];

const CHANNELS = [
  { name: 'dapi', button_name: 'DAPI', color: BLUE },
  { name: 'bound', button_name: 'BOUND', color: GREEN },
];
// Three tissue images of different sizes.
const SIZES = {
  u0: { width: 1000, height: 600 },
  u1: { width: 800, height: 800 },
  u2: { width: 400, height: 500 },
};
const TABLES = {
  'u1/cell_metadata.parquet': {
    names: ['a', 'b'],
    positions: new Float32Array([10, 10, 20, 20]),
  },
  'u2/cell_metadata.parquet': {
    names: ['c', 'd'],
    positions: new Float32Array([30, 30, 40, 40]),
  },
  'u1/cell_clusters/cluster.parquet': { clusters: [3, 4] },
  'u1/cell_clusters/meta_cluster.parquet': {
    names: ['3', '4'],
    colors: ['#0000ff', '#ff0000'],
  },
};

// Genes' expression tables, by URL (see set_expression); set for each test.
const EXPRESSION = {};

/**
 * Give datasets their cells' expression: `{url: {gene: {cell: value}}}`, each
 * a gene's table in the dataset's DegaFiles (`<url>/cbg/<gene>.parquet`).
 */
const set_expression = (by_url) => {
  Object.entries(by_url).forEach(([url, genes]) => {
    Object.entries(genes).forEach(([gene, cells]) => {
      EXPRESSION[`${url}/cbg/${gene}.parquet`] = {
        cell_names: Object.keys(cells),
        cell_exp: Object.values(cells),
      };
    });
  });
};

// How often genes' expression was fetched.
const expression_fetches = () =>
  shims.get_arrow_table.mock.calls.filter(([url]) => url.includes('/cbg/'))
    .length;

const params = (technology = 'Xenium') => ({
  technology,
  image_info: CHANNELS,
  image_format: '.webp',
  max_pyramid_zoom: 16,
});

beforeEach(() => {
  shims.set_landscape_parameters = jest.fn(async (img, url) => {
    if (!SIZES[url]) throw new Error(`404: ${url}`);
    img.landscape_parameters = params();
  });
  shims.get_image_dimensions = jest.fn(async (url) => ({
    ...SIZES[url],
    tileSize: 512,
  }));
  Object.keys(EXPRESSION).forEach((url) => delete EXPRESSION[url]);
  // A table that is not there answers 404, as a file a dataset lacks does.
  shims.get_arrow_table = jest.fn(async (url) => {
    const table = TABLES[url] ?? EXPRESSION[url];
    if (!table) throw Object.assign(new Error(`404: ${url}`), { status: 404 });
    return table;
  });
  // The Celldega mark (ui/loading.js), as a plain element.
  shims.show_loading = jest.fn((el) => {
    const mark = document.createElement('div');
    mark.className = 'loading-mark';
    el.append(mark);
    return () => mark.remove();
  });
});

// Let pending promise callbacks run.
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
// The same with timers faked: lets what was promised run, without the clock.
const settle = async () => {
  for (let turn = 0; turn < 50; turn += 1) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
};

// Requests for the tables at `urls` fail as a server error does (not as a
// file that is not there), until `recover()`.
const fail_requests = (urls, status = 503) => {
  const fetch = shims.get_arrow_table.getMockImplementation();
  let failing = true;
  shims.get_arrow_table.mockImplementation((url) =>
    failing && urls.includes(url)
      ? Promise.reject(
          Object.assign(new Error(`Request failed with status ${status}`), {
            status,
          })
        )
      : fetch(url)
  );
  return () => {
    failing = false;
  };
};

afterEach(() => {
  jest.useRealTimers();
});

// A Landscape showing dataset `active` of `urls`, rotated by `rotate` degrees.
const make_viz_state = ({
  active = 0,
  rotate = 0,
  urls = ['u0', 'u1', 'u2'],
  technology = 'Xenium',
  base_urls = null,
} = {}) => {
  let index = active;
  const view = { landscape_view: 'spatial', umap: false, switching: false };
  const viz_state = {
    base_urls:
      base_urls ??
      urls.map((url, i) => ({
        url,
        label: `P${i + 1}`,
        short_label: `DS-${i + 1}`,
      })),
    img: { landscape_parameters: params(technology) },
    obs_store: {
      current_dataset_index: { get: () => index },
      landscape_view: { get: () => view.landscape_view },
      umap_state: { get: () => view.umap },
      dataset_switching: { get: () => view.switching },
    },
    cats: {
      cat: 'cluster',
      selected_cats: [],
      meta_cell_attr: ['leiden', 'type'],
      inst_cell_attr: 'leiden',
      color_dict_cluster: { 1: RED, 2: GREEN },
    },
    highlighted_cells: new Set(),
    view,
    // What switch_dataset leaves: the dataset's image size and rotation.
    show_dataset(i) {
      index = i;
      const { width, height } = SIZES[urls[i]];
      viz_state.dimensions = { width, height, tileSize: 512 };
      viz_state.rotation = build_rotation_state(rotate, [
        width / 2,
        height / 2,
      ]);
    },
  };
  viz_state.show_dataset(active);
  return viz_state;
};

const ini = async (options = {}, shape = [1, 3]) => {
  const viz_state = make_viz_state(options);
  viz_state.dataset_grid = await ini_dataset_grid(viz_state, shape);
  return viz_state;
};

// A Yearbook's portraits of datasets: the datasets stacked.
const ini_stacked = async (options = {}) => {
  const viz_state = make_viz_state(options);
  viz_state.dataset_grid = await ini_dataset_grid(viz_state, null, {
    stacked: true,
  });
  return viz_state;
};

// A point drawn by a (column-major) model matrix.
const apply = (m, [x, y]) => [
  m[0] * x + m[4] * y + m[12],
  m[1] * x + m[5] * y + m[13],
];

// The drawn bounds of a `width` x `height` image.
const bounds = (m, { width, height }) => {
  const corners = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ].map((point) => apply(m, point));
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return {
    x0: Math.min(...xs),
    x1: Math.max(...xs),
    y0: Math.min(...ys),
    y1: Math.max(...ys),
  };
};

const color_at = (colors, i) => Array.from(colors.slice(i * 4, i * 4 + 4));

describe('layout', () => {
  test('a rotated image takes its rotated extent', () => {
    expect(rotated_size({ width: 100, height: 50 })).toEqual([100, 50]);
    const [w, h] = rotated_size({ width: 100, height: 50 }, Math.PI / 2);
    expect(w).toBeCloseTo(50);
    expect(h).toBeCloseTo(100);
  });

  test('datasets fill equal cells under a label strip, a gap apart', () => {
    const entries = Object.values(SIZES).map((dimensions, index) => ({
      index,
      dimensions,
    }));
    const layout = layout_datasets(entries, { rows: 1, cols: 3 });

    expect(layout.cell).toEqual([1000, 800]);
    expect(layout.gap).toBeCloseTo(40);
    // Above the row, a strip for the labels (6% of the largest dataset).
    expect(layout.label_strip).toBeCloseTo(60);
    expect(layout.size).toEqual([3080, 860]);
    expect(entries.map((entry) => entry.slot)).toEqual([
      [500, 460],
      [1540, 460],
      [2580, 460],
    ]);
  });

  test('the label strip can be given, or left out', () => {
    const entries = Object.values(SIZES).map((dimensions, index) => ({
      index,
      dimensions,
    }));
    const layout = layout_datasets(entries, { rows: 1, cols: 3 }, 0, {
      label_strip: 0,
    });
    expect(layout.size).toEqual([3080, 800]);
    expect(entries[0].slot).toEqual([500, 400]);
  });

  test('a grid with fewer columns wraps to the next row', () => {
    const entries = Object.values(SIZES).map((dimensions, index) => ({
      index,
      dimensions,
    }));
    layout_datasets(entries, { rows: 2, cols: 2 });
    // Each row has its own label strip above it.
    expect(entries[2].slot).toEqual([500, 1360]);
  });
});

describe('ini_dataset_grid', () => {
  test('needs several datasets, a shape and tissue images', async () => {
    expect((await ini({ urls: ['u0'] })).dataset_grid).toBeNull();
    expect((await ini({}, [])).dataset_grid).toBeNull();
    expect((await ini({}, [3])).dataset_grid).toBeNull();
    expect((await ini({ technology: 'point-cloud' })).dataset_grid).toBeNull();
    expect((await ini({ technology: 'Chromium' })).dataset_grid).toBeNull();
  });

  test('loads the other datasets, and keeps the focused one at its own coordinates', async () => {
    const viz_state = await ini();
    const state = viz_state.dataset_grid;

    expect(state.grid).toEqual({ rows: 1, cols: 3 });
    expect(shims.set_landscape_parameters.mock.calls.map((c) => c[1])).toEqual([
      'u1',
      'u2',
    ]);
    expect(state.entries.map((entry) => entry.label)).toEqual([
      'P1',
      'P2',
      'P3',
    ]);
    // The focused dataset (u0) is drawn where the Landscape draws it.
    expect(dataset_center(state, state.entries[0])).toEqual([500, 300]);
  });

  test('a dataset that fails to load is left out of the layout', async () => {
    const viz_state = await ini({ urls: ['u0', 'missing', 'u2'] });
    const state = viz_state.dataset_grid;
    const [, missing, last] = state.entries;

    expect(missing.error).toBeInstanceOf(Error);
    expect(missing.dimensions).toBeNull();
    expect(state.cell).toEqual([1000, 600]);
    expect(dataset_at(state, dataset_center(state, missing))).toBe(-1);
    expect(dataset_at(state, dataset_center(state, last))).toBe(2);
  });
});

describe('rotation', () => {
  test("the focused dataset's matrix is the Landscape's rotation", async () => {
    const viz_state = await ini({ rotate: 90 });
    const state = viz_state.dataset_grid;
    const matrix = dataset_matrix(
      state,
      state.entries[0],
      viz_state.rotation.angleRadians
    );

    matrix.forEach((value, i) => {
      expect(value).toBeCloseTo(viz_state.rotation.modelMatrix[i], 6);
    });
  });

  test('every dataset is drawn in its own cell, a gap from the next', async () => {
    const viz_state = await ini({ rotate: 90 });
    const state = viz_state.dataset_grid;
    const angle = viz_state.rotation.angleRadians;
    const drawn = state.entries.map((entry, i) =>
      bounds(
        i === 0
          ? viz_state.rotation.modelMatrix
          : dataset_matrix(state, entry, angle),
        entry.dimensions
      )
    );

    state.entries.forEach((entry, i) => {
      const [cx, cy] = dataset_center(state, entry);
      const half = [state.cell[0] / 2 + 1e-6, state.cell[1] / 2 + 1e-6];
      expect(drawn[i].x0).toBeGreaterThanOrEqual(cx - half[0]);
      expect(drawn[i].x1).toBeLessThanOrEqual(cx + half[0]);
      expect(drawn[i].y0).toBeGreaterThanOrEqual(cy - half[1]);
      expect(drawn[i].y1).toBeLessThanOrEqual(cy + half[1]);
    });
    expect(drawn[1].x0 - drawn[0].x1).toBeGreaterThanOrEqual(state.gap - 1e-6);
    expect(drawn[2].x0 - drawn[1].x1).toBeGreaterThanOrEqual(state.gap - 1e-6);
  });
});

describe('labels', () => {
  const label_layer = (viz_state) =>
    dataset_grid_layers(viz_state, { image_layers: [] }).labels;

  test('a label sits above its image, never on it', async () => {
    const viz_state = await ini();
    const state = viz_state.dataset_grid;
    const { props } = label_layer(viz_state);

    expect(props.getAlignmentBaseline).toBe('bottom');
    expect(props.getPixelOffset[1]).toBeLessThan(0);
    state.entries.forEach((entry) => {
      const [cx, cy] = dataset_center(state, entry);
      // Anchored at the image's top-left corner, its text going up from there.
      expect(props.getPosition(entry)).toEqual([
        cx - entry.footprint[0] / 2,
        cy - entry.footprint[1] / 2,
      ]);
      // The strip above keeps it off the layout's top edge.
      expect(
        cy - entry.footprint[1] / 2 - state.origin[1]
      ).toBeGreaterThanOrEqual(state.label_strip - 1e-6);
    });
  });

  test.each([
    [1100, 800],
    [3000, 300],
    [400, 900],
  ])(
    'the strip is 28 pixels high in a %i x %i view framing the datasets',
    async (width, height) => {
      const viz_state = await ini();
      const state = viz_state.dataset_grid;
      const focused = dataset_center(state, state.entries[0]);
      fit_label_strip(viz_state, width, height);
      // -0.05 zoom of margin (dataset_grid_view).
      const scale = 2 ** (dataset_grid_view(state, width, height).zoom + 0.05);

      expect(state.label_strip * scale).toBeCloseTo(28);
      expect(state.size[0] * scale).toBeLessThanOrEqual(width + 1e-6);
      expect(state.size[1] * scale).toBeLessThanOrEqual(height + 1e-6);
      // The focused dataset stays at its own coordinates.
      const [x, y] = dataset_center(state, state.entries[0]);
      expect(x).toBeCloseTo(focused[0]);
      expect(y).toBeCloseTo(focused[1]);
    }
  );

  test('two rows of datasets each keep a strip, between the rows too', async () => {
    const viz_state = await ini({}, [2, 2]);
    const state = viz_state.dataset_grid;
    fit_label_strip(viz_state, 800, 800);
    const [first, , third] = state.entries;
    const bottom_of_first = dataset_center(state, first)[1] + state.cell[1] / 2;
    const top_of_third = dataset_center(state, third)[1] - state.cell[1] / 2;
    expect(top_of_third - bottom_of_first).toBeCloseTo(
      state.gap + state.label_strip
    );
  });

  test('a slot takes in its label strip', async () => {
    const { dataset_grid: state } = await ini();
    const entry = state.entries[1];
    const [cx, cy] = dataset_center(state, entry);
    const top = cy - state.cell[1] / 2;
    expect(dataset_at(state, [cx, top - state.label_strip / 2])).toBe(1);
    expect(dataset_at(state, [cx, top - state.label_strip - state.gap])).toBe(
      -1
    );
  });

  test('a long label is cut to the room it has', () => {
    expect(fitted_label('Section 1', 200)).toBe('Section 1');
    expect(fitted_label('A very long section name', 100)).toBe(
      'A very long\u2026'
    );
    expect(fitted_label('Section 1', 20)).toBe('');
    // Whole until the view's zoom is known.
    expect(fitted_label('A very long section name', undefined)).toBe(
      'A very long section name'
    );
  });

  test('zooming out cuts long labels, and zooming in brings them back', async () => {
    const viz_state = await ini({
      base_urls: ['u0', 'u1', 'u2'].map((url, i) => ({
        url,
        label: `A long name for section ${i + 1}`,
      })),
    });
    const state = viz_state.dataset_grid;
    const texts = () => {
      const { props } = label_layer(viz_state);
      return props.data.map(props.getText);
    };
    expect(texts()[0]).toBe('A long name for section 1');

    // 1000 units across at 1/16 scale: 62 pixels a dataset, 7 characters.
    expect(label_zoom_changed(state, -4)).toBe(true);
    expect(texts()[0]).toBe('A long\u2026');
    // A small move that changes no label needs no redraw.
    expect(label_zoom_changed(state, -3.99)).toBe(false);
    expect(label_zoom_changed(state, 0)).toBe(true);
    expect(texts()[0]).toBe('A long name for section 1');
  });
});

describe('bars of every dataset', () => {
  const rows = [
    { a: ['1'], b: ['1'], c: ['2'] },
    { a: ['2'], b: ['3'] },
    { a: ['1'] },
  ];

  test('datasets side by side count the cells of all of them', async () => {
    const viz_state = await ini();
    viz_state.cells_by_dataset = { meta_cell: rows };
    viz_state.cats.meta_cell_attr = ['leiden'];
    viz_state.cats.meta_cell = rows[0];

    const counts = dataset_cluster_counts(viz_state);
    expect(Object.fromEntries(counts)).toEqual({ 1: 3, 2: 2, 3: 1 });
    // Whichever dataset is in focus.
    viz_state.cats.meta_cell = rows[1];
    expect(dataset_cluster_counts(viz_state)).toBe(counts);
  });

  test("a Yearbook's portraits of datasets count the dataset shown", async () => {
    const viz_state = await ini_stacked();
    viz_state.cells_by_dataset = { meta_cell: rows };
    viz_state.cats.meta_cell_attr = ['leiden'];
    viz_state.cats.meta_cell = rows[1];
    expect(Object.fromEntries(dataset_cluster_counts(viz_state))).toEqual({
      2: 1,
      3: 1,
    });
  });

  test("gene means are weighted by each dataset's cells", () => {
    const tables = [
      { names: ['G1', 'G2'], means: [1, 4] },
      { names: ['G1', 'G3'], means: [5, 8] },
      // A file that could not be read is left out.
      [],
    ];
    expect(group_gene_counts(tables, [300, 100, 50])).toEqual([
      { name: 'G2', value: 3 },
      { name: 'G1', value: 2 },
      // A gene a dataset lacks counts as not expressed there.
      { name: 'G3', value: 2 },
    ]);
    // Unknown sizes: the datasets weigh the same.
    expect(group_gene_counts(tables, [0, 0, 0])[0]).toEqual({
      name: 'G3',
      value: 4,
    });
    expect(group_gene_counts([[], []], [1, 1])).toBeNull();
  });

  test('the gene bars show every dataset once their means have loaded', async () => {
    const viz_state = await ini();
    const own = [{ name: 'G1', value: 1 }];
    const shown = { value: own };
    viz_state.genes = { top_gene_counts: own };
    viz_state.obs_store.new_gene_bar_data = {
      get: () => shown.value,
      set: (value) => {
        shown.value = value;
      },
    };
    viz_state.cells_by_dataset = { meta_cell: rows };
    const fetch = shims.get_arrow_table.getMockImplementation();
    shims.get_arrow_table.mockImplementation(async (url) => {
      const means = { u0: [1, 4], u1: [5, 0], u2: [3, 0] };
      const [dataset, file] = url.split('/');
      return file === 'meta_gene.parquet'
        ? { names: ['G1', 'G2'], means: means[dataset] }
        : fetch(url);
    });

    await load_group_gene_counts(viz_state);

    // 3, 2 and 1 cells: G1 = (3*1 + 2*5 + 1*3) / 6, G2 = 3*4 / 6.
    const expected = [
      { name: 'G1', value: 16 / 6 },
      { name: 'G2', value: 2 },
    ];
    expect(viz_state.genes.top_gene_counts).toEqual(expected);
    expect(shown.value).toBe(viz_state.genes.top_gene_counts);
    // Kept for when a dataset takes focus (switch_dataset).
    expect(viz_state.group_gene_counts).toBe(viz_state.genes.top_gene_counts);
    shims.get_arrow_table.mockImplementation(fetch);
  });
});

describe('camera', () => {
  test('the first view frames every dataset', async () => {
    const { dataset_grid: state } = await ini();
    const { target, zoom } = dataset_grid_view(state, 1100, 800);

    expect(state.size[0] * 2 ** zoom).toBeLessThanOrEqual(1100);
    expect(state.size[1] * 2 ** zoom).toBeLessThanOrEqual(800);
    expect(target).toEqual([
      state.origin[0] + state.size[0] / 2,
      state.origin[1] + state.size[1] / 2,
      0,
    ]);
  });

  test('a map not laid out yet frames the datasets in a stand-in size', async () => {
    const { dataset_grid: state } = await ini();
    // Its root isn't on the page yet, and its width is a CSS width.
    const size = grid_frame_size({
      map_width: 0,
      map_height: 0,
      width: '100%',
      height: 900,
    });
    expect(size).toEqual({ width: 900, height: 900, measured: false });
    expect(
      Number.isFinite(dataset_grid_view(state, size.width, size.height).zoom)
    ).toBe(true);
    // A width in pixels stands in for its own.
    expect(grid_frame_size({ width: 1200, height: 700 })).toEqual({
      width: 1200,
      height: 700,
      measured: false,
    });
    expect(grid_frame_size({})).toEqual({
      width: 800,
      height: 800,
      measured: false,
    });
  });

  test('a laid-out map frames the datasets in its own size', () => {
    expect(
      grid_frame_size({
        map_width: 1500,
        map_height: 640,
        width: '100%',
        height: 900,
      })
    ).toEqual({ width: 1500, height: 640, measured: true });
  });

  test('the zoom limits cover the layout in the spatial view only', async () => {
    const viz_state = await ini();
    expect(dataset_grid_extent(viz_state)).toEqual({
      data_width: 3080,
      data_height: 860,
    });
    viz_state.view.umap = true;
    expect(dataset_grid_extent(viz_state)).toBeNull();
  });

  test('zoomed in on a dataset: the one at the center', async () => {
    const { dataset_grid: state } = await ini();
    const center = dataset_center(state, state.entries[2]);

    expect(dataset_at(state, center)).toBe(2);
    expect(dataset_at(state, [-5000, 0])).toBe(-1);
    expect(
      zoomed_in_dataset(state, { target: center, zoom: 0 }, 1100, 800)
    ).toBe(2);
    const overview = dataset_grid_view(state, 1100, 800);
    expect(zoomed_in_dataset(state, overview, 1100, 800)).toBe(-1);
  });

  test('a new focus moves the layout, and the camera by as much', async () => {
    const viz_state = await ini();
    const state = viz_state.dataset_grid;
    const before = dataset_center(state, state.entries[0]);
    state.entries[1].images = { layers: [] };

    viz_state.show_dataset(2);
    const shift = refocus_dataset_grid(viz_state);

    // u2 is now drawn at its own coordinates...
    expect(dataset_center(state, state.entries[2])).toEqual([200, 250]);
    // ...and the rest moved with it, so a camera moved by `shift` sees the same.
    expect(shift).toEqual([-2380, -50]);
    expect(dataset_center(state, state.entries[0])).toEqual([
      before[0] + shift[0],
      before[1] + shift[1],
    ]);
    // Layers drawn at the old place are made again.
    expect(state.entries[1].images).toBeNull();
  });

  test('the dataset zoomed in on takes focus once the camera rests', async () => {
    const viz_state = await ini();
    const state = viz_state.dataset_grid;
    state.focus = jest.fn();
    const at = (i) => ({
      target: dataset_center(state, state.entries[i]),
      zoom: 0,
    });
    jest.useFakeTimers();

    on_dataset_grid_view(viz_state, at(1), 1100, 800);
    on_dataset_grid_view(viz_state, at(2), 1100, 800);
    jest.advanceTimersByTime(499);
    expect(state.focus).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(state.focus.mock.calls).toEqual([[2]]);

    // Not the one in focus, not zoomed out, not while switching or in UMAP.
    state.focus.mockClear();
    on_dataset_grid_view(viz_state, at(0), 1100, 800);
    jest.advanceTimersByTime(500);
    on_dataset_grid_view(
      viz_state,
      dataset_grid_view(state, 1100, 800),
      1100,
      800
    );
    jest.advanceTimersByTime(500);
    viz_state.view.switching = true;
    on_dataset_grid_view(viz_state, at(1), 1100, 800);
    jest.advanceTimersByTime(500);
    viz_state.view.switching = false;
    viz_state.view.umap = true;
    on_dataset_grid_view(viz_state, at(1), 1100, 800);
    jest.advanceTimersByTime(500);
    expect(state.focus).not.toHaveBeenCalled();

    // Nor once the Landscape is closed.
    viz_state.view.umap = false;
    on_dataset_grid_view(viz_state, at(1), 1100, 800);
    viz_state.disposed = true;
    jest.advanceTimersByTime(500);
    expect(state.focus).not.toHaveBeenCalled();
  });
});

describe("stacked (a Yearbook's portraits of datasets)", () => {
  test('every dataset is centered where the focused one is', async () => {
    const viz_state = await ini_stacked();
    const state = viz_state.dataset_grid;

    expect(state.stacked).toBe(true);
    expect(state.cell).toEqual([1000, 800]);
    expect(state.size).toEqual([1000, 800]);
    state.entries.forEach((entry) => {
      expect(dataset_center(state, entry)).toEqual([500, 300]);
    });
    // The others are drawn there by their model matrix, the focused one as is.
    const drawn = bounds(
      dataset_matrix(state, state.entries[2], 0),
      state.entries[2].dimensions
    );
    expect([drawn.x0, drawn.x1, drawn.y0, drawn.y1]).toEqual([
      300, 700, 50, 550,
    ]);
  });

  test('a portrait frames the largest dataset, centered on the focused one', async () => {
    const { dataset_grid: state } = await ini_stacked();
    const { target, zoom } = dataset_grid_view(state, 550, 400);

    expect(target).toEqual([500, 300, 0]);
    expect(1000 * 2 ** zoom).toBeLessThanOrEqual(550);
    expect(800 * 2 ** zoom).toBeLessThanOrEqual(400);
  });

  test("zoomed in past a whole dataset, a portrait's dataset takes focus", async () => {
    const viz_state = await ini_stacked();
    const state = viz_state.dataset_grid;
    const overview = dataset_grid_view(state, 550, 400);
    const closer = { ...overview, zoom: overview.zoom + 1 };

    expect(zoomed_in_dataset(state, overview, 550, 400, 'panel-2')).toBe(-1);
    expect(zoomed_in_dataset(state, closer, 550, 400, 'panel-2')).toBe(2);
    expect(zoomed_in_dataset(state, closer, 550, 400, 'ortho')).toBe(-1);

    state.focus = jest.fn();
    jest.useFakeTimers();
    on_dataset_grid_view(viz_state, closer, 550, 400, 'panel-1');
    jest.advanceTimersByTime(500);
    expect(state.focus.mock.calls).toEqual([[1]]);
  });

  test('the portrait moved picks the dataset, not the portraits replaying it', async () => {
    const viz_state = await ini_stacked();
    const state = viz_state.dataset_grid;
    const overview = dataset_grid_view(state, 550, 400);
    const closer = { ...overview, zoom: overview.zoom + 1 };
    const wheel = { isZooming: true, isPanning: true };
    const replay = { inTransition: true, isZooming: false };

    state.focus = jest.fn();
    jest.useFakeTimers();
    // A wheel in portrait 1, then the transitions the others replay (2 last).
    on_dataset_grid_view(viz_state, closer, 550, 400, 'panel-1', wheel);
    on_dataset_grid_view(viz_state, closer, 550, 400, 'panel-0', replay);
    on_dataset_grid_view(viz_state, closer, 550, 400, 'panel-2', replay);
    jest.advanceTimersByTime(500);
    expect(state.focus.mock.calls).toEqual([[1]]);

    // A later drag in portrait 2 moves the focus there.
    on_dataset_grid_view(viz_state, closer, 550, 400, 'panel-2', {
      isDragging: true,
      isPanning: true,
    });
    on_dataset_grid_view(viz_state, closer, 550, 400, 'panel-1', replay);
    jest.advanceTimersByTime(500);
    expect(state.focus.mock.calls).toEqual([[1], [2]]);
  });

  test('a place saved in one dataset is drawn on it, whichever is in focus', async () => {
    const viz_state = await ini();
    const state = viz_state.dataset_grid;
    // A place in the third dataset (u2), in its own coordinates: as far from
    // that dataset's center as it is drawn, whichever dataset is in focus.
    const place = [120, 80];
    const from_center = () => {
      const [dx, dy] = dataset_shift(viz_state, 2);
      const [cx, cy] = dataset_center(state, state.entries[2]);
      return [place[0] + dx - cx, place[1] + dy - cy];
    };
    // Not the one in focus: it is drawn beside it, and so is the place.
    expect(dataset_shift(viz_state, 0)).toEqual([0, 0]);
    expect(dataset_shift(viz_state, 2)).not.toEqual([0, 0]);
    const beside = from_center();

    viz_state.show_dataset(2);
    refocus_dataset_grid(viz_state);
    // In focus: at its own coordinates.
    expect(dataset_shift(viz_state, 2)).toEqual([0, 0]);
    expect(from_center()).toEqual(beside);
    // A dataset the Landscape does not have, or no datasets side by side.
    expect(dataset_shift(viz_state, 7)).toEqual([0, 0]);
    expect(dataset_shift({ obs_store: {} }, 1)).toEqual([0, 0]);
  });

  test('a new focus moves every dataset to its center, and the camera by as much', async () => {
    const viz_state = await ini_stacked();
    const state = viz_state.dataset_grid;

    viz_state.show_dataset(2);
    const shift = refocus_dataset_grid(viz_state);

    expect(shift).toEqual([-300, -50]);
    state.entries.forEach((entry) => {
      expect(dataset_center(state, entry)).toEqual([200, 250]);
    });
  });
});

describe('cells', () => {
  const entry_with_cells = (index, names) => ({
    index,
    url: `u${index}`,
    label: `P${index}`,
    dimensions: { width: 10, height: 10 },
    cells: {
      cats: {
        cell_names_array: names,
        cell_name_to_index_map: new Map(names.map((name, i) => [name, i])),
      },
      count: names.length,
    },
  });

  test("an AnnData covering every dataset gives each dataset's categories", () => {
    const viz_state = make_viz_state();
    viz_state.cells_by_dataset = {
      meta_cell: [{}, { a: ['1', 'T'], b: ['2', 'B'] }],
    };
    const entry = entry_with_cells(1, ['a', 'b', 'c']);

    expect(dataset_categories(viz_state, entry)).toEqual(['1', '2', 'N.A.']);
    viz_state.cats.inst_cell_attr = 'type';
    expect(dataset_categories(viz_state, entry)).toEqual(['T', 'B', 'N.A.']);
  });

  test("cells take the focused dataset's colors and selection", () => {
    const viz_state = make_viz_state();
    viz_state.cells_by_dataset = { meta_cell: [{}, { a: ['1'], b: ['2'] }] };
    const entry = entry_with_cells(1, ['a', 'b', 'c']);
    const state = { token: 0, retry_timers: new Set(), redraw: jest.fn() };

    let colors = dataset_cell_colors(state, entry, viz_state);
    expect(color_at(colors, 0)).toEqual([...RED, 255]);
    expect(color_at(colors, 1)).toEqual([...GREEN, 255]);
    expect(color_at(colors, 2)).toEqual([0, 0, 0, 0]);

    viz_state.cats.selected_cats = ['2'];
    colors = dataset_cell_colors(state, entry, viz_state);
    expect(color_at(colors, 0)).toEqual([0, 0, 0, 0]);
    expect(color_at(colors, 1)).toEqual([...GREEN, 255]);

    // Cells highlighted by name are the focused dataset's: none here.
    viz_state.cats.selected_cats = [];
    viz_state.highlighted_cells = new Set(['a']);
    colors = dataset_cell_colors(state, entry, viz_state);
    expect(colors.every((value) => value === 0)).toBe(true);
  });

  // One AnnData over two datasets with no cell type in common, shown by that
  // attribute: every category has a color, whichever dataset is in focus.
  test('a category only another dataset has is drawn there, in its color', () => {
    const groups = [
      { a: ['1', 'B'], b: ['1', 'T'] },
      { c: ['2', 'NK'], d: ['2', 'Mono'], e: ['2', 'NK'] },
    ];
    const names = [
      ['a', 'b'],
      ['c', 'd', 'e'],
    ];
    const model_state = { cell_attr_colors: { type: { Mono: '#00ff00' } } };
    const viz_state = make_viz_state({ urls: ['u0', 'u1'] });
    viz_state.cells_by_dataset = { meta_cell: groups };
    viz_state.model = { get: (key) => model_state[key] };
    const entries = names.map((cell_names, index) =>
      entry_with_cells(index, cell_names)
    );
    const state = {
      token: 0,
      retry_timers: new Set(),
      redraw: jest.fn(),
      entries,
    };
    // What switch_dataset leaves: the focused dataset's rows, shown by cluster.
    const show = (index) => {
      viz_state.show_dataset(index);
      reset_cell_attribute(viz_state.cats);
      Object.assign(viz_state.cats, {
        has_meta_cell: true,
        cell_names_array: names[index],
        meta_cell: groups[index],
        cell_cats: names[index].map((name) => groups[index][name][0]),
      });
    };
    // The colors a dataset beside the focused one is drawn in, by cell.
    const drawn = (index) => {
      const colors = dataset_cell_colors(state, entries[index], viz_state);
      return names[index].map((_name, i) => color_at(colors, i));
    };

    show(0);
    set_cell_attribute(viz_state, 'type');
    const palette = { ...viz_state.cats.color_dict_cluster };
    // NK and Mono are in the other dataset only: its cells are all drawn.
    expect(drawn(1)).toEqual([
      [...palette.NK, 255],
      [...GREEN, 255],
      [...palette.NK, 255],
    ]);
    expect(palette.NK).toHaveLength(3);
    // Its counts are the focused dataset's own.
    expect(viz_state.cats.cluster_counts.map(({ name }) => name)).toEqual([
      'B',
      'T',
    ]);

    // The other dataset in focus, shown by the attribute again: the first
    // one's cells are drawn in the colors they had.
    show(1);
    set_cell_attribute(viz_state, 'type');
    expect(viz_state.cats.color_dict_cluster).toEqual(palette);
    expect(drawn(0)).toEqual([
      [...palette.B, 255],
      [...palette.T, 255],
    ]);
    expect(viz_state.cats.cluster_counts.map(({ name }) => name)).toEqual([
      'NK',
      'Mono',
    ]);

    // A category of another dataset can be selected: only its cells stay.
    viz_state.cats.selected_cats = ['T'];
    expect(drawn(0)).toEqual([
      [0, 0, 0, 0],
      [...palette.T, 255],
    ]);
  });

  test("selected genes' expression loads for each dataset, once", async () => {
    set_expression({ u1: { OLFM4: { a: 0, b: 3, c: 15 } } });
    const viz_state = make_viz_state();
    Object.assign(viz_state.cats, { cat: 'OLFM4', cell_exp_genes: ['OLFM4'] });
    viz_state.genes = { meta_gene: {} };
    const entry = entry_with_cells(1, ['a', 'b', 'c']);
    const state = {
      token: 0,
      retry_timers: new Set(),
      redraw: jest.fn(),
      entries: [{}, entry],
    };

    // Nothing drawn while it loads, and one request however often it is asked.
    expect(
      dataset_cell_colors(state, entry, viz_state).every((v) => v === 0)
    ).toBe(true);
    dataset_cell_colors(state, entry, viz_state);
    expect(expression_fetches()).toBe(1);
    expect(shims.get_arrow_table.mock.calls[0][0]).toBe('u1/cbg/OLFM4.parquet');

    expect(entry.expression.loading).toBe(true);
    await flush();
    expect(state.redraw).toHaveBeenCalled();
    expect(entry.expression.loading).toBe(false);
    // Its raw values are kept: opacity is worked out when it is drawn.
    expect(Array.from(entry.expression.raw)).toEqual([0, 3, 15]);
    const colors = dataset_cell_colors(state, entry, viz_state);
    expect(color_at(colors, 0)).toEqual([0, 0, 0, 0]);
    expect(color_at(colors, 1)).toEqual([255, 0, 0, 128]);
    expect(color_at(colors, 2)).toEqual([255, 0, 0, 255]);
    expect(expression_fetches()).toBe(1);
  });

  // A failed request is not a gene without expression: nothing is kept of it
  // (no zeros that would pass for loaded), and it is asked for again.
  test('expression that fails to load is not kept, and is asked for again after a while', async () => {
    const viz_state = make_viz_state();
    Object.assign(viz_state.cats, { cat: 'OLFM4', cell_exp_genes: ['OLFM4'] });
    viz_state.genes = { meta_gene: {} };
    const entry = entry_with_cells(1, ['a', 'b', 'c']);
    const state = {
      token: 0,
      retry_timers: new Set(),
      redraw: jest.fn(),
      entries: [{}, entry],
    };
    set_expression({ u1: { OLFM4: { c: 15 } } });
    const recover = fail_requests(['u1/cbg/OLFM4.parquet']);
    jest.useFakeTimers();

    dataset_cell_colors(state, entry, viz_state);
    expect(entry.expression.loading).toBe(true);
    await settle();
    // No longer loading, nothing to draw of it, and no max of zero.
    expect(state.redraw).toHaveBeenCalledTimes(1);
    expect(state.token).toBe(0);
    expect(entry.expression).toBeNull();
    expect(entry.expression_max).toBeUndefined();
    expect(entry.expression_failed).toMatchObject({
      key: 'OLFM4',
      attempts: 1,
      message: expect.stringContaining('503'),
    });
    expect(shared_expression_max(state, viz_state)).toBeNull();
    expect(dataset_loading(state, entry, viz_state)).toBe(false);
    // Its cells are blank meanwhile, and coloring them again does not ask at
    // once (another dataset arriving recolors every dataset).
    const blank = dataset_cell_colors(state, entry, viz_state);
    expect(color_at(blank, 2)).toEqual([0, 0, 0, 0]);
    expect(expression_fetches()).toBe(1);
    expect(expression_lag(state, viz_state, ['OLFM4'])).toEqual({
      loading: [],
      failed: ['P1'],
    });

    // After a while it is asked for again, by coloring its cells again.
    recover();
    jest.advanceTimersByTime(3000);
    expect(state.token).toBe(1);
    expect(state.redraw).toHaveBeenCalledTimes(2);
    dataset_cell_colors(state, entry, viz_state);
    expect(expression_fetches()).toBe(2);
    await settle();
    expect(entry.expression_failed).toBeNull();
    expect(state.token).toBe(2);
    const colors = dataset_cell_colors(state, entry, viz_state);
    expect(color_at(colors, 2)).toEqual([255, 0, 0, 255]);
    expect(expression_fetches()).toBe(2);
    expect(expression_lag(state, viz_state, ['OLFM4'])).toEqual({
      loading: [],
      failed: [],
    });
  });

  test('a failing dataset is asked again twice on its own, then when the genes are selected again', async () => {
    const viz_state = make_viz_state();
    Object.assign(viz_state.cats, { cat: 'OLFM4', cell_exp_genes: ['OLFM4'] });
    viz_state.genes = { meta_gene: {} };
    const entry = entry_with_cells(1, ['a', 'b', 'c']);
    const state = {
      token: 0,
      retry_timers: new Set(),
      entries: [{}, entry],
    };
    // Redrawing colors the dataset's cells, as the Landscape's does.
    state.redraw = jest.fn(() => dataset_cell_colors(state, entry, viz_state));
    set_expression({ u1: { OLFM4: { c: 15 } } });
    const recover = fail_requests(['u1/cbg/OLFM4.parquet']);
    jest.useFakeTimers();

    dataset_cell_colors(state, entry, viz_state);
    await settle();
    jest.advanceTimersByTime(3000);
    await settle();
    expect(expression_fetches()).toBe(2);
    jest.advanceTimersByTime(10000);
    await settle();
    expect(expression_fetches()).toBe(3);
    expect(entry.expression_failed).toMatchObject({ attempts: 3 });
    // No more on its own, however long or often its cells are colored.
    jest.advanceTimersByTime(600000);
    state.token += 1;
    dataset_cell_colors(state, entry, viz_state);
    await settle();
    expect(expression_fetches()).toBe(3);
    expect(state.retry_timers.size).toBe(0);

    // Selecting the genes again asks afresh.
    recover();
    await load_expression_beside(state, viz_state, ['OLFM4']);
    expect(expression_fetches()).toBe(4);
    // (Redrawn since: its cells show the genes.)
    expect(entry.expression).toMatchObject({ key: 'OLFM4', max: 15 });
    expect(entry.expression_failed).toBeNull();
  });

  test('a retry is dropped once other genes are shown', async () => {
    const viz_state = make_viz_state();
    Object.assign(viz_state.cats, { cat: 'OLFM4', cell_exp_genes: ['OLFM4'] });
    viz_state.genes = { meta_gene: {} };
    const entry = entry_with_cells(1, ['a', 'b', 'c']);
    const state = {
      token: 0,
      retry_timers: new Set(),
      redraw: jest.fn(),
      entries: [{}, entry],
    };
    fail_requests(['u1/cbg/OLFM4.parquet']);
    jest.useFakeTimers();

    dataset_cell_colors(state, entry, viz_state);
    await settle();
    Object.assign(viz_state.cats, { cat: 'cluster', cell_exp_genes: ['MUC2'] });
    jest.advanceTimersByTime(3000);
    expect(state.token).toBe(0);
    expect(state.redraw).toHaveBeenCalledTimes(1);
  });
});

// Equal expression gets equal opacity in every dataset, whichever is in focus:
// full opacity is set by the largest (summed) expression in any of them.
describe('expression on one scale', () => {
  // The opacity toExpressionByte gives `exp` when `max` is drawn at full opacity.
  const byte = (exp, max) =>
    Math.round((Math.log1p(exp) / Math.log1p(max)) * 255);

  const named_cells = (names) => ({
    cell_names_array: names,
    cell_name_to_index_map: new Map(names.map((name, i) => [name, i])),
  });

  /**
   * Datasets side by side with their cells loaded (`{url: cell names}`), wired
   * as viz/landscape_ist.js wires them: the dataset in focus is the Landscape
   * itself, its expression in `viz_state.cats`; the others are drawn beside it
   * from their own raw values, and newly selected genes load in every dataset
   * before any shows them. `beside: false` leaves that wait out (as when it
   * ran out, or a dataset's cells arrive after the genes were selected): each
   * dataset then loads the genes when it is drawn. `wait_ms` is how long the
   * wait lasts at most.
   */
  const grid_of = (
    cells,
    { stacked = false, beside = true, wait_ms = undefined } = {}
  ) => {
    const urls = Object.keys(cells);
    const viz_state = make_viz_state({ urls });
    viz_state.genes = { meta_gene: {} };
    const entries = urls.map((url, index) => ({
      index,
      url,
      dimensions: { width: 10, height: 10 },
      cells: { cats: named_cells(cells[url]), count: cells[url].length },
    }));
    const { cats } = viz_state;
    const state = {
      token: 0,
      retry_timers: new Set(),
      entries,
      stacked,
      redraw: jest.fn(),
    };
    state.recolor_focused = jest.fn(() => rescale_cell_exp_array(cats));
    viz_state.dataset_grid = state;
    cats.shared_cell_exp_max = () => shared_expression_max(state, viz_state);
    if (beside) {
      cats.load_expression_beside = (genes) =>
        load_expression_beside(state, viz_state, genes, wait_ms);
    }
    let focus = 0;

    // What switch_dataset leaves: the dataset's URL and cells. Its expression
    // of the selected genes loads next (see select).
    const show = (index) => {
      focus = index;
      viz_state.show_dataset(index);
      viz_state.global_base_url = urls[index];
      Object.assign(cats, named_cells(cells[urls[index]]));
    };
    // Load genes' expression in the focused dataset, as selecting them does.
    const select = (genes) => {
      cats.cat = genes.join(' + ');
      return update_cell_exp_array(
        cats,
        viz_state.genes,
        viz_state.global_base_url,
        genes,
        'default',
        false,
        undefined
      );
    };
    // Each cell's opacity in a dataset: the focused dataset's from the
    // Landscape's own array, another's as its cells are drawn.
    const opacity = (index) => {
      if (index === focus) return Array.from(cats.cell_exp_array);
      const colors = dataset_cell_colors(state, entries[index], viz_state);
      return entries[index].cells.cats.cell_names_array.map(
        (_name, i) => colors[i * 4 + 3]
      );
    };
    // Draw every dataset once its expression has loaded: each one's opacities.
    const draw = async () => {
      urls.forEach((_url, index) => opacity(index));
      await flush();
      return urls.map((_url, index) => opacity(index));
    };
    // Move the TRX slider (ui/sliders.js, set_cell_exp_scale).
    const set_trx = (percent) => {
      cats.cell_exp_scale = percent / 100;
      rescale_cell_exp_array(cats);
    };
    show(0);
    return { viz_state, state, entries, show, select, draw, set_trx };
  };

  // Dataset u0 reaches 100, u1 only 10; both have cells at 10.
  const UNEQUAL = {
    u0: { G: { a: 10, b: 100 } },
    u1: { G: { c: 10, d: 5 } },
  };
  const CELLS = { u0: ['a', 'b'], u1: ['c', 'd'] };

  test('equal expression gets equal opacity in datasets with different maxima', async () => {
    set_expression(UNEQUAL);
    const { viz_state, state, select, draw } = grid_of(CELLS);

    await select(['G']);
    const [focused, other] = await draw();

    expect(shared_expression_max(state, viz_state)).toBe(100);
    expect(focused).toEqual([byte(10, 100), 255]);
    expect(other).toEqual([byte(10, 100), byte(5, 100)]);
    expect(focused[0]).toBe(132);
    expect(other[0]).toBe(focused[0]);
    // The other dataset's smaller max left the focused dataset as it was.
    expect(state.recolor_focused).not.toHaveBeenCalled();
  });

  test('newly selected genes are shown once every dataset has them, on the scale they share', async () => {
    set_expression(UNEQUAL);
    const { viz_state, state, entries, show, select, draw } = grid_of(CELLS);
    // The focus is on the dataset with the smaller max.
    show(1);

    await select(['G']);
    // Its cells never showed the genes on its own max (10): the other
    // dataset's (100) was known before any dataset was colored.
    expect(Array.from(viz_state.cats.cell_exp_array)).toEqual([
      byte(10, 100),
      byte(5, 100),
    ]);
    expect(entries[0].expression).toMatchObject({ key: 'G', loading: false });
    expect(entries[0].next_expression).toBeNull();
    const [other, focused] = await draw();
    expect(focused).toEqual([byte(10, 100), byte(5, 100)]);
    expect(other).toEqual([byte(10, 100), 255]);
    expect(state.recolor_focused).not.toHaveBeenCalled();
    expect(expression_fetches()).toBe(2);
  });

  test('a larger max in a dataset that loads later scales the focused dataset again', async () => {
    set_expression(UNEQUAL);
    const { viz_state, state, show, select, draw } = grid_of(CELLS, {
      beside: false,
    });
    show(1);

    await select(['G']);
    // Until the other dataset's expression arrives, its own max is all it knows.
    expect(Array.from(viz_state.cats.cell_exp_array)).toEqual([
      255,
      byte(5, 10),
    ]);
    const [other, focused] = await draw();

    expect(state.recolor_focused).toHaveBeenCalledTimes(1);
    expect(focused).toEqual([byte(10, 100), byte(5, 100)]);
    expect(other).toEqual([byte(10, 100), 255]);
    expect(cell_exp_display_max(viz_state.cats)).toBe(100);
  });

  test('the TRX slider rescales every dataset, without another fetch', async () => {
    set_expression(UNEQUAL);
    const { select, draw, set_trx } = grid_of(CELLS);
    await select(['G']);
    await draw();
    const fetched = expression_fetches();
    expect(fetched).toBe(2);

    set_trx(150);
    let [focused, other] = await draw();
    expect(focused).toEqual([byte(10, 150), byte(100, 150)]);
    expect(other).toEqual([byte(10, 150), byte(5, 150)]);
    expect(focused[0]).toBe(122);
    expect(other[0]).toBe(122);

    set_trx(40);
    [focused, other] = await draw();
    // Expression past the slider's value is at full opacity in each.
    expect(focused).toEqual([byte(10, 40), 255]);
    expect(other).toEqual([byte(10, 40), byte(5, 40)]);

    set_trx(100);
    [focused, other] = await draw();
    expect(focused[0]).toBe(132);
    expect(other[0]).toBe(132);
    expect(expression_fetches()).toBe(fetched);
  });

  test('a change of focus leaves the scale as it was', async () => {
    set_expression(UNEQUAL);
    const { viz_state, state, entries, show, select, draw } = grid_of(CELLS);
    await select(['G']);
    const before = await draw();

    // The focus moves to the dataset with the smaller max. Until its
    // expression loads, the Landscape still holds the last dataset's: it is
    // not taken for the new one's.
    show(1);
    const last = viz_state.cats.cell_exp_raw;
    expect(shared_expression_max(state, viz_state)).toBe(100);
    expect(entries[1].expression_max.raw).not.toBe(last);
    expect(entries[1].expression_max.max).toBe(10);

    await select(['G']);
    const after = await draw();
    expect(shared_expression_max(state, viz_state)).toBe(100);
    expect(after).toEqual(before);
    expect(after[1][0]).toBe(132);

    // And back.
    show(0);
    await select(['G']);
    expect(await draw()).toEqual(before);
  });

  test('several genes are scaled by the largest per-cell sum in any dataset', async () => {
    // Sums: a 100 and b 10 in u0; c 10 and d 10 in u1.
    set_expression({
      u0: { G1: { a: 60, b: 10 }, G2: { a: 40 } },
      u1: { G1: { c: 4, d: 10 }, G2: { c: 6 } },
    });
    const { viz_state, state, show, select, draw } = grid_of(CELLS);

    await select(['G1', 'G2']);
    let [focused, other] = await draw();
    expect(shared_expression_max(state, viz_state)).toBe(100);
    expect(focused).toEqual([255, 132]);
    expect(other).toEqual([132, 132]);

    // The same with the other dataset in focus.
    show(1);
    await select(['G1', 'G2']);
    [focused, other] = await draw();
    expect(focused).toEqual([255, 132]);
    expect(other).toEqual([132, 132]);

    // One of the genes alone is another selection, with its own max.
    await select(['G1']);
    [focused, other] = await draw();
    expect(shared_expression_max(state, viz_state)).toBe(60);
    expect(focused).toEqual([255, byte(10, 60)]);
    expect(other).toEqual([byte(4, 60), byte(10, 60)]);
  });

  test('no expression draws no cells, in one dataset or in all', async () => {
    set_expression({
      u0: { G: { a: 0, b: 0 }, H: { a: 0, b: 0 } },
      u1: { G: { c: 0, d: 7 }, H: { c: 0 } },
    });
    const { viz_state, state, select, draw, set_trx } = grid_of(CELLS);

    // None in the focused dataset: the other's max sets the scale.
    await select(['G']);
    let [focused, other] = await draw();
    expect(focused).toEqual([0, 0]);
    expect(other).toEqual([0, 255]);
    expect(shared_expression_max(state, viz_state)).toBe(7);

    // None anywhere: no opacity, whatever the slider says.
    await select(['H']);
    [focused, other] = await draw();
    expect(shared_expression_max(state, viz_state)).toBe(0);
    expect(cell_exp_display_max(viz_state.cats)).toBe(0);
    expect(focused).toEqual([0, 0]);
    expect(other).toEqual([0, 0]);
    set_trx(150);
    [focused, other] = await draw();
    expect(focused).toEqual([0, 0]);
    expect(other).toEqual([0, 0]);
  });

  test('a load that other genes replaced is dropped', async () => {
    set_expression({
      u0: { OLD: { a: 1 }, NEW: { a: 10, b: 20 } },
      u1: { NEW: { c: 10, d: 20 } },
    });
    // The other dataset's first gene arrives late, with large values.
    let arrive;
    const late = new Promise((resolve) => {
      arrive = () => resolve({ cell_names: ['c', 'd'], cell_exp: [900, 1000] });
    });
    const fetch = shims.get_arrow_table.getMockImplementation();
    shims.get_arrow_table.mockImplementation((url) =>
      url === 'u1/cbg/OLD.parquet' ? late : fetch(url)
    );
    const { viz_state, state, entries, select, draw } = grid_of(CELLS, {
      beside: false,
    });

    await select(['OLD']);
    await draw();
    expect(entries[1].expression).toMatchObject({ key: 'OLD', loading: true });

    await select(['NEW']);
    const drawn = await draw();
    expect(drawn).toEqual([
      [byte(10, 20), 255],
      [byte(10, 20), 255],
    ]);
    const { token } = state;

    arrive();
    await flush();
    // Neither its values nor its max reach what is drawn.
    expect(entries[1].expression.key).toBe('NEW');
    expect(Array.from(entries[1].expression.raw)).toEqual([10, 20]);
    expect(entries[1].expression_max).toMatchObject({ key: 'NEW', max: 20 });
    expect(shared_expression_max(state, viz_state)).toBe(20);
    expect(state.token).toBe(token);
    expect(await draw()).toEqual(drawn);
  });

  test("portraits of datasets (a Yearbook's) share the scale too", async () => {
    set_expression({ ...UNEQUAL, u2: { G: { e: 10, f: 1000 } } });
    const { viz_state, state, select, draw, set_trx } = grid_of(
      { ...CELLS, u2: ['e', 'f'] },
      { stacked: true }
    );

    await select(['G']);
    let drawn = await draw();
    expect(shared_expression_max(state, viz_state)).toBe(1000);
    expect(drawn.map((dataset) => dataset[0])).toEqual([
      byte(10, 1000),
      byte(10, 1000),
      byte(10, 1000),
    ]);
    // The largest max came from another dataset, and was known before any
    // dataset was colored: the focused one was not scaled a second time.
    expect(state.recolor_focused).not.toHaveBeenCalled();

    set_trx(50);
    drawn = await draw();
    expect(drawn.map((dataset) => dataset[0])).toEqual([
      byte(10, 500),
      byte(10, 500),
      byte(10, 500),
    ]);
  });
});

describe('layers', () => {
  const focused_layers = () => ({
    image_layers: [
      new TileLayer({ id: 'image-DAPI-op5', imageButtonName: 'DAPI' }),
      new TileLayer({
        id: 'image-BOUND-op2',
        imageButtonName: 'BOUND',
        visible: false,
      }),
    ],
    background_layer: { props: { visible: true } },
    image_source: 'primary',
    cell_layer: new Layer({ id: 'cell-layer', data: { length: 0 } }),
  });

  const joint_viz_state = async () => {
    const viz_state = await ini();
    viz_state.cells_by_dataset = {
      meta_cell: [{}, { a: ['1'] }, { c: ['2'] }],
    };
    viz_state.dataset_grid.redraw = jest.fn();
    viz_state.dataset_grid.focus = jest.fn();
    viz_state.dataset_grid.select_category = jest.fn();
    return viz_state;
  };

  test("the other datasets show the focused dataset's image channels", async () => {
    const viz_state = await joint_viz_state();
    const state = viz_state.dataset_grid;
    const layers_obj = focused_layers();
    const out = dataset_grid_layers(viz_state, layers_obj);

    expect(state.entries[0].images).toBeNull();
    expect(out.backgrounds).toHaveLength(2);
    expect(out.backgrounds[0].props.modelMatrix).toEqual(
      dataset_matrix(state, state.entries[1], 0)
    );
    const channels = out.images.map((layer) => [
      layer.props.imageButtonName,
      layer.props.visible,
      layer.props.imageLevel,
    ]);
    expect(channels).toEqual([
      ['DAPI', true, 5],
      ['BOUND', false, 2],
      ['DAPI', true, 5],
      ['BOUND', false, 2],
    ]);
    expect(out.labels.props.data.map(out.labels.props.getText)).toEqual([
      'P1',
      'P2',
      'P3',
    ]);

    // Drawn again unchanged: the same layers.
    const again = dataset_grid_layers(viz_state, layers_obj);
    again.backgrounds.forEach((layer, i) => {
      expect(layer).toBe(out.backgrounds[i]);
    });
    again.images.forEach((layer, i) => {
      expect(layer).toBe(out.images[i]);
    });
  });

  test("cells load, then draw in place, and a click selects the cell's cluster", async () => {
    const viz_state = await joint_viz_state();
    const state = viz_state.dataset_grid;
    const layers_obj = focused_layers();

    expect(dataset_grid_layers(viz_state, layers_obj).cells).toEqual([]);
    expect(shims.get_arrow_table.mock.calls.map((c) => c[0])).toEqual([
      'u1/cell_metadata.parquet',
      'u2/cell_metadata.parquet',
    ]);
    await Promise.all(state.entries.map((entry) => entry.cells_request));
    expect(state.redraw).toHaveBeenCalled();

    const { cells } = dataset_grid_layers(viz_state, layers_obj);
    expect(cells.map((layer) => layer.id)).toEqual([
      'dataset-cells-1',
      'dataset-cells-2',
    ]);
    expect(cells[0].props.modelMatrix).toBe(state.entries[1].images.matrix);
    const fill = cells[0].props.data.attributes.getFillColor.value;
    expect(color_at(fill, 0)).toEqual([...RED, 255]);
    expect(color_at(fill, 1)).toEqual([0, 0, 0, 0]);
    // One AnnData names every dataset's clusters: the first click on another
    // dataset's cell selects its cluster, and nothing has to take focus first.
    cells[1].props.onClick({ index: 0 });
    expect(state.select_category).toHaveBeenCalledWith('2');
    expect(state.focus).not.toHaveBeenCalled();
    // A click that hit no cell selects nothing.
    cells[1].props.onClick({ index: -1 });
    expect(state.select_category).toHaveBeenCalledTimes(1);

    // Kept until something changes.
    const again = dataset_grid_layers(viz_state, layers_obj).cells;
    expect(again[0].props.data).toBe(cells[0].props.data);
  });

  test("the TRX slider and a new max remake the other datasets' cell colors", async () => {
    set_expression({
      u1: { G: { a: 10, b: 100 } },
      u2: { G: { c: 10 } },
    });
    const viz_state = await joint_viz_state();
    const state = viz_state.dataset_grid;
    viz_state.genes = { meta_gene: {} };
    const layers_obj = focused_layers();
    dataset_grid_layers(viz_state, layers_obj);
    await Promise.all(state.entries.map((entry) => entry.cells_request));
    const opacities = () =>
      dataset_grid_layers(viz_state, layers_obj).cells.map((layer) =>
        Array.from(layer.props.data.attributes.getFillColor.value).filter(
          (_value, i) => i % 4 === 3
        )
      );

    Object.assign(viz_state.cats, { cat: 'G', cell_exp_genes: ['G'] });
    opacities();
    await flush();
    // Cells at 10 in a dataset reaching 100 and in one reaching 10.
    expect(opacities()).toEqual([
      [132, 255],
      [132, 0],
    ]);
    // Kept until the scale changes.
    const kept = dataset_grid_layers(viz_state, layers_obj).cells;
    expect(dataset_grid_layers(viz_state, layers_obj).cells[0].props.data).toBe(
      kept[0].props.data
    );

    viz_state.cats.cell_exp_scale = 1.5;
    expect(opacities()).toEqual([
      [122, 235],
      [122, 0],
    ]);

    // The dataset in focus turns out to reach 1000.
    viz_state.global_base_url = 'u0';
    Object.assign(viz_state.cats, {
      cell_exp_scale: 1,
      cell_exp_url: 'u0',
      cell_exp_raw: new Float64Array([1000]),
    });
    expect(opacities().map(([first]) => first)).toEqual([89, 89]);
  });

  test('with clusters of its own, a clicked dataset takes focus, then its cluster is selected', async () => {
    const viz_state = await ini();
    const state = viz_state.dataset_grid;
    const entry = state.entries[1];
    entry.cells = { cats: { cell_names_array: ['a', 'b'] }, count: 2 };
    entry.own = { cell_cats: ['3', '4'], colors: {} };
    const order = [];
    state.focus = jest.fn(async (index) => {
      order.push('focus');
      viz_state.show_dataset(index);
    });
    state.select_category = jest.fn(() => order.push('select'));

    await on_dataset_cell_click(state, entry, viz_state, { index: 1 });

    expect(state.focus).toHaveBeenCalledWith(1);
    expect(state.select_category).toHaveBeenCalledWith('4');
    expect(order).toEqual(['focus', 'select']);

    // A focus that did not happen (another one was under way) selects nothing.
    state.select_category.mockClear();
    state.focus = jest.fn(async () => {});
    await on_dataset_cell_click(state, state.entries[2], viz_state, {
      index: 0,
    });
    expect(state.select_category).not.toHaveBeenCalled();
  });

  test('without a joint AnnData, each dataset shows its own clusters', async () => {
    const viz_state = await ini({ urls: ['u0', 'u1'] }, [1, 2]);
    const state = viz_state.dataset_grid;
    state.redraw = jest.fn();
    const layers_obj = focused_layers();

    dataset_grid_layers(viz_state, layers_obj);
    await state.entries[1].cells_request;
    const { cells } = dataset_grid_layers(viz_state, layers_obj);
    const fill = cells[0].props.data.attributes.getFillColor.value;

    expect(dataset_categories(viz_state, state.entries[1])).toEqual(['3', '4']);
    expect(color_at(fill, 0)).toEqual([...BLUE, 255]);
    expect(color_at(fill, 1)).toEqual([...RED, 255]);
  });

  test('none outside the spatial view, and made again on return', async () => {
    const viz_state = await joint_viz_state();
    const state = viz_state.dataset_grid;
    const layers_obj = focused_layers();
    const before = dataset_grid_layers(viz_state, layers_obj);

    viz_state.view.umap = true;
    const umap = dataset_grid_layers(viz_state, layers_obj);
    expect(umap.backgrounds).toEqual([]);
    expect(umap.labels).toBeNull();
    expect(state.entries.every((entry) => entry.images === null)).toBe(true);

    // deck.gl finalized the layers that left; new ones take their place.
    viz_state.view.umap = false;
    const after = dataset_grid_layers(viz_state, layers_obj);
    expect(after.backgrounds[0]).not.toBe(before.backgrounds[0]);
    expect(after.backgrounds[0].id).not.toBe(before.backgrounds[0].id);
  });
});

describe('tooltip', () => {
  test("another dataset's cell: its name, dataset and category", async () => {
    const viz_state = await ini();
    viz_state.cells_by_dataset = { meta_cell: [{}, { b: ['2'] }] };
    const entry = viz_state.dataset_grid.entries[1];
    entry.cells = { cats: { cell_names_array: ['a', 'b'] }, count: 2 };
    const info = { layer: { props: { datasetIndex: 1 } }, index: 1 };

    expect(dataset_tooltip_html(viz_state, info, String)).toBe(
      '<div>cell: b</div><div>dataset: P2</div><div>leiden: 2</div>'
    );
    expect(
      dataset_tooltip_html(viz_state, { ...info, index: -1 }, String)
    ).toBe('');
  });

  test('datasets go by their label, else their short label', async () => {
    const viz_state = await ini({
      base_urls: [
        { url: 'u0', short_label: 'S1' },
        { url: 'u1' },
        { url: 'u2', label: 'Third', short_label: 'DS-3' },
      ],
    });
    expect(viz_state.dataset_grid.entries.map((entry) => entry.label)).toEqual([
      'S1',
      'DS-2',
      'Third',
    ]);
  });
});

// Newly selected genes are shown once their expression has loaded in every
// dataset: until then each dataset keeps the colors it had, under a loading
// mark while its own expression loads.
describe('genes are shown once every dataset has loaded them', () => {
  const named_cells = (names) => ({
    cell_names_array: names,
    cell_name_to_index_map: new Map(names.map((name, i) => [name, i])),
  });
  const byte = (exp, max) =>
    Math.round((Math.log1p(exp) / Math.log1p(max)) * 255);
  const CELLS = { u0: ['a', 'b'], u1: ['c', 'd'], u2: ['e', 'f'] };

  // Three datasets with their cells loaded, u0 in focus; the tables named in
  // `late` arrive when their `arrive()` is called.
  const grid_of = (late = [], { wait_ms = undefined } = {}) => {
    const urls = Object.keys(CELLS);
    const viz_state = make_viz_state({ urls });
    viz_state.genes = { meta_gene: {} };
    viz_state.global_base_url = 'u0';
    const { cats } = viz_state;
    Object.assign(cats, named_cells(CELLS.u0), {
      // Every dataset's cells are of cluster 1 (red) or 2 (green).
      cell_cats: ['1', '2'],
    });
    viz_state.cells_by_dataset = null;
    const entries = urls.map((url, index) => ({
      index,
      url,
      label: `P${index + 1}`,
      dimensions: { width: 10, height: 10 },
      cells: { cats: named_cells(CELLS[url]), count: 2 },
      own: { cell_cats: ['1', '2'], colors: { 1: RED, 2: GREEN } },
    }));
    const state = {
      token: 0,
      retry_timers: new Set(),
      entries,
      redraw: jest.fn(),
    };
    state.recolor_focused = jest.fn(() => rescale_cell_exp_array(cats));
    viz_state.dataset_grid = state;
    cats.shared_cell_exp_max = () => shared_expression_max(state, viz_state);
    cats.load_expression_beside = (genes) =>
      load_expression_beside(state, viz_state, genes, wait_ms);

    const arrive = {};
    const fetch = shims.get_arrow_table.getMockImplementation();
    const held = Object.fromEntries(
      late.map((url) => [
        url,
        new Promise((resolve, reject) => {
          arrive[url] = () => fetch(url).then(resolve, reject);
        }),
      ])
    );
    shims.get_arrow_table.mockImplementation((url) => held[url] ?? fetch(url));

    // Select genes as select_genes does: named at once, shown once loaded.
    const select = (genes) => {
      cats.cat = genes.join(' + ');
      return update_cell_exp_array(
        cats,
        viz_state.genes,
        'u0',
        genes,
        'default',
        false,
        undefined
      );
    };
    // A dataset's cells as drawn: [r, g, b, a] each.
    const drawn = (index) => {
      const colors = dataset_cell_colors(state, entries[index], viz_state);
      return [0, 1].map((cell) => color_at(colors, cell));
    };
    const loading = () =>
      entries.map((entry) => dataset_loading(state, entry, viz_state));
    return { viz_state, state, entries, cats, select, drawn, loading, arrive };
  };

  const CLUSTERS = [
    [...RED, 255],
    [...GREEN, 255],
  ];

  test('each dataset keeps its colors, under a mark while it loads, until the last has loaded', async () => {
    set_expression({
      u0: { G: { a: 10, b: 20 } },
      u1: { G: { c: 10, d: 100 } },
      u2: { G: { e: 10, f: 1000 } },
    });
    const { state, entries, cats, select, drawn, loading, arrive } = grid_of([
      'u1/cbg/G.parquet',
      'u2/cbg/G.parquet',
    ]);
    expect(awaiting_expression(cats)).toBe(false);
    expect(drawn(1)).toEqual(CLUSTERS);

    let shown = false;
    const selected = select(['G']).then((applied) => {
      shown = applied;
    });
    // Every dataset loads at once: the focused one's mark is its own
    // (cats.loading_genes), the others' their loads'.
    expect(cats.loading_genes).toBe(1);
    expect(loading()).toEqual([true, true, true]);
    expect(expression_fetches()).toBe(3);
    await flush();

    // The focused dataset's has arrived, and waits for the others'.
    expect(cats.loading_genes).toBe(0);
    expect(loading()).toEqual([false, true, true]);
    expect(awaiting_expression(cats)).toBe(true);
    expect(shown).toBe(false);
    expect(cats.cell_exp_array).toBeUndefined();
    expect(drawn(1)).toEqual(CLUSTERS);
    expect(drawn(2)).toEqual(CLUSTERS);

    arrive['u1/cbg/G.parquet']();
    await flush();
    // One more has loaded: its mark goes, and nothing is colored yet, on a
    // scale the last dataset would change.
    expect(loading()).toEqual([false, false, true]);
    expect(state.redraw).toHaveBeenCalled();
    expect(shown).toBe(false);
    expect(entries[1].next_expression).toMatchObject({ key: 'G', max: 100 });
    expect(entries[1].expression ?? null).toBeNull();
    expect(drawn(1)).toEqual(CLUSTERS);

    arrive['u2/cbg/G.parquet']();
    await selected;
    // All at once, on the largest max of the three.
    expect(shown).toBe(true);
    expect(loading()).toEqual([false, false, false]);
    expect(awaiting_expression(cats)).toBe(false);
    expect(Array.from(cats.cell_exp_array)).toEqual([
      byte(10, 1000),
      byte(20, 1000),
    ]);
    expect(drawn(1).map((color) => color[3])).toEqual([
      byte(10, 1000),
      byte(100, 1000),
    ]);
    expect(drawn(2).map((color) => color[3])).toEqual([byte(10, 1000), 255]);
    expect(state.recolor_focused).not.toHaveBeenCalled();
    expect(expression_fetches()).toBe(3);
  });

  test('other genes meanwhile: the ones shown stay, on their scale, until the new ones have loaded', async () => {
    set_expression({
      u0: { G: { a: 10, b: 20 }, H: { a: 1, b: 2 } },
      u1: { G: { c: 10, d: 100 }, H: { c: 3, d: 4 } },
      u2: { G: { e: 10, f: 50 }, H: { e: 5, f: 8 } },
    });
    const { viz_state, state, cats, select, drawn, arrive } = grid_of([
      'u2/cbg/H.parquet',
    ]);
    await select(['G']);
    const before = [drawn(1), drawn(2)];
    expect(before[0].map((color) => color[3])).toEqual([byte(10, 100), 255]);

    const selected = select(['H']);
    await flush();
    // H has loaded in two datasets; all three still show G, scaled as it was.
    expect(awaiting_expression(cats)).toBe(true);
    expect(shared_expression_max(state, viz_state)).toBe(100);
    expect([drawn(1), drawn(2)]).toEqual(before);
    expect(Array.from(cats.cell_exp_array)).toEqual([
      byte(10, 100),
      byte(20, 100),
    ]);

    arrive['u2/cbg/H.parquet']();
    await selected;
    expect(shared_expression_max(state, viz_state)).toBe(8);
    expect(Array.from(cats.cell_exp_array)).toEqual([byte(1, 8), byte(2, 8)]);
    expect(drawn(1).map((color) => color[3])).toEqual([byte(3, 8), byte(4, 8)]);
    expect(drawn(2).map((color) => color[3])).toEqual([byte(5, 8), 255]);
    expect(state.recolor_focused).not.toHaveBeenCalled();
  });

  test('genes selected while others load replace them', async () => {
    set_expression({
      u0: { OLD: { a: 1 }, NEW: { a: 10, b: 20 } },
      u1: { OLD: { c: 900, d: 1000 }, NEW: { c: 10, d: 20 } },
      u2: { OLD: { e: 1 }, NEW: { e: 5 } },
    });
    const { viz_state, state, entries, cats, select, drawn, arrive } = grid_of([
      'u1/cbg/OLD.parquet',
    ]);
    const old = select(['OLD']);
    await flush();
    expect(entries[1].next_expression).toMatchObject({ key: 'OLD' });

    expect(await select(['NEW'])).toBe(true);
    expect(Array.from(cats.cell_exp_array)).toEqual([byte(10, 20), 255]);
    const shown = [drawn(1), drawn(2)];
    const { token } = state;

    // The first selection's late dataset: neither its values nor its max
    // reach what is drawn, and its selection is not the one shown.
    arrive['u1/cbg/OLD.parquet']();
    expect(await old).toBe(false);
    expect(entries[1].expression).toMatchObject({ key: 'NEW', max: 20 });
    expect(entries[1].next_expression).toBeNull();
    expect(shared_expression_max(state, viz_state)).toBe(20);
    expect(state.token).toBe(token);
    expect([drawn(1), drawn(2)]).toEqual(shown);
  });

  test('a dataset without the genes does not hold the others back', async () => {
    // u1 has no table for G (a 404): it has no expression of it.
    set_expression({
      u0: { G: { a: 10, b: 20 } },
      u2: { G: { e: 10, f: 40 } },
    });
    const { viz_state, state, entries, cats, select, drawn, loading } =
      grid_of();

    expect(await select(['G'])).toBe(true);
    expect(shared_expression_max(state, viz_state)).toBe(40);
    expect(Array.from(cats.cell_exp_array)).toEqual([
      byte(10, 40),
      byte(20, 40),
    ]);
    expect(drawn(2).map((color) => color[3])).toEqual([byte(10, 40), 255]);
    // The dataset without them shows none of its cells: that is its answer,
    // loaded like any other, and not asked for again.
    const fetched = expression_fetches();
    expect(drawn(1).map((color) => color[3])).toEqual([0, 0]);
    expect(entries[1].expression).toMatchObject({ key: 'G', max: 0 });
    expect(entries[1].expression_failed ?? null).toBeNull();
    expect(expression_fetches()).toBe(fetched);
    expect(expression_lag(state, viz_state, ['G'])).toEqual({
      loading: [],
      failed: [],
    });
    await flush();
    expect(loading()).toEqual([false, false, false]);
  });

  test('a dataset whose request fails does not hold the others back, and recovers', async () => {
    set_expression({
      u0: { G: { a: 10, b: 20 } },
      u1: { G: { c: 10, d: 100 } },
      u2: { G: { e: 10, f: 40 } },
    });
    const { viz_state, state, entries, cats, select, drawn, loading } =
      grid_of();
    const recover = fail_requests(['u1/cbg/G.parquet']);
    jest.useFakeTimers();

    expect(await select(['G'])).toBe(true);
    // Shown on the scale of the datasets that loaded: no zeros stand in for
    // the one that did not, and its max is not known as 0.
    expect(shared_expression_max(state, viz_state)).toBe(40);
    expect(drawn(2).map((color) => color[3])).toEqual([byte(10, 40), 255]);
    expect(drawn(1).map((color) => color[3])).toEqual([0, 0]);
    expect(entries[1].expression_max).toBeUndefined();
    expect(entries[1].expression_failed).toMatchObject({ key: 'G' });
    expect(expression_lag(state, viz_state, ['G'])).toEqual({
      loading: [],
      failed: ['P2'],
    });
    expect(loading()).toEqual([false, false, false]);
    const fetched = expression_fetches();

    // The request succeeds when asked again: its cells show the genes, and
    // its larger max scales every dataset again.
    recover();
    jest.advanceTimersByTime(3000);
    drawn(1);
    expect(expression_fetches()).toBe(fetched + 1);
    await settle();
    expect(shared_expression_max(state, viz_state)).toBe(100);
    expect(state.recolor_focused).toHaveBeenCalledTimes(1);
    expect(Array.from(cats.cell_exp_array)).toEqual([
      byte(10, 100),
      byte(20, 100),
    ]);
    expect(drawn(1).map((color) => color[3])).toEqual([byte(10, 100), 255]);
    expect(drawn(2).map((color) => color[3])).toEqual([
      byte(10, 100),
      byte(40, 100),
    ]);
    expect(expression_lag(state, viz_state, ['G'])).toEqual({
      loading: [],
      failed: [],
    });
  });

  test('the wait has a limit: a dataset that arrives after it is drawn then', async () => {
    set_expression({
      u0: { G: { a: 10, b: 20 } },
      u1: { G: { c: 10, d: 100 } },
      u2: { G: { e: 10, f: 15 } },
    });
    const { viz_state, state, entries, cats, select, drawn, loading, arrive } =
      grid_of(['u1/cbg/G.parquet'], { wait_ms: 20 });

    expect(await select(['G'])).toBe(true);
    // Shown without the dataset still loading: on the max of the other two.
    expect(Array.from(cats.cell_exp_array)).toEqual([byte(10, 20), 255]);
    expect(drawn(2).map((color) => color[3])).toEqual([
      byte(10, 20),
      byte(15, 20),
    ]);
    expect(entries[1].expression).toMatchObject({ key: 'G', loading: true });
    expect(drawn(1).map((color) => color[3])).toEqual([0, 0]);
    expect(loading()).toEqual([false, true, false]);
    expect(expression_fetches()).toBe(3);

    arrive['u1/cbg/G.parquet']();
    await flush();
    // Its larger max scales every dataset again.
    expect(state.recolor_focused).toHaveBeenCalledTimes(1);
    expect(shared_expression_max(state, viz_state)).toBe(100);
    expect(Array.from(cats.cell_exp_array)).toEqual([
      byte(10, 100),
      byte(20, 100),
    ]);
    expect(drawn(1).map((color) => color[3])).toEqual([byte(10, 100), 255]);
    expect(expression_fetches()).toBe(3);
  });

  test('nothing to wait for once every dataset has the genes, or none is drawn beside', async () => {
    set_expression({
      u0: { G: { a: 10, b: 20 } },
      u1: { G: { c: 10, d: 100 } },
      u2: { G: { e: 10, f: 15 } },
    });
    const { viz_state, state, entries, select } = grid_of();
    expect(load_expression_beside(state, viz_state, [])).toBeNull();
    await select(['G']);
    const fetched = expression_fetches();
    // A change of focus, the same genes again: each dataset's max is known.
    expect(load_expression_beside(state, viz_state, ['G'])).toBeNull();
    expect(expression_fetches()).toBe(fetched);

    // A dataset left out of the layout (its images failed) is not waited for.
    entries[1].dimensions = null;
    entries[2].error = new Error('404');
    expect(load_expression_beside(state, viz_state, ['H'])).toBeNull();
    expect(expression_fetches()).toBe(fetched);
  });

  test("a dataset's cells load first when it has none yet", async () => {
    set_expression({
      u0: { G: { a: 10, b: 20 } },
      u1: { G: { a: 10, b: 100 } },
      u2: { G: { c: 10, d: 15 } },
    });
    const { viz_state, state, entries, cats, select, loading } = grid_of();
    // u1's cells come from its cell metadata (TABLES); u2's fail to load.
    entries[1].cells = null;
    entries[2].cells = null;
    const fetch = shims.get_arrow_table.getMockImplementation();
    shims.get_arrow_table.mockImplementation((url) =>
      url === 'u2/cell_metadata.parquet'
        ? Promise.reject(new Error('404'))
        : fetch(url)
    );

    const selected = select(['G']);
    expect(loading()).toEqual([true, true, true]);
    expect(await selected).toBe(true);
    expect(entries[1].cells.count).toBe(2);
    expect(entries[2].error).toBeInstanceOf(Error);
    expect(entries[2].next_expression).toBeNull();
    expect(shared_expression_max(state, viz_state)).toBe(100);
    expect(Array.from(cats.cell_exp_array)).toEqual([
      byte(10, 100),
      byte(20, 100),
    ]);
    expect(loading()).toEqual([false, false, false]);
  });
});

describe('loading marks', () => {
  test('a dataset loads its cells, then genes; the focused one while it takes focus or loads genes', async () => {
    const viz_state = await ini();
    const state = viz_state.dataset_grid;
    const [focused, other, last] = state.entries;
    const loading = (entry) => dataset_loading(state, entry, viz_state);

    expect(state.entries.map(loading)).toEqual([false, false, false]);
    other.cells_request = new Promise(() => {});
    expect(loading(other)).toBe(true);
    other.cells = { cats: { cell_names_array: [] }, count: 0 };
    expect(loading(other)).toBe(false);
    other.expression = { key: 'OLFM4', values: null, loading: true };
    expect(loading(other)).toBe(true);
    // A dataset whose cells failed to load shows its images, without a mark.
    last.cells_request = new Promise(() => {});
    last.error = new Error('404');
    expect(loading(last)).toBe(false);

    viz_state.cats.loading_genes = 1;
    expect(loading(focused)).toBe(true);
    // Taking focus: the mark is on the dataset taking it.
    state.focusing = 2;
    expect(loading(focused)).toBe(false);
    expect(loading(last)).toBe(true);
  });

  test('a mark over each loading dataset, where it is drawn, following the camera', async () => {
    const viz_state = await ini();
    const state = viz_state.dataset_grid;
    const root = document.createElement('div');
    let scale = 0.5;
    const viewport = { project: ([x, y]) => [x * scale + 10, y * scale + 20] };
    const marks = make_dataset_loading_marks(root, viz_state, {
      getViewports: () => [viewport],
    });
    const shown = () => [...root.querySelectorAll('.loading-mark')];
    const box_of = () => shown()[0].parentElement.style;

    marks.update();
    expect(shown()).toHaveLength(0);

    const entry = state.entries[2];
    entry.cells_request = new Promise(() => {});
    marks.update();
    expect(shown()).toHaveLength(1);
    const [x, y] = dataset_center(state, entry);
    const [width, height] = entry.footprint;
    expect(dataset_screen_rect(state, entry, viewport)).toEqual([
      (x - width / 2) * 0.5 + 10,
      (y - height / 2) * 0.5 + 20,
      width * 0.5,
      height * 0.5,
    ]);
    expect(box_of().left).toBe(`${(x - width / 2) * 0.5 + 10}px`);
    expect(box_of().width).toBe(`${width * 0.5}px`);

    scale = 1;
    marks.update();
    expect(box_of().width).toBe(`${width}px`);
    expect(shims.show_loading).toHaveBeenCalledTimes(1);

    // None outside the spatial view (UMAP shows the focused dataset alone, and
    // another dataset's cells are not waited for there), nor once loaded.
    Object.assign(viewport, { width: 300, height: 200 });
    viz_state.view.umap = true;
    marks.update();
    expect(shown()).toHaveLength(0);
    // But genes just selected load in every dataset before they show, also in
    // UMAP: one mark over the view meanwhile.
    Object.assign(viz_state.cats, { cat: 'G', cell_exp_genes: [] });
    state.entries[1].cells = { cats: { cell_names_array: [] }, count: 0 };
    state.entries[1].next_expression = { key: 'G', loading: true };
    marks.update();
    expect(shown()).toHaveLength(1);
    expect(box_of()).toMatchObject({
      left: '0px',
      top: '0px',
      width: '300px',
      height: '200px',
    });
    state.entries[1].next_expression.loading = false;
    marks.update();
    expect(shown()).toHaveLength(0);
    Object.assign(viz_state.cats, { cat: 'cluster' });
    delete viewport.width;
    delete viewport.height;
    viz_state.view.umap = false;
    marks.update();
    expect(shown()).toHaveLength(1);
    entry.cells = { cats: { cell_names_array: [] }, count: 0 };
    marks.update();
    expect(shown()).toHaveLength(0);

    marks.remove();
    expect(root.children).toHaveLength(0);
  });

  test("in a Yearbook, a mark in each loading dataset's portrait", async () => {
    const viz_state = await ini_stacked();
    const state = viz_state.dataset_grid;
    const root = document.createElement('div');
    // Three portraits, 200 px wide each, side by side; every one frames the
    // same place (the datasets are stacked), from its own top left.
    const viewports = [0, 1, 2].map((index) => ({
      id: `panel-${index}`,
      x: 200 * index,
      y: 0,
      width: 200,
      height: 150,
      project: ([x, y]) => [x * 0.1 + 5, y * 0.1 + 5],
    }));
    const marks = make_dataset_loading_marks(root, viz_state, {
      getViewports: () => viewports,
    });
    const boxes = () =>
      [...root.querySelectorAll('.loading-mark')].map(
        (mark) => mark.parentElement.style
      );

    marks.update();
    expect(boxes()).toHaveLength(0);

    // The focused dataset's genes load, and two others' cells or genes.
    viz_state.cats.loading_genes = 1;
    state.entries[1].cells_request = new Promise(() => {});
    state.entries[2].cells = { cats: { cell_names_array: [] }, count: 0 };
    state.entries[2].next_expression = { key: 'G', loading: true };
    marks.update();
    expect(boxes()).toHaveLength(3);
    const lefts = boxes().map((box) => parseFloat(box.left));
    // Each in its own portrait.
    lefts.forEach((left, index) => {
      expect(left).toBeGreaterThanOrEqual(200 * index);
      expect(left).toBeLessThan(200 * (index + 1));
    });
    const rect = dataset_screen_rect(state, state.entries[2], viewports[2]);
    expect(rect[0]).toBe(lefts[2]);
    expect(rect[0] + rect[2]).toBeLessThanOrEqual(600);

    // One by one, as each has loaded.
    state.entries[2].next_expression.loading = false;
    marks.update();
    expect(boxes()).toHaveLength(2);
    viz_state.cats.loading_genes = 0;
    marks.update();
    expect(boxes()).toHaveLength(1);
    expect(parseFloat(boxes()[0].left)).toBeGreaterThanOrEqual(200);

    // A portrait deck.gl has no viewport for gets no mark.
    viewports.splice(1, 1);
    marks.update();
    expect(boxes()).toHaveLength(0);
    marks.remove();
  });

  test('no marks, and no error, from a deck without viewports yet (or finalized)', async () => {
    const viz_state = await ini();
    const root = document.createElement('div');
    // deck.gl's getViewports asserts its view manager, which it has only
    // between its device being ready and finalize().
    const marks = make_dataset_loading_marks(root, viz_state, {
      getViewports: () => {
        throw new Error('deck.gl: assertion failed.');
      },
    });
    viz_state.dataset_grid.entries[2].cells_request = new Promise(() => {});
    expect(() => marks.update()).not.toThrow();
    expect(root.querySelectorAll('.loading-mark')).toHaveLength(0);
    marks.remove();
  });

  test('zoomed in, a mark covers the part of its dataset in view; none out of view', async () => {
    const viz_state = await ini();
    const state = viz_state.dataset_grid;
    const [, middle, last] = state.entries;
    const [x, y] = dataset_center(state, middle);
    // A 400 x 300 map, zoomed in 10 times on the middle dataset's center.
    const viewport = {
      width: 400,
      height: 300,
      project: ([px, py]) => [(px - x) * 10 + 200, (py - y) * 10 + 150],
    };
    expect(dataset_screen_rect(state, middle, viewport)).toEqual([
      0, 0, 400, 300,
    ]);
    expect(dataset_screen_rect(state, last, viewport)[2]).toBe(0);

    const root = document.createElement('div');
    const marks = make_dataset_loading_marks(root, viz_state, {
      getViewports: () => [viewport],
    });
    middle.cells_request = new Promise(() => {});
    last.cells_request = new Promise(() => {});
    marks.update();
    expect(root.querySelectorAll('.loading-mark')).toHaveLength(1);
  });
});

// What the fixes for failed requests and for deadlines add up to, through the
// Landscape's own setters (apply_state, as viz/landscape_ist.js wires it) and
// its Snapshot API.
describe('genes through apply_state and Snapshots, with several datasets', () => {
  const byte = (exp, max) =>
    Math.round((Math.log1p(exp) / Math.log1p(max)) * 255);
  const CELLS = { u0: ['a', 'b'], u1: ['c', 'd'], u2: ['e', 'f'] };
  const named_cells = (names) => ({
    cell_names_array: names,
    cell_name_to_index_map: new Map(names.map((name, i) => [name, i])),
  });
  const observable = (value) => {
    const heard = new Set();
    return {
      get: () => value,
      set: (next) => {
        value = next;
        heard.forEach((hear) => hear(value));
      },
      subscribe: (hear) => {
        heard.add(hear);
        return () => heard.delete(hear);
      },
    };
  };

  // Three datasets side by side, u0 in focus, their cells loaded; the tables
  // named in `late` arrive when their `arrive()` is called.
  const landscape_of = (late = []) => {
    const urls = Object.keys(CELLS);
    const viz_state = make_viz_state({ urls });
    viz_state.global_base_url = 'u0';
    viz_state.seg = { version: 'default' };
    viz_state.vector_name_integer = false;
    viz_state.genes = {
      meta_gene: {},
      gene_names: ['G', 'H'],
      selected_genes: [],
    };
    Object.assign(viz_state.obs_store, {
      deck_check: observable({}),
      selected_genes: observable([]),
      selected_cats: observable([]),
    });
    const { cats } = viz_state;
    Object.assign(cats, named_cells(CELLS.u0), { cell_cats: ['1', '2'] });
    viz_state.cells_by_dataset = null;
    const entries = urls.map((url, index) => ({
      index,
      url,
      label: `P${index + 1}`,
      dimensions: { width: 10, height: 10 },
      cells: { cats: named_cells(CELLS[url]), count: 2 },
      own: { cell_cats: ['1', '2'], colors: { 1: RED, 2: GREEN } },
    }));
    const state = {
      token: 0,
      retry_timers: new Set(),
      entries,
      redraw: jest.fn(),
    };
    state.recolor_focused = jest.fn(() => rescale_cell_exp_array(cats));
    viz_state.dataset_grid = state;
    // As viz/landscape_ist.js wires a Landscape of several datasets.
    cats.shared_cell_exp_max = () => shared_expression_max(state, viz_state);
    cats.load_expression_beside = (genes) =>
      load_expression_beside(state, viz_state, genes);
    cats.on_expression_error = () => revert_gene_selection(viz_state);
    const apply_state = (changes, { timeout_ms = 30000 } = {}) =>
      wait_for_operation_by(
        viz_state,
        () =>
          apply_landscape_state(
            viz_state,
            { deck: {}, layers_obj: {}, size: { width: 100, height: 100 } },
            changes
          ),
        timeout_ms
      );

    const arrive = {};
    const fetch = shims.get_arrow_table.getMockImplementation();
    const held = Object.fromEntries(
      late.map((url) => [
        url,
        new Promise((resolve, reject) => {
          arrive[url] = () => fetch(url).then(resolve, reject);
        }),
      ])
    );
    shims.get_arrow_table.mockImplementation((url) => held[url] ?? fetch(url));
    const alpha = (index) => {
      const colors = dataset_cell_colors(state, entries[index], viz_state);
      return [0, 1].map((cell) => color_at(colors, cell)[3]);
    };
    return { viz_state, state, entries, cats, apply_state, arrive, alpha };
  };

  // What became of a promise, without waiting for it.
  const outcome_of = (promise) => {
    const outcome = { state: 'pending' };
    promise.then(
      (value) => Object.assign(outcome, { state: 'done', value }),
      (error) => Object.assign(outcome, { state: 'failed', error })
    );
    return outcome;
  };
  const G = {
    u0: { G: { a: 10, b: 20 } },
    u1: { G: { c: 10, d: 100 } },
    u2: { G: { e: 10, f: 40 } },
  };

  test("the wait for the datasets' expression is shorter than apply_state's time, whatever that is", () => {
    const viz_state = { operation_deadlines: new Map() };
    const now = 1000000;
    // No operation waits for an answer: the wait's own limit.
    expect(expression_wait_ms(viz_state, EXPRESSION_WAIT_MS, now)).toBe(
      EXPRESSION_WAIT_MS
    );
    // apply_state's default (30 s) leaves the wait whole, and time after it.
    expect(EXPRESSION_WAIT_MS).toBeLessThan(30000);
    viz_state.operation_deadlines.set({}, now + 30000);
    expect(expression_wait_ms(viz_state, EXPRESSION_WAIT_MS, now)).toBe(
      EXPRESSION_WAIT_MS
    );
    // Less time: the wait ends a fifth of it, and at least a second, early.
    viz_state.operation_deadlines.set({}, now + 10000);
    expect(expression_wait_ms(viz_state, EXPRESSION_WAIT_MS, now)).toBe(8000);
    viz_state.operation_deadlines.set({}, now + 3000);
    expect(expression_wait_ms(viz_state, EXPRESSION_WAIT_MS, now)).toBe(2000);
    viz_state.operation_deadlines.set({}, now + 400);
    expect(expression_wait_ms(viz_state, EXPRESSION_WAIT_MS, now)).toBe(0);
    // A deadline that has passed is its operation's failure already.
    expect(
      expression_wait_ms(
        { operation_deadlines: new Map([[{}, now - 1]]) },
        EXPRESSION_WAIT_MS,
        now
      )
    ).toBe(EXPRESSION_WAIT_MS);
  });

  test('a dataset that stalls: apply_state shows the others before its deadline, and says which still loads', async () => {
    set_expression(G);
    const { viz_state, state, cats, apply_state, arrive, alpha } = landscape_of(
      ['u1/cbg/G.parquet']
    );
    jest.useFakeTimers();

    const applied = outcome_of(apply_state({ genes: ['G'] }));
    await settle();
    // Waiting for P2: nothing shows the genes yet.
    expect(applied.state).toBe('pending');
    expect(awaiting_expression(cats)).toBe(true);
    jest.advanceTimersByTime(EXPRESSION_WAIT_MS - 1);
    await settle();
    expect(applied.state).toBe('pending');
    // The wait ends, 10 s before apply_state would be reported as timed out:
    // the datasets that loaded show the genes, on the scale they share.
    jest.advanceTimersByTime(1);
    await settle();
    expect(applied).toEqual({
      state: 'done',
      value: ['colored cells by G (still loading in P2)'],
    });
    expect(awaiting_expression(cats)).toBe(false);
    expect(Array.from(cats.cell_exp_array)).toEqual([
      byte(10, 40),
      byte(20, 40),
    ]);
    expect(alpha(2)).toEqual([byte(10, 40), 255]);
    expect(alpha(1)).toEqual([0, 0]);
    // No timeout follows the answer.
    jest.advanceTimersByTime(30000);
    await settle();
    expect(applied.state).toBe('done');
    expect(viz_state.operation_deadlines.size).toBe(0);

    // The late dataset shows the genes when its expression arrives.
    arrive['u1/cbg/G.parquet']();
    await settle();
    expect(shared_expression_max(state, viz_state)).toBe(100);
    expect(alpha(1)).toEqual([byte(10, 100), 255]);
    expect(expression_lag(state, viz_state, ['G'])).toEqual({
      loading: [],
      failed: [],
    });
  });

  test('with less time (as Python gives), the wait ends sooner, in time for the answer', async () => {
    set_expression(G);
    const { cats, apply_state } = landscape_of(['u1/cbg/G.parquet']);
    jest.useFakeTimers();

    // apply_state_async(timeout=10) sends 9000 ms.
    const applied = outcome_of(
      apply_state({ genes: ['G'] }, { timeout_ms: 9000 })
    );
    await settle();
    jest.advanceTimersByTime(7199);
    await settle();
    expect(applied.state).toBe('pending');
    jest.advanceTimersByTime(1);
    await settle();
    expect(applied).toEqual({
      state: 'done',
      value: ['colored cells by G (still loading in P2)'],
    });
    expect(Array.from(cats.cell_exp_array)).toEqual([
      byte(10, 40),
      byte(20, 40),
    ]);
  });

  test('every dataset loaded: the answer names none', async () => {
    set_expression(G);
    const { apply_state } = landscape_of();
    expect(await apply_state({ genes: ['G'] })).toEqual(['colored cells by G']);
  });

  test('a request that fails in the focused dataset: the reason is the answer, nothing shows zeros, and it works when asked again', async () => {
    set_expression(G);
    const { viz_state, cats, apply_state, alpha } = landscape_of();
    const recover = fail_requests(['u0/cbg/G.parquet']);
    cats.selected_cats = ['1'];

    await expect(apply_state({ genes: ['G'] })).rejects.toThrow(
      /could not load the expression of G: Request failed with status 503/
    );
    // Back to what the cells show: cluster colors, the cluster selected before.
    expect(cats.cat).toBe('cluster');
    expect(cats.selected_cats).toEqual(['1']);
    expect(viz_state.genes.selected_genes).toEqual([]);
    expect(cats.cell_exp_raw).toBeUndefined();
    expect(cats.expression_cache.size).toBe(0);
    expect(awaiting_expression(cats)).toBe(false);
    expect(alpha(1)).toEqual([255, 0]);

    recover();
    expect(await apply_state({ genes: ['G'] })).toEqual(['colored cells by G']);
    expect(Array.from(cats.cell_exp_array)).toEqual([
      byte(10, 100),
      byte(20, 100),
    ]);
  });

  test('genes added to a selection fail to load: the genes shown before stay selected', async () => {
    set_expression({
      u0: { G: { a: 10, b: 20 }, H: { a: 1 } },
      u1: { G: { c: 10, d: 100 } },
      u2: { G: { e: 10, f: 40 } },
    });
    const { viz_state, cats, apply_state } = landscape_of();
    await apply_state({ genes: ['G'] });
    const shown = Array.from(cats.cell_exp_array);
    fail_requests(['u0/cbg/H.parquet'], 500);

    await expect(apply_state({ genes: ['G', 'H'] })).rejects.toThrow(
      /could not load the expression of H/
    );
    expect(cats.cat).toBe('G');
    expect(viz_state.genes.selected_genes).toEqual(['G']);
    expect(cats.selected_cats).toEqual(['G']);
    expect(Array.from(cats.cell_exp_array)).toEqual(shown);
  });

  // UMAP and XY show the focused dataset alone, on the scale the datasets
  // share: genes selected there load in the others too, so the tissue view
  // shows every dataset on that scale from its first frame.
  test.each(['umap', 'xy'])(
    'genes selected in the %s view: equal expression has equal opacity in every dataset back in the tissue view',
    async (space) => {
      set_expression({
        u0: { G: { a: 10, b: 20 }, H: { a: 5 } },
        u1: { G: { c: 10, d: 100 }, H: { c: 5, d: 7 } },
        u2: { G: { e: 10, f: 40 } },
      });
      const { viz_state, state, cats, apply_state, alpha } = landscape_of();
      const away = () => {
        if (space === 'umap') viz_state.view.umap = true;
        else viz_state.view.landscape_view = 'xy';
      };
      const back = () => {
        viz_state.view.umap = false;
        viz_state.view.landscape_view = 'spatial';
      };

      away();
      await apply_state({ genes: ['G'] });
      // Shown there on the max of all three (100), not the focused one's (20).
      expect(shared_expression_max(state, viz_state)).toBe(100);
      expect(Array.from(cats.cell_exp_array)).toEqual([
        byte(10, 100),
        byte(20, 100),
      ]);
      const fetched = expression_fetches();
      back();
      // Cells of expression 10 in each dataset: one opacity. Nothing loads
      // late, and no dataset is scaled again.
      expect([cats.cell_exp_array[0], alpha(1)[0], alpha(2)[0]]).toEqual([
        byte(10, 100),
        byte(10, 100),
        byte(10, 100),
      ]);
      expect(alpha(1)[1]).toBe(255);
      expect(expression_fetches()).toBe(fetched);
      expect(state.recolor_focused).not.toHaveBeenCalled();

      // Several genes (summed), then the TRX slider's scale, set away from the
      // tissue view.
      away();
      await apply_state({ genes: ['G', 'H'] });
      expect(shared_expression_max(state, viz_state)).toBe(107);
      back();
      expect([cats.cell_exp_array[0], alpha(1)[0]]).toEqual([
        byte(15, 107),
        byte(15, 107),
      ]);
      expect(alpha(2)[0]).toBe(byte(10, 107));
      away();
      cats.cell_exp_scale = 0.5;
      rescale_cell_exp_array(cats);
      back();
      expect([cats.cell_exp_array[0], alpha(1)[0]]).toEqual([
        byte(15, 53.5),
        byte(15, 53.5),
      ]);
      expect(alpha(1)[1]).toBe(255);
      expect(state.recolor_focused).not.toHaveBeenCalled();
    }
  );

  describe('a Snapshot taken while genes load', () => {
    // A Snapshot of the picture (what the cells show) and the settings.
    const snapshots_of = ({ viz_state, cats }, wait_ms) =>
      create_snapshot_api({
        kind: 'landscape',
        ready: () => wait_for_gene_colors(viz_state, wait_ms),
        get_state: () => ({ cat: cats.cat }),
        get_replay_state: () => ({
          genes: [...viz_state.genes.selected_genes],
        }),
        capture_raster: () => ({
          png: `cells by ${(cats.cell_exp_genes ?? []).join('+') || 'cluster'}`,
        }),
        identity: () => ({}),
        viewport: () => ({ width: 100, height: 100 }),
      });

    test('waits for them, so the picture and the settings saved with it agree', async () => {
      set_expression(G);
      const made = landscape_of(['u1/cbg/G.parquet']);
      const { viz_state, cats, arrive } = made;
      const { snapshot } = snapshots_of(made);
      jest.useFakeTimers();

      const selected = select_genes(viz_state, ['G']);
      await settle();
      // The selection names G at once; the cells show it once it has loaded.
      expect(viz_state.genes.selected_genes).toEqual(['G']);
      expect(awaiting_expression(cats)).toBe(true);
      const taken = outcome_of(snapshot());
      jest.advanceTimersByTime(5000);
      await settle();
      expect(taken.state).toBe('pending');

      arrive['u1/cbg/G.parquet']();
      await settle();
      await selected;
      jest.advanceTimersByTime(50);
      await settle();
      expect(taken.state).toBe('done');
      expect(taken.value.state).toEqual({ genes: ['G'] });
      expect(taken.value.image.png).toBe('cells by G');
      expect(taken.value.observed_state).toEqual({ cat: 'G' });
    });

    test('with nothing loading, at once; with genes that never finish, refused', async () => {
      set_expression(G);
      const made = landscape_of(['u0/cbg/G.parquet']);
      const { viz_state } = made;
      const { snapshot } = snapshots_of(made, 400);
      const before = await snapshot();
      expect(before.state).toEqual({ genes: [] });
      expect(before.image.png).toBe('cells by cluster');

      jest.useFakeTimers();
      select_genes(viz_state, ['G']);
      await settle();
      const taken = outcome_of(snapshot());
      jest.advanceTimersByTime(300);
      await settle();
      expect(taken.state).toBe('pending');
      // (Checked every 30 ms.)
      jest.advanceTimersByTime(150);
      await settle();
      expect(taken.state).toBe('failed');
      expect(taken.error.message).toMatch(/still loading/);
    });

    test('genes that fail to load are not waited for: the picture is of what the cells show', async () => {
      set_expression(G);
      const made = landscape_of();
      const { viz_state } = made;
      const { snapshot } = snapshots_of(made);
      fail_requests(['u0/cbg/G.parquet']);
      await select_genes(viz_state, ['G']);
      const taken = await snapshot();
      expect(taken.state).toEqual({ genes: [] });
      expect(taken.image.png).toBe('cells by cluster');
    });
  });
});
