/**
 * A Yearbook of cells from several datasets (`entity: 'cell'` with several
 * `base_urls`) shows one dataset at a time, chosen in the dataset menu under
 * IMG (ui/dataset_dropdown.js) or by `dataset_index`. A page of portraits loads
 * its images, transcripts and boundaries from one dataset (viz/yearbook.js), so
 * the Yearbook is drawn again on the dataset picked rather than taught to hold
 * several. Each dataset opens as a Yearbook of one dataset does: on its own
 * cells of those Python named, else on the query, else on random cells.
 *
 * What stays with a dataset: the cells marked for review (`selected_cells`
 * holds the marks of the dataset shown). What the datasets share: the grid, the
 * query, and the cells Python named.
 */

const prefix_of = (dataset) => dataset?.cell_name_prefix || '';

/**
 * Whether `names` are AnnData obs names that tell their dataset,
 * "<prefix>_<cell>": Python records each dataset's prefix in its `base_urls`
 * entry (`cell_name_prefix`). Names the front end found itself (a query's
 * cells, random cells) are a dataset's DegaFiles names, with no prefix.
 *
 * @param {string[]} names - Cell names.
 * @param {Array<{cell_name_prefix?: string}>} datasets - The `base_urls`.
 * @returns {boolean}
 */
export const names_tell_datasets = (names, datasets) => {
  const heads = datasets.map(prefix_of).filter(Boolean);
  return (
    heads.length > 0 &&
    (names || []).some((name) =>
      heads.some((head) => String(name).startsWith(`${head}_`))
    )
  );
};

/**
 * The cells of `names` that are in dataset `index`, as its DegaFiles name them.
 *
 * Obs names that tell their dataset: a dataset keeps its own, without the
 * prefix. Other names belong to the dataset shown when they arrived, `origin`.
 *
 * @param {string[]} names - Cell names.
 * @param {Array<{cell_name_prefix?: string}>} datasets - The `base_urls`.
 * @param {number} index - The dataset asked about.
 * @param {number} origin - The dataset shown when `names` arrived.
 * @returns {string[]} DegaFiles cell names in dataset `index`.
 */
export const cells_of_dataset = (names, datasets, index, origin) => {
  const list = Array.isArray(names) ? names.map(String) : [];
  if (!names_tell_datasets(list, datasets)) {
    return index === origin ? list : [];
  }
  const prefix = prefix_of(datasets[index]);
  if (!prefix) return [];
  const head = `${prefix}_`;
  return list
    .filter((name) => name.startsWith(head))
    .map((name) => name.slice(head.length));
};

/**
 * Draw a Yearbook of cells on one of several datasets, and again on each
 * dataset picked.
 *
 * @param {object} options
 * @param {object} options.model - The widget's model.
 * @param {HTMLElement} options.el - Where the Yearbook is drawn.
 * @param {Array<object>} options.datasets - The `base_urls`.
 * @param {(index: number, cells: string[], shown: object) => Promise<object>}
 *   options.draw - Draws the Yearbook of dataset `index` on `cells` and returns
 *   its API. `shown` goes to viz/yearbook.js: the datasets, the one shown, how
 *   to pick another, how to read cells Python names, and whether no cells means
 *   none (not a query's or random cells).
 * @param {(el: HTMLElement, options: object) => () => void} [options.show_loading]
 *   - Shows the loading mark while a dataset is drawn; returns how to remove it.
 * @returns {Promise<object>} The Yearbook's API, following the dataset shown,
 *   with `dataset_index()` and `switch_dataset(index)`.
 */
export const yearbook_of_datasets = async ({
  model,
  el,
  datasets,
  draw,
  show_loading = null,
}) => {
  const known = (value) =>
    Number.isInteger(value) && value >= 0 && value < datasets.length;
  const asked = model.get?.('dataset_index');
  let index = known(asked) ? asked : 0;
  let current = null;
  let switching = false;
  let disposed = false;
  // The Yearbook's cells as last set, by Python (obs names of any dataset) or
  // by the dataset shown then (a query's or random cells: its own names).
  let named = { cells: [...(model.get?.('cells') || [])], origin: index };
  const marks = new Map();

  const on_cells = () => {
    named = { cells: [...(model.get?.('cells') || [])], origin: index };
  };
  model.on?.('change:cells', on_cells);

  const open = async (dataset_index) => {
    const cells = cells_of_dataset(
      named.cells,
      datasets,
      dataset_index,
      named.origin
    );
    current = await draw(dataset_index, cells, {
      datasets,
      index: dataset_index,
      // eslint-disable-next-line no-use-before-define
      pick: switch_dataset,
      // Cells Python names while this dataset shows: its own cells of them.
      cells: (names) =>
        cells_of_dataset(names, datasets, dataset_index, dataset_index),
      // None of the cells Python named are in this dataset: show none, not
      // a query's or random cells.
      keep_empty:
        cells.length === 0 && names_tell_datasets(named.cells, datasets),
    });
  };

  const switch_dataset = async (new_index) => {
    if (switching || disposed) return;
    if (new_index === index || !known(new_index)) return;
    switching = true;
    const previous = index;
    // Nothing is drawn meanwhile: hold the Yearbook's place on the page.
    const { minHeight } = el.style;
    el.style.minHeight = `${el.offsetHeight}px`;
    marks.set(index, [...(model.get?.('selected_cells') || [])]);
    current?.finalize();
    current = null;
    const remove_loading = show_loading?.(el, {
      height: model.get?.('height'),
    });
    const show = async (dataset_index) => {
      index = dataset_index;
      model.set?.('dataset_index', index);
      model.set?.('selected_cells', marks.get(index) ?? []);
      model.set?.('current_page', 0);
      model.save_changes?.();
      await open(index);
    };
    let failure = null;
    try {
      try {
        await show(new_index);
      } catch (error) {
        // It could not be drawn, and the Yearbook shown before is gone (its
        // dataset menu too): draw that one again, so the page isn't left empty.
        failure = error;
        if (!disposed) await show(previous);
      }
      if (disposed) {
        current?.finalize();
        current = null;
      }
    } finally {
      remove_loading?.();
      el.style.minHeight = minHeight;
      switching = false;
    }
    if (failure) throw failure;
    // Asked for another dataset meanwhile (Python's dataset_index).
    // eslint-disable-next-line no-use-before-define
    on_dataset_index();
  };

  const on_dataset_index = () => {
    const wanted = model.get?.('dataset_index');
    if (known(wanted) && wanted !== index) {
      // A dataset that can't be drawn leaves the one shown before.
      switch_dataset(wanted).catch(() => {});
    }
  };
  model.on?.('change:dataset_index', on_dataset_index);

  await open(index);

  // The Yearbook's API, whichever dataset is shown.
  const api = {
    dataset_index: () => index,
    switch_dataset,
    finalize: () => {
      if (disposed) return;
      disposed = true;
      model.off?.('change:cells', on_cells);
      model.off?.('change:dataset_index', on_dataset_index);
      current?.finalize();
      current = null;
    },
  };
  Object.keys(current || {}).forEach((name) => {
    if (!(name in api)) api[name] = (...args) => current?.[name]?.(...args);
  });
  return api;
};
