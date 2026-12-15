/**
 * A Yearbook of datasets (entity 'dataset', drawn by viz/landscape_ist.js): a
 * portrait (panel) per `color` attribute of one dataset, a multiverse Yearbook
 * (kind 'attrs': the same cells across a multiverse of analysis approaches,
 * e.g. clusterings at four resolutions), or per dataset of `base_urls`,
 * comparing datasets (kind 'datasets', e.g. the sections of a cohort), in a
 * grid of [num_rows, num_cols].
 *
 * One deck.gl canvas holds a grid of views, 'panel-0', 'panel-1', ... (see
 * deck-gl/core/views.js make_panel_views), that share one camera.
 *
 * Datasets: the datasets are stacked, each centered where the dataset in focus
 * is (viz/landscape_datasets.js), and each panel draws only its own dataset's
 * layers (make_panel_layer_filter), so they all follow the camera, each on its
 * dataset. As in a Landscape's grid, only the dataset in focus loads
 * transcripts and boundaries; zooming in on another, or clicking one of its
 * cells, focuses it.
 *
 * Attributes: every layer draws in every panel except the cells and their
 * boundaries: those get a copy per panel, colored by that panel's column
 * (panel_cell_layers, panel_path_layers), and make_panel_layer_filter draws each
 * copy in its panel.
 *
 * With attributes, a selection works as in a single view, on the attribute
 * cells are shown by (the menu under CELL): clicking a cell, a boundary or a
 * category there shows
 * that panel's attribute first (show_panel_attribute, in
 * global_variables/cell_attributes.js), and a linked
 * Clustergram's clusters find their panel by name (panel_of_categories). Every
 * panel then shows the selected cells, each in its own colors, so comparing
 * panels shows how each attribute labels the same cells.
 *
 * A selection spanning attributes instead shows each panel its own categories
 * (panel_selections): e.g. a consensus domain picked in a linked Clustergram
 * of domain-by-domain overlaps (L1-2, L2-5, L3-7 and L4-3) shows L1-2 in the
 * L1 panel, L2-5 in the L2 panel, and so on. Sets named `<source>::<set>`
 * (celldega.set.concat_sets; global_variables/set_names.js) go to their
 * source's panel, so clusterings that reuse ids work too: 'graphst::3' and
 * 'spagcn::3' show domain 3 in the panels of domain_graphst and domain_spagcn.
 */
import { PANEL_VIEW_PREFIX, panel_index } from '../deck-gl/core/views';
import {
  is_cluster_color_mode,
  panel_cell_colors,
} from '../deck-gl/layers/cell_color';
import { get_path_color } from '../deck-gl/layers/path_layer';
import {
  attribute_categories,
  normalize_cell_attribute,
} from '../global_variables/cell_attributes';
import { is_orbit_technology } from '../global_variables/image_info';
import {
  attribute_of_source,
  split_set_name,
} from '../global_variables/set_names';

/** A panel's copy of a layer is `<layer id>::panel-<i>`. */
const PANEL_LAYER_ID = /::panel-(\d+)$/;

/**
 * Another dataset's layer (viz/landscape_datasets.js): its index. Every other
 * layer is the focused dataset's.
 */
const DATASET_LAYER_ID = /^dataset-(?:background|image|cells)-(\d+)(?:-|$)/;

const active_dataset = (viz_state) =>
  viz_state.obs_store?.current_dataset_index?.get?.() ?? 0;

const panel_layer_id = (id, index) => `${id}::${PANEL_VIEW_PREFIX}${index}`;

/**
 * The grid for `count` panels (or a Landscape's datasets): `shape` [rows,
 * cols], where a missing or 0 dimension is as many as needed and a missing
 * shape is as square as fits. A shape too small for the panels is ignored.
 */
export const panel_grid = (count, shape = []) => {
  const [rows_in, cols_in] = Array.isArray(shape) ? shape : [];
  const size = (n) => (Number(n) > 0 ? Math.round(Number(n)) : 0);
  let rows = size(rows_in);
  let cols = size(cols_in);
  if (!rows && !cols) cols = Math.ceil(Math.sqrt(count));
  if (!rows) rows = Math.ceil(count / cols);
  if (!cols) cols = Math.ceil(count / rows);
  if (rows * cols < count) {
    cols = Math.ceil(Math.sqrt(count));
    rows = Math.ceil(count / cols);
  }
  return { rows: Math.max(1, rows), cols: Math.max(1, cols) };
};

/** A dataset's title: its full label (the grid has room, unlike the menu). */
const dataset_label = (dataset, index) =>
  String(dataset?.label || dataset?.short_label || `DS-${index + 1}`);

/**
 * `viz_state.panels` for a Yearbook of datasets (`entity` 'dataset'): a panel
 * per `color` attribute of one dataset (kind 'attrs'), or per dataset of
 * `base_urls` (kind 'datasets'; also one dataset in one color), in a grid of
 * `shape` [num_rows, num_cols]. Null for anything else, and for 3D point clouds
 * (one orbiting camera has no grid).
 *
 * @param {{entity?: string, color?: string[], color_labels?: object,
 *   base_urls?: object[], shape?: number[]}} options - The Yearbook's model
 *   values. `color_labels` titles attributes (`multiverse={title: attribute}`).
 * @param {string} [technology]
 */
export const ini_panels = (
  { entity, color, color_labels, base_urls, shape } = {},
  technology = ''
) => {
  if (entity !== 'dataset' || is_orbit_technology(technology)) return null;
  const attrs = Array.isArray(color) ? color.map(String).filter(Boolean) : [];
  const datasets = Array.isArray(base_urls) ? base_urls : [];
  const by_attrs = datasets.length < 2 && attrs.length > 1;
  const labels = by_attrs
    ? attrs.map((attr) => String(color_labels?.[attr] || attr))
    : (datasets.length ? datasets : [{}]).map(dataset_label);
  return {
    kind: by_attrs ? 'attrs' : 'datasets',
    // Each panel's attribute (kind 'attrs'; none: the attribute shown).
    attrs: by_attrs ? attrs : [],
    labels,
    count: labels.length,
    grid: panel_grid(labels.length, shape),
    // Per-cell categories of each column, for the cells shown (panel_info).
    cache: { names: null, meta: null, columns: new Map() },
    // Each panel's cell layer data, kept per cell layer data (panel_cell_layers).
    cell_data: new WeakMap(),
    titles: [],
  };
};

/** The panels when they show attributes (kind 'attrs'), else null. */
export const attribute_panels = (viz_state) =>
  viz_state?.panels?.kind === 'attrs' ? viz_state.panels : null;

/**
 * The fewest tiles panel_tile_limit leaves a portrait. A view over a corner
 * where tiles meet has four in view however far in, so close-up stays in
 * reach only above four.
 */
const MIN_PANEL_TILES = 5;

/**
 * The part of a Landscape's tiles that a multiverse Yearbook's portraits
 * share (panel_tile_limit): half, since each portrait also keeps its own
 * boundary layer and its own cells.
 */
const PANEL_TILE_SHARE = 0.5;

/**
 * `max_tiles_to_view` for the panels: the tiles in a portrait's view below
 * which transcripts and cell boundaries load (close-up). A multiverse
 * Yearbook (kind 'attrs') draws them in every portrait, a boundary layer in
 * each portrait's colors, so its portraits share half the tiles one Landscape
 * loads (PANEL_TILE_SHARE of `max_tiles`): of 50, three portraits load under
 * 8 each. With `max_tiles` in each portrait, they drew several times a
 * Landscape's boundaries at once, which could crash the page. Portraits of
 * datasets load the dataset in focus only, and keep `max_tiles`.
 *
 * @param {number} max_tiles - A Landscape's `max_tiles_to_view`.
 * @param {object|null} panels - `viz_state.panels`.
 * @returns {number}
 */
export const panel_tile_limit = (max_tiles, panels) => {
  if (panels?.kind !== 'attrs' || !(panels.count > 1)) return max_tiles;
  if (!(max_tiles > MIN_PANEL_TILES)) return max_tiles;
  return Math.max(
    MIN_PANEL_TILES,
    Math.round((max_tiles * PANEL_TILE_SHARE) / panels.count)
  );
};

/**
 * Each panel's attribute, the cells' categories (in cell order) and colors, its
 * category counts and how many categories the cells shown have. A per-cell
 * column is worked out once per dataset; the clusters are what the Landscape
 * keeps for them.
 */
export const panel_info = (viz_state) => {
  const { panels, cats } = viz_state;
  if (!attribute_panels(viz_state)) return [];
  const { cache } = panels;
  if (cache.names !== cats.cell_names_array || cache.meta !== cats.meta_cell) {
    cache.names = cats.cell_names_array;
    cache.meta = cats.meta_cell;
    cache.columns = new Map();
  }
  return panels.attrs.map((attr) => {
    let shown;
    if (!normalize_cell_attribute(viz_state, attr)) {
      shown = attribute_categories(viz_state, attr);
    } else {
      if (!cache.columns.has(attr)) {
        cache.columns.set(attr, attribute_categories(viz_state, attr));
      }
      shown = cache.columns.get(attr);
    }
    const count = shown.counts.filter(
      ({ name, value }) => value > 0 && String(name) !== 'N.A.'
    ).length;
    return { attr, ...shown, count };
  });
};

/**
 * The categories `names` pick in each panel (from panel_info): a set named
 * `<source>::<set>` picks its set in its source's panel only, another name
 * itself in every panel that has it. `sourced`: some name was a set's.
 */
const panel_categories = (infos, names) => {
  const attrs = infos.map(({ attr }) => attr);
  const known = infos.map(
    ({ counts }) => new Set(counts.map(({ name }) => String(name)))
  );
  const sets = infos.map(() => new Set());
  let sourced = false;
  names.forEach((name) => {
    const set_name = split_set_name(name);
    const index = set_name ? attribute_of_source(attrs, set_name.source) : -1;
    if (index >= 0) {
      sourced = true;
      if (known[index].has(set_name.category)) {
        sets[index].add(set_name.category);
      }
      return;
    }
    known.forEach((categories, i) => {
      if (categories.has(name)) sets[i].add(name);
    });
  });
  return { sets, sourced };
};

/**
 * What a Clustergram click sent with the selection it made
 * (update_ist_landscape_from_cgm.js): its category values by track and the
 * sources it compares; nothing once the selection has changed since.
 *
 * @returns {{categories?: Object<string, string[]>, sources?: string[]|null}}
 */
const clicked_selection = (cats, wanted) => {
  const clicked = cats.clicked_selection;
  if (!clicked) return {};
  const names = new Set(clicked.names || []);
  const same =
    names.size === wanted.length && wanted.every((name) => names.has(name));
  return same ? clicked : {};
};

/**
 * Which panels show a source the Clustergram compares, or null when a click
 * did not say (an older or hand-made click).
 *
 * @returns {boolean[]|null}
 */
const compared_panels = (infos, sources) => {
  if (!Array.isArray(sources)) return null;
  const attrs = infos.map(({ attr }) => attr);
  const compared = infos.map(() => false);
  sources.forEach((source) => {
    const index = attribute_of_source(attrs, source);
    if (index >= 0) compared[index] = true;
  });
  return compared;
};

/**
 * The categories each panel has of a category track named after its attribute
 * (matched as a set's source names its panel: attribute_of_source), e.g. a
 * `neighborhood` track's neighborhoods in the neighborhood panel.
 *
 * @returns {Array<Set<string>>} A set per panel, empty for none.
 */
const tracked_categories = (infos, categories) => {
  const attrs = infos.map(({ attr }) => attr);
  const tracked = infos.map(() => new Set());
  Object.entries(categories).forEach(([track, values]) => {
    const index = attribute_of_source(attrs, track);
    if (index < 0) return;
    const known = new Set(infos[index].counts.map(({ name }) => String(name)));
    (values || []).forEach((value) => {
      if (known.has(String(value))) tracked[index].add(String(value));
    });
  });
  return tracked;
};

/**
 * Each panel's own selected categories when the selection spans attributes:
 * several panels have some of the selected names and none has them all (e.g.
 * a consensus domain's L1-2, L2-5, L3-7 and L4-3), or the names are sets of
 * the panels' sources ('graphst::1', 'spagcn::3', ...). Null for a selection
 * within one attribute, including names several attributes share (Leiden's
 * '0', '1', ...): every panel then shows the selected cells. Null too with
 * genes selected or cells highlighted by name.
 *
 * A panel with none of a selection of sets' categories shows those a category
 * track of the Clustergram has for them, when the track is named after its
 * attribute (as a source names its panel): e.g. the consensus neighborhoods the
 * selected domains are paired with, one or several (tracked_categories).
 * Otherwise a panel of a source the Clustergram compares shows none of its
 * cells, and a panel of another attribute keeps them all: it is the reference
 * the others are compared with, such as consensus sets left out of the
 * Clustergram because they are made from the sets in it. A click that does not
 * say which sources it compares keeps the clusters' panel whole.
 *
 * @returns {Array<Set<string>>|null} A set per panel, or null.
 */
export const panel_selections = (viz_state, infos = panel_info(viz_state)) => {
  const { cats } = viz_state;
  const wanted = [...new Set((cats.selected_cats || []).map(String))];
  if (
    !attribute_panels(viz_state) ||
    wanted.length === 0 ||
    !is_cluster_color_mode(cats) ||
    viz_state.highlighted_cells?.size > 0
  ) {
    return null;
  }
  const { sets, sourced } = panel_categories(infos, wanted);
  if (sourced) {
    const { categories = {}, sources = null } = clicked_selection(cats, wanted);
    const tracked = tracked_categories(infos, categories);
    const compared = compared_panels(infos, sources);
    return sets.map((set, index) => {
      if (set.size > 0) return set;
      if (tracked[index].size > 0) return tracked[index];
      const reference = compared
        ? !compared[index]
        : !normalize_cell_attribute(viz_state, infos[index].attr);
      return reference
        ? new Set(infos[index].counts.map(({ name }) => String(name)))
        : set;
    });
  }
  const spans =
    sets.filter((set) => set.size > 0).length > 1 &&
    !sets.some((set) => set.size === wanted.length);
  return spans ? sets : null;
};

/**
 * Panel titles: the attribute and how many categories the cells shown have, or
 * the dataset, in bold when it is in focus.
 */
export const update_panel_titles = (viz_state, infos = null) => {
  const titles = viz_state.panels?.titles || [];
  if (titles.length === 0) return;
  if (!attribute_panels(viz_state)) {
    const focused = active_dataset(viz_state);
    titles.forEach((title, index) => {
      title.textContent = viz_state.panels.labels[index] ?? '';
      title.style.fontWeight = index === focused ? '600' : '400';
    });
    return;
  }
  const { labels } = viz_state.panels;
  (infos || panel_info(viz_state)).forEach(({ attr, count }, index) => {
    if (titles[index])
      titles[index].textContent = `${labels[index] ?? attr} (${count})`;
  });
};

/**
 * The cell layer's copy for each panel, colored by the panel's attribute. The
 * copies' data is kept per cell layer data, so redrawing (e.g. a zoom) does not
 * recolor or re-upload them.
 */
export const panel_cell_layers = (cell_layer, viz_state) => {
  const data = cell_layer?.props?.data;
  const fill = data?.attributes?.getFillColor;
  if (!attribute_panels(viz_state) || !fill) return [cell_layer];

  let panel_data = viz_state.panels.cell_data.get(data);
  if (!panel_data) {
    const infos = panel_info(viz_state);
    const selections = panel_selections(viz_state, infos);
    panel_data = infos.map(({ cell_cats, colors }, index) => {
      const value = panel_cell_colors(
        viz_state,
        cell_cats,
        colors,
        data.length,
        selections?.[index] ?? null
      );
      return value
        ? {
            ...data,
            attributes: {
              ...data.attributes,
              getFillColor: { ...fill, value },
            },
          }
        : data;
    });
    viz_state.panels.cell_data.set(data, panel_data);
    update_panel_titles(viz_state, infos);
  }
  return panel_data.map((each, index) =>
    cell_layer.clone({ id: panel_layer_id(cell_layer.id, index), data: each })
  );
};

// A boundary in a panel, in the panel's color for its cell: hidden as the
// selection hides it, or with the panel's own `selected` categories
// (panel_selections), unless its cell has one of them.
const panel_path_color = (viz_state, info, d, selected = null) => {
  const { cats } = viz_state;
  const name = cats.polygon_cell_names?.[d.index];
  const index = cats.cell_name_to_index_map?.get(String(name));
  const category =
    index === undefined ? undefined : String(info.cell_cats[index]);
  const color = category === undefined ? undefined : info.colors[category];
  if (selected) {
    return selected.has(category) && Array.isArray(color)
      ? [color[0], color[1], color[2], 255]
      : [0, 0, 0, 0];
  }
  const shown = get_path_color(cats, null, d);
  if (shown[3] === 0) return shown;
  return Array.isArray(color) ? [color[0], color[1], color[2], 255] : shown;
};

/** The boundary layer's copy for each panel, colored by the panel's attribute. */
export const panel_path_layers = (path_layer, viz_state) => {
  if (!attribute_panels(viz_state) || !path_layer) return [path_layer];
  const triggers = path_layer.props.updateTriggers || {};
  const infos = panel_info(viz_state);
  const selections = panel_selections(viz_state, infos);
  return infos.map((info, index) => {
    const selected = selections?.[index] ?? null;
    return path_layer.clone({
      id: panel_layer_id(path_layer.id, index),
      getColor: (_, d) => panel_path_color(viz_state, info, d, selected),
      updateTriggers: {
        ...triggers,
        getColor: [
          triggers.getColor ?? null,
          info.attr,
          info.cell_cats,
          selected ? [...selected].join('\u0001') : null,
        ],
      },
    });
  });
};

/**
 * deck.gl layerFilter for the panels (deck.gl passes each root layer): a
 * panel's copy of a layer draws in its panel only (attributes); a panel draws
 * its own dataset's layers only (datasets), the focused dataset's being every
 * layer but the other datasets'.
 */
export const make_panel_layer_filter =
  (viz_state) =>
  ({ layer, viewport }) => {
    const panel = panel_index(viewport?.id);
    if (panel < 0) return true;
    if (attribute_panels(viz_state)) {
      const match = PANEL_LAYER_ID.exec(layer.id);
      return !match || Number(match[1]) === panel;
    }
    // Each panel is titled with its dataset's name instead.
    if (layer.id === 'dataset-labels') return false;
    const match = DATASET_LAYER_ID.exec(layer.id);
    const dataset = match ? Number(match[1]) : active_dataset(viz_state);
    return dataset === panel;
  };

/**
 * The panels' frames and titles, over the map (`root`, positioned): thin lines
 * between the panels and each panel's attribute at its top left.
 */
export const make_panel_frames = (root, viz_state) => {
  const { panels } = viz_state;
  const overlay = document.createElement('div');
  overlay.className = 'celldega-panel-frames';
  Object.assign(overlay.style, {
    position: 'absolute',
    inset: '0',
    pointerEvents: 'none',
    zIndex: '5',
  });
  const { cols, rows } = panels.grid;
  panels.titles = panels.labels.map((label, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const frame = document.createElement('div');
    Object.assign(frame.style, {
      position: 'absolute',
      left: `${(100 * col) / cols}%`,
      top: `${(100 * row) / rows}%`,
      width: `${100 / cols}%`,
      height: `${100 / rows}%`,
      boxSizing: 'border-box',
      boxShadow: 'inset 0 0 0 1px rgba(211, 211, 211, 0.9)',
    });
    const title = document.createElement('div');
    title.className = 'celldega-panel-title';
    Object.assign(title.style, {
      position: 'absolute',
      top: '6px',
      left: '6px',
      padding: '1px 6px',
      borderRadius: '3px',
      background: 'rgba(255, 255, 255, 0.85)',
      color: '#222',
      fontSize: '12px',
      lineHeight: '1.4',
      whiteSpace: 'nowrap',
    });
    title.textContent = label;
    frame.appendChild(title);
    overlay.appendChild(frame);
    return title;
  });
  root.appendChild(overlay);
  update_panel_titles(viz_state, []);
  return overlay;
};

/**
 * The panel whose attribute has the most of `names` as categories (a set
 * `<source>::<set>` counting for its source's panel), or -1 when none has any.
 * A tie keeps the attribute shown, else goes to the first panel: attributes may
 * share category names (e.g. Leiden clusters '0', '1', ...).
 */
export const panel_of_categories = (viz_state, names = []) => {
  if (!attribute_panels(viz_state)) return -1;
  const wanted = (names || [])
    .filter((name) => name !== undefined && name !== null)
    .map(String);
  if (wanted.length === 0) return -1;
  const shown = viz_state.cats.attribute || '';
  const infos = panel_info(viz_state);
  const { sets } = panel_categories(infos, wanted);
  let best = -1;
  let best_count = 0;
  infos.forEach(({ attr }, index) => {
    const count = sets[index].size;
    const is_shown = normalize_cell_attribute(viz_state, attr) === shown;
    if (count > best_count || (count > 0 && count === best_count && is_shown)) {
      best = index;
      best_count = count;
    }
  });
  return best;
};

/** Whether `name` (an attribute) is one the panels show. */
export const is_panel_attribute = (viz_state, name) =>
  Boolean(attribute_panels(viz_state)?.attrs?.includes(String(name ?? '')));

/**
 * Tooltip lines for a cell in the panels: each panel's attribute and the cell's
 * category in it, the hovered panel's in bold.
 */
export const panel_tooltip_html = (viz_state, cell_index, view_id, escape) => {
  if (
    !attribute_panels(viz_state) ||
    cell_index === undefined ||
    cell_index < 0
  )
    return '';
  const hovered = panel_index(view_id);
  const { labels } = viz_state.panels;
  return panel_info(viz_state)
    .map(({ attr, cell_cats }, index) => {
      const line = `${escape(labels[index] ?? attr)}: ${escape(cell_cats[cell_index] ?? 'N.A.')}`;
      return index === hovered
        ? `<div><b>${line}</b></div>`
        : `<div>${line}</div>`;
    })
    .join('');
};
