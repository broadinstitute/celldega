/**
 * Landscape getters and setters: the Viz API half for a spatial Landscape.
 *
 * `get_landscape_state` reports what the Landscape shows (space, camera, how cells
 * are colored, the selection, and the cluster / gene counts in the current field of
 * view). `apply_landscape_state` changes it through the same code paths as the
 * controls: selecting clusters like the bar chart, coloring by genes like the
 * comma-separated search box, and moving the camera.
 */
import { force_set_selected_cats, update_cat } from '../global_variables/cat';
import {
  cell_attribute_options,
  normalize_cell_attribute,
} from '../global_variables/cell_attributes';
import { get_aligned_he } from '../global_variables/image_info';
import { select_genes } from '../global_variables/select_genes';
import { force_set_selected_genes } from '../global_variables/selected_genes';
import { refresh_layer } from '../utils/refresh_layer';

import { expression_lag } from './landscape_datasets';
import {
  get_landscape_layers,
  validate_landscape_layers,
  apply_landscape_layers,
} from './landscape_layers';

const MAX_BARS = 25;

/** Settings `apply_landscape_state` understands (the Python apply_state keys). */
export const LANDSCAPE_APPLY_KEYS = [
  // First: the other settings are about the dataset it shows.
  'dataset',
  'clusters',
  'genes',
  'view',
  'zoom_to',
  'reset_view',
  'space',
  'layers',
  'channels',
  'sliders',
  'image_source',
  'selected_cells',
  'xy',
  'cell_attribute',
];
const SPACES = ['spatial', 'umap', 'xy'];
// Most names `available` lists for one setting.
const MAX_AVAILABLE = 200;
// Margin around a zoom_to target, and the share of cells kept per axis (drops
// stray outliers so one far-off cell doesn't zoom the view all the way out).
const ZOOM_PADDING = 1.15;
const ZOOM_QUANTILE = 0.02;

const round = (value, digits = 3) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const factor = 10 ** digits;
  return Math.round(number * factor) / factor;
};

const bar_values = (observable, max) =>
  (observable?.get?.() || []).slice(0, max).map((item) => ({
    name: String(item?.name),
    value: round(item?.value),
  }));

const current_space = (viz_state) =>
  viz_state.obs_store?.landscape_view?.get?.() ||
  (viz_state.umap_state ? 'umap' : 'spatial');

// Zoomed in far enough, a tissue view draws single transcripts and cell
// boundaries: how many it holds for the tiles in view (none while they load).
// Null zoomed out, where it draws cells alone and the bar charts count the
// whole dataset.
const close_up_detail = (viz_state) => {
  if (!viz_state.close_up || current_space(viz_state) !== 'spatial')
    return null;
  const loaded = viz_state.viewport_cache?.visibleTileKey != null;
  return {
    transcripts: loaded
      ? viz_state.combo_data?.trx_compact?.geneIds?.length || 0
      : 0,
    cell_boundaries: loaded
      ? viz_state.cats?.polygon_cell_names?.length || 0
      : 0,
  };
};

// A dataset's names: the short one its menu and the Landscape's state show, and
// its full label.
const dataset_names = (dataset, index) => ({
  short: String(dataset?.short_label || dataset?.label || `DS-${index + 1}`),
  full: String(dataset?.label || ''),
});
const dataset_name = (dataset, index) => dataset_names(dataset, index).short;

/** Whether the Landscape shows a 3D orbit view (point and neighborhood clouds). */
const is_orbit_view = (viz_state) =>
  'rotationOrbit' in (viz_state.initial_view_state || {});

// deck.gl's 2D camera state inherits the orbit camera's rotationOrbit/rotationX
// (always 0) once the user pans or zooms. They mean nothing in a 2D view.
const CAMERA_ROTATION = ['rotationOrbit', 'rotationX'];

/**
 * What the setters can be given here, as the controls offer it: the categories
 * cells are shown by (their clusters, unless another attribute is shown), the
 * other cell attributes and label sets, the views, and the image sources.
 * Lets a caller (e.g. Clerk) name only what this Landscape has.
 */
export const get_landscape_available = (viz_state) => {
  const names = (viz_state.cats?.cluster_counts || []).map((item) =>
    String(item?.name)
  );
  const buttons = viz_state.buttons?.buttons || {};
  const spaces = SPACES.filter((space) => buttons[space]);
  const attributes = viz_state.show_cell_attribute
    ? cell_attribute_options(viz_state)
    : [];
  const datasets = viz_state.base_urls || [];
  return {
    spaces: spaces.length ? spaces : [current_space(viz_state)],
    // The datasets a `dataset` setting can name, with several.
    ...(datasets.length > 1 ? { datasets: datasets.map(dataset_name) } : {}),
    ...(names.length
      ? {
          clusters: {
            // '' for the clusters, else the attribute these are categories of.
            attribute: viz_state.cats.attribute || '',
            names: names.slice(0, MAX_AVAILABLE),
            total: names.length,
            truncated: names.length > MAX_AVAILABLE,
          },
        }
      : {}),
    ...(attributes.length > 1
      ? {
          cell_attributes: attributes.map(({ value, label, kind }) => ({
            value,
            label,
            kind,
          })),
        }
      : {}),
    ...(viz_state.img && get_aligned_he(viz_state.img)
      ? { image_sources: ['primary', 'he'] }
      : {}),
  };
};

/**
 * Which of several datasets the Landscape's cells, clusters and genes are of:
 * the one chosen in its dataset menu or, of datasets side by side, the one in
 * focus. Null with a single dataset.
 */
const dataset_shown = (viz_state) => {
  const datasets = viz_state.base_urls || [];
  if (datasets.length < 2) return null;
  const index = viz_state.obs_store?.current_dataset_index?.get?.() ?? 0;
  return {
    index,
    name: dataset_name(datasets[index], index),
    total: datasets.length,
  };
};

/**
 * The position of the dataset a `dataset` setting names: its position itself
 * (from 0) or its name, as the dataset menu and the Landscape's state give it
 * (a `base_urls` entry's `short_label`, else its `label`).
 *
 * @param {object} viz_state
 * @param {number|string} value - A position or a name.
 * @returns {number} The dataset's position in `base_urls`.
 * @throws {Error} For a position or name the Landscape has no dataset for, or
 *   a name two of its datasets share.
 */
export const dataset_index_of = (viz_state, value) => {
  const datasets = viz_state.base_urls || [];
  const names = datasets.map(dataset_name);
  const listed = names.map((name) => `"${name}"`).join(', ');
  if (Number.isInteger(value)) {
    if (value >= 0 && value < Math.max(1, datasets.length)) return value;
    throw new Error(
      `dataset ${value} is not one of the Landscape's ${datasets.length} (from 0): ${listed}`
    );
  }
  if (typeof value !== 'string' || !value)
    throw new Error("dataset must be a dataset's name or its position");
  const by_name = (key) =>
    datasets
      .map((dataset, index) =>
        dataset_names(dataset, index)[key] === value ? index : -1
      )
      .filter((index) => index >= 0);
  // The name shown first; a full label only where no short name matches.
  const found = by_name('short').length ? by_name('short') : by_name('full');
  if (found.length === 1) return found[0];
  throw new Error(
    found.length
      ? `several datasets are named "${value}"; give its position (from 0)`
      : `the Landscape has no dataset "${value}"; its datasets are: ${listed}`
  );
};

/**
 * What the Landscape shows, as plain JSON.
 * @param {object} viz_state
 * @param {{max_bars?: number, available?: boolean}} [options] - `available`
 *   adds what the setters can be given (see `get_landscape_available`).
 */
export const get_landscape_state = (
  viz_state,
  { max_bars = MAX_BARS, available = false } = {}
) => {
  const color_by = viz_state.cats?.cat ?? null;
  const view =
    viz_state.current_view_state || viz_state.initial_view_state || {};
  const dataset = dataset_shown(viz_state);
  const close_up = close_up_detail(viz_state);
  return {
    kind: 'landscape',
    // Cells named in a request (zoom_to, selected_cells) are this dataset's.
    ...(dataset ? { dataset } : {}),
    ...get_landscape_layers(viz_state),
    space: current_space(viz_state),
    view_state: {
      // Always [x, y, z]: deck.gl reports a 2D target as [x, y] after a pan but
      // [x, y, 0] from the initial view or a restore.
      target: Array.isArray(view.target)
        ? [view.target[0], view.target[1], view.target[2] ?? 0].map((v) =>
            Number.isFinite(v) ? v : null
          )
        : null,
      zoom: Number.isFinite(view.zoom) ? view.zoom : null,
      // Camera rotation exists only in orbit views.
      ...(is_orbit_view(viz_state)
        ? Object.fromEntries(
            CAMERA_ROTATION.filter((key) => Number.isFinite(view[key])).map(
              (key) => [key, view[key]]
            )
          )
        : {}),
    },
    // 'cluster', a gene name, or 'g1 + g2' when colored by several genes.
    color_by,
    // Shown by another cell attribute or a label set (else the clusters).
    ...(viz_state.cats?.attribute
      ? { cell_attribute: viz_state.cats.attribute }
      : {}),
    selected_clusters:
      color_by === 'cluster'
        ? (viz_state.cats?.selected_cats || []).map(String)
        : [],
    selected_genes: (viz_state.genes?.selected_genes || []).map(String),
    selected_cells: viz_state.obs_store?.selected_cells?.get?.()?.length || 0,
    xy: {
      genes: [...(viz_state.model?.get?.('xy_genes') || [])],
      scale: viz_state.model?.get?.('xy_scale') || 'log1p',
    },
    selection: {
      cells: (viz_state.obs_store?.selected_cells?.get?.() || [])
        .slice(0, 100)
        .map(String),
      truncated:
        (viz_state.obs_store?.selected_cells?.get?.() || []).length > 100,
    },
    // Counts in the current field of view, as in the bar charts: cells per
    // cluster, and transcripts (or mean expression) per gene.
    viewport: {
      clusters: bar_values(viz_state.obs_store?.new_cell_bar_data, max_bars),
      genes: bar_values(viz_state.obs_store?.new_gene_bar_data, max_bars),
      ...(viz_state.viewport_gene_summary
        ? { gene_summary: { ...viz_state.viewport_gene_summary } }
        : {}),
      // Zoomed in to single transcripts and cell boundaries: how many are
      // loaded for the view (then the counts above are of this view alone).
      ...(close_up ? { close_up } : {}),
    },
    ...(available ? { available: get_landscape_available(viz_state) } : {}),
  };
};

/** Replay settings are complete for supported controls, regardless of observation caps. */
export const get_landscape_replay_state = (viz_state) => {
  const observed = get_landscape_state(viz_state, { max_bars: 0 });
  return {
    // Of several datasets, the one shown: the rest of the view is of it.
    ...(observed.dataset ? { dataset: observed.dataset.index } : {}),
    space: observed.space,
    view: observed.view_state,
    ...(observed.selected_genes.length
      ? { genes: observed.selected_genes }
      : { clusters: observed.selected_clusters }),
    ...get_landscape_layers(viz_state),
    selected_cells: [
      ...(viz_state.obs_store?.selected_cells?.get?.() || []),
    ].map(String),
    ...(viz_state.expression_scatter_enabled ? { xy: observed.xy } : {}),
    ...(observed.cell_attribute
      ? { cell_attribute: observed.cell_attribute }
      : {}),
  };
};

export const wait_for_expression = async (state) => {
  let pending;
  do {
    pending = state.expression_ready;
    // Follow the newest request if axis edits superseded the one being awaited.
    // eslint-disable-next-line no-await-in-loop
    const result = await pending;
    if (pending === state.expression_ready && result?.error)
      throw new Error(result.error);
  } while (pending !== state.expression_ready);
};

const quantile = (sorted, q) =>
  sorted[
    Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)))
  ];

/**
 * A cell's position in the loaded cell arrays, or undefined. Point clouds with
 * integer cell names skip the name map: there a cell's name is its position.
 */
export const cell_index = (viz_state, name) => {
  const { cats } = viz_state;
  if (viz_state.vector_name_integer && !cats?.cell_name_to_index_map?.size) {
    const index = Number(name);
    const count = cats?.cell_names_array?.length ?? 0;
    return Number.isInteger(index) && index >= 0 && index < count
      ? index
      : undefined;
  }
  return cats?.cell_name_to_index_map?.get?.(String(name));
};

// deck.gl's OrbitView default vertical field of view, in degrees.
const ORBIT_FOVY = 50;

/**
 * A view state framing the given cells: by cluster(s) or by cell names.
 *
 * Positions go through the dataset rotation the cell layer draws with. A 2D view
 * fits the cells' bounding box; an orbit view fits their 3D bounding sphere for the
 * perspective camera, so they stay in frame at any camera rotation.
 * @param {{width: number, height: number}} size - Canvas size in CSS pixels.
 * @param {{fovy?: number}} [camera] - The orbit view's vertical field of view.
 * @returns {{target: number[], zoom: number}|null}
 */
export const view_for_cells = (
  viz_state,
  { clusters, cells },
  size,
  { fovy = ORBIT_FOVY } = {}
) => {
  const positions =
    viz_state.spatial?.cell_scatter_data?.attributes?.getPosition;
  if (!positions?.value) return null;
  const stride = positions.size || 2;

  let indices = [];
  if (Array.isArray(cells) && cells.length) {
    indices = cells
      .map((name) => cell_index(viz_state, name))
      .filter((index) => index !== undefined);
  } else if (Array.isArray(clusters) && clusters.length) {
    const wanted = new Set(clusters.map(String));
    (viz_state.cats?.cell_cats || []).forEach((cat, index) => {
      if (wanted.has(String(cat))) indices.push(index);
    });
  }
  if (!indices.length) return null;

  // World positions as drawn: a column-major 4x4 model matrix, when the dataset
  // is rotated.
  const m = viz_state.rotation?.modelMatrix;
  const points = indices.map((i) => {
    const x = positions.value[i * stride];
    const y = positions.value[i * stride + 1];
    const z = stride > 2 ? positions.value[i * stride + 2] : 0;
    return m
      ? [
          m[0] * x + m[4] * y + m[8] * z + m[12],
          m[1] * x + m[5] * y + m[9] * z + m[13],
          m[2] * x + m[6] * y + m[10] * z + m[14],
        ]
      : [x, y, z];
  });
  const q = indices.length > 50 ? ZOOM_QUANTILE : 0;
  const bounds = (axis) => {
    const values = points.map((p) => p[axis]).sort((a, b) => a - b);
    return [quantile(values, q), quantile(values, 1 - q)];
  };
  const [x0, x1] = bounds(0);
  const [y0, y1] = bounds(1);

  if (is_orbit_view(viz_state)) {
    const [z0, z1] = bounds(2);
    const radius = Math.max(Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2, 0.5);
    // The camera sits focal * height px from the target, which spans 2^zoom px per
    // world unit. A sphere fits when that distance is at least radius / sin of the
    // narrower half-angle of view.
    const half_v = (fovy * Math.PI) / 360;
    const half_h = Math.atan((Math.tan(half_v) * size.width) / size.height);
    const focal = 1 / (2 * Math.tan(half_v));
    const zoom = Math.log2(
      (focal * size.height * Math.sin(Math.min(half_v, half_h))) /
        (radius * ZOOM_PADDING)
    );
    return { target: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], zoom };
  }

  const width = Math.max(x1 - x0, 1);
  const height = Math.max(y1 - y0, 1);
  // Orthographic views draw 2^zoom pixels per world unit.
  const zoom = Math.log2(
    Math.min(
      size.width / (width * ZOOM_PADDING),
      size.height / (height * ZOOM_PADDING)
    )
  );
  return { target: [(x0 + x1) / 2, (y0 + y1) / 2, 0], zoom };
};

// What `pick` looks among, by name: the deck.gl layers whose ids start so.
const PICK_LAYERS = {
  transcripts: ['trx-layer'],
  cells: ['cell-layer', 'path-layer'],
};

/**
 * The deck.gl layer ids a pick looks among: every layer drawn (undefined), or
 * those of the names asked for.
 * @param {object[]} layers - The layers drawn (deck.gl's `layers` prop).
 * @param {string[]} [names] - 'transcripts' and/or 'cells'.
 * @returns {string[]|undefined}
 */
export const pick_layer_ids = (layers, names) => {
  if (!Array.isArray(names)) return undefined;
  const unknown = names.filter((name) => !(name in PICK_LAYERS));
  if (unknown.length)
    throw new Error(
      `unknown layer(s) to pick from: ${unknown.join(', ')}; supported: ${Object.keys(PICK_LAYERS).join(', ')}`
    );
  const prefixes = names.flatMap((name) => PICK_LAYERS[name]);
  return (layers || [])
    .flat(Infinity)
    .map((layer) => layer?.id)
    .filter((id) => id && prefixes.some((prefix) => id.startsWith(prefix)));
};

// Where a layer draws the point at `index` (a transcript, a cell's dot): the
// middle of it, in px from the view's top left. Null for a layer that draws
// no points (cell boundaries).
const drawn_at = (info) => {
  const positions = info.layer.props?.data?.attributes?.getPosition;
  if (!positions?.value || typeof info.layer.project !== 'function')
    return null;
  const size = positions.size || 2;
  const at = Array.from(
    positions.value.slice(info.index * size, info.index * size + size)
  );
  if (at.length < 2 || !at.every(Number.isFinite)) return null;
  try {
    const [x, y] = info.layer.project(at);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x: x + (info.viewport?.x || 0), y: y + (info.viewport?.y || 0) };
  } catch {
    return null;
  }
};

/**
 * What a deck.gl pick found, in the Landscape's terms.
 * @param {object} viz_state - The Landscape's state.
 * @param {object|null} info - deck.gl's picking info.
 * @param {{x: number, y: number, height: number}} asked - Where the pick
 *   looked (px from the view's top left), and the canvas's height in device
 *   pixels.
 * @returns {{layer: string, name: string, x: number, y: number}|null} The
 *   layer ('transcripts', 'cells', or a deck.gl layer id), what was found (a
 *   transcript's gene, a cell's name), and where in the view it is drawn: the
 *   middle of a transcript or a cell's dot, and for a cell boundary the place
 *   on it that was found.
 */
export const picked_object = (viz_state, info, asked) => {
  if (!info?.layer || !(info.index >= 0)) return null;
  const { id } = info.layer;
  const layer =
    Object.keys(PICK_LAYERS).find((name) =>
      PICK_LAYERS[name].some((prefix) => id.startsWith(prefix))
    ) || id;
  let name = '';
  if (id.startsWith('trx-layer')) {
    const gene = viz_state.genes?.trx_gene_ids?.[info.index];
    name = viz_state.genes?.g_nameMapping_inv?.[gene] ?? '';
  } else if (id.startsWith('path-layer')) {
    name = viz_state.cats?.polygon_cell_names?.[info.index] ?? '';
  } else if (id.startsWith('cell-layer')) {
    name = viz_state.cats?.cell_names_array?.[info.index] ?? '';
  }
  // A pick within a radius finds the nearest object: deck.gl says at which
  // device pixel (counted from the canvas's bottom row, 0) it found it. A pick
  // at the place this gives looks at that same pixel.
  const ratio = info.pixelRatio || 1;
  const [device_x, device_y] = info.devicePixel || [];
  const found =
    drawn_at(info) ||
    (Number.isFinite(device_x) && Number.isFinite(asked.height)
      ? {
          x: device_x / ratio,
          y: (asked.height - 1 - device_y) / ratio,
        }
      : { x: asked.x, y: asked.y });
  return { layer, name: String(name), x: found.x, y: found.y };
};

/**
 * The camera after a `view` change: the view the Landscape has now, with the
 * change's target, zoom and (in an orbit view) rotation.
 * @param {object} viz_state - The Landscape's state.
 * @param {{target?: number[], zoom?: number, rotationOrbit?: number,
 *   rotationX?: number}} view - The change, as `apply_state`'s `view`.
 * @returns {object} The deck.gl view state to show.
 */
export const moved_view = (viz_state, view) => {
  const { target, zoom } = view;
  const base =
    viz_state.current_view_state || viz_state.initial_view_state || {};
  return {
    ...base,
    ...Object.fromEntries(
      CAMERA_ROTATION.filter(
        (key) => is_orbit_view(viz_state) && key in view
      ).map((key) => [key, view[key]])
    ),
    ...(Array.isArray(target)
      ? {
          target: [
            Number(target[0]),
            Number(target[1]),
            Number(target[2] || 0),
          ],
        }
      : {}),
    ...(Number.isFinite(Number(zoom)) ? { zoom: Number(zoom) } : {}),
  };
};

/**
 * Change what the Landscape shows.
 *
 * @param {object} viz_state
 * @param {{layers_obj: object, update_view_state: Function, size: {width: number,
 *   height: number}, show_dataset?: (index: number) => Promise<void>}} context
 * @param {object} changes - Any of `LANDSCAPE_APPLY_KEYS`:
 *   dataset: of several datasets, the one to show (its name or position),
 *     switched to before the other settings, which are then about it;
 *   space: 'spatial', 'umap' or 'xy';
 *   clusters: cluster names to select (exactly; [] clears the selection);
 *   genes: genes to color cells by (up to 20; [] returns to cluster colors);
 *   view: {target: [x, y], zoom} (orbit views: also rotationOrbit, rotationX);
 *   zoom_to: {clusters: [...]} or {cells: [...]}; reset_view: true;
 *   selected_cells: cell names ([] clears them);
 *   xy: {genes: [x, y], scale: 'linear' | 'log1p'};
 *   layers, channels, sliders, image_source: see landscape_layers.js.
 * @returns {Promise<string[]>} What changed.
 */
export const apply_landscape_state = async (
  viz_state,
  context,
  changes = {}
) => {
  const { layers_obj, update_view_state, size } = context;
  const done = [];

  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new Error('changes must be an object');
  }
  const unknown = Object.keys(changes || {}).filter(
    (key) => !LANDSCAPE_APPLY_KEYS.includes(key)
  );
  if (unknown.length) {
    throw new Error(
      `unknown Landscape setting(s): ${unknown.join(', ')}; supported: ${LANDSCAPE_APPLY_KEYS.join(', ')}`
    );
  }

  if ('dataset' in changes) {
    // Before anything else is checked: the layers, cells, genes and clusters the
    // other settings name are the dataset's.
    const index = dataset_index_of(viz_state, changes.dataset);
    const shown = viz_state.obs_store?.current_dataset_index?.get?.() ?? 0;
    if (index !== shown) {
      if (!context.show_dataset)
        throw new Error('this Landscape cannot switch datasets');
      await context.show_dataset(index);
      done.push(
        `dataset -> ${dataset_name(viz_state.base_urls[index], index)}`
      );
    }
  }

  validate_landscape_layers(viz_state, changes);
  // Resolve invalid requests before selections, gene loads or the camera change.
  for (const key of ['clusters', 'genes', 'selected_cells']) {
    if (key in changes && !Array.isArray(changes[key])) {
      throw new Error(`${key} must be a list of names`);
    }
  }
  if (
    changes.selected_cells?.some(
      (name) => cell_index(viz_state, name) === undefined
    )
  )
    throw new Error('unknown selected cell names');
  if ('xy' in changes) {
    const { xy } = changes;
    if (
      !xy ||
      typeof xy !== 'object' ||
      Array.isArray(xy) ||
      Object.keys(xy).some((key) => !['genes', 'scale'].includes(key)) ||
      !Array.isArray(xy.genes) ||
      xy.genes.length > 2 ||
      xy.genes.some(
        (gene) =>
          typeof gene !== 'string' || !viz_state.genes.gene_names.includes(gene)
      ) ||
      !['linear', 'log1p'].includes(xy.scale)
    )
      throw new Error(
        'xy requires up to two known genes and a linear or log1p scale'
      );
    if (!viz_state.expression_scatter_enabled)
      throw new Error('XY controls are unavailable');
  }
  if (
    changes.space !== undefined &&
    !['spatial', 'umap', 'xy'].includes(changes.space)
  )
    throw new Error("space must be 'spatial', 'umap' or 'xy'");
  if (changes.genes) {
    if (changes.genes.length > 20)
      throw new Error('genes supports at most 20 names');
    const known = viz_state.genes?.gene_names;
    if (Array.isArray(known)) {
      const available = new Set(known.map(String));
      const missing = changes.genes.filter(
        (gene) => !available.has(String(gene))
      );
      if (missing.length)
        throw new Error(`unknown Landscape genes: ${missing.join(', ')}`);
    }
  }
  if ('reset_view' in changes && typeof changes.reset_view !== 'boolean') {
    throw new Error('reset_view must be a boolean');
  }
  const camera_keys = ['view', 'zoom_to', 'reset_view'].filter(
    (key) => key in changes && (key !== 'reset_view' || changes[key])
  );
  if (camera_keys.length > 1) {
    throw new Error('pass only one of view, zoom_to or reset_view');
  }
  if ('view' in changes) {
    const { view } = changes;
    if (
      !view ||
      typeof view !== 'object' ||
      Array.isArray(view) ||
      !Object.keys(view).length ||
      Object.keys(view).some(
        (key) => !['target', 'zoom', 'rotationOrbit', 'rotationX'].includes(key)
      )
    ) {
      throw new Error('view must contain target and/or zoom');
    }
    if (
      'target' in view &&
      (!Array.isArray(view.target) ||
        ![2, 3].includes(view.target.length) ||
        !view.target.every(
          (value) => typeof value === 'number' && Number.isFinite(value)
        ))
    ) {
      throw new Error('view.target must contain two or three finite numbers');
    }
    if (
      'zoom' in view &&
      (typeof view.zoom !== 'number' || !Number.isFinite(view.zoom))
    ) {
      throw new Error('view.zoom must be a finite number');
    }
  }
  for (const key of CAMERA_ROTATION) {
    if (key in (changes.view || {})) {
      if (
        typeof changes.view[key] !== 'number' ||
        !Number.isFinite(changes.view[key])
      )
        throw new Error(`view.${key} must be finite`);
      // Views saved from a 2D camera before this fix carry a zero rotation; it
      // changes nothing, so accept it. Any other rotation needs an orbit view.
      if (!is_orbit_view(viz_state) && changes.view[key] !== 0)
        throw new Error('Camera rotation requires an orbit view');
    }
  }
  if ('cell_attribute' in changes) {
    if (typeof changes.cell_attribute !== 'string')
      throw new Error('cell_attribute must be a string');
    let name = normalize_cell_attribute(viz_state, changes.cell_attribute);
    const options = viz_state.show_cell_attribute
      ? cell_attribute_options(viz_state)
      : [{ value: '' }];
    // Label sets come and go (e.g. a saved view's set isn't defined here yet):
    // show the clusters rather than fail the rest of the view.
    if (!options.some((option) => option.value === name)) {
      done.push(
        `cell attribute ${changes.cell_attribute} isn't available here; showing clusters`
      );
      name = '';
    }
    if (name !== (viz_state.cats.attribute || '')) {
      viz_state.show_cell_attribute(name);
      done.push(`showed cells by ${name || 'cluster'}`);
    }
  } else if ('clusters' in changes || changes.zoom_to?.clusters) {
    // Clusters named here need the clusters, not another per-cell attribute.
    viz_state.show_clusters_attribute?.();
  }
  let framed = null;
  if ('zoom_to' in changes) {
    const target = changes.zoom_to;
    if (
      !target ||
      typeof target !== 'object' ||
      Array.isArray(target) ||
      Object.keys(target).length !== 1 ||
      !['clusters', 'cells'].includes(Object.keys(target)[0]) ||
      !Array.isArray(Object.values(target)[0]) ||
      !Object.values(target)[0].length
    ) {
      throw new Error('zoom_to must contain a nonempty clusters or cells list');
    }
    if ((changes.space ?? current_space(viz_state)) !== 'spatial') {
      throw new Error('zoom_to works in the spatial view; switch space first');
    }
    framed = view_for_cells(viz_state, target, size, {
      fovy: context.deck?.props?.views?.[0]?.props?.fovy ?? ORBIT_FOVY,
    });
    if (!framed) throw new Error('no matching cells to zoom to');
  }

  if (changes.xy) {
    viz_state.model.set('xy_scale', changes.xy.scale);
    viz_state.model.set('xy_genes', [...changes.xy.genes]);
    viz_state.model.save_changes?.();
    done.push('updated XY axes');
  }
  // Space first, so a zoom_to in the same change sees the new space. Python sets
  // this as the landscape_state trait; web pages pass it here.
  if (changes.space !== undefined) {
    const space = String(changes.space);
    if (!['spatial', 'umap', 'xy'].includes(space)) {
      throw new Error("space must be 'spatial', 'umap' or 'xy'");
    }
    if (current_space(viz_state) !== space) {
      viz_state.model?.set?.('landscape_state', space);
      viz_state.model?.save_changes?.();
      if (current_space(viz_state) !== space) {
        throw new Error(`this Landscape has no ${space} view`);
      }
      done.push(`switched to the ${space} view`);
    }
  }

  await wait_for_expression(viz_state);
  // wait_for_expression follows the newest transition, so a later request (or a
  // user edit) may have replaced this one's axes or space while it waited. Only
  // acknowledge what is actually shown.
  if (
    changes.xy &&
    (JSON.stringify([...(viz_state.model.get('xy_genes') || [])]) !==
      JSON.stringify(changes.xy.genes) ||
      viz_state.model.get('xy_scale') !== changes.xy.scale)
  )
    throw new Error('XY axes were superseded by a later change');
  if (
    changes.space !== undefined &&
    current_space(viz_state) !== String(changes.space)
  )
    throw new Error('Space change was superseded by a later change');

  if (Array.isArray(changes.clusters)) {
    const clusters = changes.clusters.map(String);
    // Like clicking cluster bars: cluster colors, this exact selection.
    viz_state.highlighted_cells = new Set();
    viz_state.obs_store.selected_cells?.set?.([]);
    update_cat(viz_state.cats, 'cluster');
    force_set_selected_genes(viz_state.genes, [], viz_state.obs_store);
    force_set_selected_cats(viz_state.cats, clusters, viz_state.obs_store);
    viz_state.obs_store.deck_check.set({
      ...viz_state.obs_store.deck_check.get(),
      cell_layer: false,
      path_layer: false,
      trx_layer: false,
    });
    // Every layer marked not-ready must be marked ready again, or deck.gl stops
    // redrawing (deck_ready waits for all of them) and zooming in shows nothing.
    refresh_layer(viz_state, layers_obj, 'cell_layer');
    refresh_layer(viz_state, layers_obj, 'path_layer');
    refresh_layer(viz_state, layers_obj, 'trx_layer');
    done.push(
      clusters.length
        ? `highlighted cluster${clusters.length > 1 ? 's' : ''} ${clusters.join(', ')}`
        : 'cleared the cluster selection'
    );
  }

  if (Array.isArray(changes.genes)) {
    const genes = changes.genes.map(String);
    // Like the comma-separated gene search.
    await select_genes(viz_state, genes);
    // Expression that could not be loaded is not shown (the selection went back
    // to what the cells show), and the reason is this request's answer.
    const failed = viz_state.cats.exp_error;
    if (
      failed &&
      JSON.stringify(failed.genes) === JSON.stringify(genes) &&
      viz_state.cats.cat !== (genes.join(' + ') || 'cluster')
    )
      throw new Error(failed.message);
    if (
      JSON.stringify(viz_state.genes.selected_genes) !==
        JSON.stringify(genes) ||
      viz_state.cats.cat !== (genes.join(' + ') || 'cluster')
    )
      throw new Error('Gene selection was superseded');
    refresh_layer(viz_state, layers_obj, 'cell_layer');
    refresh_layer(viz_state, layers_obj, 'trx_layer');
    // With several datasets, those the wait for their expression gave up on
    // show the genes when it arrives: said, so the answer is of what is shown.
    const lag = expression_lag(viz_state.dataset_grid, viz_state, genes);
    const lagging = [
      lag.loading.length ? `still loading in ${lag.loading.join(', ')}` : '',
      lag.failed.length
        ? `could not be loaded in ${lag.failed.join(', ')}`
        : '',
    ].filter(Boolean);
    done.push(
      genes.length
        ? `colored cells by ${genes.join(', ')}${lagging.length ? ` (${lagging.join('; ')})` : ''}`
        : 'returned to cluster colors'
    );
  }

  if ('selected_cells' in changes) {
    const cells = changes.selected_cells.map(String);
    viz_state.obs_store.selected_cells.set(cells);
    viz_state.model?.set?.('selected_cells', cells);
    viz_state.model?.save_changes?.();
    done.push('updated selected cells');
  }

  let new_view = null;
  if (changes.reset_view) {
    new_view = viz_state.initial_view_state;
    done.push('reset the view');
  } else if (changes.zoom_to) {
    new_view = { ...(viz_state.current_view_state || {}), ...framed };
    const what = changes.zoom_to.cells
      ? `${changes.zoom_to.cells.length} cells`
      : `cluster${changes.zoom_to.clusters.length > 1 ? 's' : ''} ${changes.zoom_to.clusters.join(', ')}`;
    done.push(`zoomed to ${what}`);
  } else if (changes.view) {
    new_view = moved_view(viz_state, changes.view);
    done.push('moved the view');
  }
  if (new_view) {
    await update_view_state(new_view, viz_state.close_up);
    viz_state.current_view_state = new_view;
  }

  // A UI space transition schedules an image reset; explicit replay owns visibility.
  if ('layers' in changes || 'image_source' in changes)
    clearTimeout(viz_state.spatial_restore_timeout);
  done.push(...(await apply_landscape_layers(viz_state, context, changes)));
  return done;
};
