import * as d3 from 'd3';
import { ScatterplotLayer, PointCloudLayer } from 'deck.gl';

import {
  set_cell_cats,
  set_dict_cell_cats,
  update_selected_cats,
  update_cat,
} from '../../global_variables/cat';
import { show_panel_attribute } from '../../global_variables/cell_attributes';
import {
  set_cell_names_array,
  set_cell_name_to_index_map,
  set_indexed_cell_names_array,
} from '../../global_variables/cell_names_array';
import {
  apply_gene_colors,
  set_color_dict_gene,
} from '../../global_variables/color_dict_gene';
import { options } from '../../global_variables/fetch_options';
import {
  is_neighborhood_cloud_technology,
  is_orbit_technology,
} from '../../global_variables/image_info';
import { update_selected_genes } from '../../global_variables/selected_genes';
import { get_arrow_table } from '../../read_parquet/get_arrow_table';
import { get_scatter_data } from '../../read_parquet/get_scatter_data';
import { fingerprint } from '../../umap/embedding_gates';
import {
  scale_umap_positions,
  umap_world_size,
} from '../../umap/scale_umap_data';
import {
  buildCellCompactData,
  createEmptyCellCompact,
} from '../../utils/compact_data';
import { getModelMatrixProps } from '../../utils/rotation';
import { panel_index, view_size } from '../core/views';
import { get_point_cloud_source_index } from '../utils/point_cloud_indices';

import {
  CELL_COLOR_SIZE,
  getVizCellColorContext,
  isCellVisible,
  update_cell_color_buffer,
  writeCellColor,
} from './cell_color';
import { CellCloudLayer } from './CellCloudLayer';

export { get_cell_color, update_cell_color_buffer } from './cell_color';

const POINT_CLOUD_POSITION_SIZE = 3;
const SPATIAL_BOUNDS_SAMPLE_LIMIT = 10000;
const Z_OUTLIER_SPAN_RATIO = 10;

const percentile = (sortedValues, fraction) => {
  if (sortedValues.length === 0) {
    return 0;
  }

  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.floor((sortedValues.length - 1) * fraction))
  );
  return sortedValues[index];
};

const assert_binary_attribute_lengths = (label, data) => {
  const rows_for = (attr) => {
    if (!attr?.value) return Infinity;
    const size = attr.size || 1;
    return Math.floor(attr.value.length / size);
  };

  const rows = Object.entries(data.attributes || {}).map(([name, attr]) => ({
    name,
    rows: rows_for(attr),
    items: attr?.value?.length,
    size: attr?.size || 1,
    data_length: data.length,
  }));

  const too_short = rows.filter((row) => row.rows < data.length);

  if (too_short.length > 0) {
    // eslint-disable-next-line no-console -- invariant violation must surface
    console.error(`[${label}] binary attribute shorter than data.length`, {
      data,
      rows,
      too_short,
    });
    throw new Error(`[${label}] binary attribute shorter than data.length`);
  }

  // console.table(rows)
  return data;
};

/**
 * Get the meta_cell key for a given cell name.
 * When cell_name_prefix is enabled, try both the full name and stripped name.
 * @param {string} name - Cell name from cell_names_array
 * @param {object} meta_cell - Meta cell data object
 * @param {boolean} cell_name_prefix - Whether cell_name_prefix mode is enabled
 * @returns {any[]|undefined} - Meta cell attributes or undefined if not found
 */
export const get_meta_cell_attrs = (name, meta_cell, cell_name_prefix) => {
  // First try direct lookup
  if (meta_cell[name] !== undefined) {
    return meta_cell[name];
  }

  // If cell_name_prefix is enabled, try stripping the prefix
  if (cell_name_prefix && typeof name === 'string') {
    const idx = name.indexOf('_');
    if (idx >= 0) {
      const stripped = name.substring(idx + 1);
      if (meta_cell[stripped] !== undefined) {
        return meta_cell[stripped];
      }
    }
  }

  return undefined;
};

const is_point_cloud_viz = (viz_state) =>
  is_orbit_technology(viz_state.img?.landscape_parameters?.technology);

const point_cloud_transparency_props = (viz_state) => {
  const context = getVizCellColorContext(viz_state);
  return {
    cellCloudTransparent: !context.isClusterMode && !context.hasHighlights,
  };
};

// PointCloudLayer's pointSize is a radius in coordinate units. CellCloud's
// cell_size is a diameter in microns; the slider's midpoint is a 1× multiplier.
export const get_point_cloud_cell_radius = (viz_state) =>
  ((viz_state.spatial?.cell_size ?? 10) / 2) *
  (Number(viz_state.sliders?.cell?.value ?? 50) / 50);

export const set_spatial_bounds_from_flat_coordinates = (
  viz_state,
  flatCoordinateArray,
  dim,
  numRows
) => {
  if (numRows === 0) {
    viz_state.spatial.x_min = 0;
    viz_state.spatial.x_max = 0;
    viz_state.spatial.y_min = 0;
    viz_state.spatial.y_max = 0;
    viz_state.spatial.z_min = 0;
    viz_state.spatial.z_max = 0;
    return;
  }

  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  let zMin = Infinity;
  let zMax = -Infinity;
  const zSamples = [];
  const zSampleStride = Math.max(
    1,
    Math.floor(numRows / SPATIAL_BOUNDS_SAMPLE_LIMIT)
  );

  for (let i = 0; i < numRows; i++) {
    const offset = i * dim;
    const x = flatCoordinateArray[offset];
    const y = flatCoordinateArray[offset + 1];
    xMin = Math.min(xMin, x);
    xMax = Math.max(xMax, x);
    yMin = Math.min(yMin, y);
    yMax = Math.max(yMax, y);

    if (dim === 3) {
      const z = flatCoordinateArray[offset + 2];
      zMin = Math.min(zMin, z);
      zMax = Math.max(zMax, z);
      if (Number.isFinite(z) && i % zSampleStride === 0) {
        zSamples.push(z);
      }
    }
  }

  let robustZMin = dim === 3 ? zMin : 0;
  let robustZMax = dim === 3 ? zMax : 0;
  let robustZCenter = dim === 3 ? (zMin + zMax) / 2 : 0;
  let useRobustZ = false;

  if (dim === 3 && zSamples.length > 0) {
    zSamples.sort((a, b) => a - b);
    robustZMin = percentile(zSamples, 0.01);
    robustZMax = percentile(zSamples, 0.99);
    robustZCenter = percentile(zSamples, 0.5);

    const xySpan = Math.max(xMax - xMin, yMax - yMin, 1);
    const rawZDepth = zMax - zMin;
    const robustZDepth = robustZMax - robustZMin;
    useRobustZ =
      Number.isFinite(rawZDepth) &&
      rawZDepth > xySpan * Z_OUTLIER_SPAN_RATIO &&
      robustZDepth < rawZDepth;
  }

  viz_state.spatial.x_min = xMin;
  viz_state.spatial.x_max = xMax;
  viz_state.spatial.y_min = yMin;
  viz_state.spatial.y_max = yMax;

  viz_state.spatial.z_min_raw = dim === 3 ? zMin : 0;
  viz_state.spatial.z_max_raw = dim === 3 ? zMax : 0;
  viz_state.spatial.z_min = dim === 3 ? (useRobustZ ? robustZMin : zMin) : 0;
  viz_state.spatial.z_max = dim === 3 ? (useRobustZ ? robustZMax : zMax) : 0;
  viz_state.spatial.z_center_robust = dim === 3 ? robustZCenter : 0;
  viz_state.spatial.z_bounds_outlier_clamped = useRobustZ;
};

const build_point_cloud_position_buffer = (
  flatCoordinateArray,
  dim,
  numRows
) => {
  if (dim === POINT_CLOUD_POSITION_SIZE) {
    return flatCoordinateArray instanceof Float32Array
      ? flatCoordinateArray
      : new Float32Array(flatCoordinateArray);
  }

  const positions = new Float32Array(numRows * POINT_CLOUD_POSITION_SIZE);
  for (let i = 0; i < numRows; i++) {
    const sourceOffset = i * dim;
    const targetOffset = i * POINT_CLOUD_POSITION_SIZE;
    positions[targetOffset] = flatCoordinateArray[sourceOffset];
    positions[targetOffset + 1] = flatCoordinateArray[sourceOffset + 1];
    positions[targetOffset + 2] =
      dim > 2 ? flatCoordinateArray[sourceOffset + 2] : 0;
  }

  return positions;
};

export const set_point_cloud_cell_position_buffers = (
  viz_state,
  flatCoordinateArray,
  dim,
  numRows
) => {
  viz_state.spatial.cell_point_count = numRows;
  viz_state.spatial.cell_position_size = POINT_CLOUD_POSITION_SIZE;
  viz_state.spatial.cell_positions = build_point_cloud_position_buffer(
    flatCoordinateArray,
    dim,
    numRows
  );
  viz_state.spatial.cell_umap_positions = null;
};

export const set_point_cloud_umap_positions = (
  viz_state,
  cell_scatter_data_objects
) => {
  const positions = new Float32Array(
    cell_scatter_data_objects.length * POINT_CLOUD_POSITION_SIZE
  );

  cell_scatter_data_objects.forEach((cell, index) => {
    const offset = index * POINT_CLOUD_POSITION_SIZE;
    positions[offset] = cell.umap[0];
    positions[offset + 1] = cell.umap[1];
    positions[offset + 2] = 0;
  });

  viz_state.spatial.cell_umap_positions = positions;
};

export const set_point_cloud_umap_positions_from_names = (
  viz_state,
  cellNames,
  numRows = cellNames.length
) => {
  const positions = new Float32Array(numRows * POINT_CLOUD_POSITION_SIZE);
  const umap = viz_state.umap?.umap || {};

  for (let index = 0; index < numRows; index++) {
    const coords = umap[cellNames[index]];
    const offset = index * POINT_CLOUD_POSITION_SIZE;
    positions[offset] = Number(coords?.[0]) || 0;
    positions[offset + 1] = Number(coords?.[1]) || 0;
    positions[offset + 2] = 0;
  }

  viz_state.spatial.cell_umap_positions = scale_umap_positions(
    viz_state,
    positions,
    POINT_CLOUD_POSITION_SIZE,
    false
  );
};

export const set_point_cloud_centroid_positions_from_names = (
  viz_state,
  cellNames,
  numRows = cellNames.length
) => {
  const positions = new Float32Array(numRows * POINT_CLOUD_POSITION_SIZE);
  const centroids = viz_state.centroids3d?.centroids || {};

  for (let index = 0; index < numRows; index++) {
    const coords = centroids[cellNames[index]];
    const offset = index * POINT_CLOUD_POSITION_SIZE;
    positions[offset] = Number(coords?.[0]) || 0;
    positions[offset + 1] = Number(coords?.[1]) || 0;
    positions[offset + 2] = Number(coords?.[2]) || 0;
  }

  viz_state.spatial.cell_centroid_positions = positions;
};

/**
 * Show a point cloud at the AnnData centroids
 * (`Landscape(adata=..., use_adata_3d_centroids=True)`) when they were sent,
 * framed by their bounds; else at the on-disk positions. Only point-cloud views
 * take this override; 2D views always use the on-disk x/y.
 *
 * @param {Object} viz_state - The visualization state object.
 * @param {number} numRows - Number of cells in `cats.cell_names_array`.
 */
export const set_point_cloud_centroid_override = (viz_state, numRows) => {
  const use_centroids =
    Boolean(viz_state.centroids3d?.requested) &&
    Boolean(viz_state.centroids3d?.has_centroids);
  if (!use_centroids) {
    viz_state.spatial.cell_centroid_positions = null;
    return;
  }
  set_point_cloud_centroid_positions_from_names(
    viz_state,
    viz_state.cats.cell_names_array,
    numRows
  );
  // Bounds computed from the on-disk backdrop's geometry don't frame the
  // centroid positions actually rendered, so recompute them from the centroids.
  set_spatial_bounds_from_flat_coordinates(
    viz_state,
    viz_state.spatial.cell_centroid_positions,
    POINT_CLOUD_POSITION_SIZE,
    numRows
  );
};

const get_point_cloud_positions = (viz_state) => {
  // A centroid override (Landscape(adata=..., use_adata_3d_centroids=True)) is a
  // static, per-widget choice made once at construction — not a runtime toggle
  // like umap_state — so it always wins over the on-disk/umap positions once set.
  if (viz_state.spatial.cell_centroid_positions) {
    return viz_state.spatial.cell_centroid_positions;
  }

  if (
    viz_state.obs_store?.umap_state?.get() &&
    viz_state.spatial.cell_umap_positions
  ) {
    return viz_state.spatial.cell_umap_positions;
  }

  return viz_state.spatial.cell_positions;
};

const shouldCompactPointCloudCells = (context) => {
  if (context.hasHighlights) {
    return true;
  }

  if (context.isClusterMode) {
    return context.clusterFilter.length > 0;
  }

  return true;
};

const ensureCompactBuffer = (spatial, key, Type, requiredLength) => {
  const bufferKey = `${key}_buffer`;
  if (!spatial[bufferKey] || spatial[bufferKey].length !== requiredLength) {
    spatial[bufferKey] = new Type(requiredLength);
  }

  spatial[key] = spatial[bufferKey].subarray(0, requiredLength);
  return spatial[key];
};

const clearPointCloudVisibleCellIndices = (viz_state, visibleCount) => {
  viz_state.spatial.visible_cell_positions = null;
  viz_state.spatial.visible_cell_positions_buffer = null;
  viz_state.spatial.visible_cell_colors = null;
  viz_state.spatial.visible_cell_colors_buffer = null;
  viz_state.spatial.visible_cell_indices = null;
  viz_state.spatial.visible_cell_indices_buffer = null;
  viz_state.spatial.visible_cell_count = visibleCount;
};

const get_compact_point_cloud_cell_data = (viz_state, positions, context) => {
  const fullCount = Math.min(
    viz_state.spatial.cell_point_count || 0,
    context.cellNames.length,
    Math.floor(positions.length / POINT_CLOUD_POSITION_SIZE)
  );
  let visibleCount = 0;

  for (let i = 0; i < fullCount; i++) {
    if (isCellVisible(context, i)) {
      visibleCount += 1;
    }
  }

  if (visibleCount === fullCount) {
    clearPointCloudVisibleCellIndices(viz_state, fullCount);
    const data = {
      length: fullCount,
      attributes: {
        getPosition: {
          value: positions,
          size: POINT_CLOUD_POSITION_SIZE,
        },
        getColor: {
          value: update_cell_color_buffer(viz_state).subarray(
            0,
            fullCount * CELL_COLOR_SIZE
          ),
          size: CELL_COLOR_SIZE,
          type: 'unorm8',
        },
      },
    };

    return data;
  }

  const compactPositions = ensureCompactBuffer(
    viz_state.spatial,
    'visible_cell_positions',
    Float32Array,
    visibleCount * POINT_CLOUD_POSITION_SIZE
  );
  const compactColors = ensureCompactBuffer(
    viz_state.spatial,
    'visible_cell_colors',
    Uint8Array,
    visibleCount * CELL_COLOR_SIZE
  );
  const visibleCellIndices = ensureCompactBuffer(
    viz_state.spatial,
    'visible_cell_indices',
    Uint32Array,
    visibleCount
  );

  let targetIndex = 0;
  for (let sourceIndex = 0; sourceIndex < fullCount; sourceIndex++) {
    if (!isCellVisible(context, sourceIndex)) {
      continue;
    }

    const sourcePositionOffset = sourceIndex * POINT_CLOUD_POSITION_SIZE;
    const targetPositionOffset = targetIndex * POINT_CLOUD_POSITION_SIZE;
    compactPositions[targetPositionOffset] = positions[sourcePositionOffset];
    compactPositions[targetPositionOffset + 1] =
      positions[sourcePositionOffset + 1];
    compactPositions[targetPositionOffset + 2] =
      positions[sourcePositionOffset + 2];

    writeCellColor(
      context,
      sourceIndex,
      compactColors,
      targetIndex * CELL_COLOR_SIZE
    );
    visibleCellIndices[targetIndex] = sourceIndex;
    targetIndex += 1;
  }

  viz_state.spatial.visible_cell_count = visibleCount;

  const data = {
    length: visibleCount,
    attributes: {
      getPosition: {
        value: compactPositions,
        size: POINT_CLOUD_POSITION_SIZE,
      },
      getColor: {
        value: compactColors,
        size: CELL_COLOR_SIZE,
        type: 'unorm8',
      },
    },
  };

  return data;
};

export const get_point_cloud_cell_data = (viz_state) => {
  const positions = get_point_cloud_positions(viz_state) || new Float32Array();
  const context = getVizCellColorContext(viz_state);
  const fullCount = Math.min(
    viz_state.spatial.cell_point_count || 0,
    context.cellNames.length,
    Math.floor(positions.length / POINT_CLOUD_POSITION_SIZE)
  );

  if (shouldCompactPointCloudCells(context)) {
    return get_compact_point_cloud_cell_data(viz_state, positions, context);
  }

  const colors = update_cell_color_buffer(viz_state);
  clearPointCloudVisibleCellIndices(viz_state, fullCount);

  const data = {
    length: fullCount,
    attributes: {
      getPosition: {
        value: positions,
        size: POINT_CLOUD_POSITION_SIZE,
      },
      getColor: {
        value: colors.subarray(0, fullCount * CELL_COLOR_SIZE),
        size: CELL_COLOR_SIZE,
        type: 'unorm8',
      },
    },
  };

  return data;
};

export const set_scatterplot_umap_positions_from_names = (
  viz_state,
  cellNames,
  numRows = cellNames.length
) => {
  const positions = new Float64Array(numRows * 2);
  const umap = viz_state.umap?.umap || {};

  for (let index = 0; index < numRows; index++) {
    const coords = umap[cellNames[index]];
    const offset = index * 2;
    positions[offset] = Number(coords?.[0]) || 0;
    positions[offset + 1] = Number(coords?.[1]) || 0;
  }

  // Hash the original formula before reversing Y. Re-mirroring the new buffer
  // can differ in floating-point rounding and fail to identify saved gates.
  const legacy = scale_umap_positions(viz_state, positions.slice(), 2, false);
  viz_state.spatial.umap_legacy_embedding = fingerprint(legacy);
  let low = Infinity;
  let high = -Infinity;
  for (let i = 1; i < legacy.length; i += 2) {
    low = Math.min(low, legacy[i]);
    high = Math.max(high, legacy[i]);
  }
  viz_state.spatial.umap_y_sum = low + high;
  viz_state.spatial.cell_umap_scatter_positions = scale_umap_positions(
    viz_state,
    positions,
    2
  );
};

const get_scatterplot_positions = (viz_state) => {
  const animated = viz_state.spatial.embedding_animation_positions;
  if (animated) return { value: animated, size: 2 };
  if (
    viz_state.obs_store?.landscape_view?.get() === 'xy' &&
    viz_state.spatial.cell_xy_scatter_positions
  ) {
    return { value: viz_state.spatial.cell_xy_scatter_positions, size: 2 };
  }
  if (
    viz_state.obs_store?.umap_state?.get() &&
    viz_state.spatial.cell_umap_scatter_positions
  ) {
    return {
      value: viz_state.spatial.cell_umap_scatter_positions,
      size: 2,
    };
  }

  return (
    viz_state.spatial.cell_scatter_data?.attributes?.getPosition || {
      value: new Float64Array(),
      size: 2,
    }
  );
};

// UMAP/XY points grow as you zoom in, like cells in the spatial view: their
// radius is in embedding units, a pixel per 5 on the CELL slider where the
// embedding spans UMAP_FIT_PIXELS (so half a pixel at the default slider where
// it spans 500), and at least half a pixel zoomed out.
const UMAP_FIT_PIXELS = 1000;
const umap_radius = (viz_state, radius) =>
  (radius / 5) * (umap_world_size(viz_state) / UMAP_FIT_PIXELS);

export const scatterplot_view_props = (viz_state) => {
  const isUmap = Boolean(viz_state.obs_store?.umap_state?.get());
  const radius = viz_state.spatial?.cell_radius ?? 5;
  return {
    radiusUnits: 'common',
    radiusMinPixels: radius === 0 ? 0 : isUmap ? 0.5 : 1,
    modelMatrix: isUmap ? null : (viz_state.rotation?.modelMatrix ?? null),
  };
};

export const get_scatterplot_cell_data = (viz_state) => {
  const positions = get_scatterplot_positions(viz_state);
  const positionSize = positions.size || 2;
  const fullCount = Math.min(
    viz_state.spatial.cell_scatter_data?.length || 0,
    viz_state.cats.cell_names_array?.length || 0,
    Math.floor(positions.value.length / positionSize)
  );

  const position_values =
    positions.value instanceof Float32Array
      ? positions.value
      : new Float32Array(positions.value);

  const isUmap = Boolean(viz_state.obs_store?.umap_state?.get());
  const radius = viz_state.spatial?.cell_radius ?? 5;
  // Selections change a point's color, not its size.
  const radii = new Float32Array(fullCount).fill(
    isUmap ? umap_radius(viz_state, radius) : radius
  );

  return assert_binary_attribute_lengths('scatterplot-cell', {
    length: fullCount,
    attributes: {
      getPosition: {
        value: position_values,
        size: positionSize,
        type: 'float32',
      },
      getFillColor: {
        value: update_cell_color_buffer(viz_state).subarray(
          0,
          fullCount * CELL_COLOR_SIZE
        ),
        size: CELL_COLOR_SIZE,
        type: 'unorm8',
      },
      getRadius: { value: radii, size: 1 },
    },
  });
};

const FULL_TRANSITION_MS = 3000;
// deck.gl's first getPosition transition on a (re)mounted layer is unavoidably
// from the origin: with binary attributes it builds the "from" buffer by reading
// the attribute's GPU buffer, which is still stale on that first run. There is no
// way to make that first run invisible, so instead we make it near-instant — it
// exists only to record the transition baseline (currentLength). Every later
// toggle then animates over the full duration from the current positions.
// `position_transitions_ready` is set true once primed (see
// prime_cell_layer_transitions, run hidden at init) and reset to false whenever
// the layer is rebuilt under a new id (see refresh_cell_layer_data), so the
// fallback near-instant transition covers any un-primed first toggle.
const FIRST_TRANSITION_MS = 1;
// Duration of the hidden priming transition (see prime_cell_layer_transitions).
const PRIME_TRANSITION_MS = 10;

// Spatial<->UMAP position transition. Returns false when there is no UMAP.
const spatial_umap_transitions = (viz_state) =>
  viz_state.umap?.has_umap
    ? {
        getPosition: {
          duration: viz_state.spatial?.position_transitions_ready
            ? FULL_TRANSITION_MS
            : FIRST_TRANSITION_MS,
          easing: d3.easeCubic,
        },
      }
    : false;

export const refresh_cell_layer_data = (
  layers_obj,
  viz_state,
  layerProps = {}
) => {
  const { updateTriggers: extraUpdateTriggers, ...stableLayerProps } =
    layerProps;
  const isPointCloud = is_point_cloud_viz(viz_state);

  // A refresh rebuilds the layer (often under a new id from the selection-keyed
  // layerProps.id), which drops deck.gl's transition baseline. Reset the flag so
  // the next toggle re-primes with the near-instant first transition instead of
  // animating from the origin.
  if (viz_state.spatial) {
    viz_state.spatial.position_transitions_ready = false;
  }

  layers_obj.cell_layer = layers_obj.cell_layer.clone({
    transitions: false,
    ...stableLayerProps,
    ...(isPointCloud
      ? point_cloud_transparency_props(viz_state)
      : scatterplot_view_props(viz_state)),
    data: isPointCloud
      ? get_point_cloud_cell_data(viz_state)
      : get_scatterplot_cell_data(viz_state),
    updateTriggers: {
      ...layers_obj.cell_layer.props.updateTriggers,
      getPosition: [viz_state.obs_store.umap_state.get()],
      ...(isPointCloud
        ? { getColor: [viz_state.selection_token] }
        : {
            getFillColor: [viz_state.selection_token],
            getRadius: [
              viz_state.selection_token,
              viz_state.spatial?.cell_radius,
            ],
          }),
      ...extraUpdateTriggers,
    },
  });

  return true;
};

export const refresh_point_cloud_cell_layer_data = (
  layers_obj,
  viz_state,
  layerProps = {}
) => {
  if (!is_point_cloud_viz(viz_state)) {
    return false;
  }

  return refresh_cell_layer_data(layers_obj, viz_state, layerProps);
};

/**
 * Select a clicked cell's category (its cluster, or its value of the attribute
 * shown): the cells of that category are highlighted, in every dataset drawn.
 * A click on a cell of the selected category clears the selection.
 */
export const select_cell_category = (viz_state, inst_cat) => {
  // A click replaces any highlighted cells (e.g. a Clustergram dendrogram
  // selection) with the clicked cell's cluster, or clears both when that
  // cluster was already selected (update_selected_cats toggles).
  if (viz_state.obs_store.selected_cells.get()?.length) {
    viz_state.obs_store.selected_cells.set([]);
  }

  update_cat(viz_state.cats, 'cluster');

  viz_state.obs_store.deck_check.set({
    ...viz_state.obs_store.deck_check.get(),
    cell_layer: false,
    path_layer: false,
    trx_layer: false,
  });
  update_selected_cats(viz_state.cats, [inst_cat], viz_state.obs_store);
  update_selected_genes(viz_state.genes, [], viz_state.obs_store);
};

const cell_layer_onclick = async (
  info,
  _d,
  deck_ist,
  layers_obj,
  viz_state
) => {
  const sourceIndex =
    info.index === undefined || info.index < 0
      ? -1
      : get_point_cloud_source_index(viz_state, info.index);

  if (info.index === undefined || info.index < 0) {
    return;
  }

  if (sourceIndex < 0) {
    return;
  }

  // In a panel (array), the cell's category in that panel's attribute.
  show_panel_attribute(viz_state, panel_index(info.viewport?.id));

  select_cell_category(viz_state, viz_state.cats.cell_cats[sourceIndex]);
};

// `neighborhood-cloud` has no whole-dataset `cell_metadata.parquet` /
// `cell_clusters/cluster.parquet` (unlike point-cloud, which this function was
// originally written for) — real cells only ever load on demand, for one
// selected neighborhood at a time, via `nbhd_cloud_cell_layer.js`. Fetching
// those files here would 404 and, worse,
// `set_spatial_bounds_from_flat_coordinates` would then compute an initial
// camera from zero cells (zero-width bounds -> `Infinity` zoom), breaking
// OrbitView's projection entirely. Instead, derive sane initial spatial
// bounds from `nbhd_cloud.shapes_features`/`meta_slice` (already fetched at
// init) and return an inert, empty `PointCloudLayer` — a placeholder until
// a neighborhood bar click populates it.
const ini_neighborhood_cloud_inert_cell_layer = async (base_url, viz_state) => {
  // `set_color_dict_gene` fetches meta_gene.parquet and builds
  // `genes.color_dict_gene` -- normally called from the point-cloud branch
  // below (which this technology skips entirely), but the gene *bar graph*
  // (built unconditionally in ui_containers.js from `genes.top_gene_counts`,
  // itself populated by `set_meta_gene` regardless of technology) needs it
  // too, or every bar's fill accessor reads `color_dict_gene[d.name][0]` on
  // undefined and throws.
  await set_color_dict_gene(
    viz_state.genes,
    base_url,
    viz_state.seg.version,
    viz_state.aws
  );

  // Slice *centroids* cluster tightly near the tissue's middle (they're each
  // slice's mean cell position) and badly underestimate the true spatial
  // extent -- for this dataset, ~221x470 units vs. the real ~2550x4168 unit
  // shape geometry, an order of magnitude off. That made the initial camera
  // frame a tiny sliver of empty space. Use the actual alpha-shape geometry
  // (already fetched into `nbhd_cloud.shapes_features`) for the X/Y extent
  // instead; slice Z values are still a reliable, cheap source for the Z
  // extent (each slice's Z genuinely is a single constant coordinate).
  const shapeFeatures = viz_state.nbhd_cloud?.shapes_features || [];
  const metaSlice = viz_state.nbhd_cloud?.meta_slice || [];

  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;

  const walkCoords = (coords) => {
    if (typeof coords[0] === 'number') {
      const [x, y] = coords;
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
      return;
    }
    coords.forEach(walkCoords);
  };

  shapeFeatures.forEach((feature) => {
    if (feature.geometry?.coordinates) {
      walkCoords(feature.geometry.coordinates);
    }
  });

  if (Number.isFinite(xMin) && Number.isFinite(xMax)) {
    viz_state.spatial.x_min = xMin;
    viz_state.spatial.x_max = xMax;
    viz_state.spatial.y_min = yMin;
    viz_state.spatial.y_max = yMax;
  } else {
    viz_state.spatial.x_min = 0;
    viz_state.spatial.x_max = 1;
    viz_state.spatial.y_min = 0;
    viz_state.spatial.y_max = 1;
  }

  if (metaSlice.length > 0) {
    const zs = metaSlice.map((s) => s.centroid_z);
    viz_state.spatial.z_min = Math.min(...zs);
    viz_state.spatial.z_max = Math.max(...zs);
  } else {
    viz_state.spatial.z_min = 0;
    viz_state.spatial.z_max = 1;
  }

  viz_state.spatial.center_x =
    (viz_state.spatial.x_max + viz_state.spatial.x_min) / 2;
  viz_state.spatial.center_y =
    (viz_state.spatial.y_max + viz_state.spatial.y_min) / 2;
  viz_state.spatial.center_z =
    (viz_state.spatial.z_max + viz_state.spatial.z_min) / 2;
  // Guard against a degenerate (zero-width) extent producing an Infinity
  // zoom below -- the exact failure mode this whole function exists to avoid.
  viz_state.spatial.data_width = Math.max(
    viz_state.spatial.x_max - viz_state.spatial.x_min,
    1
  );
  viz_state.spatial.data_height = Math.max(
    viz_state.spatial.y_max - viz_state.spatial.y_min,
    1
  );

  const canvas_width = viz_state.root.clientWidth;
  const canvas_height = viz_state.containers.root_dim.height;
  viz_state.spatial.scale_x = canvas_width / viz_state.spatial.data_width;
  viz_state.spatial.scale_y = canvas_height / viz_state.spatial.data_height;
  viz_state.spatial.scale = Math.min(
    viz_state.spatial.scale_x,
    viz_state.spatial.scale_y
  );

  viz_state.spatial.ini_zoom = Math.log2(viz_state.spatial.scale) * 1.01;
  viz_state.spatial.ini_x = viz_state.spatial.center_x;
  viz_state.spatial.ini_y = viz_state.spatial.center_y;
  viz_state.spatial.ini_z = viz_state.spatial.center_z;

  viz_state.cats.cell_names_array = [];
  viz_state.cats.cell_name_to_index_map = new Map();
  viz_state.cats.dict_cell_cats = {};
  viz_state.cats.has_dict_cell_cats = false;
  viz_state.combo_data.cell_compact = createEmptyCellCompact();

  return new PointCloudLayer({
    id: 'cell-layer',
    sizeUnits: 'meters',
    pointSize: 5,
    pickable: false,
    data: {
      length: 0,
      attributes: {
        getPosition: { value: new Float32Array(0), size: 3 },
        getColor: { value: new Uint8Array(0), size: 4, type: 'unorm8' },
      },
    },
    opacity: 0,
    ...getModelMatrixProps(viz_state.rotation),
  });
};

export const ini_cell_layer = async (base_url, viz_state) => {
  if (
    is_neighborhood_cloud_technology(
      viz_state.img?.landscape_parameters?.technology
    )
  ) {
    return ini_neighborhood_cloud_inert_cell_layer(base_url, viz_state);
  }

  let cell_url;
  const pointCloud = is_point_cloud_viz(viz_state);

  // An alignment variant overrides only the cell_metadata positions file;
  // clusters/genes still load from their segmentation-driven paths.
  const cell_meta_version =
    viz_state.alignment && viz_state.alignment !== 'default'
      ? viz_state.alignment
      : viz_state.seg.version;
  if (!cell_meta_version || cell_meta_version === 'default') {
    cell_url = `${base_url}/cell_metadata.parquet`;
  } else {
    cell_url = `${base_url}/cell_metadata_${cell_meta_version}.parquet`;
  }

  const source = viz_state.single_cell_source;
  if (source) {
    // AnnData Zarr keeps the obs IDs for selections/links. CellCloud's typed
    // xyz buffer comes directly from obsm; Chromium uses placeholder x/y.
    viz_state.cats.cell_names_array = source.cell_names;
    viz_state.cats.nameMapping_inv = source.cell_names;
    viz_state.cats.cell_ids_are_indexed = false;
    viz_state.spatial.cell_scatter_data = {
      length: source.cell_names.length,
      attributes: {
        getPosition: {
          value:
            source.positions ?? new Float64Array(source.cell_names.length * 2),
          size: source.positions ? 3 : 2,
        },
      },
    };
    apply_gene_colors(viz_state.genes, source.gene_names, source.gene_colors);
  } else {
    const identity_path =
      pointCloud && viz_state.img.landscape_parameters.cell_ids;
    const [cell_arrow_table, identity_table] = await Promise.all([
      get_arrow_table(cell_url, options.fetch, viz_state.aws),
      identity_path
        ? get_arrow_table(
            `${base_url}/${identity_path}`,
            options.fetch,
            viz_state.aws
          )
        : null,
    ]);

    if (identity_table) {
      set_indexed_cell_names_array(
        viz_state.cats,
        cell_arrow_table,
        identity_table
      );
    } else {
      set_cell_names_array(viz_state.cats, cell_arrow_table);
    }

    viz_state.spatial.cell_scatter_data = get_scatter_data(cell_arrow_table, {
      float32: pointCloud,
    });

    await set_color_dict_gene(
      viz_state.genes,
      base_url,
      viz_state.seg.version,
      viz_state.aws
    );
  }

  if (pointCloud && viz_state.vector_name_integer) {
    viz_state.cats.cell_name_to_index_map = new Map();
  } else {
    set_cell_name_to_index_map(viz_state.cats);
  }

  if (source?.cell_categories && !viz_state.cats.has_meta_cell) {
    viz_state.cats.cell_cats = source.cell_categories;
    viz_state.cats.meta_cell_id_set = null;
  } else if (viz_state.cats.has_meta_cell) {
    // look up the index of the inst_cell_attr in the meta_cell_attr array
    const inst_index = viz_state.cats.meta_cell_attr.indexOf(
      viz_state.cats.inst_cell_attr
    );

    // Use helper to handle cell_name_prefix matching
    const cell_name_prefix = viz_state.cell_name_prefix || false;
    // Preserve the AnnData subset when expression or boundaries are displayed.
    // Store the on-disk IDs after resolving any metadata name prefix.
    viz_state.cats.meta_cell_id_set = new Set();

    viz_state.cats.cell_cats = viz_state.cats.cell_names_array.map((name) => {
      const attrs = get_meta_cell_attrs(
        name,
        viz_state.cats.meta_cell,
        cell_name_prefix
      );
      if (attrs !== undefined) {
        viz_state.cats.meta_cell_id_set.add(String(name));
      }
      return attrs?.[inst_index] ?? 'N.A.';
    });
  } else {
    viz_state.cats.meta_cell_id_set = null;
    const cluster_url = `${base_url}/cell_clusters${viz_state.seg.version && viz_state.seg.version !== 'default' ? `_${viz_state.seg.version}` : ''}/cluster.parquet`;
    const cluster_arrow_table = await get_arrow_table(
      cluster_url,
      options.fetch,
      viz_state.aws
    );
    set_cell_cats(viz_state.cats, cluster_arrow_table, 'cluster');
  }

  if (pointCloud) {
    viz_state.cats.dict_cell_cats = {};
    viz_state.cats.has_dict_cell_cats = false;
  } else {
    set_dict_cell_cats(viz_state.cats);
  }

  const new_cell_names_array = viz_state.cats.cell_names_array;
  const flatCoordinateArray =
    viz_state.spatial.cell_scatter_data.attributes.getPosition.value;
  const dim =
    viz_state.spatial.cell_scatter_data.attributes.getPosition.size || 2;
  const numRows = viz_state.spatial.cell_scatter_data.length;

  viz_state.combo_data.cell_compact = pointCloud
    ? createEmptyCellCompact()
    : buildCellCompactData(
        new_cell_names_array,
        flatCoordinateArray,
        dim,
        viz_state.cats.dict_cell_cats
      );

  set_spatial_bounds_from_flat_coordinates(
    viz_state,
    flatCoordinateArray,
    dim,
    numRows
  );

  if (pointCloud) {
    set_point_cloud_cell_position_buffers(
      viz_state,
      flatCoordinateArray,
      dim,
      numRows
    );
    set_point_cloud_centroid_override(viz_state, numRows);
  }

  if (viz_state.umap.has_umap) {
    if (pointCloud) {
      set_point_cloud_umap_positions_from_names(
        viz_state,
        viz_state.cats.cell_names_array,
        numRows
      );
    } else {
      set_scatterplot_umap_positions_from_names(
        viz_state,
        viz_state.cats.cell_names_array,
        numRows
      );
    }
  } else {
    viz_state.spatial.cell_umap_scatter_positions = null;
  }

  viz_state.spatial.center_x =
    (viz_state.spatial.x_max + viz_state.spatial.x_min) / 2;
  viz_state.spatial.center_y =
    (viz_state.spatial.y_max + viz_state.spatial.y_min) / 2;
  // if (dim === 3) {
  //   viz_state.spatial.center_z =
  //     (viz_state.spatial.z_max + viz_state.spatial.z_min) / 2;
  //   viz_state.spatial.data_depth =
  //     viz_state.spatial.z_max - viz_state.spatial.z_min;
  // }
  if (dim === 3) {
    const rawCenterZ = (viz_state.spatial.z_max + viz_state.spatial.z_min) / 2;

    const robustCenterZ =
      is_point_cloud_viz(viz_state) &&
      Number.isFinite(viz_state.spatial.z_center_robust)
        ? viz_state.spatial.z_center_robust
        : rawCenterZ;

    viz_state.spatial.center_z = robustCenterZ;

    // Keep raw depth for diagnostics, but do not let it drive camera target.
    viz_state.spatial.data_depth =
      viz_state.spatial.z_max - viz_state.spatial.z_min;
  }

  viz_state.spatial.data_width =
    viz_state.spatial.x_max - viz_state.spatial.x_min;
  viz_state.spatial.data_height =
    viz_state.spatial.y_max - viz_state.spatial.y_min;

  // get the width of viz_state.root
  const _root_width = viz_state.root.clientWidth;
  const _root_height = viz_state.root.clientHeight;

  // The tissue fits the map, or one panel of it with panels (array).
  const { width: canvas_width, height: canvas_height } = view_size(
    viz_state,
    viz_state.root.clientWidth,
    viz_state.containers.root_dim.height
  );

  viz_state.spatial.scale_x = canvas_width / viz_state.spatial.data_width;
  viz_state.spatial.scale_y = canvas_height / viz_state.spatial.data_height;
  viz_state.spatial.scale = Math.min(
    viz_state.spatial.scale_x,
    viz_state.spatial.scale_y
  );

  // calculate ini x, y, zoom if technology is not Chromium
  if (viz_state.img.landscape_parameters.technology !== 'Chromium') {
    viz_state.spatial.ini_zoom = Math.log2(viz_state.spatial.scale) * 1.01;
    viz_state.spatial.ini_x = viz_state.spatial.center_x;
    viz_state.spatial.ini_y = viz_state.spatial.center_y;
    if (dim === 3) {
      viz_state.spatial.ini_z = viz_state.spatial.center_z;
    }
  } else {
    viz_state.spatial.ini_zoom = Math.log2(canvas_width / 5000) * 0.95;
    viz_state.spatial.ini_x = 5000;
    viz_state.spatial.ini_y = 5000;
  }

  viz_state.spatial.cell_scatter_data_objects = null;

  const transitions = false;

  let cell_layer;
  if (pointCloud) {
    const pointCloudData = get_point_cloud_cell_data(viz_state);
    cell_layer = new CellCloudLayer({
      id: 'cell-layer',
      sizeUnits: 'meters',
      pointSize: get_point_cloud_cell_radius(viz_state),
      pickable: true,
      data: pointCloudData,
      transitions,
      updateTriggers: {
        getPosition: [viz_state.obs_store.umap_state.get()],
        getColor: [viz_state.selection_token],
      },
      opacity: 1,
      ...point_cloud_transparency_props(viz_state),
      ...getModelMatrixProps(viz_state.rotation),
    });
  } else {
    cell_layer = new ScatterplotLayer({
      id: 'cell-layer',
      ...scatterplot_view_props(viz_state),
      getRadius: 5.0,
      pickable: true,
      data: get_scatterplot_cell_data(viz_state),
      transitions,
      updateTriggers: {
        getPosition: [viz_state.obs_store.umap_state.get()],
        getFillColor: [viz_state.selection_token],
        getRadius: [viz_state.selection_token],
      },
    });
  }

  return cell_layer;
};

export const set_cell_layer_onclick = (deck_ist, layers_obj, viz_state) => {
  layers_obj.cell_layer = layers_obj.cell_layer.clone({
    onClick: (event, d) =>
      cell_layer_onclick(event, d, deck_ist, layers_obj, viz_state),
  });
};

export const new_toggle_cell_layer_visibility = (layers_obj, visible) => {
  layers_obj.cell_layer = layers_obj.cell_layer.clone({
    visible,
  });
};

export const update_cell_layer_radius = (layers_obj, radius, viz_state) => {
  if (is_point_cloud_viz(viz_state)) {
    layers_obj.cell_layer = layers_obj.cell_layer.clone({
      pointSize: radius,
    });
  } else {
    viz_state.spatial.cell_radius = radius;
    layers_obj.cell_layer = layers_obj.cell_layer.clone({
      getRadius: radius,
      ...scatterplot_view_props(viz_state),
      data: get_scatterplot_cell_data(viz_state),
    });
  }
};

export const update_cell_pickable_state = (layers_obj, pickable) => {
  layers_obj.cell_layer = layers_obj.cell_layer.clone({
    pickable,
  });
};

// export const toggle_spatial_umap = (_deck_ist, layers_obj, viz_state) => {
//   if (is_point_cloud_viz(viz_state)) {
//     layers_obj.cell_layer = layers_obj.cell_layer.clone({
//       data: get_point_cloud_cell_data(viz_state),
//       updateTriggers: {
//         ...layers_obj.cell_layer.props.updateTriggers,
//         getPosition: [viz_state.obs_store.umap_state.get()],
//       },
//     });
//     return;
//   }

//   layers_obj.cell_layer = layers_obj.cell_layer.clone({
//     data: get_scatterplot_cell_data(viz_state),
//     updateTriggers: {
//       ...layers_obj.cell_layer.props.updateTriggers,
//       getPosition: [viz_state.obs_store.umap_state.get()],
//     },
//   });
// };

export const toggle_spatial_umap = (_deck_ist, layers_obj, viz_state) => {
  // Reads position_transitions_ready: the first toggle after a (re)mount runs
  // the near-instant priming transition; later toggles get the full animation.
  const transitions = spatial_umap_transitions(viz_state);

  if (is_point_cloud_viz(viz_state)) {
    layers_obj.cell_layer = layers_obj.cell_layer.clone({
      data: get_point_cloud_cell_data(viz_state),
      ...point_cloud_transparency_props(viz_state),
      transitions,
      updateTriggers: {
        ...layers_obj.cell_layer.props.updateTriggers,
        getPosition: [viz_state.obs_store.umap_state.get()],
      },
    });
  } else {
    layers_obj.cell_layer = layers_obj.cell_layer.clone({
      data: get_scatterplot_cell_data(viz_state),
      ...scatterplot_view_props(viz_state),
      transitions,
      updateTriggers: {
        ...layers_obj.cell_layer.props.updateTriggers,
        getPosition: [viz_state.obs_store.umap_state.get()],
      },
    });
  }

  // deck.gl now has a transition baseline for this layer, so the next toggle
  // animates over the full duration from the current positions.
  if (viz_state.spatial) {
    viz_state.spatial.position_transitions_ready = true;
  }
};

// Prime deck.gl's transition state while the layer is hidden. deck.gl's first
// getPosition transition is unavoidably from the origin (the binary "from"
// buffer is read stale off the GPU on that first run). We run it here at
// opacity 0 with a near-instant duration so it's never seen; it exists only to
// record the transition baseline. The first real toggle is then the *second*
// transition and animates smoothly from the current positions. Bumping the
// getPosition updateTrigger is what makes deck.gl actually process the attribute
// and start the transition. Call after the layer has rendered once, then reveal
// with reveal_cell_layer_after_prime once it has settled.
export const prime_cell_layer_transitions = (layers_obj, viz_state) => {
  layers_obj.cell_layer = layers_obj.cell_layer.clone({
    opacity: 0,
    transitions: {
      getPosition: { duration: PRIME_TRANSITION_MS, easing: d3.easeCubic },
    },
    updateTriggers: {
      ...layers_obj.cell_layer.props.updateTriggers,
      getPosition: [viz_state.obs_store.umap_state.get(), 'prime'],
    },
  });
};

// Reveal the cell layer after the hidden priming transition has settled, and
// mark transitions ready so the first user toggle animates over the full
// duration.
export const reveal_cell_layer_after_prime = (layers_obj, viz_state) => {
  if (viz_state.spatial) {
    viz_state.spatial.position_transitions_ready = true;
  }
  layers_obj.cell_layer = layers_obj.cell_layer.clone({ opacity: 1 });
};
