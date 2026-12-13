import * as d3 from 'd3';

import { get_total_pages } from '../deck-gl/core/yearbook_viewports';
import { toggle_background_layer_visibility } from '../deck-gl/layers/background_layer';
import { toggle_visibility_image_layers } from '../deck-gl/layers/image_layers';
import {
  group_bar_data,
  selected_bar_names,
} from '../global_variables/cell_attributes';
import {
  comparison_bar_data,
  comparison_key,
  gene_color,
} from '../global_variables/gene_comparison';
import { debounce } from '../utils/debounce';
import { refresh_layer } from '../utils/refresh_layer';

import {
  make_bar_graph,
  attach_bar_tooltip,
  bar_callback_cat,
  bar_svg_height,
  BAR_HEIGHT,
  make_bar_container,
  bar_callback_gene,
  get_bar_highlight_opacity,
} from './bar_plot';
import { CONTROL_FONT_SIZE } from './control_style';
import { add_dataset_menu } from './dataset_dropdown';
import { set_gene_search } from './gene_search';
import { make_image_source_control } from './image_source';
import { embed_logo_in_search, pin_logo } from './logo';
import {
  make_img_layer_slider_callback,
  toggle_slider,
  ini_selected_gene_trx_focus,
  ini_slider,
  ini_slider_params,
} from './sliders';
import { make_button } from './text_buttons';

// Counter for unique datalist IDs to prevent contamination between instances
let yearbook_datalist_counter = 0;

const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "San Francisco", "Helvetica Neue", Helvetica, Arial, sans-serif';

// The control panel's text-button colors (CELL, TRX, IMG: see make_button).
const ACTIVE = 'blue';
const INACTIVE = 'gray';
const INPUT_BORDER = '#d3d3d3';
const INPUT_INVALID = '#ff6666';

/**
 * A bold capital text button, like the panel's CELL and TRX: a <button> (so
 * it takes keyboard focus) drawn as text, its color giving its state.
 *
 * @param {string} label - Its text, in capitals.
 * @param {function} on_click - Called when it is clicked.
 * @param {string} [aria_label] - Its accessible name, where the text is a symbol.
 * @returns {HTMLButtonElement}
 */
const make_text_button = (label, on_click, aria_label = null) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  if (aria_label) button.setAttribute('aria-label', aria_label);
  Object.assign(button.style, {
    border: 'none',
    background: 'transparent',
    padding: '0',
    margin: '0',
    fontFamily: FONT_FAMILY,
    fontSize: CONTROL_FONT_SIZE,
    fontWeight: 'bold',
    lineHeight: '13px',
    color: ACTIVE,
    cursor: 'pointer',
    userSelect: 'none',
  });
  button.onclick = on_click;
  return button;
};

/** Shows a text button as usable (blue) or not (gray, and disabled). */
const set_text_button = (button, usable, color = ACTIVE) => {
  button.disabled = !usable;
  button.style.color = usable ? color : INACTIVE;
  button.style.cursor = usable ? 'pointer' : 'default';
};

/**
 * One labeled input of the query box: CLUSTER or GENE, with suggestions.
 *
 * @param {string} label - The label, in capitals.
 * @param {string[]} names - The suggestions.
 * @param {string} list_id - A page-unique id for its datalist.
 * @returns {{row: HTMLElement, input: HTMLInputElement}}
 */
const make_query_input = (label, names, list_id) => {
  const row = document.createElement('label');
  Object.assign(row.style, {
    display: 'flex',
    alignItems: 'center',
    height: '16px',
  });

  const text = document.createElement('span');
  text.textContent = label;
  Object.assign(text.style, {
    width: '44px',
    flex: 'none',
    fontFamily: FONT_FAMILY,
    fontSize: CONTROL_FONT_SIZE,
    fontWeight: 'bold',
    color: '#333',
  });

  // As the gene search's input.
  const input = document.createElement('input');
  input.type = 'text';
  Object.assign(input.style, {
    width: '90px',
    height: '12px',
    fontSize: '11px',
    border: `1px solid ${INPUT_BORDER}`,
    borderRadius: '0',
    padding: '1pt 2pt',
    margin: '0',
  });

  const datalist = document.createElement('datalist');
  datalist.id = list_id;
  input.setAttribute('list', list_id);
  (names || []).forEach((name) => {
    const option = document.createElement('option');
    option.value = name;
    datalist.appendChild(option);
  });

  row.append(text, input, datalist);
  return { row, input };
};

/**
 * The page controls, one row under the query box: ◀ 1 / 4 ▶ START MID END.
 * The arrows gray out at the ends; START, MID or END is blue on its page.
 *
 * @param {object} viz_state - Visualization state.
 * @param {function} handle_page_change - Called with a new page number.
 * @returns {HTMLElement} The row.
 */
const make_pagination_container = (viz_state, handle_page_change) => {
  const container = document.createElement('div');
  container.className = 'pagination_container';
  Object.assign(container.style, {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    marginTop: '3px',
    paddingTop: '3px',
    borderTop: `1px solid ${INPUT_BORDER}`,
    fontFamily: FONT_FAMILY,
    fontSize: CONTROL_FONT_SIZE,
    fontWeight: 'bold',
    whiteSpace: 'nowrap',
  });

  const pages = () => {
    const { cells, num_rows, num_cols } = viz_state.yearbook;
    const total = get_total_pages(cells.length, num_rows, num_cols);
    return { total, mid: Math.floor((total - 1) / 2), end: total - 1 };
  };
  const go_to = (page) => {
    if (page !== viz_state.yearbook.current_page) handle_page_change(page);
  };

  const prev_button = make_text_button(
    '◀',
    () => go_to(Math.max(0, viz_state.yearbook.current_page - 1)),
    'Previous page'
  );
  const page_text = document.createElement('span');
  page_text.className = 'page_text';
  Object.assign(page_text.style, {
    minWidth: '30px',
    textAlign: 'center',
    color: '#333',
  });
  const next_button = make_text_button(
    '▶',
    () => go_to(Math.min(pages().end, viz_state.yearbook.current_page + 1)),
    'Next page'
  );

  const start_button = make_text_button('START', () => go_to(0));
  const mid_button = make_text_button('MID', () => go_to(pages().mid));
  const end_button = make_text_button('END', () => go_to(pages().end));
  start_button.style.marginLeft = '4px';

  const update_pagination_ui = () => {
    const { total, mid, end } = pages();
    const page = viz_state.yearbook.current_page;
    page_text.textContent = `${page + 1} / ${total}`;
    set_text_button(prev_button, page > 0);
    set_text_button(next_button, page < end);
    start_button.style.color = page === 0 ? ACTIVE : INACTIVE;
    mid_button.style.color = page === mid ? ACTIVE : INACTIVE;
    end_button.style.color = page === end ? ACTIVE : INACTIVE;
  };

  // Store update function in viz_state for external updates
  viz_state.yearbook.update_pagination_ui = update_pagination_ui;
  update_pagination_ui();

  container.append(
    prev_button,
    page_text,
    next_button,
    start_button,
    mid_button,
    end_button
  );
  return container;
};

/**
 * The query box, which searches cells by cluster and/or gene, with the page
 * controls stacked under it: one column of the control panel.
 *
 * @param {object} viz_state - Visualization state.
 * @param {function} on_query_change - Called with a new query.
 * @param {function} handle_page_change - Called with a new page number.
 * @returns {HTMLElement} The column.
 */
const make_query_container = (
  viz_state,
  on_query_change,
  handle_page_change
) => {
  const container = document.createElement('div');
  container.className = 'query_container';
  Object.assign(container.style, {
    display: 'flex',
    flexDirection: 'column',
    flex: 'none',
    width: '140px',
    marginLeft: '5px',
    marginTop: '4px',
    gap: '2px',
    fontFamily: FONT_FAMILY,
  });

  // Unique datalist ids keep several Yearbooks on a page apart.
  yearbook_datalist_counter += 1;
  const instance_id = `${yearbook_datalist_counter}_${Date.now()}`;
  const cluster = make_query_input(
    'CLUSTER',
    (viz_state.cats.cluster_counts || []).map((item) => item.name),
    `yearbook_cluster_datalist_${instance_id}`
  );
  const gene = make_query_input(
    'GENE',
    viz_state.genes.gene_names,
    `yearbook_gene_datalist_${instance_id}`
  );
  const cluster_input = cluster.input;
  const gene_input = gene.input;

  // Build query object and trigger callback
  const execute_query = () => {
    const cluster_value = cluster_input.value.trim();
    const gene_value = gene_input.value.trim();

    // Validate inputs
    const valid_cluster =
      !cluster_value ||
      viz_state.cats.cluster_counts?.some((c) => c.name === cluster_value);
    const valid_gene =
      !gene_value || viz_state.genes.gene_names?.includes(gene_value);

    cluster_input.style.borderColor = valid_cluster
      ? INPUT_BORDER
      : INPUT_INVALID;
    if (!valid_cluster) return;
    gene_input.style.borderColor = valid_gene ? INPUT_BORDER : INPUT_INVALID;
    if (!valid_gene) return;

    const query = {};
    if (cluster_value) {
      // Use the current cell attribute for cluster filtering (e.g., 'leiden')
      // inst_cell_attr is the attribute from meta_cell (AnnData obs columns)
      // inst_cluster_attr is different - it's from meta_cluster which has 'color', 'count'
      const cluster_attr = viz_state.cats.inst_cell_attr || 'leiden';
      query.cluster = { attr: cluster_attr, value: cluster_value };
    }
    if (gene_value) {
      query.gene = gene_value;
    }

    // Only execute if at least one field is filled
    if (Object.keys(query).length > 0) {
      on_query_change(query);
    }
  };

  // Enter in either input runs the query.
  const on_enter = (event) => {
    if (event.key === 'Enter') {
      execute_query();
    }
  };
  cluster_input.addEventListener('keydown', on_enter);
  gene_input.addEventListener('keydown', on_enter);

  // QUERY | CLEAR, as the panel's other paired text buttons.
  const button_row = document.createElement('div');
  Object.assign(button_row.style, {
    display: 'flex',
    alignItems: 'center',
    marginTop: '2px',
  });
  const query_button = make_text_button('QUERY', execute_query);
  query_button.className = 'query_button';
  // QUERY is blue while the boxes hold a query not yet run, gray once it has
  // (clicking it again still runs it: a cluster's sample is drawn anew).
  let last_run = null;
  const typed = () => [cluster_input.value.trim(), gene_input.value.trim()];
  const show_pending = () => {
    const [cluster_value, gene_value] = typed();
    const pending =
      Boolean(cluster_value || gene_value) &&
      !(last_run?.[0] === cluster_value && last_run?.[1] === gene_value);
    query_button.style.color = pending ? ACTIVE : INACTIVE;
  };
  [cluster_input, gene_input].forEach((input) => {
    input.addEventListener('input', show_pending);
    input.addEventListener('change', show_pending);
  });
  show_pending();
  const clear_button = make_text_button('CLEAR', () => {
    cluster_input.value = '';
    gene_input.value = '';
    cluster_input.style.borderColor = INPUT_BORDER;
    gene_input.style.borderColor = INPUT_BORDER;
    show_pending();
  });
  clear_button.className = 'query_clear_button';
  clear_button.style.color = INACTIVE;
  const divider = document.createElement('span');
  divider.textContent = '|';
  Object.assign(divider.style, {
    fontSize: CONTROL_FONT_SIZE,
    fontWeight: 'bold',
    margin: '0 4px',
  });

  // What the last query found, after the buttons.
  const status_text = document.createElement('div');
  status_text.className = 'query_status';
  Object.assign(status_text.style, {
    minWidth: '0',
    marginLeft: '8px',
    fontSize: CONTROL_FONT_SIZE,
    color: '#888',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  });
  button_row.append(query_button, divider, clear_button, status_text);

  container.append(cluster.row, gene.row, button_row);
  container.appendChild(
    make_pagination_container(viz_state, handle_page_change)
  );

  // Store references for external updates
  viz_state.yearbook.query_ui = {
    cluster_input,
    gene_input,
    status_text,
    update_status: (message) => {
      status_text.textContent = message;
      status_text.title = message;
    },
    // The boxes hold the query just run (QUERY turns gray), or, `false`, one
    // that failed (QUERY stays blue, to try again).
    mark_run: (ran = true) => {
      last_run = ran ? typed() : null;
      show_pending();
    },
  };

  return container;
};

export const make_ui_container = () => {
  const ui_container = document.createElement('div');
  ui_container.style.display = 'flex';
  ui_container.style.flexDirection = 'row';
  ui_container.style.border = '1px solid #d3d3d3';
  ui_container.className = 'ui_container';
  ui_container.style.height = '100px';
  ui_container.style.boxSizing = 'border-box';
  ui_container.style.width = '100%';
  ui_container.style.maxWidth = '100%';
  ui_container.style.margin = '0 auto';

  // The control panel's columns have fixed pixel widths and don't wrap. When
  // the Yearbook is narrower than their combined width (e.g. 600 px, in a stack
  // with a Landscape), scroll horizontally instead of squeezing them.
  ui_container.style.overflowX = 'auto';

  return ui_container;
};

export const make_ctrl_container = () => {
  const ctrl_container = document.createElement('div');
  ctrl_container.style.display = 'flex';
  ctrl_container.style.flexDirection = 'row';
  ctrl_container.className = 'ctrl_container';
  // min-width:0 lets it shrink below its content's width: the control panel
  // (ui_container) then scrolls what doesn't fit.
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

/**
 * Create the main UI container for the Yearbook widget
 * Similar to make_ist_ui_container but with pagination and query box
 */
export const make_yearbook_ui_container = (
  dataset_name,
  deck_yearbook,
  layers_obj,
  viz_state,
  handle_page_change,
  handle_query_change,
  // Shows another of several datasets (viz/yearbook_datasets.js).
  pick_dataset = null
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

  // Cell container
  const cell_container = flex_container('cell_container', 'column');
  cell_container.style.width = bar_container_width;
  const cell_ctrl_container = flex_container('cell_ctrl_container', 'row');
  cell_ctrl_container.style.marginLeft = '0px';

  // Gene container
  const gene_container = flex_container('gene_container', 'column');
  gene_container.style.marginTop = '0px';
  gene_container.style.width = bar_container_width;
  const trx_container = flex_container('trx_container', 'row');

  const cell_slider_container = make_slider_container('cell_slider_container');
  const trx_slider_container = make_slider_container('trx_slider_container');

  // Image layer toggle
  const spatial_toggle_container = flex_container(
    'image_layer_container',
    'row'
  );

  make_button(
    spatial_toggle_container,
    'ist',
    'IMG',
    'blue',
    30,
    'button',
    deck_yearbook,
    layers_obj,
    viz_state
  );

  make_image_source_control(
    viz_state,
    layers_obj,
    spatial_toggle_container,
    img_layers_container
  );

  viz_state.containers.image.appendChild(spatial_toggle_container);
  // The IMG row also holds SNAP, as in the Landscape (see add_pic_button).
  viz_state.containers.image_row = spatial_toggle_container;

  // The dataset shown, of several: named under the IMG row, above the image
  // channels, as in the Landscape (ui/dataset_dropdown.js).
  if (pick_dataset) {
    add_dataset_menu(
      viz_state.containers.image,
      img_layers_container,
      viz_state,
      deck_yearbook,
      layers_obj,
      { on_pick: pick_dataset }
    );
  }

  // Image layer sliders
  const get_slider_by_name = (img, name) => {
    return img.image_layer_sliders.filter((slider) => slider.name === name);
  };

  const make_img_layer_ctrl = (img, inst_image) => {
    const inst_name = inst_image.button_name;

    const inst_container = flex_container('image_layer_container', 'row');
    inst_container.style.height = '21px';

    make_button(
      inst_container,
      'ist',
      inst_name,
      'blue',
      75,
      'img_layer_button',
      deck_yearbook,
      layers_obj,
      viz_state
    );

    const inst_slider_container = make_slider_container(inst_name);
    const slider = get_slider_by_name(img, inst_name)[0];

    const img_layer_slider_callback = make_img_layer_slider_callback(
      inst_name,
      deck_yearbook,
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

  // Subscribe to image layer visibility
  viz_state.obs_store.viz_image_layers.subscribe((viz_image_layers) => {
    d3.select(viz_state.containers.image)
      .selectAll('.img_layer_button')
      .style('color', viz_image_layers ? 'blue' : 'gray');

    viz_state.img.image_layer_sliders.map((slider) =>
      toggle_slider(slider, viz_image_layers)
    );

    toggle_visibility_image_layers(layers_obj, viz_image_layers);
    refresh_layer(viz_state, layers_obj, 'image_layers');
  });

  viz_state.obs_store.viz_background_layer.subscribe((visible) => {
    toggle_background_layer_visibility(layers_obj, visible);
    refresh_layer(viz_state, layers_obj, 'background_layer');
  });

  viz_state.containers.image.appendChild(img_layers_container);

  // Cell button
  make_button(
    cell_ctrl_container,
    'ist',
    'CELL',
    'blue',
    40,
    'button',
    deck_yearbook,
    layers_obj,
    viz_state
  );

  // TRX button
  make_button(
    trx_container,
    'ist',
    'TRX',
    'blue',
    40,
    'button',
    deck_yearbook,
    layers_obj,
    viz_state
  );

  viz_state.sliders = {};

  ini_slider('cell', deck_yearbook, layers_obj, viz_state);
  cell_slider_container.appendChild(viz_state.sliders.cell);
  cell_ctrl_container.appendChild(cell_slider_container);

  // Bar graphs
  viz_state.containers.bar_cluster = make_bar_container();
  viz_state.cats.svg_bar_cluster = d3.create('svg');
  viz_state.genes.svg_bar_gene = d3.create('svg');

  make_bar_graph(
    viz_state.containers.bar_cluster,
    bar_callback_cat,
    viz_state.cats.svg_bar_cluster,
    viz_state.cats.cluster_counts,
    viz_state.cats.color_dict_cluster,
    deck_yearbook,
    layers_obj,
    viz_state,
    { tooltip: 'cluster' }
  );

  viz_state.containers.bar_gene = make_bar_container();

  const max_num_gene_bars = 1000;
  viz_state.genes.gene_counts = viz_state.genes.gene_counts
    .sort((a, b) => b.value - a.value)
    .slice(0, max_num_gene_bars);

  make_bar_graph(
    viz_state.containers.bar_gene,
    bar_callback_gene,
    viz_state.genes.svg_bar_gene,
    viz_state.genes.top_gene_counts,
    viz_state.genes.color_dict_gene,
    deck_yearbook,
    layers_obj,
    viz_state,
    { tooltip: 'gene' }
  );

  // Apply the current selection highlight to a set of bar groups: full opacity +
  // bold for the selected bar(s) (or all bars when nothing is selected), dimmed
  // otherwise. Uses each group's opacity (not the rect fill) so it composes with
  // the per-item fill colors and applies identically whether triggered by a
  // selection change (bar click) or a data re-render -- the two paths sharing
  // one mechanism is what keeps a click from leaving the bar coloring stale.
  const apply_bar_selection_highlight = (bars, selected_names) => {
    const names = (Array.isArray(selected_names) ? selected_names : []).map(
      (name) => String(name)
    );
    const has_selection = names.length > 0;
    bars
      .attr('font-weight', (d) =>
        has_selection && d && names.includes(String(d.name)) ? 'bold' : 'normal'
      )
      .attr('opacity', (d) => get_bar_highlight_opacity(names, d?.name));
  };

  // Bar graph subscribers
  const make_bar_cat_subscriber = (svg, container) => {
    return (selected_cats) => {
      const names = Array.isArray(selected_cats) ? selected_cats : [];
      apply_bar_selection_highlight(svg.selectAll('g'), names);

      // Clearing the selection keeps the scroll position, so a bar just
      // deselected stays in view.
      if (names.length === 0) return;

      if (names.length === 1) {
        const inst_cat = String(names[0]);
        const selectedBar = svg.selectAll('g').filter(function () {
          return d3.select(this).select('text').text() === inst_cat;
        });

        if (!selectedBar.empty()) {
          const barElement = selectedBar.node();
          const containerRect = container.getBoundingClientRect();
          const barRect = barElement.getBoundingClientRect();

          const barFullyVisible =
            barRect.top >= containerRect.top &&
            barRect.bottom <= containerRect.bottom;

          if (!barFullyVisible) {
            const offsetTop = barRect.top - containerRect.top;
            container.scrollTo({
              top: container.scrollTop + offsetTop,
              behavior: 'smooth',
            });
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

  viz_state.obs_store.selected_genes.subscribe(
    make_bar_cat_subscriber(
      viz_state.genes.svg_bar_gene,
      viz_state.containers.bar_gene
    ),
    { immediate: false }
  );

  // New bar data subscriber (updates bars based on viewport)
  const subscriber_new_bar_data =
    ({
      svg,
      color_dict,
      color_of = null,
      get_selected_array,
      group = null,
      bar_callback,
      container,
      tooltip,
    }) =>
    (published) => {
      // e.g. cluster counts grouped by label (see cell_attributes.js).
      const bar_data = group ? group(published || []) : published;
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

      const bars_enter = bars
        .enter()
        .append('g')
        .attr('transform', (d, i) => `translate(2,${y_scale(i) + 2})`)
        .on('click', (event, d) =>
          bar_callback(event, d, deck_yearbook, layers_obj, viz_state)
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

      const bars_merged = bars.merge(bars_enter);

      bars_merged
        .transition()
        .duration(750)
        .attr('transform', (d, i) => `translate(2,${y_scale(i) + 2})`);

      // Draw each bar at its full per-item color. The selection highlight is a
      // separate, group-opacity pass (apply_bar_selection_highlight) so it never
      // fights this fill -- baking a selection alpha into the fill here is what
      // left the bar coloring stale after a click (which only updates the
      // group-opacity highlight, not this fill).
      bars_merged
        .select('rect')
        .attr('width', (d) => x_scale(d.value))
        .attr('fill', (d) => {
          const rgb = (color_of ? color_of(d.name) : color_dict[d.name]) || [
            0, 0, 0,
          ];
          return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
        });

      bars_merged.select('text').text((d) => d.name);

      bars.exit().transition().duration(750).attr('opacity', 0).remove();

      // Re-apply the current selection highlight after the data-driven redraw.
      // Read the selection live -- viz_state.genes.selected_genes /
      // cats.selected_cats get reassigned (not mutated) on query, so a reference
      // captured at subscribe time would be stale.
      const selected_array =
        (typeof get_selected_array === 'function'
          ? get_selected_array()
          : []) || [];
      const selected_names = selected_array.map((name) => String(name));
      apply_bar_selection_highlight(bars_merged, selected_names);

      // Focus the queried gene/cluster: scroll its bar into view so the item of
      // interest is visible without manual scrolling (e.g. running a gene query
      // in the control panel jumps the gene bar graph to that gene). The scroll
      // target is derived from the bar's row index rather than a
      // getBoundingClientRect so it lands correctly even while the bars are still
      // animating into place.
      if (selected_names.length === 1 && container) {
        const selected_index = bar_data.findIndex(
          (d) => String(d.name) === selected_names[0]
        );
        if (selected_index >= 0) {
          const bar_top = selected_index * (bar_height + 1);
          const bar_bottom = bar_top + bar_height;
          const view_top = container.scrollTop;
          const view_bottom = view_top + container.clientHeight;
          if (bar_top < view_top || bar_bottom > view_bottom) {
            container.scrollTo({ top: bar_top, behavior: 'smooth' });
          }
        }
      } else if (
        selected_names.length === 0 &&
        container &&
        !viz_state.close_up
      ) {
        container.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };

  // The cell bars as last drawn (the whole dataset's counts until portraits
  // load), so a label set can regroup them.
  let last_cell_bars = viz_state.cats.cluster_counts || [];
  const draw_cell_bars = subscriber_new_bar_data({
    svg: viz_state.cats.svg_bar_cluster,
    color_dict: viz_state.cats.color_dict_cluster,
    // Read at draw time: the colors and selection change in place.
    color_of: (name) => viz_state.cats.color_dict_cluster?.[name],
    get_selected_array: () =>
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
    get_selected_array: () => viz_state.genes.selected_genes || [],
    bar_callback: bar_callback_gene,
    container: viz_state.containers.bar_gene,
    tooltip: 'gene',
  });
  let drawn_comparison = '';
  const show_gene_bars = (bar_data) => {
    drawn_comparison = comparison_key(viz_state.genes);
    draw_gene_bars(comparison_bar_data(viz_state.genes, bar_data));
  };
  viz_state.obs_store.new_gene_bar_data.subscribe(show_gene_bars, {
    immediate: false,
  });
  // A comparison starting, changing or ending redraws the bars it shows.
  viz_state.obs_store.selected_genes.subscribe(
    () => {
      if (comparison_key(viz_state.genes) === drawn_comparison) return;
      const latest = viz_state.obs_store.new_gene_bar_data.get();
      show_gene_bars(
        latest?.length ? latest : viz_state.genes.top_gene_counts || []
      );
    },
    { immediate: false }
  );

  cell_container.appendChild(cell_ctrl_container);
  cell_container.appendChild(viz_state.containers.bar_cluster);

  ini_slider('trx', deck_yearbook, layers_obj, viz_state);
  ini_selected_gene_trx_focus(deck_yearbook, layers_obj, viz_state);
  trx_container.appendChild(trx_slider_container);
  trx_slider_container.appendChild(viz_state.sliders.trx);

  gene_container.appendChild(trx_container);
  gene_container.appendChild(viz_state.containers.bar_gene);

  // Gene search
  set_gene_search('ist', deck_yearbook, layers_obj, viz_state);
  viz_state.genes.gene_search.style.marginLeft = '0px';

  ui_container.appendChild(ctrl_container);

  // The query box, with the page controls under it, comes first, at the
  // panel's left: in a Yearbook narrower than its controls, the gene search at
  // the right scrolls.
  ctrl_container.appendChild(
    make_query_container(viz_state, handle_query_change, handle_page_change)
  );

  ctrl_container.appendChild(viz_state.containers.image);
  ctrl_container.appendChild(cell_container);
  ctrl_container.appendChild(gene_container);

  // The width of the gene box under the search input.
  viz_state.genes.gene_search.style.width = '141px';
  viz_state.genes.gene_search.style.marginLeft = '5px';

  ctrl_container.appendChild(viz_state.genes.gene_search);
  embed_logo_in_search(
    viz_state.genes.gene_search_input,
    'yearbook',
    viz_state.genes.gene_search.style.width,
    { with_logo: false }
  );
  // The logo, small, in the panel's top-right corner whatever its width.
  pin_logo(ui_container, 'yearbook');

  return ui_container;
};
