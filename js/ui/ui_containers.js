import {
  DrawPolygonByDraggingMode,
  ViewMode,
} from '@deck.gl-community/editable-layers';
import * as d3 from 'd3';

import { toggle_background_layer_visibility } from '../deck-gl/layers/background_layer';
import { update_cell_pickable_state } from '../deck-gl/layers/cell_layer';
import {
  update_edit_layer_mode,
  calc_and_update_rgn_bar_graph,
  sync_region_to_model,
} from '../deck-gl/layers/edit_layer';
import { toggle_visibility_image_layers } from '../deck-gl/layers/image_layers';
import { build_nbhd_cloud_gene_bar_data } from '../deck-gl/layers/nbhd_cloud_shapes_layer';
import { toggle_nbhd_layer_visibility } from '../deck-gl/layers/nbhd_layer';
import { update_path_pickable_state } from '../deck-gl/layers/path_layer';
import { update_trx_pickable_state } from '../deck-gl/layers/trx_layer';
import { set_composition_normalized } from '../deck-gl/matrix/composition_layer';
import { set_dot_size_encoded } from '../deck-gl/matrix/mat_layer';
import { apply_rank_view } from '../deck-gl/matrix/rank_views';
import { get_layers_list } from '../deck-gl/utils/layers_ist';
import {
  group_bar_data,
  selected_bar_names,
} from '../global_variables/cell_attributes';
import {
  comparison_bar_data,
  comparison_key,
  gene_color,
} from '../global_variables/gene_comparison';
import {
  is_orbit_technology,
  is_neighborhood_cloud_technology,
} from '../global_variables/image_info';
import { get_rank_view_stops, has_rank_views } from '../matrix/rank_views';
import { debounce } from '../utils/debounce';
import { refresh_layer } from '../utils/refresh_layer';

import {
  make_bar_graph,
  attach_bar_tooltip,
  bar_callback_nbhd,
  bar_callback_nbhd_cloud_cluster,
  bar_callback_nbhd_cloud_slice,
  bar_callback_cat,
  bar_svg_height,
  BAR_HEIGHT,
  make_bar_container,
  bar_callback_gene,
} from './bar_plot';
import { CONTROL_FONT_SIZE, control_width } from './control_style';
import { add_dataset_menu } from './dataset_dropdown';
import { update_dendro_from_slider } from './dendro_slider';
import { is_gene_axis, make_gene_info_box } from './gene_info';
import { set_gene_search, set_matrix_row_search } from './gene_search';
import { make_image_source_control } from './image_source';
import { embed_logo_in_search, pin_logo } from './logo';
import { init_matrix_cat_bars } from './matrix_cat_bars';
import { make_matrix_dropdown } from './matrix_dropdown';
import {
  make_img_layer_slider_callback,
  make_slider,
  toggle_slider,
  set_slider_value,
  ini_discrete_slider_params,
  ini_selected_gene_trx_focus,
  ini_slider,
  ini_slider_params,
  ini_trx_slider_modes,
} from './sliders';
import {
  apply_state_button_style,
  make_button,
  make_edit_button,
  make_reorder_dropdown,
  make_text_toggle_group,
} from './text_buttons';

const can_scroll_vertically = (element, delta_y) => {
  const { overflowY } = window.getComputedStyle(element);
  if (overflowY !== 'auto' && overflowY !== 'scroll') return false;
  if (element.scrollHeight <= element.clientHeight) return false;
  return delta_y < 0
    ? element.scrollTop > 0
    : element.scrollTop + element.clientHeight < element.scrollHeight - 1;
};

export const block_page_scroll_in_panel = (event) => {
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  const panel = event.currentTarget;
  for (
    let node = event.target;
    node && node !== panel;
    node = node.parentElement
  ) {
    if (node instanceof Element && can_scroll_vertically(node, event.deltaY)) {
      return;
    }
  }
  event.preventDefault();
};

export const make_ui_container = () => {
  const ui_container = document.createElement('div');
  ui_container.style.display = 'flex';
  ui_container.style.flexDirection = 'row';
  ui_container.style.border = '1px solid #d3d3d3';
  ui_container.className = 'ui_container';
  ui_container.style.height = '100px';

  // ✅ CSS rules to prevent border cutoff
  ui_container.style.boxSizing = 'border-box';
  ui_container.style.width = '100%';
  ui_container.style.maxWidth = '100%';
  ui_container.style.margin = '0 auto';

  // The control panel's columns (IMG/CELL/TRX/etc.) have fixed pixel widths
  // and don't wrap. When the host page is narrower than their combined
  // width (e.g. embedded in a docs article column), scroll horizontally
  // instead of squeezing them; the logo stays in the top-right corner (see
  // pin_logo).
  ui_container.style.overflowX = 'auto';

  // Vertical wheel gestures over a control panel never scroll the page. A
  // scrollable box inside the panel (bar plots, gene info) still scrolls while
  // it has room in that direction; otherwise the gesture is absorbed.
  // Horizontal gestures are left alone so the panel itself can still scroll
  // sideways when it is wider than the page.
  ui_container.addEventListener('wheel', block_page_scroll_in_panel, {
    passive: false,
  });

  return ui_container;
};

export const make_ctrl_container = () => {
  const ctrl_container = document.createElement('div');
  ctrl_container.style.display = 'flex';
  ctrl_container.style.flexDirection = 'row';
  ctrl_container.className = 'ctrl_container';
  // flex (not a hard width:100%) so it shares ui_container's width with the
  // non-shrinking logo button instead of competing with it for space.
  // min-width:0 lets it shrink below its content size so the *row* (not the
  // logo) is what scrolls when content is wider than the available space.
  ctrl_container.style.flex = '1 1 auto';
  ctrl_container.style.minWidth = '0';
  return ctrl_container;
};

export const flex_container = (class_name, flex_direction, height = null) => {
  const container = document.createElement('div');
  container.className = class_name;

  container.style.display = 'flex';
  container.style.flexDirection = flex_direction;

  if (height !== null) {
    container.style.height = `${height}px`;
    container.style.overflow = 'scroll';
  }

  return container;
};

export const make_slider_container = (class_name) => {
  const slider_container = document.createElement('div');
  slider_container.className = class_name;
  slider_container.style.width = '100%';
  slider_container.style.marginLeft = '2px';
  slider_container.style.marginTop = '2px';
  return slider_container;
};

const SKETCH_MODE_CONFIG = {
  throttleMs: 16,
};

const ignores_sketch_shortcut = (event) => {
  if (
    event.defaultPrevented ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey
  ) {
    return true;
  }

  const { target } = event;
  const tag_name = target?.tagName?.toLowerCase();
  return (
    target?.isContentEditable ||
    tag_name === 'input' ||
    tag_name === 'textarea' ||
    tag_name === 'select' ||
    tag_name === 'button'
  );
};

const set_sketch_mode = (active, deck_ist, layers_obj, viz_state) => {
  const sketch_button = viz_state.edit?.buttons?.sktch;
  if (!sketch_button) return;

  const button = d3.select(sketch_button);

  if (active) {
    button.classed('active', true).style('color', 'blue');
    viz_state.edit.mode = 'sktch';

    update_edit_layer_mode(
      layers_obj,
      DrawPolygonByDraggingMode,
      SKETCH_MODE_CONFIG
    );
    update_cell_pickable_state(layers_obj, false);
    update_path_pickable_state(layers_obj, false);
    update_trx_pickable_state(layers_obj, false);
  } else {
    button.classed('active', false).style('color', 'gray');
    viz_state.edit.mode = 'view';

    update_edit_layer_mode(layers_obj, ViewMode);
    update_cell_pickable_state(layers_obj, true);
    update_path_pickable_state(layers_obj, true);
    update_trx_pickable_state(layers_obj, true);
  }

  const layers_list = get_layers_list(
    layers_obj,
    viz_state.close_up,
    viz_state
  );
  deck_ist.setProps({ layers: layers_list });
};

const MATRIX_UI_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "San Francisco", "Helvetica Neue", Helvetica, Arial, sans-serif';

/**
 * Show/hide viz_mode-dependent control-panel chrome: the "TILE: PROP|UNIT"
 * and "PROP|COUNTS" toggles, and the row Dendro slider (never meaningful in
 * composition mode, since rows aren't equal height once stacked). Call after
 * any change to `viz_state.mat.viz_mode`.
 *
 * @param {object} viz_state - Visualization state.
 */
export const update_mode_button_visibility = (viz_state) => {
  const buttons = viz_state.mode_buttons;
  if (!buttons) return;

  const is_dotplot = viz_state.mat.viz_mode === 'dotplot';
  const is_composition = viz_state.mat.viz_mode === 'composition';

  buttons.dot.container.style.display = is_dotplot ? 'inline-flex' : 'none';
  buttons.normalized.container.style.display = is_composition
    ? 'inline-flex'
    : 'none';

  if (viz_state.dendro?.sliders?.row) {
    viz_state.dendro.sliders.row.style.display = is_composition ? 'none' : '';
  }
};

export const make_matrix_ui_container = (deck_mat, layers_mat, viz_state) => {
  const ui_container = make_ui_container();

  // Left control block: a fixed-column grid (label | order/readout | slider)
  // so optional rows -- DIM (only with precomputed views) and the body-mode
  // toggles (only for dot plots / compositions) -- drop out without shifting
  // the columns of the rows that remain.
  const grid = document.createElement('div');
  grid.className = 'matrix_controls';
  Object.assign(grid.style, {
    display: 'grid',
    gridTemplateColumns: '28px 40px 80px',
    columnGap: '6px',
    rowGap: '5px',
    alignItems: 'center',
    alignContent: 'start',
    margin: '3px 6px 0 6px',
    flexShrink: '0',
  });

  const append_label = (text) =>
    d3
      .select(grid)
      .append('div')
      .text(text)
      .style('white-space', 'nowrap')
      .style('font-size', CONTROL_FONT_SIZE)
      .style('font-weight', 'bold')
      .style('color', 'black')
      .style('user-select', 'none')
      .style('font-family', MATRIX_UI_FONT_FAMILY);

  // MAT row: with several matrices, the dropdown that switches between them.
  const matrix_dropdown = make_matrix_dropdown(viz_state.matrix_menu);
  if (matrix_dropdown) {
    append_label('MAT:');
    matrix_dropdown.style.gridColumn = '2 / -1';
    grid.appendChild(matrix_dropdown);
    viz_state.matrix_dropdown = matrix_dropdown;
  }

  // COL / ROW rows: order dropdown + dendrogram slider per axis. Columns come
  // first, as their labels sit above the rows'.
  viz_state.dendro.sliders = {};
  ['col', 'row'].forEach((axis) => {
    append_label(axis === 'row' ? 'ROW:' : 'COL:');

    make_reorder_dropdown(grid, axis, deck_mat, layers_mat, viz_state);

    const slider = document.createElement('input');
    viz_state.dendro.sliders[axis] = slider;
    const ini_dendro_value = 50;
    viz_state.dendro.sliders[`${axis}_percent`] = ini_dendro_value;
    ini_slider_params(slider, ini_dendro_value, (event) =>
      update_dendro_from_slider(deck_mat, layers_mat, viz_state, axis, event)
    );
    slider.title = 'Dendrogram';
    slider.style.width = '80px';
    slider.style.margin = '0';
    grid.appendChild(slider);
  });

  // Light gray rule between the ordering controls (top) and the view/action
  // controls (bottom); present whether or not the DIM row is.
  d3.select(grid)
    .append('div')
    .style('grid-column', '1 / -1')
    .style('height', '1px')
    .style('background', '#d3d3d3');

  // -------------------------------------------------------------------------
  // DIM: reduced-dimensionality views. Each stop is a filter level precomputed
  // and independently re-biclustered by `Matrix.cluster(view=...)`, with the
  // last stop being the full matrix -- the slider loads a level, it never
  // computes one. The whole row is omitted for matrices exported without views.
  // -------------------------------------------------------------------------
  if (has_rank_views(viz_state)) {
    append_label('DIM:');

    const stops = get_rank_view_stops(viz_state);
    const total_rows = viz_state.mat.num_rows;
    const view_type = viz_state.rank_view?.view_type || 'rank';
    const per_cluster = viz_state.rank_view?.level_unit === 'per_cluster';
    const by_level = viz_state.rank_view?.by_level;

    const readout = d3
      .select(grid)
      .append('div')
      .style('font-size', CONTROL_FONT_SIZE)
      .style('white-space', 'nowrap')
      .style('color', '#47515b')
      .style('user-select', 'none')
      .style('font-family', MATRIX_UI_FONT_FAMILY);

    // The readout stays compact ("5/clust"); the ranking is named in the
    // tooltip because it changes what a level *means*: RANK counts markers
    // per cluster (5 = each cluster's top 5), while SUM/VAR/MEAN cap total
    // rows outright.
    const RANKING_LABELS = {
      rank_genes_groups: 'RANK',
      var: 'VAR',
      sum: 'SUM',
      mean: 'MEAN',
    };
    const ranking_label = RANKING_LABELS[view_type] || view_type.toUpperCase();

    const describe_stop = (stop) => {
      if (stop == null) return 'all';
      return per_cluster ? `${stop}/clust` : `${stop}`;
    };

    const describe_title = (stop) => {
      if (stop == null) return `${ranking_label}: all ${total_rows} rows`;
      if (per_cluster) {
        const rows = by_level?.get(stop)?.n_rows;
        return `${ranking_label}: top ${stop} markers per cluster (rank_genes_groups) — ${rows} of ${total_rows} rows`;
      }
      return `${ranking_label}: top ${stop} of ${total_rows} rows by ${view_type}`;
    };

    const update_readout = (stop) => {
      readout.text(describe_stop(stop)).attr('title', describe_title(stop));
    };

    const rank_slider = make_slider();
    viz_state.rank_view.slider = rank_slider;

    const ini_index = Math.max(
      0,
      stops.indexOf(viz_state.rank_view.current ?? null)
    );

    ini_discrete_slider_params(rank_slider, {
      min: 0,
      max: stops.length - 1,
      step: 1,
      value: ini_index,
      callback: (event) => {
        const stop = stops[Number(event.target.value)] ?? null;
        update_readout(stop);
        apply_rank_view(deck_mat, layers_mat, viz_state, stop);
      },
    });
    rank_slider.style.width = '80px';
    rank_slider.style.margin = '0';

    update_readout(stops[ini_index] ?? null);

    // Lets a Python-driven `rank_dim` change move the control, which otherwise
    // only ever moves through direct user input.
    viz_state.rank_view.sync_control = (stop) => {
      const index = stops.indexOf(stop ?? null);
      if (index < 0) return;

      set_slider_value(rank_slider, index);
      update_readout(stop ?? null);
    };

    grid.appendChild(rank_slider);
  }

  // ---------------------------------------------------------------------
  // Actions row: CROP | UNDO, then the body-mode toggles -- PROP|UNIT
  // (dotplot only) or PROP|COUNTS (composition only), shown/hidden per
  // `viz_mode` (see `update_mode_button_visibility`).
  // ---------------------------------------------------------------------
  const action_container = flex_container('matrix_action_container', 'row');
  action_container.style.gridColumn = '1 / -1';
  action_container.style.alignItems = 'center';
  // Spread across the grid's width: CROP | UNDO, the mode toggles, then SNAP
  // (added by matrix_viz) at the right.
  action_container.style.justifyContent = 'space-between';
  action_container.style.gap = '6px';
  // Sit a little closer to the DIM/COL row above.
  action_container.style.marginTop = '-2px';

  const crop_container = flex_container('crop_container', 'row');
  crop_container.style.alignItems = 'center';

  const action_text = (selection, text) =>
    selection
      .append('div')
      .text(text)
      .style('display', 'inline-flex')
      .style('font-size', CONTROL_FONT_SIZE)
      .style('font-family', MATRIX_UI_FONT_FAMILY);

  const crop_button = action_text(d3.select(crop_container), 'CROP').on(
    'click',
    () => {
      viz_state.crop?.toggle();
    }
  );
  // Same spacer as make_text_toggle_group's PROP | UNIT.
  action_text(d3.select(crop_container), '|')
    .style('margin', '0 3px')
    .style('font-weight', 'bold')
    .style('color', 'black')
    .style('user-select', 'none');
  const undo_button = action_text(d3.select(crop_container), 'UNDO').on(
    'click',
    () => {
      viz_state.crop?.undo();
    }
  );

  viz_state.crop?.set_controls({
    set_active: (active) => {
      apply_state_button_style(crop_button, active, viz_state);
    },
    set_crop_enabled: (enabled) => {
      crop_button
        .style('opacity', enabled ? 1 : 0.55)
        .style('pointer-events', enabled ? 'auto' : 'none');
    },
    set_undo_enabled: (enabled) => {
      apply_state_button_style(undo_button, enabled, viz_state)
        .style('opacity', enabled ? 1 : 0.55)
        .style('pointer-events', enabled ? 'auto' : 'none');
    },
  });

  const mode_container = flex_container('mode_container', 'row');
  mode_container.style.alignItems = 'center';

  // dot_size_encoded: true -> size encodes the fraction/dot matrix ("PROP"),
  // false -> forced to a full, unit-scaled tile ("UNIT").
  const dot_toggle = make_text_toggle_group(
    mode_container,
    [
      { label: 'prop', value: true },
      { label: 'unit', value: false },
    ],
    viz_state.mat.dot_size_encoded,
    (value) => set_dot_size_encoded(deck_mat, layers_mat, viz_state, value),
    viz_state
  );

  const normalized_toggle = make_text_toggle_group(
    mode_container,
    [
      { label: 'prop', value: true },
      { label: 'counts', value: false },
    ],
    viz_state.mat.composition_normalized,
    (value) =>
      set_composition_normalized(deck_mat, layers_mat, viz_state, value),
    viz_state
  );
  // Drop the toggle group's own offsets so PROP | UNIT shares CROP | UNDO's
  // baseline.
  [dot_toggle, normalized_toggle].forEach(({ container }) => {
    container.style.marginLeft = '0px';
    container.style.marginTop = '0px';
  });

  viz_state.mode_buttons = {
    dot: dot_toggle,
    normalized: normalized_toggle,
  };
  update_mode_button_visibility(viz_state);

  action_container.appendChild(crop_container);
  action_container.appendChild(mode_container);
  grid.appendChild(action_container);
  ui_container.appendChild(grid);

  // ROW / COL category bars sit between the controls and the search column.
  // They are built into a slot so they can still be added after manual
  // categories load (see matrix_viz's bootstrap_manual_categories).
  const cat_bars_slot = document.createElement('div');
  cat_bars_slot.className = 'matrix_cat_bars_slot';
  // The bars and the search column narrow (to a point) before the panel scrolls,
  // so a narrow Clustergram keeps its controls within its own width.
  cat_bars_slot.style.flex = '0 1 auto';
  cat_bars_slot.style.minWidth = '0';
  viz_state.cat_bars_slot = cat_bars_slot;
  ui_container.appendChild(cat_bars_slot);
  init_matrix_cat_bars(viz_state, cat_bars_slot);

  // Search + gene info stack vertically in one column: ui_container is a flex
  // row, so appending them as siblings would widen the control panel instead.
  const search_container = flex_container('matrix_search_container', 'column');
  // 136px search/info column (plus its 10px indent), narrowing to 90px.
  search_container.style.flex = '0 1 146px';
  search_container.style.minWidth = '100px';
  search_container.style.marginRight = '6px';

  const row_search = set_matrix_row_search(viz_state, (row_index) =>
    viz_state.focus_row?.(row_index)
  );
  search_container.appendChild(row_search);
  ui_container.appendChild(search_container);

  // Gene name/description panel (same one Landscape shows under its gene
  // search). Stateful by design: it tracks the *selected* gene only, while
  // hover information goes to the row-label tooltip.
  if (is_gene_axis(viz_state, 'row')) {
    // Height fits the remaining room under the search input inside the
    // control panel's fixed 100px height.
    const gene_info_box = make_gene_info_box({
      marginLeft: '10px',
      height: '68px',
      width: 'calc(100% - 10px)',
    });
    viz_state.gene_info_box = gene_info_box;
    search_container.appendChild(gene_info_box.element);

    // Selecting a gene (row-label click, search, or an Enrich link) pins its
    // description and echoes it into the search box, which doubles as a
    // state viewer for "which gene am I on" — same as Landscape's gene bar.
    // Assigning `.value` doesn't fire an `input` event, so this can't
    // re-trigger the search's focus zoom.
    viz_state.obs_store?.selected_genes?.subscribe(
      (selected_genes) => {
        if (selected_genes?.length === 1) {
          gene_info_box.show(selected_genes[0]);
          if (viz_state.row_search?.input) {
            viz_state.row_search.input.value = selected_genes[0];
          }
        } else if (!selected_genes?.length) {
          gene_info_box.clear();
          if (viz_state.row_search?.input) {
            viz_state.row_search.input.value = '';
          }
        }
      },
      { immediate: false }
    );
  }

  // The search row, sized to the gene info box below it; the logo, small, in
  // the panel's top-right corner whatever its width.
  embed_logo_in_search(viz_state.row_search.input, 'clustergram', '100%', {
    with_logo: false,
  });
  pin_logo(ui_container, 'clustergram');

  return ui_container;
};

export const make_ist_ui_container = (
  dataset_name,
  deck_ist,
  layers_obj,
  viz_state
) => {
  const ui_container = make_ui_container();
  const ctrl_container = make_ctrl_container();

  viz_state.containers.image = flex_container('image_container', 'column');

  const img_layers_container = flex_container(
    'img_layers_container',
    'column',
    72
  );
  img_layers_container.style.width = '135px';
  img_layers_container.style.border = '1px solid #d3d3d3';
  img_layers_container.style.marginTop = '3px';
  img_layers_container.style.marginLeft = '2px';

  img_layers_container.addEventListener('wheel', (event) => {
    const { scrollTop, scrollHeight, clientHeight } = img_layers_container;
    const atTop = scrollTop === 0;
    const atBottom = scrollTop + clientHeight === scrollHeight;

    if ((atTop && event.deltaY < 0) || (atBottom && event.deltaY > 0)) {
      event.preventDefault();
    }
  });

  const bar_container_width = '115px';

  const cell_container = flex_container('cell_container', 'column');
  // widths are custom because of the length of the text buttons varies
  cell_container.style.width = bar_container_width;
  const cell_ctrl_container = flex_container('cell_ctrl_container', 'row');
  cell_ctrl_container.style.marginLeft = '0px';

  // gene container will contain trx button/slider and gene search
  const gene_container = flex_container('gene_container', 'column');
  gene_container.style.marginTop = '0px';
  gene_container.style.width = bar_container_width;
  const trx_container = flex_container('trx_container', 'row');

  // neighborhood-cloud repurposes the CELL slot itself (button relabeled
  // "NBHD", radius slider dropped in favor of the opacity slider) rather
  // than building a separate NBHD section -- see the cell_ctrl_container
  // block below. The legacy 2D nbhd feature still gets its own section.
  const nbhdControlsEnabled = viz_state.nbhd.is_nbhd && !viz_state.nbhd.edit;

  let nbhd_container;
  let nbhd_ctrl_container;
  if (viz_state.nbhd.is_nbhd) {
    nbhd_container = flex_container('nbhd_container', 'column');
    nbhd_container.style.width = bar_container_width;
    nbhd_ctrl_container = flex_container('nbhd_ctrl_container', 'row');
    nbhd_ctrl_container.style.marginLeft = '0px';
    nbhd_ctrl_container.style.height = '22.5px';
  }

  let nbhd_cloud_slice_container;
  if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
    nbhd_cloud_slice_container = flex_container(
      'nbhd_cloud_slice_container',
      'column'
    );
    nbhd_cloud_slice_container.style.width = bar_container_width;
  }

  const cell_slider_container = make_slider_container('cell_slider_container');
  const trx_slider_container = make_slider_container('trx_slider_container');
  let nbhd_slider_container;
  if (nbhdControlsEnabled) {
    nbhd_slider_container = make_slider_container('nbhd_slider_container');
  }

  const { technology } = viz_state.img.landscape_parameters;
  const isChromium = technology === 'Chromium';
  const isPointCloud = is_orbit_technology(technology);

  // Registered unconditionally (not just for non-orbit technologies) so that
  // `viz_state.obs_store.viz_background_layer.set(false)` (set early in
  // landscape_ist.js for any technology without an image layer, including
  // point-cloud/neighborhood-cloud) actually takes effect. Without this, the
  // background layer's default `visible: true` stands, and its solid black
  // fill polygon (background_layer.js) never gets hidden for orbit
  // technologies.
  viz_state.obs_store.viz_background_layer.subscribe((visible) => {
    toggle_background_layer_visibility(layers_obj, visible);
    refresh_layer(viz_state, layers_obj, 'background_layer');
  });

  // Hide the gene panel (gene bar graph + gene search) for gene-less datasets
  // (e.g. a point-cloud DegaFiles written without cbg data). set_meta_gene has
  // already run, so an empty gene_names array reliably signals "no genes".
  const hasGenes = (viz_state.genes.gene_names?.length || 0) > 0;

  if (!isPointCloud) {
    const spatial_toggle_container = flex_container(
      'image_layer_container',
      'row'
    );

    spatial_toggle_container.style.flexWrap = 'wrap';
    if (isChromium && viz_state.umap.has_umap) {
      make_button(
        spatial_toggle_container,
        'ist',
        'UMAP',
        'blue',
        35,
        'button',
        deck_ist,
        layers_obj,
        viz_state
      );
    } else if (!isChromium) {
      if (viz_state.umap.has_umap === true) {
        const umap_active = viz_state.obs_store.umap_state.get();
        const ini_umap_color = umap_active ? 'blue' : 'gray';

        make_button(
          spatial_toggle_container,
          'ist',
          'UMAP',
          ini_umap_color,
          35,
          'button',
          deck_ist,
          layers_obj,
          viz_state
        );
      }

      if (viz_state.umap.has_umap || hasGenes) {
        make_button(
          spatial_toggle_container,
          'ist',
          'SPATIAL',
          viz_state.obs_store.umap_state.get() ? 'gray' : 'blue',
          50,
          'button',
          deck_ist,
          layers_obj,
          viz_state
        );
      }

      make_button(
        spatial_toggle_container,
        'ist',
        'IMG',
        'blue',
        30,
        'button',
        deck_ist,
        layers_obj,
        viz_state
      );
    }

    make_image_source_control(
      viz_state,
      layers_obj,
      spatial_toggle_container,
      img_layers_container
    );

    viz_state.containers.view_modes = spatial_toggle_container;
    viz_state.containers.image.appendChild(spatial_toggle_container);

    // The dataset shown, of several: named under the IMG row, above the image
    // channels (ui/dataset_dropdown.js).
    add_dataset_menu(
      viz_state.containers.image,
      img_layers_container,
      viz_state,
      deck_ist,
      layers_obj
    );

    const get_slider_by_name = (img, name) => {
      return img.image_layer_sliders.filter((slider) => slider.name === name);
    };

    const make_img_layer_ctrl = (img, inst_image) => {
      const inst_name = inst_image.button_name;

      const inst_container = flex_container('image_layer_container', 'row');
      inst_container.style.height = '21px';

      const ini_img_color = viz_state.obs_store.umap_state.get()
        ? 'gray'
        : 'blue';

      make_button(
        inst_container,
        'ist',
        inst_name,
        ini_img_color,
        75,
        'img_layer_button',
        deck_ist,
        layers_obj,
        viz_state
      );

      const inst_slider_container = make_slider_container(inst_name);

      const slider = get_slider_by_name(img, inst_name)[0];

      const img_layer_slider_callback = make_img_layer_slider_callback(
        inst_name,
        deck_ist,
        layers_obj,
        viz_state
      );

      const debounce_time = 100;
      const img_layer_slider_callback_debounced = debounce(
        img_layer_slider_callback,
        debounce_time
      );
      const ini_img_slider_value = 50;
      ini_slider_params(
        slider,
        ini_img_slider_value,
        img_layer_slider_callback_debounced
      );

      inst_slider_container.appendChild(slider);

      inst_container.appendChild(inst_slider_container);

      img_layers_container.appendChild(inst_container);
    };

    viz_state.img.image_info.map((inst_image) =>
      make_img_layer_ctrl(viz_state.img, inst_image)
    );

    viz_state.obs_store.viz_image_layers.subscribe((viz_image_layers) => {
      d3.select(viz_state.containers.image)
        .selectAll('.img_layer_button')
        .style('color', viz_image_layers ? 'blue' : 'gray');

      viz_state.img.image_layer_sliders.map((slider) =>
        toggle_slider(slider, viz_image_layers)
      );

      toggle_visibility_image_layers(layers_obj, viz_image_layers);

      refresh_layer(viz_state, layers_obj, 'image_layers');

      // move out of umap state if image is visible
      if (viz_image_layers && viz_state.obs_store.umap_state.get()) {
        viz_state.obs_store.landscape_view.set('spatial');
      }
    });

    viz_state.obs_store.viz_nbhd_layer.subscribe((visible) => {
      toggle_nbhd_layer_visibility(layers_obj, visible);
      refresh_layer(viz_state, layers_obj, 'nbhd_layer');
    });

    // Swap this whole slot (and the image source selector) for XY axes.
    const image_controls = document.createElement('div');
    viz_state.containers.image_controls = image_controls;
    image_controls.appendChild(img_layers_container);
    viz_state.containers.image.appendChild(image_controls);
  }

  // neighborhood-cloud repurposes this slot: "NBHD" (shapes show/hide)
  // instead of "CELL" (per-cell radius, meaningless here -- cells only ever
  // appear on demand for one selected neighborhood, via nbhd_cloud_cell_layer).
  // Starts blue/active either way, matching each layer's actual starting
  // visibility (shapes visible by default, same as the legacy CELL layer).
  make_button(
    cell_ctrl_container,
    'ist',
    viz_state.nbhd_cloud?.is_nbhd_cloud ? 'NBHD' : 'CELL',
    'blue',
    40,
    'button',
    deck_ist,
    layers_obj,
    viz_state
  );

  if (nbhdControlsEnabled) {
    make_button(
      nbhd_ctrl_container,
      'ist',
      'NBHD',
      'gray',
      40,
      'button',
      deck_ist,
      layers_obj,
      viz_state
    );
  }

  make_button(
    trx_container,
    'ist',
    'TRX',
    'blue',
    40,
    'button',
    deck_ist,
    layers_obj,
    viz_state
  );

  viz_state.sliders = {};

  if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
    // No per-cell radius control here (cells only appear on demand, per
    // selected neighborhood, via nbhd_cloud_cell_layer) -- the opacity
    // slider takes this slot instead.
    ini_slider('nbhd', deck_ist, layers_obj, viz_state);
    cell_slider_container.appendChild(viz_state.sliders.nbhd);
    cell_ctrl_container.appendChild(cell_slider_container);
    toggle_slider(viz_state.sliders.nbhd, true);
  } else {
    ini_slider('cell', deck_ist, layers_obj, viz_state);
    cell_slider_container.appendChild(viz_state.sliders.cell);
    cell_ctrl_container.appendChild(cell_slider_container);
  }

  // Only add the regular nbhd slider when NOT in edit mode
  // For edit mode, we'll add a separate opacity slider later (after buttons)
  if (nbhdControlsEnabled) {
    ini_slider('nbhd', deck_ist, layers_obj, viz_state);
    nbhd_slider_container.appendChild(viz_state.sliders.nbhd);
    nbhd_ctrl_container.appendChild(nbhd_slider_container);
    // neighborhood-cloud has no "exclusive active layer" concept (shapes and
    // cells coexist via the continuous zoom crossfade) -- the slider should
    // just start enabled, not tied to the legacy viz_nbhd_layer toggle.
    toggle_slider(
      viz_state.sliders.nbhd,
      viz_state.nbhd_cloud?.is_nbhd_cloud
        ? true
        : viz_state.obs_store.viz_nbhd_layer.get()
    );
  }

  viz_state.containers.bar_cluster = make_bar_container();

  viz_state.cats.svg_bar_cluster = d3.create('svg');
  viz_state.genes.svg_bar_gene = d3.create('svg');

  if (viz_state.nbhd.is_nbhd) {
    viz_state.nbhd.svg_bar_nbhd = d3.create('svg');
  }

  if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
    // Repurposes the CELL slot's bar graph (the per-cell cluster-count bar
    // makes no sense here -- there's no per-cell data loaded up front) into
    // a per-cluster bar: one bar per cluster, area summed across every
    // slice's instance of it, colored by that cluster's real color.
    // Selecting a cluster (bar click or shape click) applies across every
    // slice at once, not just one (slice, cluster) instance.
    viz_state.nbhd_cloud.svg_bar_cluster = d3.create('svg');

    const areaByCluster = new Map();
    viz_state.nbhd_cloud.meta_neighborhood.forEach((nb) => {
      const clusterId = String(nb.cluster_id);
      areaByCluster.set(
        clusterId,
        (areaByCluster.get(clusterId) ?? 0) + nb.area
      );
    });
    const clusterBarData = Array.from(areaByCluster, ([clusterId, area]) => ({
      name: clusterId,
      value: area,
    }));
    const clusterColorDict = viz_state.cats.color_dict_cluster;

    make_bar_graph(
      viz_state.containers.bar_cluster,
      bar_callback_nbhd_cloud_cluster,
      viz_state.nbhd_cloud.svg_bar_cluster,
      clusterBarData,
      clusterColorDict,
      deck_ist,
      layers_obj,
      viz_state
    );
  } else {
    make_bar_graph(
      viz_state.containers.bar_cluster,
      bar_callback_cat,
      viz_state.cats.svg_bar_cluster,
      viz_state.cats.cluster_counts,
      viz_state.cats.color_dict_cluster,
      deck_ist,
      layers_obj,
      viz_state,
      { tooltip: 'cluster' }
    );
  }

  viz_state.containers.bar_gene = make_bar_container();

  // only keep the top 100 genes in gene_counts
  const max_num_gene_bars = 1000;
  viz_state.genes.gene_counts = viz_state.genes.gene_counts
    .sort((a, b) => b.value - a.value)
    .slice(0, max_num_gene_bars);

  if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
    // Only genes with a shape (available_gene_shapes) or cell scatter
    // (available_gene_scatter) actually do anything when selected
    // (select_nbhd_cloud_gene) -- listing the generic top-gene panel here
    // would give ~100 bars that are all silent no-ops. Both kinds render
    // the same flat red in the bar itself (see build_nbhd_cloud_gene_bar_data).
    const geneColorDict = Object.fromEntries(
      [
        ...(viz_state.nbhd_cloud.available_gene_scatter ?? new Map()),
        ...(viz_state.nbhd_cloud.available_gene_shapes ?? new Map()),
      ].map(([gene]) => [gene, [255, 0, 0]])
    );

    make_bar_graph(
      viz_state.containers.bar_gene,
      bar_callback_gene,
      viz_state.genes.svg_bar_gene,
      build_nbhd_cloud_gene_bar_data(viz_state.nbhd_cloud),
      geneColorDict,
      deck_ist,
      layers_obj,
      viz_state
    );
  } else {
    make_bar_graph(
      viz_state.containers.bar_gene,
      bar_callback_gene,
      viz_state.genes.svg_bar_gene,
      viz_state.genes.top_gene_counts,
      viz_state.genes.color_dict_gene,
      deck_ist,
      layers_obj,
      viz_state,
      { tooltip: 'gene' }
    );
  }

  if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
    viz_state.nbhd_cloud.svg_bar_slice = d3.create('svg');
    viz_state.containers.bar_slice = make_bar_container();

    const sliceBarData = viz_state.nbhd_cloud.meta_slice.map((s) => ({
      name: s.slice_id,
      value: s.cell_count,
    }));
    const sliceColorDict = Object.fromEntries(
      sliceBarData.map((bar) => [bar.name, [136, 136, 136]])
    );

    make_bar_graph(
      viz_state.containers.bar_slice,
      bar_callback_nbhd_cloud_slice,
      viz_state.nbhd_cloud.svg_bar_slice,
      sliceBarData,
      sliceColorDict,
      deck_ist,
      layers_obj,
      viz_state
    );
  }

  const make_bar_cat_subscriber = (svg, container) => {
    return (selected_cats) => {
      // --- 1. Update the styles ---
      // Clearing the selection keeps the scroll position, so a bar just
      // deselected stays in view.
      if (!Array.isArray(selected_cats) || selected_cats.length === 0) {
        svg.selectAll('g').attr('font-weight', 'normal').attr('opacity', 1.0);
      } else {
        svg
          .selectAll('g')
          .attr('font-weight', (d) =>
            selected_cats.includes(d.name) ? 'bold' : 'normal'
          )
          .attr('opacity', (d) => (selected_cats.includes(d.name) ? 1.0 : 0.2));

        // --- 2. Scroll to the selected bar if only one is selected ---
        if (selected_cats.length === 1) {
          const inst_cat = selected_cats[0];

          const selectedBar = svg.selectAll('g').filter(function () {
            return d3.select(this).select('text').text() === inst_cat;
          });

          if (!selectedBar.empty()) {
            const barElement = selectedBar.node();
            const containerRect = container.getBoundingClientRect();
            const barRect = barElement.getBoundingClientRect();

            const barTop = barRect.top;
            const barBottom = barRect.bottom;
            const containerTop = containerRect.top;
            const containerBottom = containerRect.bottom;

            const barFullyVisible =
              barTop >= containerTop && barBottom <= containerBottom;

            if (!barFullyVisible) {
              const offsetTop = barTop - containerTop;
              const scrollTop = container.scrollTop + offsetTop;

              container.scrollTo({
                top: scrollTop,
                behavior: 'smooth',
              });
            }
          }
        }
      }
    };
  };

  const style_cluster_bars = make_bar_cat_subscriber(
    viz_state.cats.svg_bar_cluster,
    viz_state.containers.bar_cluster
  );
  // Under a label set, a label's bar stands for its clusters.
  viz_state.obs_store.selected_cats.subscribe(
    (selected_cats) =>
      style_cluster_bars(selected_bar_names(viz_state, selected_cats || [])),
    { immediate: false }
  );

  const style_gene_bars = make_bar_cat_subscriber(
    viz_state.genes.svg_bar_gene,
    viz_state.containers.bar_gene
  );
  viz_state.obs_store.selected_genes.subscribe(style_gene_bars, {
    immediate: false,
  });

  const subscriber_new_bar_data =
    ({
      svg,
      color_dict,
      color_of = null,
      selected_array,
      selected_of = null,
      group = null,
      bar_callback,
      container,
      tooltip,
    }) =>
    (published) => {
      // e.g. cluster counts grouped by label (see cell_attributes.js).
      const bar_data = group ? group(published || []) : published;
      const selected = selected_of ? selected_of() : selected_array;
      const bar_height = BAR_HEIGHT;
      const svg_height = bar_svg_height(bar_data.length);
      svg.attr('height', svg_height);

      const max_bar_width = 90;
      const bar_data_values = bar_data.map((d) => d.value);

      const y_scale = d3
        .scaleBand()
        .domain(d3.range(bar_data_values.length))
        .range([0, (bar_height + 1) * bar_data_values.length]);

      const x_scale = d3
        .scaleLinear()
        // `|| 1`: all-zero bars (e.g. compared genes with none in view) draw at
        // zero width rather than NaN.
        .domain([0, d3.max(bar_data_values) || 1])
        .range([0, max_bar_width]);

      const bars = svg.selectAll('g').data(bar_data, (d) => d.name);

      // Enter new bars
      const bars_enter = bars
        .enter()
        .append('g')
        .attr('transform', (d, i) => `translate(2,${y_scale(i) + 2})`)
        .on('click', (event, d) =>
          bar_callback(event, d, deck_ist, layers_obj, viz_state)
        );

      attach_bar_tooltip(bars_enter, tooltip, viz_state);

      bars_enter
        .append('rect')
        .attr('width', 0)
        .attr('height', y_scale.bandwidth() - 1)
        .transition()
        .duration(750)
        .attr('width', (d) => x_scale(d.value));

      bars_enter
        .append('text')
        .attr('fill', 'black')
        .attr('x', '5px')
        .attr('y', y_scale.bandwidth() / 2 - 1)
        .attr('dy', '0.35em')
        .attr('text-anchor', 'start')
        .attr('opacity', 0)
        .text((d) => d.name)
        .transition()
        .duration(750)
        .attr('opacity', 1);

      // Merge enter and update selections
      const bars_merged = bars.merge(bars_enter);

      // Update bars
      bars_merged
        .transition()
        .duration(750)
        .attr('transform', (d, i) => `translate(2,${y_scale(i) + 2})`);

      bars_merged
        .select('rect')
        .attr('width', (d) => x_scale(d.value))
        .attr('fill', (d) => {
          const rgb = (color_of ? color_of(d.name) : color_dict[d.name]) || [
            0, 0, 0,
          ];
          const opacity =
            selected.length === 0 || selected.includes(d.name) ? 1 : 0.1;
          return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${opacity})`;
        });

      bars_merged.select('text').text((d) => d.name);

      // Remove old bars
      bars.exit().transition().duration(750).attr('opacity', 0).remove();

      // Optional: scroll container to top
      if (container && !viz_state.close_up) {
        container.scrollTo({
          top: 0,
          behavior: 'smooth',
        });
      }
    };

  // The cell bars as last drawn: the whole dataset's counts until the view
  // publishes its own (zoomed out it doesn't), so a label set can regroup them.
  let last_cell_bars = viz_state.cats.cluster_counts || [];
  const draw_cell_bars = subscriber_new_bar_data({
    svg: viz_state.cats.svg_bar_cluster,
    color_dict: viz_state.cats.color_dict_cluster,
    // Read at draw time: the colors and selection change in place.
    color_of: (name) => viz_state.cats.color_dict_cluster?.[name],
    selected_array: [],
    selected_of: () =>
      selected_bar_names(viz_state, viz_state.cats.selected_cats || []),
    group: (bars) => group_bar_data(viz_state, bars),
    bar_callback: bar_callback_cat,
    container: viz_state.containers.bar_cluster,
    tooltip: 'cluster',
  });
  viz_state.obs_store.new_cell_bar_data.subscribe(
    (bars) => {
      last_cell_bars = bars || [];
      draw_cell_bars(last_cell_bars);
    },
    { immediate: false }
  );
  viz_state.redraw_cell_bars = () => draw_cell_bars(last_cell_bars);

  // Gene bars, which become the key while genes are compared: just those genes,
  // in their comparison colors (see gene_comparison.js).
  const draw_gene_bars = subscriber_new_bar_data({
    svg: viz_state.genes.svg_bar_gene,
    color_dict: viz_state.genes.color_dict_gene,
    color_of: (name) => gene_color(viz_state.genes, name),
    selected_array: viz_state.genes.selected_genes,
    bar_callback: bar_callback_gene,
    container: viz_state.containers.bar_gene,
    tooltip: 'gene',
  });
  let drawn_comparison = '';
  const show_gene_bars = (bar_data) => {
    drawn_comparison = comparison_key(viz_state.genes);
    draw_gene_bars(comparison_bar_data(viz_state.genes, bar_data));
  };
  if (!viz_state.nbhd_cloud?.is_nbhd_cloud) {
    viz_state.obs_store.new_gene_bar_data.subscribe(show_gene_bars, {
      immediate: false,
    });
    // A comparison starting, changing or ending redraws the bars it shows.
    viz_state.obs_store.selected_genes.subscribe(
      (selected_genes) => {
        if (comparison_key(viz_state.genes) === drawn_comparison) return;
        const latest = viz_state.obs_store.new_gene_bar_data.get();
        show_gene_bars(
          latest?.length ? latest : viz_state.genes.top_gene_counts || []
        );
        style_gene_bars(selected_genes);
      },
      { immediate: false }
    );
  } else {
    viz_state.obs_store.new_gene_bar_data.subscribe(draw_gene_bars, {
      immediate: false,
    });
  }

  cell_container.appendChild(cell_ctrl_container);
  cell_container.appendChild(viz_state.containers.bar_cluster);

  ini_slider('trx', deck_ist, layers_obj, viz_state);
  ini_selected_gene_trx_focus(deck_ist, layers_obj, viz_state);
  if (!isPointCloud) ini_trx_slider_modes(layers_obj, viz_state);
  trx_container.appendChild(trx_slider_container);
  trx_slider_container.appendChild(viz_state.sliders.trx);

  if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
    // Cluster-color mode is the initial state -- the repurposed TRX slider
    // (gene-shapes opacity) has nothing to control until a gene is
    // selected, so it starts disabled (sync_nbhd_cloud_opacity_sliders,
    // bar_plot.js, flips this once a gene is picked).
    toggle_slider(viz_state.sliders.trx, false);
  }

  gene_container.appendChild(trx_container);
  gene_container.appendChild(viz_state.containers.bar_gene);

  set_gene_search('ist', deck_ist, layers_obj, viz_state);

  viz_state.genes.gene_search.style.marginLeft = '0px';

  ui_container.appendChild(ctrl_container);

  if (!isPointCloud) {
    ctrl_container.appendChild(viz_state.containers.image);
  }
  ctrl_container.appendChild(cell_container);
  if (hasGenes) {
    ctrl_container.appendChild(gene_container);
  }

  viz_state.genes.gene_search.style.width = '141px';
  viz_state.genes.gene_search.style.marginLeft = '5px';

  // const sketch_callback = (event, _deck_ist, _layers_obj, _viz_state) => {
  //   const current = d3.select(event.currentTarget);
  //   const is_active = current.classed('active');
  //   // let button_name = current.text().toLowerCase()

  //   // clicking sketch should always return the rgn to visible
  //   _viz_state.edit.visible = true;
  //   current.classed('active', _viz_state.edit.visible).style('color', 'blue');

  //   d3.select(_viz_state.edit.buttons.rgn)
  //     .style('color', 'blue')
  //     .classed('active', true);

  //   update_edit_visitility(_layers_obj, _viz_state.edit.visible);

  //   if (is_active === false) {
  //     current.classed('active', true).style('color', 'blue');

  //     _viz_state.edit.mode = 'sktch';

  //     update_edit_layer_mode(_layers_obj, DrawPolygonMode);
  //     update_cell_pickable_state(_layers_obj, false);
  //     update_path_pickable_state(_layers_obj, false);
  //     update_trx_pickable_state(_layers_obj, false);
  //     const layers_list = get_layers_list(_layers_obj, _viz_state.close_up);
  //     _deck_ist.setProps({ layers: layers_list });
  //   } else if (is_active === true) {
  //     _viz_state.edit.mode = 'view';

  //     current.classed('active', false).style('color', 'gray');

  //     update_edit_layer_mode(_layers_obj, ViewMode);
  //     update_cell_pickable_state(_layers_obj, true);
  //     update_path_pickable_state(_layers_obj, true);
  //     update_trx_pickable_state(_layers_obj, true);

  //     const layers_list = get_layers_list(_layers_obj, _viz_state.close_up);
  //     _deck_ist.setProps({ layers: layers_list });
  //   }
  // };

  // const rgn_callback = (event, _deck_ist, _layers_obj, _viz_state) => {
  //   const current = d3.select(event.currentTarget);
  //   const is_active = current.classed('active');

  //   if (is_active === false) {
  //     _viz_state.edit.visible = true;

  //     current.classed('active', _viz_state.edit.visible).style('color', 'blue');

  //     // hide alph button
  //     d3.select(_viz_state.edit.buttons.alph).style('display', 'none');

  //     // show sktch button
  //     d3.select(_viz_state.edit.buttons.sktch).style('display', 'inline-flex');
  //   } else {
  //     _viz_state.edit.visible = false;

  //     current.classed('active', _viz_state.edit.visible).style('color', 'gray');

  //     // show alph button
  //     d3.select(_viz_state.edit.buttons.alph).style('display', 'inline-flex');

  //     // show sktch button
  //     d3.select(_viz_state.edit.buttons.sktch).style('display', 'none');
  //   }

  //   update_edit_visitility(_layers_obj, _viz_state.edit.visible);
  //   const layers_list = get_layers_list(_layers_obj, _viz_state.close_up);
  //   _deck_ist.setProps({ layers: layers_list });

  //   _viz_state.edit.rgn_areas = _viz_state.edit.feature_collection.features.map(
  //     (feature, index) => ({
  //       name: (index + 1).toString(), // Assign numeric names starting from 1
  //       value: feature.properties.area, // Use the "area" property for the bar height
  //     })
  //   );

  //   _viz_state.edit.color_dict_rgn =
  //     _viz_state.edit.feature_collection.features.reduce(
  //       (acc, feature, index) => {
  //         acc[(index + 1).toString()] = feature.properties.color; // Use the "color" property
  //         return acc;
  //       },
  //       {}
  //     );

  // };

  const delete_polygon_index = (featureCollection, index) => {
    if (index >= 0 && index < featureCollection.features.length) {
      featureCollection.features.splice(index, 1);
    }
    return featureCollection;
  };

  const del_callback = (event, _deck_ist, _layers_obj, _viz_state) => {
    _viz_state.edit.feature_collection = delete_polygon_index(
      _viz_state.edit.feature_collection,
      _viz_state.edit.modify_index
    );

    _viz_state.edit.modify_index = null;

    // switch to view mode
    _layers_obj.edit_layer = _layers_obj.edit_layer.clone({
      id: 'edit-layer-delete',
      data: _viz_state.edit.feature_collection,
      mode: ViewMode,
      selectedFeatureIndexes: [],
    });

    const layers_list = get_layers_list(
      _layers_obj,
      _viz_state.close_up,
      _viz_state
    );
    _deck_ist.setProps({ layers: layers_list });

    // hide the DEL button
    d3.select(_viz_state.edit.buttons.del)
      .classed('active', false)
      .style('display', 'none');

    // show the NBHD and SKTCH buttons again
    d3.select(_viz_state.edit.buttons.nbhd).style('display', 'inline-flex');
    d3.select(_viz_state.edit.buttons.sktch).style('display', 'inline-flex');

    calc_and_update_rgn_bar_graph(_viz_state, _deck_ist, _layers_obj);
    sync_region_to_model(_viz_state);
  };

  // const bar_callback_nbhd = (_info) => {
  //   // console.log('clicking nbhd bar', _info)
  // };

  // const alph_callback = (event, _deck_ist, _layers_obj, _viz_state) => {
  //   // toggle color of the alpha txt button
  //   const _current = d3.select(event.currentTarget);

  //   if (_viz_state.nbhd.visible === true) {
  //     _viz_state.nbhd.visible = false;

  //     // hacky - need to store these buttons elsewhere
  //     d3.select(_viz_state.edit.buttons.alph).style('color', 'gray');

  //     // show rgn button
  //     d3.select(_viz_state.edit.buttons.rgn).style('display', 'inline-flex');

  //     _viz_state.sliders.alph.style.display = 'none';
  //   } else {
  //     _viz_state.nbhd.visible = true;
  //     d3.select(_viz_state.edit.buttons.alph).style('color', 'blue');

  //     // hide rgn button
  //     d3.select(_viz_state.edit.buttons.rgn).style('display', 'none');

  //     _viz_state.sliders.alph.style.display = 'block';
  //   }

  //   toggle_nbhd_layer_visibility(_layers_obj, _viz_state.nbhd.visible);

  //   // toggle with the opposite of _viz_state.nbhd.visible
  //   toggle_trx_layer_visibility(
  //     _layers_obj,
  //     _viz_state.nbhd.visible === true ? false : true
  //   );
  //   toggle_visibility_image_layers(
  //     _layers_obj,
  //     _viz_state.nbhd.visible === true ? false : true
  //   );
  //   toggle_background_layer_visibility(
  //     _layers_obj,
  //     _viz_state.nbhd.visible === true ? false : true
  //   );

  //   update_cell_pickable_state(
  //     _layers_obj,
  //     _viz_state.nbhd.visible === true ? false : true
  //   );
  //   update_path_pickable_state(
  //     _layers_obj,
  //     _viz_state.nbhd.visible === true ? false : true
  //   );

  //   const layers_list = get_layers_list(
  //     _layers_obj,
  //     _viz_state.close_up,
  //     _viz_state.nbhd.visible
  //   );
  //   _deck_ist.setProps({ layers: layers_list });

  //   _viz_state.nbhd.nbhd_areas =
  //     _viz_state.nbhd.feature_collection.features.map((feature, index) => ({
  //       name: (index + 1).toString(), // Assign numeric names starting from 1
  //       value: feature.properties.area, // Use the "area" property for the bar height
  //     }));
  // };

  if (viz_state.nbhd.is_nbhd) {
    viz_state.edit = viz_state.edit || {};
    viz_state.edit.buttons = {};
    viz_state.edit.mode = 'view';

    // Callback for NBHD button - toggles the edit layer visibility
    const nbhd_toggle_callback = (
      _event,
      _deck_ist,
      _layers_obj,
      _viz_state
    ) => {
      const visible = _viz_state.obs_store.viz_edit_layer.get();
      _viz_state.obs_store.viz_edit_layer.set(!visible);
    };

    const sketch_callback = (event, _deck_ist, _layers_obj, _viz_state) => {
      const current = d3.select(event.currentTarget);
      const is_active = current.classed('active');

      set_sketch_mode(!is_active, _deck_ist, _layers_obj, _viz_state);
    };

    // Create NBHD button when nbhd_edit is true (replaces the old EDIT button)
    // This button toggles edit mode for neighborhoods
    if (viz_state.nbhd.edit) {
      make_edit_button(
        deck_ist,
        layers_obj,
        viz_state,
        nbhd_ctrl_container,
        'NBHD',
        40,
        nbhd_toggle_callback
      );
    }

    make_edit_button(
      deck_ist,
      layers_obj,
      viz_state,
      nbhd_ctrl_container,
      'SKTCH',
      40,
      sketch_callback
    );

    // SKTCH button is hidden initially, shown when NBHD edit mode is active
    d3.select(viz_state.edit.buttons.sktch).style('display', 'none');

    // Tear down any listeners left by a previous call on this viz_state before
    // possibly re-registering below, so re-running make_ist_ui_container can't
    // orphan them (including when nbhd.edit has flipped to false since then).
    viz_state.edit.cleanup_shortcuts?.();

    if (viz_state.nbhd.edit) {
      // The keydown listener is global, but the shortcut is scoped to this
      // widget by checking whether the pointer is over this Landscape's root
      // at keydown time. Without this, pressing 's' would toggle every
      // Landscape on the page (e.g. multiple widgets in a notebook) at once.
      const root_el = viz_state.root;

      const sketch_keydown_callback = (event) => {
        if (!root_el?.matches(':hover')) return;

        const key = event.key?.toLowerCase();
        if (key !== 's' && event.key !== 'Escape') return;
        if (ignores_sketch_shortcut(event)) return;
        if (!viz_state.obs_store.viz_edit_layer.get()) return;

        // Escape exits sketch mode; 's' enters it. (Completing a stroke also
        // auto-exits via the addFeature handler, so sketch mode is single-shot.)
        if (event.key === 'Escape') {
          if (viz_state.edit.mode !== 'sktch') return;
          event.preventDefault();
          event.stopPropagation();
          set_sketch_mode(false, deck_ist, layers_obj, viz_state);
          return;
        }

        if (viz_state.edit.mode === 'sktch') return;
        if (viz_state.edit.mode === 'modify') return;

        event.preventDefault();
        event.stopPropagation();
        set_sketch_mode(true, deck_ist, layers_obj, viz_state);
      };

      // Capture phase so this scoped shortcut can claim the keystroke (via
      // stopPropagation) before page-level handlers like Jupyter's own
      // command-mode 's'-to-save binding see it.
      document.addEventListener('keydown', sketch_keydown_callback, true);
      viz_state.edit.cleanup_shortcuts = () => {
        document.removeEventListener('keydown', sketch_keydown_callback, true);
      };
    }

    make_edit_button(
      deck_ist,
      layers_obj,
      viz_state,
      nbhd_ctrl_container,
      'DEL',
      30,
      del_callback
    );

    d3.select(viz_state.edit.buttons.del)
      .style('color', 'red')
      .style('display', 'none');

    // Set the nbhd button reference if it was created
    if (viz_state.edit.buttons.nbhd) {
      viz_state.buttons.buttons.nbhd = viz_state.edit.buttons.nbhd;
    }
  }

  if (viz_state.nbhd.is_nbhd) {
    viz_state.containers.bar_nbhd = make_bar_container();
    viz_state.containers.bar_nbhd.style.marginLeft = '0px';

    nbhd_container.appendChild(nbhd_ctrl_container);
    nbhd_container.appendChild(viz_state.containers.bar_nbhd);

    ctrl_container.appendChild(nbhd_container);

    make_bar_graph(
      viz_state.containers.bar_nbhd,
      bar_callback_nbhd,
      viz_state.nbhd.svg_bar_nbhd,
      viz_state.nbhd.bar_data,
      viz_state.nbhd.color_dict,
      deck_ist,
      layers_obj,
      viz_state
    );

    viz_state.nbhd.svg_bar_nbhd.selectAll('rect').style('opacity', 0.2);
  }

  if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
    // Plain black text, not a button -- there's no on/off toggle for the
    // slice bar graph the way CELL/TRX/NBHD toggle their layers.
    const slice_label_container = flex_container(
      'nbhd_cloud_slice_label_container',
      'row'
    );
    slice_label_container.style.marginLeft = '0px';
    slice_label_container.style.height = '22.5px';

    d3.select(slice_label_container)
      .append('div')
      .text('SLICE')
      .style('width', `${control_width(40)}px`)
      .style('text-align', 'left')
      .style('font-size', CONTROL_FONT_SIZE)
      .style('font-weight', 'bold')
      .style('color', 'black');

    nbhd_cloud_slice_container.appendChild(slice_label_container);
    nbhd_cloud_slice_container.appendChild(viz_state.containers.bar_slice);
    ctrl_container.appendChild(nbhd_cloud_slice_container);
  }

  if (hasGenes) {
    ctrl_container.appendChild(viz_state.genes.gene_search);
  }

  // === Add logo to top right === //
  // This render path is shared with the CellCloud/NeighborhoodCloud 3D-orbit
  // widgets (see celldega.js's render_landscape), so the docs link needs to
  // follow which one is actually showing rather than always pointing at
  // Landscape's page.
  const logoDocsPath = is_neighborhood_cloud_technology(technology)
    ? 'neighborhood-cloud'
    : is_orbit_technology(technology)
      ? 'cell-cloud'
      : 'landscape';
  // The gene search row is sized to the description box below it; the logo,
  // small, sits in the panel's top-right corner whatever its width.
  if (hasGenes && viz_state.genes.gene_search_input?.parentNode) {
    embed_logo_in_search(
      viz_state.genes.gene_search_input,
      logoDocsPath,
      '141px',
      { with_logo: false }
    );
  }
  pin_logo(ui_container, logoDocsPath);
  return ui_container;
};
