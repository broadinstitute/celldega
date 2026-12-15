import { PathLayer } from 'deck.gl';

import {
  crop_fade_signature,
  crop_filter_signature,
  get_axis_edge_positions,
} from '../../matrix/crop_filter';

const SNAP_ANNOTATION_LAYER_IDS = new Set([
  'row-layer',
  'col-layer',
  'row-label-layer',
  'row-label-layer-focus',
  'col-label-layer',
  'row-attr-label-layer',
  'col-attr-label-layer',
]);

export const get_layer_update_triggers = (layer) =>
  layer?.props?.updateTriggers || {};

export const get_matrix_body_layer_id = (viz_state) => {
  const rev = viz_state.mat?._body_layer_rev || 0;
  return rev > 0 ? `mat-layer-${rev}` : 'mat-layer';
};

/**
 * Shared updateTriggers for the matrix body layer at reorder time. Keying
 * getPosition/getSize/getRadius off the current order (plus mode + composition
 * normalization) ensures both the heatmap (position) and composition
 * (position + per-segment size) bodies refresh on any reorder.
 *
 * @param {object} viz_state - Visualization state.
 * @param {Array} [extra] - Extra values to fold into the trigger key.
 * @returns {object} updateTriggers object for a mat-layer clone.
 */
export const mat_reorder_triggers = (viz_state, extra = []) => {
  const key = [
    viz_state.order.current.row,
    viz_state.order.current.col,
    viz_state.mat.viz_mode,
    viz_state.mat.composition_normalized,
    crop_filter_signature(viz_state),
    crop_fade_signature(viz_state),
    ...extra,
  ];
  return {
    getPosition: key,
    getSize: key,
    getRadius: key,
    getFillColor: [
      ...key,
      viz_state.mat?.comp_hover_row,
      viz_state.mat?.comp_hover_col,
      viz_state.dendro?._highlight_rev || 0,
    ],
  };
};

// Row/col label getColor invalidation keys. Live here (not label_layers.js)
// so text_buttons.js can rebuild them on button reorders without an import
// cycle (label_layers imports text_buttons). The opposite axis's order is a
// key because the reorder-driver highlight (the double-clicked label shown in
// blue) is only valid while that axis is still custom-sorted by it.
export const row_label_color_triggers = (viz_state) => [
  crop_filter_signature(viz_state),
  crop_fade_signature(viz_state),
  viz_state.labels?._row_vis_rev || 0,
  viz_state.labels?._row_style_rev || 0,
  viz_state.order?.current?.col,
];

export const col_label_color_triggers = (viz_state) => [
  crop_filter_signature(viz_state),
  crop_fade_signature(viz_state),
  viz_state.labels?._col_style_rev || 0,
  viz_state.order?.current?.row,
];

// The blue of highlighted labels (label_layers.js), for the clicked tile.
const SELECTED_TILE_COLOR = [47, 116, 255, 255];
const SELECTED_TILE_LAYER_ID = 'selected-tile-layer';

// Each Clustergram's state, by its layer registry, so its list of layers can
// draw the clicked tile where that tile is now (reorders and crops move it).
const tile_states = new WeakMap();

/** Let `get_mat_layers_list(layers_mat)` outline this Clustergram's clicked tile. */
export const track_selected_tile = (layers_mat, viz_state) => {
  tile_states.set(layers_mat, viz_state);
};

/**
 * The outline of the tile clicked last (`viz_state.mat.selected_tile`: its row
 * and column, by matrix index), or null when there is none or a crop hides it.
 * Reused while the tile stays put, so redrawing (e.g. on every pan) is cheap.
 */
export const selected_tile_layer = (viz_state) => {
  const mat = viz_state?.mat;
  const tile = mat?.selected_tile;
  const rows = tile && get_axis_edge_positions(viz_state, 'row', tile.row);
  const cols = tile && get_axis_edge_positions(viz_state, 'col', tile.col);
  if (!rows || !cols) {
    // Off the layer list, deck.gl finalizes the outline: the tile's next
    // outline is a new layer, even where the old one was.
    if (mat) mat._selected_tile_cache = null;
    return null;
  }
  const [x0, x1] = cols;
  const [y0, y1] = rows;
  const key = [x0, x1, y0, y1].join(',');
  const cached = viz_state.mat._selected_tile_cache;
  if (cached?.key === key) return cached.layer;
  const layer = new PathLayer({
    id: SELECTED_TILE_LAYER_ID,
    data: [
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ],
    ],
    getPath: (path) => path,
    getColor: SELECTED_TILE_COLOR,
    getWidth: 2,
    widthUnits: 'pixels',
    pickable: false,
  });
  viz_state.mat._selected_tile_cache = { key, layer };
  return layer;
};

export const get_mat_layers_list = (layers_mat, options = {}) => {
  const { snap_annotations = false } = options;
  const layers_list = [
    layers_mat.mat_layer,
    layers_mat.row_cat_layer,
    layers_mat.col_cat_layer,
    layers_mat.row_label_layer,
    layers_mat.col_label_layer,
    layers_mat.row_dendro_layer,
    layers_mat.col_dendro_layer,
  ];

  // Temporary full-tree preview. These are ordinary deck.gl layers rendered
  // by deck_mat in dedicated overlapping views; no second canvas or Deck is
  // involved. Their order mirrors the visual stack: backdrop, branches, then
  // the water/cut/caption foreground.
  [
    layers_mat.dendro_tree_background_layer,
    layers_mat.row_dendro_tree_branches_layer,
    layers_mat.col_dendro_tree_branches_layer,
    layers_mat.dendro_tree_water_layer,
    layers_mat.dendro_tree_cut_outline_layer,
    layers_mat.dendro_tree_cut_layer,
    layers_mat.dendro_tree_caption_layer,
  ].forEach((layer) => {
    if (layer) layers_list.push(layer);
  });

  // Hover outline around the hovered category's tiles (above the tiles)
  if (layers_mat.row_cat_outline_layer) {
    layers_list.push(layers_mat.row_cat_outline_layer);
  }
  if (layers_mat.col_cat_outline_layer) {
    layers_list.push(layers_mat.col_cat_outline_layer);
  }

  // Blue outline around the clicked tile (above the tiles).
  const tile_layer = selected_tile_layer(tile_states.get(layers_mat));
  if (tile_layer) {
    layers_list.push(tile_layer);
  }

  // Bold overlay for the focused row label (drawn above the base labels)
  if (layers_mat.row_label_focus_layer) {
    layers_list.push(layers_mat.row_label_focus_layer);
  }

  // Add attribute label layers if they exist
  if (layers_mat.col_attr_label_layer) {
    layers_list.push(layers_mat.col_attr_label_layer);
  }
  if (layers_mat.row_attr_label_layer) {
    layers_list.push(layers_mat.row_attr_label_layer);
  }

  if (!snap_annotations) {
    return layers_list;
  }

  return layers_list.map((layer) =>
    layer && SNAP_ANNOTATION_LAYER_IDS.has(layer.id)
      ? layer.clone({ transitions: false })
      : layer
  );
};

export const layer_filter = ({ layer, viewport }) => {
  if (viewport.id === 'matrix' && layer.id.includes('mat-layer')) {
    return true;
  } else if (viewport.id === 'matrix' && layer.id === SELECTED_TILE_LAYER_ID) {
    return true;
  } else if (viewport.id === 'rows' && layer.id === 'row-layer') {
    return true;
  } else if (viewport.id === 'cols' && layer.id === 'col-layer') {
    return true;
  } else if (viewport.id === 'rows' && layer.id === 'row-cat-outline-layer') {
    return true;
  } else if (viewport.id === 'cols' && layer.id === 'col-cat-outline-layer') {
    return true;
  } else if (viewport.id === 'rows' && layer.id.includes('row-label-layer')) {
    return true;
  } else if (viewport.id === 'cols' && layer.id === 'col-label-layer') {
    return true;
  } else if (viewport.id === 'dendro_rows' && layer.id === 'row-dendro-layer') {
    return true;
  } else if (viewport.id === 'dendro_cols' && layer.id === 'col-dendro-layer') {
    return true;
  } else if (
    viewport.id === 'dendro_tree_backdrop' &&
    layer.id === 'dendro-tree-background-layer'
  ) {
    return true;
  } else if (
    viewport.id === 'dendro_tree_rows' &&
    layer.id === 'row-dendro-tree-branches-layer'
  ) {
    return true;
  } else if (
    viewport.id === 'dendro_tree_cols' &&
    layer.id === 'col-dendro-tree-branches-layer'
  ) {
    return true;
  } else if (
    viewport.id === 'dendro_tree_foreground' &&
    [
      'dendro-tree-water-layer',
      'dendro-tree-cut-outline-layer',
      'dendro-tree-cut-layer',
      'dendro-tree-caption-layer',
    ].includes(layer.id)
  ) {
    return true;
  } else if (
    viewport.id === 'col_attr_labels' &&
    layer.id === 'col-attr-label-layer'
  ) {
    // Column attribute labels appear in a static view at the right
    return true;
  } else if (
    viewport.id === 'row_attr_labels' &&
    layer.id === 'row-attr-label-layer'
  ) {
    // Row attribute labels appear in a static view at the top-left
    return true;
  }

  return false;
};

const redraw_matrix = (viz_state) =>
  viz_state.deck_mat?.setProps?.({
    layers: get_mat_layers_list(viz_state.layers_mat),
  });

/**
 * Outline a clicked tile, by its row and column (matrix indices). Linked views
 * show that tile (e.g. a Yearbook shows the cluster's cells, ranked by the gene).
 */
export const select_tile = (viz_state, row, col) => {
  viz_state.mat.selected_tile = { row, col };
  redraw_matrix(viz_state);
};

/** Drop the clicked tile's outline: another click replaced what it showed. */
export const clear_selected_tile = (viz_state) => {
  if (!viz_state?.mat?.selected_tile) return;
  viz_state.mat.selected_tile = null;
  redraw_matrix(viz_state);
};
