/**
 * The cells of the dataset on screen when one AnnData describes a Landscape's
 * several datasets. With `cell_name_prefix`, obs names are "<dataset>_<cell>",
 * where <cell> is the cell's name in its dataset's DegaFiles. Datasets may reuse
 * those names (IST DegaFiles name their cells cell1, cell2, ... in every section),
 * so Python sends each row with its dataset's index (`objects_from_parquet`
 * groups them into `viz_state.cells_by_dataset`) and records in each
 * `base_urls` entry the prefix its cells carry (`cell_name_prefix`).
 */

/** Whether any dataset has rows in `groups` (one object per dataset; may be sparse). */
export const has_dataset_rows = (groups) =>
  Array.isArray(groups) &&
  groups.some((group) => group && Object.keys(group).length > 0);

/**
 * Show dataset `index`'s rows: its cell metadata, UMAP positions and centroids,
 * which are looked up by the DegaFiles cell names. Does nothing unless Python
 * sent the rows grouped by dataset.
 *
 * @param {Object} viz_state - The visualization state object.
 * @param {number} index - Index of the dataset in `viz_state.base_urls`.
 */
export const set_dataset_cells = (viz_state, index) => {
  const by_dataset = viz_state.cells_by_dataset;
  if (!by_dataset) return;
  if (by_dataset.meta_cell) {
    viz_state.cats.meta_cell = by_dataset.meta_cell[index] ?? {};
  }
  if (by_dataset.umap && viz_state.umap) {
    viz_state.umap.umap = by_dataset.umap[index] ?? {};
  }
  if (by_dataset.centroids && viz_state.centroids3d) {
    viz_state.centroids3d.centroids = by_dataset.centroids[index] ?? {};
  }
};

/**
 * Cells per cluster in the dataset on screen, counted from its AnnData rows,
 * when the rows come grouped by dataset. Otherwise null: the counts Python sent
 * (`meta_cluster`) describe the cells shown.
 *
 * @param {Object} viz_state - The visualization state object.
 * @returns {Map<string, number>|null} Count per cluster name.
 */
export const dataset_cluster_counts = (viz_state) => {
  const { cats } = viz_state;
  if (!viz_state.cells_by_dataset?.meta_cell) return null;
  const index = cats.meta_cell_attr?.indexOf(cats.inst_cell_attr) ?? -1;
  if (index < 0) return null;
  const counts = new Map();
  Object.values(cats.meta_cell || {}).forEach((attrs) => {
    const cluster = String(attrs?.[index]);
    counts.set(cluster, (counts.get(cluster) || 0) + 1);
  });
  return counts;
};

/**
 * The DegaFiles names, in the dataset on screen, of cells a linked widget names
 * by their AnnData obs names (e.g. a Clustergram whose columns are cells).
 *
 * With `cell_name_prefix`, a dataset whose prefix Python found keeps only its
 * own cells ("<prefix>_<cell>" becomes "<cell>"); otherwise each name loses the
 * text up to its first "_". Without `cell_name_prefix`, names are unchanged.
 *
 * @param {Object} viz_state - The visualization state object.
 * @param {string[]} names - AnnData obs names.
 * @returns {string[]} DegaFiles cell names.
 */
export const dataset_cell_names = (viz_state, names) => {
  if (!viz_state.cell_name_prefix) return names;
  const index = viz_state.obs_store?.current_dataset_index?.get?.() ?? 0;
  const prefix = viz_state.base_urls?.[index]?.cell_name_prefix;
  if (prefix) {
    const head = `${prefix}_`;
    return names
      .filter((name) => typeof name === 'string' && name.startsWith(head))
      .map((name) => name.slice(head.length));
  }
  return names.map((name) => {
    if (typeof name !== 'string') return name;
    const idx = name.indexOf('_');
    return idx >= 0 ? name.substring(idx + 1) : name;
  });
};
