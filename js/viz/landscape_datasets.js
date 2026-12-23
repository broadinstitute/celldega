/**
 * Dataset comparison: with `grid` and several datasets (`base_urls`), a
 * Landscape lays its datasets out side by side in a grid of `grid_shape`
 * [rows, cols], a small gap apart, under one camera (a group landscape).
 *
 * A Yearbook's portraits of datasets stack them instead: each is centered
 * where the dataset in focus is, and each portrait (a view of its own, see
 * viz/yearbook_panels.js) draws only its own dataset, so one camera shows every
 * dataset, each in its portrait.
 *
 * The dataset in focus (the dataset menu's) is the Landscape as usual, at its
 * own coordinates: images, cells, transcripts, boundaries and bars. Each other
 * dataset sits beside it, placed by a model matrix (translate x rotate), and
 * shows its images and cells, colored as the focused dataset's cells are: by
 * the attribute shown, the selected clusters, or the selected genes'
 * expression (loaded for each dataset, on one scale for all of them: see
 * shared_expression_max). Newly selected genes are shown once their expression
 * has loaded in every dataset (load_expression_beside), with a loading mark
 * over each dataset meanwhile.
 * Transcripts and boundaries load tile by tile when zoomed in, for the focused
 * dataset only: zooming in on another dataset, or clicking one of its cells,
 * brings it into focus (switch_dataset), and the camera moves with the layout
 * so the view holds still.
 */
import { Matrix4 } from '@math.gl/core';
import { SolidPolygonLayer, TextLayer, TileLayer } from 'deck.gl';

import { panel_index } from '../deck-gl/core/views';
import {
  CELL_COLOR_SIZE,
  getCellColorContext,
  is_cluster_color_mode,
  isCellVisible,
  writeCellColor,
} from '../deck-gl/layers/cell_color';
import {
  create_get_tile_data,
  create_render_tile_sublayers,
  create_simple_render_tile_sublayers,
} from '../deck-gl/utils/tiles';
import { set_cell_cats } from '../global_variables/cat';
import {
  expression_bytes,
  expression_key,
  raw_expression_max,
  update_cell_exp_array,
} from '../global_variables/cell_exp_array';
import {
  set_cell_name_to_index_map,
  set_cell_names_array,
} from '../global_variables/cell_names_array';
import { options } from '../global_variables/fetch_options';
import {
  get_image_sources,
  get_landscape_image_info,
  get_primary_image_name,
  is_active_image_source,
  is_rgb_image,
  technology_has_image_layer,
} from '../global_variables/image_info';
import { set_landscape_parameters } from '../global_variables/landscape_parameters';
import { gene_selection_cat } from '../global_variables/select_genes';
import { get_image_dimensions } from '../image_tile/get_image_dimensions';
import { get_arrow_table } from '../read_parquet/get_arrow_table';
import { get_scatter_data } from '../read_parquet/get_scatter_data';
import {
  getRowKeyArray,
  getTableColumnArray,
} from '../read_parquet/table_accessors';
import { show_loading } from '../ui/loading';
import { hexToRgb } from '../utils/hexToRgb';
import { rotate_point } from '../utils/rotation';

import { panel_grid } from './yearbook_panels';

/** The gap between datasets, as a fraction of the largest dataset's size. */
const GAP = 0.04;
/**
 * The strip above each row of datasets that holds their labels, off the
 * images: its height in pixels with every dataset in view (fit_label_strip),
 * and until the view's size is known, as a fraction of the largest dataset's.
 */
const LABEL_STRIP_PX = 28;
const LABEL_STRIP = 0.06;
/** A label's text size, and the space a character and its box's sides take. */
const LABEL_SIZE = 13;
const LABEL_CHAR_PX = 7.5;
const LABEL_PADDING = [5, 2];
/** Zoomed in on one dataset: the view spans less than this many datasets. */
const FOCUS_SPAN = 1.5;
/** With stacked datasets (portraits), zoomed in past a whole dataset. */
const STACKED_FOCUS_SPAN = 1;
/** How long the camera rests before the dataset zoomed in on takes focus. */
const FOCUS_DELAY_MS = 500;
/**
 * How long newly selected genes wait for every dataset's expression before
 * the datasets that have it are colored (load_expression_beside). Shorter than
 * apply_state's default timeout (30 s), and cut shorter for an operation with
 * less time left (expression_wait_ms).
 */
export const EXPRESSION_WAIT_MS = 20000;
/**
 * What that wait leaves of an operation's time (the larger of the two), to
 * color the datasets that have loaded and acknowledge it before the operation
 * would be reported as timed out.
 */
const FALLBACK_MARGIN_MS = 1000;
const FALLBACK_SHARE = 0.2;
/**
 * A dataset whose expression could not be loaded is asked again on its own
 * after these delays, then only when the genes are selected again.
 */
const EXPRESSION_RETRY_MS = [3000, 10000];
/** The image layers' default intensity (as make_image_layer's). */
const IMAGE_OPACITY = 5;
// A name no cell has: cells highlighted by name are the focused dataset's.
const NO_CELL = '\u0000';

const active_index = (viz_state) =>
  viz_state.obs_store?.current_dataset_index?.get?.() ?? 0;

const spatial_view = (viz_state) =>
  !viz_state.obs_store?.umap_state?.get?.() &&
  (viz_state.obs_store?.landscape_view?.get?.() ?? 'spatial') === 'spatial';

// A dataset's parameters and image size; the focused one's are loaded.
const load_entry = async (viz_state, dataset, index) => {
  const entry = {
    index,
    url: dataset.url,
    // The full label: the grid has room, unlike the menu (short_label, which
    // Python fills with DS-<n> when only a label is given).
    label: dataset.label || dataset.short_label || `DS-${index + 1}`,
    params: null,
    dimensions: null,
  };
  if (index === active_index(viz_state) && viz_state.dimensions) {
    entry.params = viz_state.img.landscape_parameters;
    entry.dimensions = { ...viz_state.dimensions };
    return entry;
  }
  try {
    const img = {};
    await set_landscape_parameters(img, entry.url, viz_state.aws);
    entry.params = img.landscape_parameters;
    entry.dimensions = await get_image_dimensions(
      entry.url,
      get_primary_image_name(entry.params),
      options,
      viz_state.aws
    );
  } catch (error) {
    // Left out of the layout (no size); kept for debugging.
    entry.error = error;
  }
  return entry;
};

/** A `width` x `height` image's extent once rotated by `angle` (radians). */
export const rotated_size = ({ width, height }, angle = 0) => {
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  return [width * cos + height * sin, width * sin + height * cos];
};

/**
 * Each dataset's slot (center) in a `grid` of equal cells, as large as the
 * largest dataset and `GAP` apart, and the grid's size. Above each row is a
 * strip `label_strip` high for its datasets' labels (default: `LABEL_STRIP`
 * of the largest dataset), so that a label is off its image and off the
 * dataset above. Stacked, every slot is the same, and the layout is one cell
 * (portraits are titled, not labeled).
 */
export const layout_datasets = (
  entries,
  grid,
  angle = 0,
  { stacked = false, label_strip = null } = {}
) => {
  entries.forEach((entry) => {
    entry.footprint = entry.dimensions
      ? rotated_size(entry.dimensions, angle)
      : [0, 0];
  });
  const cell_width = Math.max(1, ...entries.map((entry) => entry.footprint[0]));
  const cell_height = Math.max(
    1,
    ...entries.map((entry) => entry.footprint[1])
  );
  if (stacked) {
    entries.forEach((entry) => {
      entry.slot = [cell_width / 2, cell_height / 2];
    });
    return {
      cell: [cell_width, cell_height],
      gap: 0,
      label_strip: 0,
      size: [cell_width, cell_height],
    };
  }
  const gap = GAP * Math.max(cell_width, cell_height);
  const strip =
    Number.isFinite(label_strip) && label_strip >= 0
      ? label_strip
      : LABEL_STRIP * Math.max(cell_width, cell_height);
  entries.forEach((entry) => {
    const col = entry.index % grid.cols;
    const row = Math.floor(entry.index / grid.cols);
    entry.slot = [
      col * (cell_width + gap) + cell_width / 2,
      row * (cell_height + gap + strip) + strip + cell_height / 2,
    ];
  });
  return {
    cell: [cell_width, cell_height],
    gap,
    label_strip: strip,
    size: [
      grid.cols * cell_width + (grid.cols - 1) * gap,
      grid.rows * (cell_height + strip) + (grid.rows - 1) * gap,
    ],
  };
};

/**
 * Where the layout's origin is drawn: the focused dataset stays at its own
 * coordinates, rotated as the Landscape rotates it, so its slot goes there.
 */
export const layout_origin = (state, viz_state) => {
  const entry = state.entries[active_index(viz_state)];
  const { width, height } = viz_state.dimensions || entry.dimensions;
  const [x, y] = rotate_point(width / 2, height / 2, viz_state.rotation);
  return [x - entry.slot[0], y - entry.slot[1]];
};

/** A dataset's center as drawn. */
export const dataset_center = (state, entry) => [
  entry.slot[0] + state.origin[0],
  entry.slot[1] + state.origin[1],
];

/**
 * How far a dataset's own coordinates are drawn from where they are while it
 * is the one in focus: what moves a place saved in one dataset (a pin, whose
 * position is in the coordinates of the dataset its Snapshot was taken in) to
 * where that dataset is drawn now. [0, 0] for the dataset in focus, and
 * without datasets side by side.
 */
export const dataset_shift = (viz_state, index) => {
  const state = viz_state.dataset_grid;
  const entry = state?.entries?.[index];
  if (!entry || index === active_index(viz_state)) return [0, 0];
  const [center_x, center_y] = dataset_center(state, entry);
  const { width, height } = entry.dimensions;
  const [x, y] = rotate_point(width / 2, height / 2, viz_state.rotation);
  return [center_x - x, center_y - y];
};

/**
 * The model matrix drawing a dataset (other than the focused one) in its slot:
 * rotated about its own center, as the Landscape rotates, then moved there.
 */
export const dataset_matrix = (state, entry, angle = 0) => {
  const [x, y] = dataset_center(state, entry);
  const { width, height } = entry.dimensions;
  return Array.from(
    new Matrix4()
      .translate([x, y, 0])
      .rotateZ(angle)
      .translate([-width / 2, -height / 2, 0])
  );
};

/**
 * `viz_state.dataset_grid` for several datasets, side by side in a Landscape's
 * `grid_shape`, or `stacked` for a Yearbook's portraits of datasets: null with
 * one dataset, or for a technology without tissue images (3D point clouds,
 * Chromium).
 */
export const ini_dataset_grid = async (
  viz_state,
  shape,
  { stacked = false } = {}
) => {
  const base_urls = viz_state.base_urls || [];
  const technology = viz_state.img?.landscape_parameters?.technology;
  if (
    base_urls.length < 2 ||
    (!stacked && (!Array.isArray(shape) || shape.length !== 2)) ||
    !technology_has_image_layer(technology)
  ) {
    return null;
  }
  const grid = stacked
    ? { rows: 1, cols: 1 }
    : panel_grid(base_urls.length, shape);
  // The files a dataset reads both beside the others and in focus, downloaded
  // once (switch_dataset): bringing a dataset into focus then waits on little.
  viz_state.dataset_files ??= new Map();
  const entries = await Promise.all(
    base_urls.map((dataset, index) => load_entry(viz_state, dataset, index))
  );
  const state = {
    grid,
    entries,
    stacked,
    ...layout_datasets(entries, grid, viz_state.rotation?.angleRadians ?? 0, {
      stacked,
    }),
    // Each dataset's cell data, kept per focused cell layer data.
    cell_data: new WeakMap(),
    // Bumped when a dataset's cells or expression arrive.
    token: 0,
    tag: 0,
    focus_timer: null,
    // Pending retries of expression that failed to load (expression_failed).
    retry_timers: new Set(),
    // Set by the Landscape (landscape_ist.js).
    redraw: () => {},
    focus: () => {},
    select_category: () => {},
    recolor_focused: () => {},
  };
  state.origin = layout_origin(state, viz_state);
  return state;
};

/**
 * The view framing every dataset in a `width` x `height` view (stacked: a
 * portrait's size, framing the largest dataset).
 */
export const dataset_grid_view = (state, width, height) => {
  const [size_x, size_y] = state.size;
  const zoom = Math.log2(Math.min(width / size_x, height / size_y)) - 0.05;
  return {
    target: [state.origin[0] + size_x / 2, state.origin[1] + size_y / 2, 0],
    zoom,
  };
};

// The datasets' image layers are made again where the layout now puts them.
const forget_dataset_layers = (state) => {
  state.entries.forEach((entry) => {
    entry.images = null;
  });
};

/**
 * Make the label strips `LABEL_STRIP_PX` high in a `width` x `height` view
 * framing every dataset (dataset_grid_view), whatever the datasets' size and
 * the grid's shape: the layout is made before the view has a size. The
 * datasets move, so call it before framing them. Nothing to do stacked.
 */
export const fit_label_strip = (viz_state, width, height) => {
  const state = viz_state.dataset_grid;
  if (!state || state.stacked || !(width > 0) || !(height > 0)) return;
  const { rows, cols } = state.grid;
  const [cell_width, cell_height] = state.cell;
  const images_x = cols * cell_width + (cols - 1) * state.gap;
  const images_y = rows * cell_height + (rows - 1) * state.gap;
  // The strips take their pixels from the view's height; the images fit in
  // the rest (a view too short for the strips keeps half for the images).
  const room = Math.max(height - rows * LABEL_STRIP_PX, height / 2);
  const scale = Math.min(width / images_x, room / images_y);
  const strip = LABEL_STRIP_PX / scale;
  if (Math.abs(strip - state.label_strip) < 1e-9) return;
  Object.assign(
    state,
    layout_datasets(
      state.entries,
      state.grid,
      viz_state.rotation?.angleRadians ?? 0,
      { label_strip: strip }
    )
  );
  state.origin = layout_origin(state, viz_state);
  forget_dataset_layers(state);
};

const pixels = (value) => {
  const number = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(number) && number > 0 ? number : 0;
};

/**
 * The size to frame the datasets in (see {@link dataset_grid_view}): the map's
 * own once it is laid out (`map_width` x `map_height`), and until then a stand-in
 * (the widget's `width` in pixels, else a square of its `height`), with
 * `measured` false so the caller frames them again once the map has a size. A
 * map is laid out only once it is on the page, and its `width` may be a CSS
 * width such as "100%".
 *
 * @returns {{width: number, height: number, measured: boolean}}
 */
export const grid_frame_size = ({ map_width, map_height, width, height }) => {
  const measured = pixels(map_width) > 0 && pixels(map_height) > 0;
  if (measured) {
    return { width: pixels(map_width), height: pixels(map_height), measured };
  }
  const stand_in = pixels(map_height) || pixels(height) || pixels(width) || 800;
  return {
    width: pixels(map_width) || pixels(width) || stand_in,
    height: stand_in,
    measured,
  };
};

/** The layout's size, for the zoom limits: every dataset stays reachable. */
export const dataset_grid_extent = (viz_state) => {
  const state = viz_state.dataset_grid;
  return state && spatial_view(viz_state)
    ? { data_width: state.size[0], data_height: state.size[1] }
    : null;
};

/**
 * Move the layout after the focus changed (switch_dataset): the newly focused
 * dataset is drawn at its own coordinates. Returns how far the layout moved,
 * which the camera moves too.
 */
export const refocus_dataset_grid = (viz_state) => {
  const state = viz_state.dataset_grid;
  if (!state) return [0, 0];
  const origin = layout_origin(state, viz_state);
  const shift = [origin[0] - state.origin[0], origin[1] - state.origin[1]];
  state.origin = origin;
  forget_dataset_layers(state);
  return shift;
};

// --- images ---------------------------------------------------------------

const image_level = (layer) => {
  const match = /-op([\d.]+)$/.exec(layer?.id || '');
  return match ? Number(match[1]) : IMAGE_OPACITY;
};

const dataset_image_layer = (state, entry, info, matrix, level) => {
  const { params, dimensions } = entry;
  return new TileLayer({
    id: `dataset-image-${entry.index}-${info.button_name}-${state.tag}-op${level}`,
    imageSource: info.image_source,
    imageButtonName: info.button_name,
    isRgbImage: is_rgb_image(info),
    imageInfo: info,
    imageLevel: level,
    tileSize: dimensions.tileSize,
    refinementStrategy: 'no-overlap',
    minZoom: -7,
    maxZoom: 0,
    maxCacheSize: 50,
    maxRequests: 6,
    extent: [0, 0, dimensions.width, dimensions.height],
    getTileData: create_get_tile_data(
      entry.url,
      info.name,
      info.image_format || params.image_format,
      params.max_pyramid_zoom,
      options,
      state.aws
    ),
    renderSubLayers: is_rgb_image(info)
      ? create_simple_render_tile_sublayers(dimensions)
      : create_render_tile_sublayers(dimensions, info.color, level),
    ...(is_rgb_image(info) ? { opacity: Math.min(1, level / 5) } : {}),
    modelMatrix: matrix,
  });
};

// A dataset's background and image layers. They are made again whenever they
// come back into the layer list (after the layout moved, the dataset was in
// focus, or UMAP): deck.gl finalizes layers that leave the list, and an
// instance it finalized cannot be drawn again.
const dataset_images = (state, entry, viz_state) => {
  if (entry.images) return entry.images;
  state.tag += 1;
  const angle = viz_state.rotation?.angleRadians ?? 0;
  const matrix = dataset_matrix(state, entry, angle);
  const { width, height } = entry.dimensions;
  const img = {
    landscape_parameters: entry.params,
    image_info: get_landscape_image_info(entry.params),
  };
  entry.images = {
    matrix,
    background: new SolidPolygonLayer({
      id: `dataset-background-${entry.index}-${state.tag}`,
      data: [
        {
          polygon: [
            [0, 0],
            [width, 0],
            [width, height],
            [0, height],
          ],
        },
      ],
      getPolygon: (d) => d.polygon,
      getFillColor: [0, 0, 0, 255],
      pickable: false,
      modelMatrix: matrix,
    }),
    layers: get_image_sources(img).map((info) =>
      dataset_image_layer(state, entry, info, matrix, IMAGE_OPACITY)
    ),
  };
  return entry.images;
};

// An image layer showing what the focused dataset's same channel shows: on or
// off, and its intensity.
const synced_image_layer = (state, entry, layer, focused_layers, source) => {
  const match = focused_layers.find(
    (each) => each.props.imageButtonName === layer.props.imageButtonName
  );
  const visible =
    (match ? match.props.visible !== false : true) &&
    is_active_image_source(layer.props.imageSource, source);
  const level = match ? image_level(match) : IMAGE_OPACITY;
  if (level !== layer.props.imageLevel) {
    return dataset_image_layer(
      state,
      entry,
      layer.props.imageInfo,
      entry.images.matrix,
      level
    ).clone({ visible });
  }
  return layer.props.visible === visible ? layer : layer.clone({ visible });
};

// --- cells ------------------------------------------------------------------

// A dataset's own clusters and colors, when no AnnData covers every dataset.
const load_own_clusters = async (entry, viz_state) => {
  const version = viz_state.seg?.version;
  const folder =
    !version || version === 'default'
      ? 'cell_clusters'
      : `cell_clusters_${version}`;
  const [cluster_table, meta_table] = await Promise.all([
    get_arrow_table(
      `${entry.url}/${folder}/cluster.parquet`,
      options.fetch,
      viz_state.aws,
      viz_state.dataset_files
    ),
    get_arrow_table(
      `${entry.url}/${folder}/meta_cluster.parquet`,
      options.fetch,
      viz_state.aws,
      viz_state.dataset_files
    ),
  ]);
  const cats = { ...entry.cells.cats };
  set_cell_cats(cats, cluster_table, 'cluster');
  let names = getRowKeyArray(meta_table, [
    'cluster',
    'leiden',
    '__index_level_0__',
    'index',
  ]);
  const colors = getTableColumnArray(meta_table, 'color');
  if (names.length !== colors.length) names = colors.map((_, i) => String(i));
  const color_dict = {};
  names.forEach((name, i) => {
    color_dict[String(name)] = hexToRgb(colors[i]);
  });
  return { cell_cats: cats.cell_cats.map(String), colors: color_dict };
};

const load_dataset_cells = (state, entry, viz_state) => {
  if (entry.cells || entry.cells_request) return;
  entry.cells_request = (async () => {
    const version = viz_state.seg?.version;
    const file =
      !version || version === 'default'
        ? 'cell_metadata.parquet'
        : `cell_metadata_${version}.parquet`;
    // Kept (dataset_files): the dataset reads it again when it takes focus.
    const table = await get_arrow_table(
      `${entry.url}/${file}`,
      options.fetch,
      viz_state.aws,
      viz_state.dataset_files
    );
    const cats = {};
    set_cell_names_array(cats, table);
    set_cell_name_to_index_map(cats);
    const scatter = get_scatter_data(table);
    const { value, size } = scatter.attributes.getPosition;
    entry.cells = {
      cats,
      count: Math.min(scatter.length, cats.cell_names_array.length),
      positions:
        value instanceof Float32Array ? value : new Float32Array(value),
      size: size || 2,
    };
    if (!viz_state.cells_by_dataset?.meta_cell) {
      entry.own = await load_own_clusters(entry, viz_state).catch(() => null);
    }
    state.token += 1;
    state.redraw();
  })().catch((error) => {
    // Its images still show; kept for debugging. Redrawn without its loading mark.
    entry.error = error;
    state.redraw();
  });
};

/**
 * Each of a dataset's cells' category by the attribute the focused dataset's
 * cells are shown by (its rows of the AnnData covering every dataset), else
 * its own clusters.
 */
export const dataset_categories = (viz_state, entry) => {
  const { cats } = viz_state;
  const meta = viz_state.cells_by_dataset?.meta_cell?.[entry.index];
  const key = `${cats.inst_cell_attr}|${Boolean(meta)}|${entry.own ? 1 : 0}`;
  if (entry.categories?.key === key) return entry.categories.values;
  const names = entry.cells.cats.cell_names_array;
  let values;
  if (meta) {
    const column = cats.meta_cell_attr?.indexOf(cats.inst_cell_attr) ?? -1;
    values = names.map((name) => {
      const value = column < 0 ? undefined : meta[name]?.[column];
      return value == null || value === 'nan' ? 'N.A.' : String(value);
    });
  } else {
    values = entry.own?.cell_cats ?? names.map(() => 'N.A.');
  }
  entry.categories = { key, values };
  return values;
};

// Once the focused dataset's cells show genes, the expression loaded ahead for
// them (next_expression) is each dataset's own: what its cells show, and its
// max one of those the scale is set by.
const adopt_next_expression = (state, key) => {
  state.entries.forEach((entry) => {
    const next = entry.next_expression;
    if (next?.key !== key) return;
    entry.next_expression = null;
    entry.expression = next;
    // One still loading (the wait ran out) is drawn when it arrives.
    if (next.raw) entry.expression_max = { key, raw: next.raw, max: next.max };
    state.token += 1;
  });
};

/**
 * The largest (summed) expression of the selected genes in a cell of any
 * dataset whose expression has loaded: what full opacity is set by, before the
 * TRX slider's scale, in every dataset. Equal expression then gets equal
 * opacity in each, whichever is in focus: a dataset's own max is the largest
 * value among its cells, however its expression was loaded (as the focused
 * dataset's, or beside it), and is remembered when the focus moves on.
 *
 * @returns {number|null} null while no dataset's expression is known.
 */
export const shared_expression_max = (state, viz_state) => {
  const { cats } = viz_state;
  const key = expression_key(cats.cell_exp_genes);
  if (!key) return null;
  adopt_next_expression(state, key);
  // The focused dataset's expression is the Landscape's own (cats), once it is
  // of the dataset shown (cats keeps the last dataset's until the new one's
  // loads).
  const focused = state.entries[active_index(viz_state)];
  const raw = cats.cell_exp_raw;
  if (
    focused &&
    raw &&
    cats.cell_exp_url === viz_state.global_base_url &&
    (focused.expression_max?.key !== key || focused.expression_max.raw !== raw)
  ) {
    focused.expression_max = { key, raw, max: raw_expression_max(raw) };
  }
  let max = null;
  state.entries.forEach((entry) => {
    if (entry.expression_max?.key !== key) return;
    max = Math.max(max ?? 0, entry.expression_max.max);
  });
  return max;
};

// A dataset's expression of the genes `key` names could not be loaded (the
// request failed: a gene the dataset lacks loads as no expression instead).
// Nothing is kept of it, and its cells stay blank. It is asked again after a
// while, twice at most on its own (EXPRESSION_RETRY_MS), while those genes are
// still the ones shown; and whenever the genes are selected again.
const expression_failed = (state, entry, viz_state, key, error) => {
  const attempts =
    (entry.expression_failed?.key === key
      ? entry.expression_failed.attempts
      : 0) + 1;
  const delay = EXPRESSION_RETRY_MS[attempts - 1];
  entry.expression_failed = {
    key,
    attempts,
    message: error?.message || 'the expression could not be loaded',
    retry_at: delay === undefined ? Infinity : Date.now() + delay,
  };
  if (delay === undefined) return;
  const timer = setTimeout(() => {
    state.retry_timers.delete(timer);
    if (
      viz_state.disposed ||
      entry.expression_failed?.key !== key ||
      expression_key(viz_state.cats.cell_exp_genes) !== key
    )
      return;
    // Its cells are colored again, which asks for the expression.
    state.token += 1;
    state.redraw();
  }, delay);
  state.retry_timers.add(timer);
};

// Whether a dataset's failed load of these genes is not to be asked for yet.
const retry_later = (entry, key) =>
  entry.expression_failed?.key === key &&
  Date.now() < entry.expression_failed.retry_at;

// Ask for genes' expression in a dataset's cells: its raw (summed) values are
// kept, so the opacity can follow the TRX slider and the max the datasets
// share without another fetch. The record is the dataset's `slot`: what its
// cells show (`expression`), or what they are about to (`next_expression`, see
// load_expression_beside). A load that fails is not kept (expression_failed
// asks again later); one that other genes replaced meanwhile is dropped.
// `record.settled` resolves either way.
const load_dataset_expression = (
  state,
  entry,
  viz_state,
  genes,
  key,
  slot = 'expression'
) => {
  const record = { key, loading: true, raw: null, included: null, max: null };
  entry[slot] = record;
  const cats = {
    ...entry.cells.cats,
    expression_cache: (entry.expression_cache ??= new Map()),
  };
  record.settled = update_cell_exp_array(
    cats,
    viz_state.genes,
    entry.url,
    genes,
    viz_state.seg?.version ?? 'default',
    viz_state.vector_name_integer,
    viz_state.aws,
    null
  )
    .then((applied) => {
      const shown = entry.expression === record;
      if (!shown && entry.next_expression !== record) return;
      if (!applied)
        throw cats.exp_error?.error ?? new Error('expression not applied');
      if (entry.expression_failed?.key === key) entry.expression_failed = null;
      const current =
        shown && expression_key(viz_state.cats.cell_exp_genes) === key;
      const before = current ? shared_expression_max(state, viz_state) : null;
      Object.assign(record, {
        raw: cats.cell_exp_raw,
        included: cats.cell_exp_included,
        max: raw_expression_max(cats.cell_exp_raw),
        loading: false,
      });
      // Kept until the focused dataset's cells show these genes: nothing drawn
      // changes, nor the scale of what is.
      if (!shown) return;
      entry.expression_max = { key, raw: record.raw, max: record.max };
      state.token += 1;
      // A larger max than the datasets drawn so far were scaled by: the focused
      // dataset's cells are scaled again too (the others at their next drawing).
      if (current && !(record.max <= before)) state.recolor_focused?.();
    })
    .catch((error) => {
      const kept =
        entry.expression === record || entry.next_expression === record;
      if (entry.expression === record) entry.expression = null;
      if (entry.next_expression === record) entry.next_expression = null;
      if (kept) expression_failed(state, entry, viz_state, key, error);
    })
    .finally(() => state.redraw());
  return record;
};

// A dataset's load of genes its cells are about to show: null when its max for
// them is known already (it shows them, or was in focus with them), so the
// scale does not wait on it.
const next_dataset_expression = (state, entry, viz_state, genes, key) => {
  if (entry.expression_max?.key === key) return null;
  if (entry.expression?.key === key) return entry.expression.settled;
  if (entry.next_expression?.key === key) return entry.next_expression.settled;
  // Selected (again): a load that failed before is asked for afresh.
  if (entry.expression_failed?.key === key) entry.expression_failed = null;
  if (entry.cells) {
    return load_dataset_expression(
      state,
      entry,
      viz_state,
      genes,
      key,
      'next_expression'
    ).settled;
  }
  // Its cells first. Cells that fail to load have no expression to wait for.
  load_dataset_cells(state, entry, viz_state);
  const record = { key, loading: true, raw: null, included: null, max: null };
  entry.next_expression = record;
  record.settled = Promise.resolve(entry.cells_request).then(() => {
    if (entry.next_expression !== record && entry.expression !== record)
      return null;
    const slot = entry.expression === record ? 'expression' : 'next_expression';
    if (!entry.cells) {
      entry[slot] = null;
      return null;
    }
    return load_dataset_expression(state, entry, viz_state, genes, key, slot)
      .settled;
  });
  return record.settled;
};

/**
 * How long a selection of genes may wait for the datasets beside the focused
 * one: `wait_ms`, cut short while an operation with a deadline is under way
 * (apply_state, a saved view being opened: `viz_state.operation_deadlines`),
 * so that the datasets that have loaded are colored, and that acknowledged,
 * before the operation would be reported as timed out.
 */
export const expression_wait_ms = (
  viz_state,
  wait_ms = EXPRESSION_WAIT_MS,
  now = Date.now()
) => {
  const deadlines = [...(viz_state.operation_deadlines?.values() ?? [])].filter(
    (deadline) => deadline > now
  );
  if (!deadlines.length) return wait_ms;
  const left = Math.min(...deadlines) - now;
  const margin = Math.max(FALLBACK_MARGIN_MS, left * FALLBACK_SHARE);
  return Math.max(0, Math.min(wait_ms, left - margin));
};

/**
 * Load `genes`' expression in the datasets drawn beside the focused one, before
 * any dataset's cells show them. The focused dataset's own load waits for the
 * promise returned (`cats.load_expression_beside`, see update_cell_exp_array),
 * so every dataset is colored at once, on the scale they share from the start;
 * until then each keeps the colors it had (shown_cat), under a loading mark
 * while its own expression loads (dataset_loading).
 *
 * A dataset whose load fails, or that lacks the genes, does not hold the others
 * back, and none waits longer than `wait_ms` (less when an operation with a
 * deadline is under way: expression_wait_ms): a dataset that arrives later is
 * drawn then, and scales the others again if its max is larger.
 *
 * In every view: UMAP and XY show the focused dataset only, on the scale the
 * datasets share, so the genes selected there are loaded in the others as
 * well, and the tissue view shows every dataset on that scale from its first
 * frame.
 *
 * @returns {Promise<void>|null} null with nothing to wait for (every dataset's
 *   max for the genes is known, or only the focused dataset is drawn).
 */
export const load_expression_beside = (
  state,
  viz_state,
  genes,
  wait_ms = EXPRESSION_WAIT_MS
) => {
  const key = expression_key(genes);
  if (!key) return null;
  const active = active_index(viz_state);
  const loads = state.entries
    .filter(
      (entry) => entry.index !== active && entry.dimensions && !entry.error
    )
    .map((entry) =>
      next_dataset_expression(state, entry, viz_state, genes, key)
    )
    .filter(Boolean);
  if (!loads.length) return null;
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, expression_wait_ms(viz_state, wait_ms));
    Promise.all(loads).then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
};

/**
 * The datasets beside the focused one that do not show `genes`, by name:
 * `loading` (their expression has not arrived: they keep the colors they had,
 * under a loading mark, and show the genes when it does) and `failed` (it could
 * not be loaded: their cells are blank, and it is asked for again later). Both
 * empty when every dataset drawn shows the genes, or has none of them.
 *
 * @returns {{loading: string[], failed: string[]}}
 */
export const expression_lag = (state, viz_state, genes) => {
  const lag = { loading: [], failed: [] };
  const key = expression_key(genes);
  if (!state || !key) return lag;
  const active = active_index(viz_state);
  state.entries.forEach((entry) => {
    if (entry.index === active || !entry.dimensions || entry.error) return;
    if (entry.expression_max?.key === key) return;
    const records = [entry.expression, entry.next_expression].filter(
      (record) => record?.key === key
    );
    if (records.some((record) => record.raw)) return;
    if (!records.length && entry.expression_failed?.key === key)
      lag.failed.push(entry.label);
    else lag.loading.push(entry.label);
  });
  return lag;
};

/**
 * Whether selected genes' expression is still to be shown: a selection names
 * its genes at once (`cats.cat`), and the focused dataset's cells show them
 * once the expression has loaded, in every dataset (load_expression_beside).
 */
export const awaiting_expression = (cats) =>
  !is_cluster_color_mode(cats) &&
  gene_selection_cat(cats.cell_exp_genes ?? []) !== cats.cat;

/**
 * Resolves once the cells show the selected genes (awaiting_expression is over:
 * their expression loaded, in every dataset or for as long as that is waited
 * for), so that what is captured then agrees with the settings saved with it.
 * Rejects when they still load after `wait_ms`: a picture of the colors before
 * the selection, saved as the selection's, would be wrong.
 */
export const wait_for_gene_colors = (
  viz_state,
  wait_ms = EXPRESSION_WAIT_MS + 5000
) =>
  new Promise((resolve, reject) => {
    const deadline = Date.now() + wait_ms;
    const check = () => {
      if (viz_state.disposed || !awaiting_expression(viz_state.cats))
        return resolve();
      if (Date.now() >= deadline)
        return reject(
          new Error(
            'The selected genes are still loading: take the Snapshot once the cells show them'
          )
        );
      return setTimeout(check, 30);
    };
    check();
  });

// What the other datasets' cells are colored by: the focused dataset's
// selection (`cats.cat`), except while newly selected genes' expression loads:
// then what they showed before it.
const shown_cat = (state, cats) => {
  if (!awaiting_expression(cats)) state.shown_cat = cats.cat;
  return state.shown_cat ?? 'cluster';
};

// The selected genes' expression in a dataset's cells, as opacity bytes on the
// scale every dataset shares (shared_expression_max, times the TRX slider's
// scale); null while it loads. The bytes are made again from the raw values
// whenever that scale changes, so none outlive the genes, the TRX setting or
// the max they were made for.
const dataset_expression = (state, entry, viz_state) => {
  const { cats } = viz_state;
  const genes = cats.cell_exp_genes || [];
  const key = expression_key(genes);
  if (!key) return null;
  adopt_next_expression(state, key);
  if (entry.expression?.key !== key && !retry_later(entry, key)) {
    load_dataset_expression(state, entry, viz_state, genes, key);
  }
  const loaded = entry.expression;
  if (!loaded?.raw) return null;
  const full_at =
    (shared_expression_max(state, viz_state) ?? 0) * (cats.cell_exp_scale ?? 1);
  if (loaded.full_at !== full_at) {
    loaded.values = expression_bytes(loaded.raw, loaded.included, full_at);
    loaded.full_at = full_at;
  }
  return loaded.values;
};

/**
 * A dataset's cell colors, as the focused dataset's cells are colored: the
 * attribute's colors, the selection (clusters; cells highlighted by name are
 * the focused dataset's, so none here), or the selected genes' expression.
 */
export const dataset_cell_colors = (state, entry, viz_state) => {
  const { cats } = viz_state;
  const own = !viz_state.cells_by_dataset?.meta_cell;
  const cat = shown_cat(state, cats);
  const shown = {
    cat,
    selected_cats: cats.selected_cats || [],
    color_dict_cluster: own
      ? (entry.own?.colors ?? {})
      : cats.color_dict_cluster || {},
    cell_names_array: entry.cells.cats.cell_names_array,
    cell_cats: dataset_categories(viz_state, entry),
    cell_exp_array: is_cluster_color_mode({ cat })
      ? null
      : dataset_expression(state, entry, viz_state),
  };
  const highlights = viz_state.highlighted_cells?.size
    ? new Set([NO_CELL])
    : new Set();
  const context = getCellColorContext(shown, highlights);
  const { count } = entry.cells;
  const colors = new Uint8Array(count * CELL_COLOR_SIZE);
  for (let i = 0; i < count; i += 1) {
    if (isCellVisible(context, i)) {
      writeCellColor(context, i, colors, i * CELL_COLOR_SIZE);
    }
  }
  return colors;
};

/**
 * A click on a cell of a dataset other than the focused one selects the
 * cell's category at once, as a click on the focused dataset's cells does: one
 * AnnData gives every dataset the same categories, so the selection is
 * highlighted in all of them and nothing needs to take focus (a dataset takes
 * focus when zoomed in on, or from the menu). Datasets with clusters of their
 * own share no categories: the clicked one takes focus first, and the cell's
 * cluster is then selected among its own.
 */
export const on_dataset_cell_click = async (state, entry, viz_state, info) => {
  const index = info?.index;
  const category =
    entry.cells && index >= 0
      ? dataset_categories(viz_state, entry)[index]
      : undefined;
  if (viz_state.cells_by_dataset?.meta_cell) {
    if (category !== undefined) state.select_category(category);
    return;
  }
  await state.focus(entry.index);
  if (category !== undefined && active_index(viz_state) === entry.index)
    state.select_category(category);
};

const dataset_cell_layer = (state, entry, viz_state, cell_layer) => {
  if (!entry.cells) {
    load_dataset_cells(state, entry, viz_state);
    return null;
  }
  const radius = viz_state.spatial?.cell_radius ?? 5;
  const key = cell_layer.props.data;
  let kept = state.cell_data.get(key);
  if (!kept) {
    kept = new Map();
    state.cell_data.set(key, kept);
  }
  // Expression is drawn on the scale the datasets share, times the TRX slider's.
  const cat = shown_cat(state, viz_state.cats);
  const scale = is_cluster_color_mode({ cat })
    ? ''
    : `${viz_state.cats.cell_exp_scale ?? 1}|${shared_expression_max(state, viz_state)}`;
  const stamp = `${state.token}|${radius}|${cat}|${scale}`;
  let cached = kept.get(entry.index);
  if (cached?.stamp !== stamp) {
    const { count, positions, size } = entry.cells;
    cached = {
      stamp,
      data: {
        length: count,
        attributes: {
          getPosition: {
            value: positions.subarray(0, count * size),
            size,
            type: 'float32',
          },
          getFillColor: {
            value: dataset_cell_colors(state, entry, viz_state),
            size: CELL_COLOR_SIZE,
            type: 'unorm8',
          },
          getRadius: { value: new Float32Array(count).fill(radius), size: 1 },
        },
      },
    };
    kept.set(entry.index, cached);
  }
  return cell_layer.clone({
    id: `dataset-cells-${entry.index}`,
    data: cached.data,
    datasetIndex: entry.index,
    modelMatrix: entry.images.matrix,
    transitions: null,
    onClick: (info) => on_dataset_cell_click(state, entry, viz_state, info),
  });
};

/**
 * A label cut to `width` pixels, ending in an ellipsis: a long name must not
 * run over the next dataset's label. Whole when `width` is unknown.
 */
export const fitted_label = (label, width) => {
  const text = String(label ?? '');
  if (!Number.isFinite(width)) return text;
  const chars = Math.floor((width - 2 * LABEL_PADDING[0]) / LABEL_CHAR_PX);
  if (text.length <= chars) return text;
  return chars < 2 ? '' : `${text.slice(0, chars - 1)}\u2026`;
};

// The label drawn for a dataset at the labels' zoom (label_zoom_changed): it
// has from its image's left edge to its slot's right edge.
const label_text = (state, entry) => {
  if (!Number.isFinite(state.label_zoom)) return entry.label;
  const room = (state.cell[0] + entry.footprint[0]) / 2;
  return fitted_label(entry.label, room * 2 ** state.label_zoom);
};

const label_texts = (state) =>
  state.entries.map((entry) => label_text(state, entry)).join('\u0000');

/**
 * Note the camera's zoom, which decides how much of a long label fits. True
 * when a label's text changed, and the labels need drawing again.
 */
export const label_zoom_changed = (state, zoom) => {
  if (!state || state.stacked || !Number.isFinite(zoom)) return false;
  const before = label_texts(state);
  state.label_zoom = zoom;
  return label_texts(state) !== before;
};

/**
 * Each dataset's name, just above its image's top left (in the row's label
 * strip, see layout_datasets), so it never covers the tissue; the focused
 * one's darker. Its size is in pixels: readable at any zoom.
 */
const dataset_labels = (state, viz_state) => {
  const active = active_index(viz_state);
  return new TextLayer({
    id: 'dataset-labels',
    data: state.entries.filter((entry) => entry.dimensions),
    getPosition: (entry) => {
      const [x, y] = dataset_center(state, entry);
      return [x - entry.footprint[0] / 2, y - entry.footprint[1] / 2];
    },
    getText: (entry) => label_text(state, entry),
    getColor: (entry) =>
      entry.index === active ? [20, 20, 20, 255] : [110, 110, 110, 255],
    getSize: LABEL_SIZE,
    sizeUnits: 'pixels',
    getTextAnchor: 'start',
    getAlignmentBaseline: 'bottom',
    // The label's box starts at the image's left edge, a little above it.
    getPixelOffset: [LABEL_PADDING[0], -(LABEL_PADDING[1] + 4)],
    fontFamily: 'Helvetica, Arial, sans-serif',
    // Names are not all ASCII, and a cut one ends in an ellipsis.
    characterSet: 'auto',
    background: true,
    getBackgroundColor: [255, 255, 255, 220],
    backgroundPadding: LABEL_PADDING,
    pickable: false,
    updateTriggers: {
      getPosition: [state.origin.join(',')],
      getText: [state.label_zoom],
      getColor: [active],
    },
  });
};

const NO_LAYERS = { backgrounds: [], images: [], cells: [], labels: null };

/**
 * The other datasets' layers, beside the focused dataset's: backgrounds,
 * images, cells and every dataset's label. None outside the spatial view (UMAP
 * and XY show the focused dataset only).
 */
export const dataset_grid_layers = (viz_state, layers_obj) => {
  const state = viz_state.dataset_grid;
  if (!state) return NO_LAYERS;
  if (!spatial_view(viz_state)) {
    forget_dataset_layers(state);
    return NO_LAYERS;
  }
  state.aws = viz_state.aws;
  const active = active_index(viz_state);
  const focused_images = layers_obj.image_layers || [];
  const background_visible = layers_obj.background_layer?.props?.visible;
  const out = { backgrounds: [], images: [], cells: [], labels: null };
  state.entries.forEach((entry) => {
    if (entry.index === active || !entry.dimensions) {
      entry.images = null;
      return;
    }
    const images = dataset_images(state, entry, viz_state);
    images.layers = images.layers.map((layer) =>
      synced_image_layer(
        state,
        entry,
        layer,
        focused_images,
        layers_obj.image_source
      )
    );
    out.backgrounds.push(
      images.background.props.visible === (background_visible !== false)
        ? images.background
        : (images.background = images.background.clone({
            visible: background_visible !== false,
          }))
    );
    out.images.push(...images.layers);
    if (layers_obj.cell_layer) {
      const cells = dataset_cell_layer(
        state,
        entry,
        viz_state,
        layers_obj.cell_layer
      );
      if (cells) out.cells.push(cells);
    }
  });
  // Portraits are titled with their datasets' names instead.
  out.labels = state.stacked ? null : dataset_labels(state, viz_state);
  return out;
};

/**
 * The genes' mean expression over the cells of every dataset, most expressed
 * first: what the gene bars of datasets side by side show, whichever is in
 * focus (each dataset's `meta_gene.parquet` holds its own means). A dataset
 * weighs as many cells as `weights` gives it (one when unknown); a gene a
 * dataset lacks counts as not expressed there. Null when no dataset's file
 * could be read.
 */
export const group_gene_counts = (tables, weights) => {
  const sums = new Map();
  let total = 0;
  tables.forEach((table, i) => {
    // A file that could not be read is an empty table (get_arrow_table).
    const names =
      getRowKeyArray(table, ['__index_level_0__'], {
        fallbackToRangeIndex: false,
      }) || [];
    const means = getTableColumnArray(table, 'mean') || [];
    if (!names.length || names.length !== means.length) return;
    const weight = weights[i] > 0 ? weights[i] : 1;
    total += weight;
    names.forEach((name, row) => {
      sums.set(name, (sums.get(name) || 0) + weight * Number(means[row]));
    });
  });
  if (!total) return null;
  return [...sums]
    .map(([name, sum]) => ({ name, value: sum / total }))
    .sort((a, b) => b.value - a.value);
};

/**
 * Load every dataset's gene means and show them combined in the gene bars
 * ({@link group_gene_counts}); the bars show the focused dataset's until
 * then. A dataset weighs as many cells as the AnnData describes in it, else
 * its loaded cells. The files are kept (dataset_files), so a dataset taking
 * focus later does not download its own again. Nothing to do stacked.
 */
export const load_group_gene_counts = async (viz_state) => {
  const state = viz_state.dataset_grid;
  if (!state || state.stacked) return;
  const version = viz_state.seg?.version;
  const file =
    !version || version === 'default'
      ? 'meta_gene.parquet'
      : `meta_gene_${version}.parquet`;
  const entries = state.entries.filter((entry) => entry.dimensions);
  const tables = await Promise.all(
    entries.map((entry) =>
      get_arrow_table(
        `${entry.url}/${file}`,
        options.fetch,
        viz_state.aws,
        viz_state.dataset_files
      )
    )
  );
  if (viz_state.disposed) return;
  const rows = viz_state.cells_by_dataset?.meta_cell;
  const weights = entries.map((entry) =>
    rows?.[entry.index]
      ? Object.keys(rows[entry.index]).length
      : (entry.cells?.count ?? 0)
  );
  const counts = group_gene_counts(tables, weights);
  if (!counts) return;
  const { genes } = viz_state;
  const shown = viz_state.obs_store?.new_gene_bar_data?.get?.();
  const showing_dataset = !shown?.length || shown === genes.top_gene_counts;
  viz_state.group_gene_counts = counts.slice(0, 100);
  genes.top_gene_counts = viz_state.group_gene_counts;
  // Bars of the cells in view (zoomed in, UMAP) are left as they are.
  if (showing_dataset)
    viz_state.obs_store?.new_gene_bar_data?.set?.(genes.top_gene_counts);
};

/**
 * The dataset whose slot holds `point` (drawn coordinates), or -1. A slot
 * takes in the label strip above it.
 */
export const dataset_at = (state, [x, y]) =>
  state.entries.findIndex((entry) => {
    if (!entry.dimensions) return false;
    const [cx, cy] = dataset_center(state, entry);
    const half_y = (state.cell[1] + state.gap) / 2;
    return (
      Math.abs(x - cx) <= (state.cell[0] + state.gap) / 2 &&
      y - cy <= half_y &&
      cy - y <= half_y + (state.label_strip || 0)
    );
  });

/**
 * The dataset a view is zoomed in on: the one at its center once the view spans
 * less than FOCUS_SPAN datasets each way; else -1. Stacked (portraits), the
 * dataset of the portrait `view_id` once it is zoomed in past a whole dataset.
 */
export const zoomed_in_dataset = (
  state,
  view_state,
  width,
  height,
  view_id = null
) => {
  if (!view_state?.target || !Number.isFinite(view_state.zoom)) return -1;
  const scale = 2 ** view_state.zoom;
  const span = Math.max(
    width / scale / state.cell[0],
    height / scale / state.cell[1]
  );
  if (state.stacked) {
    const index = panel_index(view_id);
    return span < STACKED_FOCUS_SPAN && state.entries[index]?.dimensions
      ? index
      : -1;
  }
  return span < FOCUS_SPAN ? dataset_at(state, view_state.target) : -1;
};

/** deck.gl's interaction flags for a camera move a person makes. */
const USER_MOVES = ['isDragging', 'isPanning', 'isZooming', 'isRotating'];

/**
 * Whether a camera change is a person's own move (deck.gl's interactionState),
 * not a transition replaying one: deck.gl reports those with inTransition
 * alone. An unknown interaction counts as a move.
 */
export const is_user_move = (interaction) =>
  !interaction || USER_MOVES.some((key) => interaction[key]);

/**
 * After the camera rests, bring the dataset zoomed in on into focus (called
 * on every camera change, with the view's size and id, and deck.gl's
 * interactionState). Portraits replay a move made in one (link_panel_views)
 * and report it as their own, so the portrait the person moved is the one
 * whose dataset takes focus.
 */
export const on_dataset_grid_view = (
  viz_state,
  view_state,
  width,
  height,
  view_id = null,
  interaction = null
) => {
  const state = viz_state.dataset_grid;
  if (!state) return;
  if (is_user_move(interaction)) state.moved_view = view_id;
  clearTimeout(state.focus_timer);
  // Until the camera has rested, the focus may be about to change (and the
  // camera's coordinates with it): see the Landscape's `settle`.
  state.focus_pending = true;
  state.focus_timer = setTimeout(() => {
    state.focus_pending = false;
    if (viz_state.disposed || !spatial_view(viz_state)) return;
    if (viz_state.obs_store?.dataset_switching?.get?.()) return;
    const index = zoomed_in_dataset(
      state,
      view_state,
      width,
      height,
      state.moved_view
    );
    if (index >= 0 && index !== active_index(viz_state)) state.focus(index);
  }, FOCUS_DELAY_MS);
};

/** Tooltip for another dataset's cell: its name, dataset and category. */
export const dataset_tooltip_html = (viz_state, info, escape) => {
  const state = viz_state.dataset_grid;
  const entry = state?.entries?.[info.layer?.props?.datasetIndex];
  if (!entry?.cells || info.index < 0) return '';
  const name = entry.cells.cats.cell_names_array[info.index];
  const category = dataset_categories(viz_state, entry)[info.index];
  const attribute = viz_state.cats.inst_cell_attr || 'cluster';
  return (
    `<div>cell: ${escape(name)}</div>` +
    `<div>dataset: ${escape(entry.label)}</div>` +
    `<div>${escape(attribute)}: ${escape(category ?? 'N.A.')}</div>`
  );
};

// --- loading marks ---------------------------------------------------------

/**
 * Whether a dataset is loading what the grid shows of it: its cells, or the
 * selected genes' expression (what its cells show, or are about to: see
 * load_expression_beside). The focused dataset is the Landscape's own: it
 * loads while it takes focus (`state.focusing`) and while its genes'
 * expression loads (`cats.loading_genes`, see global_variables/cell_exp_array.js).
 */
export const dataset_loading = (state, entry, viz_state) => {
  if (!entry.dimensions) return false;
  if (state.focusing === entry.index) return true;
  if (entry.index === active_index(viz_state)) {
    return state.focusing == null && (viz_state.cats?.loading_genes ?? 0) > 0;
  }
  if (!entry.cells) return Boolean(entry.cells_request) && !entry.error;
  return Boolean(entry.expression?.loading || entry.next_expression?.loading);
};

/**
 * Where a dataset is drawn in a deck.gl viewport, in pixels from the map's top
 * left, cut to the viewport (zoomed in, a dataset spreads far past it):
 * [left, top, width, height], empty when the dataset is out of view. A
 * portrait's viewport is a part of the map (its `x` and `y`), and projects
 * from its own top left.
 */
export const dataset_screen_rect = (state, entry, viewport) => {
  const [x, y] = dataset_center(state, entry);
  const [width, height] = entry.footprint;
  const [x0, y0] = viewport.project([x - width / 2, y - height / 2]);
  const [x1, y1] = viewport.project([x + width / 2, y + height / 2]);
  const right = Math.min(Math.max(x0, x1), viewport.width ?? Infinity);
  const bottom = Math.min(Math.max(y0, y1), viewport.height ?? Infinity);
  const left = Math.max(Math.min(x0, x1), 0);
  const top = Math.max(Math.min(y0, y1), 0);
  return [
    left + (viewport.x ?? 0),
    top + (viewport.y ?? 0),
    Math.max(right - left, 0),
    Math.max(bottom - top, 0),
  ];
};

// The viewport a dataset is drawn in: its portrait's (stacked), else the map's.
const dataset_viewport = (state, entry, viewports) =>
  (state.stacked
    ? viewports.find((viewport) => panel_index(viewport.id) === entry.index)
    : viewports[0]) ?? null;

/**
 * A loading mark (ui/loading.js: the Celldega mark, "Loading…") over each
 * dataset while it loads (dataset_loading), on the map in `root` (positioned)
 * over the dataset: in a grid where it is drawn, in a Yearbook in its
 * portrait. `update()` shows, places and hides the marks:
 * call it after each frame and when a load starts or ends.
 *
 * @returns {{update: () => void, remove: () => void}}
 */
export const make_dataset_loading_marks = (root, viz_state, deck_ist) => {
  const doc = root.ownerDocument || document;
  const layer = doc.createElement('div');
  layer.className = 'celldega-dataset-loading';
  Object.assign(layer.style, {
    position: 'absolute',
    inset: '0',
    overflow: 'hidden',
    pointerEvents: 'none',
    zIndex: '1',
  });
  root.appendChild(layer);
  const marks = new Map();
  const drop = (index) => {
    const mark = marks.get(index);
    if (!mark) return;
    mark.hide();
    mark.box.remove();
    marks.delete(index);
  };
  // A deck has no viewports before its device is ready or once it is finalized
  // (getViewports throws then), and a load may start or end at either time.
  const all_viewports = () => {
    try {
      return deck_ist.getViewports?.() ?? [];
    } catch {
      return [];
    }
  };
  const update = () => {
    const state = viz_state.dataset_grid;
    const viewports = all_viewports();
    const shown = Boolean(state) && spatial_view(viz_state);
    // UMAP and XY show the focused dataset alone: one mark over the view while
    // it loads, or while the genes just selected load in any dataset (they
    // show once every dataset has them).
    const alone = Boolean(state) && !shown ? active_index(viz_state) : null;
    const any_loading =
      alone !== null &&
      state.entries.some(
        (entry) =>
          dataset_loading(state, entry, viz_state) &&
          (entry.index === alone ||
            (awaiting_expression(viz_state.cats) &&
              Boolean(entry.next_expression?.loading)))
      );
    (state?.entries ?? []).forEach((entry) => {
      const viewport = shown ? dataset_viewport(state, entry, viewports) : null;
      let rect =
        viewport && dataset_loading(state, entry, viz_state)
          ? dataset_screen_rect(state, entry, viewport)
          : null;
      if (entry.index === alone && any_loading && viewports[0])
        rect = [0, 0, viewports[0].width, viewports[0].height];
      if (!rect || !rect[2] || !rect[3]) {
        drop(entry.index);
        return;
      }
      let mark = marks.get(entry.index);
      if (!mark) {
        const box = doc.createElement('div');
        box.style.position = 'absolute';
        layer.appendChild(box);
        // Only after a moment, so quick loads don't flash.
        mark = { box, hide: show_loading(box, { overlay: true, delay: 200 }) };
        marks.set(entry.index, mark);
      }
      const [left, top, width, height] = rect;
      Object.assign(mark.box.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
      });
    });
  };
  return {
    update,
    remove: () => {
      [...marks.keys()].forEach(drop);
      layer.remove();
    },
  };
};
