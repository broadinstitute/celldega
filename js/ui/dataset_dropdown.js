/**
 * The dataset shown, of several, named in small text under the IMG row, above
 * the image channels, with a ▾ after it (ui/text_menu.js). It takes a line of
 * the image column, which the channels give up, so that more datasets or longer
 * names do not widen the IMG row.
 */
import { switch_dataset } from './switch_dataset';
import { TEXT_MENU_HEIGHT, make_text_menu } from './text_menu';

/** Height in px of the dataset's name, taken from the image channels below it. */
export const DATASET_MENU_HEIGHT = TEXT_MENU_HEIGHT;

/**
 * @param {Object} viz_state - The visualization state (`base_urls`, `obs_store`).
 * @param {Object} deck_ist - The deck.gl instance.
 * @param {Object} layers_obj - The layers object.
 * @param {Object} [options]
 * @param {(index: number) => Promise<void>} [options.on_pick] - Shows the dataset
 *   picked. By default a Landscape's `switch_dataset`; a Yearbook of cells is
 *   drawn again on the dataset (viz/yearbook_datasets.js).
 * @returns {HTMLElement|null} The menu, or null when there is nothing to choose.
 */
export const make_dataset_dropdown = (
  viz_state,
  deck_ist,
  layers_obj,
  { on_pick } = {}
) => {
  const base_urls = viz_state.base_urls || [];

  // Nothing to choose with one dataset, or with every dataset drawn at once (a
  // Landscape's grid, a Yearbook's portraits of datasets): zooming in on one,
  // or clicking one of its cells, brings it into focus.
  if (base_urls.length <= 1 || viz_state.dataset_grid) {
    return null;
  }

  const { menu, label, select } = make_text_menu({
    class_name: 'dataset-dropdown-container',
    label_class: 'dataset-label',
    select_class: 'dataset-dropdown',
    aria_label: 'Dataset',
    // In line with the image channels' box, and no wider.
    max_width: '130px',
  });
  menu.style.display = 'flex';

  const short_name = (dataset, index) =>
    dataset.short_label || dataset.label || `DS-${index + 1}`;
  const full_name = (dataset, index) => dataset.label || `Dataset ${index + 1}`;

  base_urls.forEach((dataset, index) => {
    const option = document.createElement('option');
    option.value = index;
    option.textContent = short_name(dataset, index);
    option.title = full_name(dataset, index);
    select.appendChild(option);
  });

  const show = (index) => {
    const dataset = base_urls[index];
    select.value = index;
    label.textContent = dataset ? short_name(dataset, index) : '';
    select.title = dataset
      ? `Dataset: ${full_name(dataset, index)} (click for other datasets)`
      : 'Switch dataset';
  };
  show(viz_state.obs_store.current_dataset_index.get());

  const pick =
    on_pick ??
    ((index) => switch_dataset(index, viz_state, deck_ist, layers_obj));
  select.addEventListener('change', async (event) => {
    const new_index = parseInt(event.target.value, 10);
    const current_index = viz_state.obs_store.current_dataset_index.get();
    // The name follows the dataset shown, not the one asked for.
    show(current_index);
    if (
      new_index === current_index ||
      viz_state.obs_store.dataset_switching.get()
    ) {
      return;
    }
    select.disabled = true;
    menu.style.opacity = '0.5';
    try {
      await pick(new_index);
    } catch (error) {
      // Still on the dataset shown before.
      void error;
    } finally {
      select.disabled = false;
      menu.style.opacity = '1';
      show(viz_state.obs_store.current_dataset_index.get());
    }
  });

  // Follow the dataset shown, however it was chosen.
  viz_state.obs_store.current_dataset_index.subscribe(show);

  return menu;
};

/**
 * Put the dataset menu in an image column that already holds its IMG row: under
 * the row, above the image channels' box, which gives up the menu's height.
 *
 * @param {HTMLElement} column - The image column.
 * @param {HTMLElement} channels - The image channels' box, of a set height.
 * @param {Array} menu_args - The arguments of {@link make_dataset_dropdown}.
 * @returns {HTMLElement|null} The menu, or null when there is nothing to choose.
 */
export const add_dataset_menu = (column, channels, ...menu_args) => {
  const menu = make_dataset_dropdown(...menu_args);
  if (!menu) return null;
  column.appendChild(menu);
  const height = parseFloat(channels.style.height);
  if (Number.isFinite(height)) {
    channels.style.height = `${height - DATASET_MENU_HEIGHT}px`;
  }
  return menu;
};
