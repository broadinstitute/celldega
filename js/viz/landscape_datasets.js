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
 * expression (loaded for each dataset, on the focused dataset's scale).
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
import { update_cell_exp_array } from '../global_variables/cell_exp_array';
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
/** Zoomed in on one dataset: the view spans less than this many datasets. */
const FOCUS_SPAN = 1.5;
/** With stacked datasets (portraits), zoomed in past a whole dataset. */
const STACKED_FOCUS_SPAN = 1;
/** How long the camera rests before the dataset zoomed in on takes focus. */
const FOCUS_DELAY_MS = 500;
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
 * largest dataset and `GAP` apart, and the grid's size. Stacked, every slot is
 * the same, and the layout is one cell.
 */
export const layout_datasets = (
  entries,
  grid,
  angle = 0,
  { stacked = false } = {}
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
      size: [cell_width, cell_height],
    };
  }
  const gap = GAP * Math.max(cell_width, cell_height);
  entries.forEach((entry) => {
    const col = entry.index % grid.cols;
    const row = Math.floor(entry.index / grid.cols);
    entry.slot = [
      col * (cell_width + gap) + cell_width / 2,
      row * (cell_height + gap) + cell_height / 2,
    ];
  });
  return {
    cell: [cell_width, cell_height],
    gap,
    size: [
      grid.cols * cell_width + (grid.cols - 1) * gap,
      grid.rows * cell_height + (grid.rows - 1) * gap,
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
    // Set by the Landscape (landscape_ist.js).
    redraw: () => {},
    focus: () => {},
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

const forget_dataset_layers = (state) => {
  state.entries.forEach((entry) => {
    entry.images = null;
  });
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
      viz_state.aws
    ),
    get_arrow_table(
      `${entry.url}/${folder}/meta_cluster.parquet`,
      options.fetch,
      viz_state.aws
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
    const table = await get_arrow_table(
      `${entry.url}/${file}`,
      options.fetch,
      viz_state.aws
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

// The selected genes' expression in a dataset's cells, scaled as the focused
// dataset's (its meta_gene max); null while it loads. A load that fails is
// forgotten, so the next recoloring of the dataset's cells asks again.
const dataset_expression = (state, entry, viz_state) => {
  const genes = viz_state.cats.cell_exp_genes || [];
  const key = genes.join('\u0001');
  if (!key) return null;
  if (entry.expression?.key === key) return entry.expression.values;
  entry.expression = { key, values: null, loading: true };
  const cats = {
    ...entry.cells.cats,
    expression_cache: (entry.expression_cache ??= new Map()),
    cell_exp_scale: viz_state.cats.cell_exp_scale,
  };
  update_cell_exp_array(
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
      if (entry.expression?.key !== key) return;
      if (!applied) throw new Error('expression not applied');
      entry.expression.values = cats.cell_exp_array;
      entry.expression.loading = false;
      state.token += 1;
    })
    .catch(() => {
      if (entry.expression?.key === key) entry.expression = null;
    })
    .finally(() => state.redraw());
  return null;
};

/**
 * A dataset's cell colors, as the focused dataset's cells are colored: the
 * attribute's colors, the selection (clusters; cells highlighted by name are
 * the focused dataset's, so none here), or the selected genes' expression.
 */
export const dataset_cell_colors = (state, entry, viz_state) => {
  const { cats } = viz_state;
  const own = !viz_state.cells_by_dataset?.meta_cell;
  const shown = {
    cat: cats.cat,
    selected_cats: cats.selected_cats || [],
    color_dict_cluster: own
      ? (entry.own?.colors ?? {})
      : cats.color_dict_cluster || {},
    cell_names_array: entry.cells.cats.cell_names_array,
    cell_cats: dataset_categories(viz_state, entry),
    cell_exp_array: is_cluster_color_mode(cats)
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
  const stamp = `${state.token}|${radius}`;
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
    onClick: () => state.focus(entry.index),
  });
};

/** Each dataset's name, at its top left; the focused one's darker. */
const dataset_labels = (state, viz_state) => {
  const active = active_index(viz_state);
  return new TextLayer({
    id: 'dataset-labels',
    data: state.entries.filter((entry) => entry.dimensions),
    getPosition: (entry) => {
      const [x, y] = dataset_center(state, entry);
      return [x - entry.footprint[0] / 2, y - entry.footprint[1] / 2];
    },
    getText: (entry) => entry.label,
    getColor: (entry) =>
      entry.index === active ? [20, 20, 20, 255] : [110, 110, 110, 255],
    getSize: 13,
    sizeUnits: 'pixels',
    getTextAnchor: 'start',
    getAlignmentBaseline: 'top',
    getPixelOffset: [6, 6],
    fontFamily: 'Helvetica, Arial, sans-serif',
    background: true,
    getBackgroundColor: [255, 255, 255, 220],
    backgroundPadding: [5, 2],
    pickable: false,
    updateTriggers: {
      getPosition: [state.origin.join(',')],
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

/** The dataset whose slot holds `point` (drawn coordinates), or -1. */
export const dataset_at = (state, [x, y]) =>
  state.entries.findIndex((entry) => {
    if (!entry.dimensions) return false;
    const [cx, cy] = dataset_center(state, entry);
    return (
      Math.abs(x - cx) <= (state.cell[0] + state.gap) / 2 &&
      Math.abs(y - cy) <= (state.cell[1] + state.gap) / 2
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
  state.focus_timer = setTimeout(() => {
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
 * selected genes' expression. The focused dataset is the Landscape's own: it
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
  return Boolean(entry.expression?.loading);
};

/**
 * Where a dataset is drawn in a deck.gl viewport, in pixels from the map's top
 * left, cut to the viewport (zoomed in, a dataset spreads far past it):
 * [left, top, width, height], empty when the dataset is out of view.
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
  return [left, top, Math.max(right - left, 0), Math.max(bottom - top, 0)];
};

/**
 * A loading mark (ui/loading.js: the Celldega mark, "Loading…") over each
 * dataset of a grid while it loads (dataset_loading), on the map in `root`
 * (positioned) over the dataset. `update()` shows, places and hides the marks:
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
  const first_viewport = () => {
    try {
      return deck_ist.getViewports?.()?.[0] ?? null;
    } catch {
      return null;
    }
  };
  const update = () => {
    const state = viz_state.dataset_grid;
    const viewport = first_viewport();
    const shown = Boolean(state && viewport) && spatial_view(viz_state);
    (state?.entries ?? []).forEach((entry) => {
      const rect =
        shown && dataset_loading(state, entry, viz_state)
          ? dataset_screen_rect(state, entry, viewport)
          : null;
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
