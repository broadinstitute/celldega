import { split_set_name } from '../global_variables/set_names';

/**
 * The category values of the rows or columns a Clustergram click selects, by
 * category track: e.g. for a dendrogram group of domains from several methods,
 * the consensus neighborhoods they are paired with (a `neighborhood` track),
 * most common first. Clicks send them as `categories`, so a linked Yearbook shows
 * them in the portrait of the attribute a track is named after
 * (viz/yearbook_panels.js).
 *
 * @param {object} viz_state - Clustergram state: `row_nodes`/`col_nodes`, whose
 *   `cat-<i>` values are the tracks `attr.names[axis][i]`.
 * @param {'row'|'col'} axis
 * @param {Array<string>} names - The selected rows' or columns' names.
 * @returns {Object<string, string[]>} Each track's values among them; tracks
 *   with none are left out.
 */
export const selected_categories = (viz_state, axis, names) => {
  const nodes =
    (axis === 'row' ? viz_state.row_nodes : viz_state.col_nodes) || [];
  const tracks = viz_state.attr?.names?.[axis] || [];
  // Numeric tracks have values, not categories.
  const categorical = viz_state.attr?.cats?.[axis];
  const wanted = new Set((names || []).map(String));
  const chosen = nodes.filter((node) => wanted.has(String(node.name)));
  const categories = {};
  tracks.forEach((track, index) => {
    if (categorical && !categorical.includes(track)) return;
    const counts = new Map();
    chosen.forEach((node) => {
      const value = node[`cat-${index}`];
      if (value === undefined || value === null || value === '') return;
      const key = String(value);
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    if (counts.size > 0) {
      categories[track] = [...counts]
        .sort((a, b) => b[1] - a[1])
        .map(([value]) => value);
    }
  });
  return categories;
};

/**
 * The sources whose sets an axis has, named `<source>::<set>` as
 * celldega.set.concat_sets names them (e.g. the clusterings or domain methods
 * compared). Clicks send them as `sources`: a linked Yearbook's portrait of a
 * source shows only its own selected sets, while a portrait of another
 * attribute is the reference (viz/yearbook_panels.js).
 *
 * @returns {string[]} Empty for an axis of other names (genes, clusters).
 */
export const set_sources = (viz_state, axis) => {
  const nodes =
    (axis === 'row' ? viz_state.row_nodes : viz_state.col_nodes) || [];
  const sources = new Set();
  nodes.forEach((node) => {
    const set_name = split_set_name(node.name);
    if (set_name) sources.add(set_name.source);
  });
  return [...sources];
};
