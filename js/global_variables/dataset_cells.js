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
 * Whether the view shows every dataset at once, described by one AnnData: a
 * Landscape's datasets side by side (a group landscape, `viz_state.dataset_grid`
 * not stacked). Its bars then count the cells of every dataset, whichever is in
 * focus, since all of them are on screen. A Yearbook's portraits of datasets
 * (stacked) and a Landscape showing one dataset at a time count the dataset
 * shown.
 */
export const shows_every_dataset = (viz_state) =>
  Boolean(
    viz_state.dataset_grid &&
      !viz_state.dataset_grid.stacked &&
      Array.isArray(viz_state.cells_by_dataset?.meta_cell)
  );

// Counts over every dataset's rows, by attribute (the rows don't change).
const group_counts = new WeakMap();

/**
 * Cells per cluster, counted from the AnnData rows when they come grouped by
 * dataset: in the dataset on screen, or in every dataset when all of them are
 * shown ({@link shows_every_dataset}). Otherwise null: the counts Python sent
 * (`meta_cluster`) describe the cells shown.
 *
 * @param {Object} viz_state - The visualization state object.
 * @returns {Map<string, number>|null} Count per cluster name.
 */
export const dataset_cluster_counts = (viz_state) => {
  const { cats } = viz_state;
  const groups = viz_state.cells_by_dataset?.meta_cell;
  if (!groups) return null;
  const index = cats.meta_cell_attr?.indexOf(cats.inst_cell_attr) ?? -1;
  if (index < 0) return null;
  const count = (counts, rows) =>
    Object.values(rows || {}).forEach((attrs) => {
      const cluster = String(attrs?.[index]);
      counts.set(cluster, (counts.get(cluster) || 0) + 1);
    });
  if (!shows_every_dataset(viz_state)) {
    const counts = new Map();
    count(counts, cats.meta_cell);
    return counts;
  }
  let kept = group_counts.get(groups);
  if (!kept) {
    kept = new Map();
    group_counts.set(groups, kept);
  }
  if (!kept.has(cats.inst_cell_attr)) {
    const counts = new Map();
    groups.forEach((rows) => count(counts, rows));
    kept.set(cats.inst_cell_attr, counts);
  }
  return kept.get(cats.inst_cell_attr);
};

/**
 * Reads the dataset out of AnnData obs names "<prefix>_<cell>", from every
 * dataset's prefixes: those Python found in the AnnData's obs names
 * (`cell_name_prefix` in its `base_urls` entry, and `cell_name_prefixes` where a
 * dataset's cells use several, e.g. its short name and its label) or, where it
 * had no AnnData to look in, the names a prefix may be (`cell_name_candidates`).
 * A name is the dataset's whose prefix is the longest one starting it, as Python
 * matches them (`_match_dataset_prefixes`): with datasets "a" and "a_b",
 * "a_b_cell2" is cell2 of "a_b", not b_cell2 of "a". A prefix must be followed by
 * a cell name, and one that two datasets share names neither.
 *
 * @param {Array<{cell_name_prefix?: string, cell_name_prefixes?: string[],
 *   cell_name_candidates?: string[]}>} datasets - The `base_urls`.
 * @returns {((name: *) => {index: number, cell: string}|null) & {known: boolean,
 *   candidates: boolean}} The dataset (its position) and DegaFiles cell name of
 *   an obs name, or null for a name of no dataset. `known` says whether Python
 *   found any dataset's prefix; `candidates`, whether the reader goes by the
 *   names a prefix may be instead (none of them checked against obs names).
 */
export const dataset_name_reader = (datasets) => {
  const found_in = (dataset) => [
    ...(dataset?.cell_name_prefixes || []),
    ...(dataset?.cell_name_prefix ? [dataset.cell_name_prefix] : []),
  ];
  const known = (datasets || []).some((dataset) => found_in(dataset).length);
  const owner = new Map();
  (datasets || []).forEach((dataset, index) => {
    const prefixes = known
      ? found_in(dataset)
      : dataset?.cell_name_candidates || [];
    new Set(prefixes.filter(Boolean).map(String)).forEach((prefix) => {
      owner.set(prefix, owner.has(prefix) ? null : index);
    });
  });
  const heads = [...owner]
    .filter(([, index]) => index !== null)
    .map(([prefix, index]) => ({ head: `${prefix}_`, index }))
    .sort((a, b) => b.head.length - a.head.length);
  const read = (name) => {
    if (typeof name !== 'string') return null;
    const match = heads.find(
      ({ head }) => name.length > head.length && name.startsWith(head)
    );
    return match
      ? { index: match.index, cell: name.slice(match.head.length) }
      : null;
  };
  read.known = known && heads.length > 0;
  read.candidates = !known && heads.length > 0;
  return read;
};

/**
 * The DegaFiles names, in the dataset on screen, of cells a linked widget names
 * by their AnnData obs names (e.g. a Clustergram whose columns are cells).
 *
 * With `cell_name_prefix`, where Python found the datasets' prefixes, the
 * dataset on screen keeps only its own cells ("<prefix>_<cell>" becomes
 * "<cell>", see {@link dataset_name_reader}). Where it had no AnnData to find
 * them in, the same holds when a name starts with a name a dataset's prefix may
 * be. Otherwise (no prefix found, or none of the names starts with one) each
 * name loses the text up to its first "_". Without `cell_name_prefix`, names
 * are unchanged.
 *
 * @param {Object} viz_state - The visualization state object.
 * @param {string[]} names - AnnData obs names.
 * @returns {string[]} DegaFiles cell names.
 */
export const dataset_cell_names = (viz_state, names) => {
  if (!viz_state.cell_name_prefix) return names;
  const index = viz_state.obs_store?.current_dataset_index?.get?.() ?? 0;
  const read = dataset_name_reader(viz_state.base_urls);
  if (read.known || read.candidates) {
    const found = names.map(read);
    // Names that may be prefixes were not checked against these names: when
    // none of them starts one, the names are read as before.
    if (read.known || found.some(Boolean))
      return found
        .filter((each) => each?.index === index)
        .map((each) => each.cell);
  }
  return names.map((name) => {
    if (typeof name !== 'string') return name;
    const idx = name.indexOf('_');
    return idx >= 0 ? name.substring(idx + 1) : name;
  });
};
