/**
 * What a Landscape's cells are shown by: its clusters (the default), another
 * per-cell attribute (a `cell_attr` column), or a label set that names clusters
 * (the model's `label_sets`, e.g. Clustergram cell-type labels or Clerk's
 * proposed cell types).
 *
 * - A per-cell attribute replaces the cells' categories: colors, bars and bar
 *   selections are its values.
 * - A label set only changes how clusters are shown: each labeled cluster takes
 *   its label's color and the bar graph has one bar per label, while selections
 *   stay clusters. So cluster links (Clustergram, Clerk, saved views) keep
 *   working under a label set.
 *
 * The clusters are kept as `cats.base` so switching back is exact, and the loaded
 * data's identity (snapshot.js) always uses them.
 */
import * as d3 from 'd3';

import { hexToRgb } from '../utils/hexToRgb';

import { shows_every_dataset } from './dataset_cells';
import { attribute_of_source, split_set_name } from './set_names';

const meta_cell_attrs = (name, meta_cell, cell_name_prefix) => {
  if (meta_cell[name] !== undefined) return meta_cell[name];
  if (cell_name_prefix && typeof name === 'string') {
    const idx = name.indexOf('_');
    if (idx >= 0) return meta_cell[name.substring(idx + 1)];
  }
  return undefined;
};

const to_rgb = (color) => {
  if (Array.isArray(color)) return color.slice(0, 3);
  if (typeof color !== 'string' || !color) return null;
  if (color.startsWith('#')) return hexToRgb(color);
  const rgb = d3.rgb(color);
  return Number.isFinite(rgb.r) ? [rgb.r, rgb.g, rgb.b] : null;
};

// Evenly spaced hues, like the Python HSV fallback for uncolored categories.
const palette_color = (i, n) => {
  const rgb = d3.rgb(d3.interpolateRainbow(i / Math.max(n, 1)));
  return [rgb.r, rgb.g, rgb.b];
};

const replace_in_place = (target, source) => {
  Object.keys(target).forEach((key) => delete target[key]);
  Object.assign(target, source);
};

/** The model's label sets: `{name: {labels: {cluster: label}, colors: {label: hex}}}`. */
export const get_label_sets = (viz_state) => {
  const sets = viz_state.model?.get?.('label_sets');
  return sets && typeof sets === 'object' && !Array.isArray(sets) ? sets : {};
};

/** The clusters' attribute (what `cluster_attr` colors cells by). */
export const base_attribute = (cats) =>
  cats.base?.attribute ?? cats.inst_cell_attr;

const capture_base = (cats) => {
  if (cats.base) return cats.base;
  cats.base = {
    attribute: cats.inst_cell_attr,
    cell_cats: cats.cell_cats,
    colors: { ...(cats.color_dict_cluster || {}) },
    cluster_counts: cats.cluster_counts,
  };
  return cats.base;
};

// An attribute's name in the menu: the title of its portrait in a multiverse
// Yearbook (`multiverse={title: attribute}`, see viz/yearbook_panels.js).
const attribute_title = (viz_state, attr) => {
  const index = viz_state.panels?.attrs?.indexOf(attr) ?? -1;
  return (index >= 0 && viz_state.panels.labels?.[index]) || attr;
};

/**
 * The attributes the CELL menu offers: `{value, label, kind}`; `value` '' is the
 * clusters, `kind` 'cell' a per-cell attribute, 'labels' a label set.
 */
export const cell_attribute_options = (viz_state) => {
  const { cats } = viz_state;
  const base = base_attribute(cats);
  const options = [
    {
      value: '',
      label:
        cats.has_meta_cell && base && base !== 'N.A.'
          ? attribute_title(viz_state, base)
          : 'cluster',
      kind: null,
    },
  ];
  if (cats.has_meta_cell) {
    (cats.meta_cell_attr || [])
      .filter((attr) => attr !== base && attr !== 'color')
      .forEach((attr) =>
        options.push({
          value: attr,
          label: attribute_title(viz_state, attr),
          kind: 'cell',
        })
      );
  }
  Object.keys(get_label_sets(viz_state)).forEach((name) => {
    if (name && !options.some((option) => option.value === name))
      options.push({ value: name, label: name, kind: 'labels' });
  });
  return options;
};

/** Normalized: the clusters' own attribute name means the clusters (''). */
export const normalize_cell_attribute = (viz_state, name) => {
  const value = String(name ?? '');
  return value === base_attribute(viz_state.cats) ? '' : value;
};

/**
 * Show cells by panel `index`'s attribute (a Yearbook's portraits by
 * attribute, see viz/yearbook_panels.js), so a click there picks that attribute's
 * categories. Returns whether the attribute shown changed.
 */
export const show_panel_attribute = (viz_state, index) => {
  const attr = viz_state.panels?.attrs?.[index];
  if (attr === undefined || typeof viz_state.show_cell_attribute !== 'function')
    return false;
  const value = normalize_cell_attribute(viz_state, attr);
  if (value === (viz_state.cats.attribute || '')) return false;
  viz_state.show_cell_attribute(attr);
  return true;
};

/** `{cluster: label}` of the label set shown, or null. */
export const active_labels = (viz_state) => {
  const { cats } = viz_state;
  if (cats.attribute_kind !== 'labels') return null;
  return get_label_sets(viz_state)[cats.attribute]?.labels || null;
};

/** The bar a cluster belongs to: its label under a label set, else itself. */
export const bar_name_of = (viz_state, cluster) => {
  const labels = active_labels(viz_state);
  const name = String(cluster);
  return labels?.[name] ? String(labels[name]) : name;
};

/** Cluster counts grouped into one bar per label (largest first) under a label set. */
export const group_bar_data = (viz_state, bars = []) => {
  if (!active_labels(viz_state)) return bars;
  const totals = new Map();
  bars.forEach(({ name, value }) => {
    const label = bar_name_of(viz_state, name);
    totals.set(label, (totals.get(label) || 0) + (Number(value) || 0));
  });
  return [...totals]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
};

/** The clusters a bar stands for (just itself unless a label set is shown). */
export const clusters_of_bar = (viz_state, name) => {
  // As given (bar names may be numbers; selections compare them exactly).
  if (!active_labels(viz_state)) return [name];
  const clusters = Object.keys(viz_state.cats.base?.colors || {});
  return clusters.filter(
    (cluster) => bar_name_of(viz_state, cluster) === String(name)
  );
};

/**
 * Bars to highlight for the selected clusters. With a Yearbook's portraits by
 * attribute, a set named `<source>::<set>` (celldega.set.concat_sets) is its
 * set's bar when its source is the attribute shown, and no bar when it is
 * another portrait's.
 */
export const selected_bar_names = (viz_state, selected = []) => {
  const attrs = viz_state.panels?.attrs || [];
  const shown = viz_state.cats.attribute || '';
  const names = [];
  selected.forEach((cluster) => {
    const set_name = attrs.length > 0 ? split_set_name(cluster) : null;
    const index = set_name ? attribute_of_source(attrs, set_name.source) : -1;
    if (index < 0) {
      names.push(bar_name_of(viz_state, cluster));
    } else if (normalize_cell_attribute(viz_state, attrs[index]) === shown) {
      names.push(bar_name_of(viz_state, set_name.category));
    }
  });
  return [...new Set(names)];
};

const count_categories = (cell_cats) => {
  const counts = new Map();
  cell_cats.forEach((cat) => {
    const key = cat == null ? 'N.A.' : String(cat);
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  return [...counts]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
};

const category_name = (cat) =>
  cat == null || cat === 'nan' ? 'N.A.' : String(cat);

// Cells no row describes, where the rows' own categories set the palette.
const NO_DATA = 'N.A.';
const NO_DATA_COLOR = [128, 128, 128];

// Each palette of several datasets' rows, by attribute (the rows don't change).
const dataset_palettes = new WeakMap();

/**
 * The categories of column `index` in the rows of every dataset an AnnData
 * describes (`cells_by_dataset.meta_cell`, see dataset_cells.js), with how many
 * cells each has over all the datasets: most first, ties by name. Null unless
 * the rows come grouped by dataset.
 */
const all_dataset_categories = (viz_state, value, index) => {
  const groups = viz_state.cells_by_dataset?.meta_cell;
  if (!Array.isArray(groups) || index < 0) return null;
  let kept = dataset_palettes.get(groups);
  if (!kept) {
    kept = new Map();
    dataset_palettes.set(groups, kept);
  }
  if (!kept.has(value)) {
    const totals = new Map();
    groups.forEach((rows) => {
      Object.values(rows || {}).forEach((attrs) => {
        const cat = category_name(attrs?.[index]);
        totals.set(cat, (totals.get(cat) || 0) + 1);
      });
    });
    kept.set(
      value,
      [...totals]
        .map(([name, count]) => ({ name, value: count }))
        .sort(
          (a, b) =>
            b.value - a.value ||
            (a.name < b.name ? -1 : Number(a.name > b.name))
        )
    );
  }
  return kept.get(value);
};

/**
 * A per-cell attribute's colors: those given (`cell_attr_colors`), else evenly
 * spaced hues in order of the categories' counts.
 *
 * With several datasets described by one AnnData, the colors cover every
 * dataset's categories and are ranked by their counts over all of them, so a
 * category keeps its color whichever dataset is in focus, and one the focused
 * dataset lacks is still drawn in the others (viz/landscape_datasets.js).
 * `counts` (the cells shown) are the focused dataset's own; datasets side by
 * side take their bars' counts over all of them too (per_cell_attribute).
 */
const attribute_colors = (viz_state, value, index, counts) => {
  const given = viz_state.model?.get?.('cell_attr_colors')?.[value] || {};
  const everywhere = all_dataset_categories(viz_state, value, index);
  const colors = {};
  (everywhere ?? counts).forEach(({ name: cat }, i, all) => {
    colors[cat] = to_rgb(given[cat]) || palette_color(i, all.length);
  });
  // Cells without a row: not ranked (how many depends on the dataset shown).
  if (everywhere) colors[NO_DATA] ??= to_rgb(given[NO_DATA]) || NO_DATA_COLOR;
  return colors;
};

// The cells' categories by a per-cell `cell_attr` column, their counts (largest
// first) and colors (see attribute_colors).
const per_cell_attribute = (viz_state, value) => {
  const { cats } = viz_state;
  const index = (cats.meta_cell_attr || []).indexOf(value);
  const prefix = viz_state.cell_name_prefix || false;
  const cell_cats = (cats.cell_names_array || []).map((cell) => {
    const attrs = meta_cell_attrs(cell, cats.meta_cell || {}, prefix);
    return category_name(index < 0 ? undefined : attrs?.[index]);
  });
  const shown = count_categories(cell_cats);
  const colors = attribute_colors(viz_state, value, index, shown);
  // Datasets side by side: the bars count the cells of every dataset.
  const counts =
    (shows_every_dataset(viz_state) &&
      all_dataset_categories(viz_state, value, index)) ||
    shown;
  return { cell_cats, counts, colors };
};

/**
 * The cells' categories, counts and colors by one attribute, without showing it:
 * the clusters (`name` '' or the clusters' attribute) or a per-cell `cell_attr`
 * column. A Yearbook's `panels` show several at once (viz/yearbook_panels.js).
 *
 * @returns {{cell_cats: string[], counts: Array<{name: string, value: number}>,
 *   colors: Object<string, number[]>}} The colors are a copy.
 */
export const attribute_categories = (viz_state, name) => {
  const { cats } = viz_state;
  const value = normalize_cell_attribute(viz_state, name);
  if (value) return per_cell_attribute(viz_state, value);
  // The clusters: kept aside while another attribute is shown.
  const source = cats.base ?? {
    cell_cats: cats.cell_cats,
    colors: cats.color_dict_cluster,
    cluster_counts: cats.cluster_counts,
  };
  return {
    cell_cats: source.cell_cats || [],
    counts: source.cluster_counts || [],
    colors: { ...(source.colors || {}) },
  };
};

/**
 * Show cells by `name` (see {@link cell_attribute_options}); '' (or the clusters'
 * attribute) returns to the clusters. Updates the categories, colors and counts in
 * `viz_state.cats`; the caller redraws (see Landscape `refresh_cell_attribute`).
 *
 * @returns {{changed_categories: boolean}} Whether the cells' categories changed
 *   (a per-cell attribute entered or left): selections then no longer apply.
 */
export const set_cell_attribute = (viz_state, name) => {
  const { cats } = viz_state;
  const value = normalize_cell_attribute(viz_state, name);
  const option = cell_attribute_options(viz_state).find(
    (item) => item.value === value
  );
  if (!option) throw new Error(`unknown cell attribute: ${value}`);
  const was_cell = cats.attribute_kind === 'cell';
  if (!value && !cats.base) {
    cats.attribute = '';
    cats.attribute_kind = null;
    return { changed_categories: false };
  }
  const base = capture_base(cats);

  // Back to the clusters, then on to the choice.
  cats.cell_cats = base.cell_cats;
  cats.inst_cell_attr = base.attribute;
  cats.cluster_counts = base.cluster_counts;
  const colors = { ...base.colors };

  if (option.kind === 'cell') {
    const shown = per_cell_attribute(viz_state, value);
    cats.cell_cats = shown.cell_cats;
    cats.inst_cell_attr = value;
    cats.cluster_counts = shown.counts;
    replace_in_place(colors, shown.colors);
  } else if (option.kind === 'labels') {
    const set = get_label_sets(viz_state)[value] || {};
    const labels = set.labels || {};
    const label_colors = set.colors || {};
    Object.keys(base.colors).forEach((cluster) => {
      const label = labels[cluster];
      if (!label) return;
      // A label's own color, else that of its first cluster.
      colors[label] ??= to_rgb(label_colors[label]) || base.colors[cluster];
      colors[cluster] = colors[label];
    });
  }
  // In place: the bar graph and layers hold this object.
  replace_in_place(cats.color_dict_cluster, colors);
  cats.attribute = value;
  cats.attribute_kind = option.kind;
  return { changed_categories: was_cell || option.kind === 'cell' };
};

/** Back to the clusters' attribute, forgetting the kept clusters (before their
 * data is replaced, e.g. a dataset switch). The caller reloads the categories. */
export const reset_cell_attribute = (cats) => {
  if (cats.base) cats.inst_cell_attr = cats.base.attribute;
  cats.base = null;
  cats.attribute = '';
  cats.attribute_kind = null;
};
