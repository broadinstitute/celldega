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
    .replace(/^export const /gm, 'const ');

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
  const update_cell_exp_array = (...args) =>
    shims.update_cell_exp_array(...args);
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
  ${read('deck-gl/layers/cell_color.js')}
  ${read('deck-gl/core/views.js')}
  ${read('viz/yearbook_panels.js')}
  ${read('viz/landscape_datasets.js')}
  return {
    Layer, TileLayer, build_rotation_state, rotated_size, layout_datasets,
    dataset_center, dataset_matrix, ini_dataset_grid, dataset_grid_view,
    grid_frame_size, dataset_grid_extent, refocus_dataset_grid, dataset_categories,
    dataset_cell_colors, dataset_grid_layers, dataset_at, zoomed_in_dataset,
    on_dataset_grid_view, dataset_tooltip_html, dataset_loading,
    dataset_screen_rect, make_dataset_loading_marks,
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
  ini_dataset_grid,
  dataset_grid_view,
  grid_frame_size,
  dataset_grid_extent,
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
  shims.get_arrow_table = jest.fn(async (url) => {
    if (!TABLES[url]) throw new Error(`404: ${url}`);
    return TABLES[url];
  });
  shims.update_cell_exp_array = jest.fn(async (cats) => {
    cats.cell_exp_array = new Uint8Array([0, 128, 255]);
    return true;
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

  test('datasets fill equal cells, as large as the largest, a gap apart', () => {
    const entries = Object.values(SIZES).map((dimensions, index) => ({
      index,
      dimensions,
    }));
    const layout = layout_datasets(entries, { rows: 1, cols: 3 });

    expect(layout.cell).toEqual([1000, 800]);
    expect(layout.gap).toBeCloseTo(40);
    expect(layout.size).toEqual([3080, 800]);
    expect(entries.map((entry) => entry.slot)).toEqual([
      [500, 400],
      [1540, 400],
      [2580, 400],
    ]);
  });

  test('a grid with fewer columns wraps to the next row', () => {
    const entries = Object.values(SIZES).map((dimensions, index) => ({
      index,
      dimensions,
    }));
    layout_datasets(entries, { rows: 2, cols: 2 });
    expect(entries[2].slot).toEqual([500, 1240]);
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
      data_height: 800,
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
    cells: { cats: { cell_names_array: names }, count: names.length },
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
    const state = { token: 0, redraw: jest.fn() };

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

  test("selected genes' expression loads for each dataset, on the focused scale", async () => {
    const viz_state = make_viz_state();
    Object.assign(viz_state.cats, {
      cat: 'OLFM4',
      cell_exp_genes: ['OLFM4'],
      cell_exp_scale: 7,
    });
    viz_state.genes = { meta_gene: {} };
    const entry = entry_with_cells(1, ['a', 'b', 'c']);
    const state = { token: 0, redraw: jest.fn() };

    // Nothing drawn while it loads, and one request however often it is asked.
    expect(
      dataset_cell_colors(state, entry, viz_state).every((v) => v === 0)
    ).toBe(true);
    dataset_cell_colors(state, entry, viz_state);
    expect(shims.update_cell_exp_array).toHaveBeenCalledTimes(1);
    const [cats, , url, genes] = shims.update_cell_exp_array.mock.calls[0];
    expect([url, genes, cats.cell_exp_scale]).toEqual(['u1', ['OLFM4'], 7]);

    expect(entry.expression.loading).toBe(true);
    await flush();
    expect(state.redraw).toHaveBeenCalled();
    expect(entry.expression.loading).toBe(false);
    const colors = dataset_cell_colors(state, entry, viz_state);
    expect(color_at(colors, 0)).toEqual([0, 0, 0, 0]);
    expect(color_at(colors, 1)).toEqual([255, 0, 0, 128]);
    expect(color_at(colors, 2)).toEqual([255, 0, 0, 255]);
  });

  test('expression that fails to load is asked for again at the next recoloring', async () => {
    const viz_state = make_viz_state();
    Object.assign(viz_state.cats, {
      cat: 'OLFM4',
      cell_exp_genes: ['OLFM4'],
      cell_exp_scale: 7,
    });
    viz_state.genes = { meta_gene: {} };
    const entry = entry_with_cells(1, ['a', 'b', 'c']);
    const state = { token: 0, redraw: jest.fn() };
    shims.update_cell_exp_array.mockImplementationOnce(async () => {
      throw new Error('network');
    });

    dataset_cell_colors(state, entry, viz_state);
    expect(entry.expression.loading).toBe(true);
    await flush();
    // No longer loading, and nothing new to draw (the token is unchanged).
    expect(state.redraw).toHaveBeenCalledTimes(1);
    expect(state.token).toBe(0);
    expect(entry.expression).toBeNull();

    dataset_cell_colors(state, entry, viz_state);
    expect(shims.update_cell_exp_array).toHaveBeenCalledTimes(2);
    await flush();
    expect(state.token).toBe(1);
    const colors = dataset_cell_colors(state, entry, viz_state);
    expect(color_at(colors, 2)).toEqual([255, 0, 0, 255]);
    expect(shims.update_cell_exp_array).toHaveBeenCalledTimes(2);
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

  test('cells load, then draw in place and focus their dataset on click', async () => {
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
    cells[1].props.onClick();
    expect(state.focus).toHaveBeenCalledWith(2);

    // Kept until something changes.
    const again = dataset_grid_layers(viz_state, layers_obj).cells;
    expect(again[0].props.data).toBe(cells[0].props.data);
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

    // None outside the spatial view, nor once loaded.
    viz_state.view.umap = true;
    marks.update();
    expect(shown()).toHaveLength(0);
    viz_state.view.umap = false;
    marks.update();
    expect(shown()).toHaveLength(1);
    entry.cells = { cats: { cell_names_array: [] }, count: 0 };
    marks.update();
    expect(shown()).toHaveLength(0);

    marks.remove();
    expect(root.children).toHaveLength(0);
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
