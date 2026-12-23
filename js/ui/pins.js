/**
 * PINS: points of interest on the Landscape, from Snapshots (Python: `landscape.pins`).
 *
 * The button shows or hides the pins (`show_pins`); it appears only when there are
 * pins. Each pin is drawn in its Snapshot's space, the tissue or the UMAP (none in
 * XY), while the Landscape shows that space. Hovering one shows its
 * Snapshot's name, memo and a preview; clicking opens the Snapshot's view.
 *
 * Of several datasets, a pin belongs to the one its Snapshot was taken in (its
 * position is in that dataset's coordinates). Side by side (a group
 * landscape), it is drawn on that dataset wherever the focus is; shown one at a
 * time, it is drawn while its dataset is the one shown.
 *
 * While the pins are shown, a scrolling list of them takes the place of the image
 * channel controls (as the XY axes do): the same pins by name, so the view is led
 * by the Snapshots rather than by image settings. Hovering or focusing a row shows
 * the same card as the pin's tooltip, so the list says why each pin is there.
 */

import {
  make_pin_layer,
  pin_card_html,
  valid_pins,
} from '../deck-gl/layers/pin_layer';
import { refresh_layer } from '../utils/refresh_layer';
import { dataset_shift } from '../viz/landscape_datasets';
import { announce_view } from '../viz/view_requests';

import { CONTROL_FONT_SIZE } from './control_style';

const FONT =
  '-apple-system, BlinkMacSystemFont, "San Francisco", "Helvetica Neue", Helvetica, Arial, sans-serif';

const ACTIVE_BACKGROUND = '#e3eef7';

// Two URLs of the same data: but for a slash at the end, and for the port of
// a local server (a new one each session).
const data_url = (url) => {
  const text = String(url || '').replace(/\/+$/, '');
  return text.replace(
    /^(https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])):\d+/,
    '$1'
  );
};

/**
 * The position, among a Landscape's datasets, of the one a pin belongs to: the
 * dataset its Snapshot was taken in (by its URL, else by the position the
 * Snapshot saved), or the one the pin names (`dataset`: a position). Null with
 * one dataset, or for a pin that says nothing of its dataset.
 * @param {object} pin - `{target, snapshot, dataset?}`.
 * @param {object[]} datasets - The Landscape's `base_urls` entries (`{url}`).
 * @returns {number|null}
 */
export const pin_dataset = (pin, datasets = []) => {
  if (datasets.length < 2) return null;
  const url = data_url(pin?.snapshot?.source?.base_url);
  if (url) {
    const found = datasets.findIndex(
      (dataset) => data_url(dataset?.url ?? dataset) === url
    );
    if (found >= 0) return found;
  }
  const saved =
    pin?.dataset ??
    pin?.snapshot?.state?.dataset ??
    pin?.snapshot?.observed_state?.dataset?.index;
  return Number.isInteger(saved) && saved >= 0 && saved < datasets.length
    ? saved
    : null;
};

/**
 * @param {{viz_state: object, layers_obj: object, container: HTMLElement|null,
 *   restore: (snapshot: object) => Promise<unknown>}} options - `container` holds
 *   the button (the view-mode row); `restore` opens a saved view (the Landscape's
 *   `restore_snapshot`).
 * @returns {{button: HTMLElement, list: HTMLElement, card: HTMLElement,
 *   dispose: () => void}} - `card` is the pins list's hover card.
 */
export const add_pins_control = ({
  viz_state,
  layers_obj,
  container,
  restore,
}) => {
  const { model } = viz_state;
  const button = document.createElement('div');
  button.className = 'pins_button';
  button.textContent = 'PINS';
  button.setAttribute('role', 'button');
  button.tabIndex = 0;
  Object.assign(button.style, {
    cursor: 'pointer',
    fontSize: CONTROL_FONT_SIZE,
    fontWeight: 'bold',
    userSelect: 'none',
    fontFamily: FONT,
    margin: '5px 0 0 5px',
    flexShrink: '0',
  });
  container?.appendChild(button);

  // The list, in the image controls' place (the same box as the channel list).
  const list = document.createElement('div');
  list.className = 'pins_list';
  Object.assign(list.style, {
    display: 'none',
    width: '135px',
    height: '72px',
    overflowY: 'auto',
    border: '1px solid #d3d3d3',
    marginTop: '3px',
    marginLeft: '2px',
    boxSizing: 'border-box',
    fontFamily: FONT,
  });
  viz_state.containers?.image?.appendChild(list);
  list.addEventListener('wheel', (event) => {
    const { scrollTop, scrollHeight, clientHeight } = list;
    const at_top = scrollTop === 0 && event.deltaY < 0;
    const at_bottom =
      scrollTop + clientHeight >= scrollHeight && event.deltaY > 0;
    if (at_top || at_bottom) event.preventDefault();
  });

  // A row's card: the pin's name, memo and preview, as its tooltip on the tissue
  // shows them (and in the same style), beside the row.
  const doc = list.ownerDocument || document;
  const card = doc.createElement('div');
  card.className = 'pins_card';
  card.setAttribute('role', 'tooltip');
  Object.assign(card.style, {
    position: 'fixed',
    zIndex: '1000',
    display: 'none',
    maxWidth: '260px',
    padding: '10px',
    color: '#a0a7b4',
    backgroundColor: '#29323c',
    fontFamily: FONT,
    fontSize: '12px',
    lineHeight: '16px',
    overflowWrap: 'break-word',
    pointerEvents: 'none',
  });
  doc.body?.appendChild(card);
  let card_row = null;
  const place_card = () => {
    if (!card_row) return;
    const gap = 8;
    const row = card_row.getBoundingClientRect();
    const view = doc.defaultView;
    const width = view?.innerWidth ?? Infinity;
    const height = view?.innerHeight ?? Infinity;
    let left = row.right + gap;
    if (left + card.offsetWidth > width - gap) {
      left = Math.max(gap, row.left - card.offsetWidth - gap);
    }
    const top = Math.max(
      gap,
      Math.min(row.top, height - card.offsetHeight - gap)
    );
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  };
  const show_card = (row, pin) => {
    card_row = row;
    card.innerHTML = pin_card_html(pin);
    card.style.display = 'block';
    // The preview changes the card's size once it loads.
    card.querySelector('img')?.addEventListener('load', place_card);
    place_card();
  };
  const hide_card = () => {
    card_row = null;
    card.style.display = 'none';
  };

  let active = '';
  let open = async () => {};
  const pins = () => valid_pins(model?.get?.('pin_data'));
  const shown = () => Boolean(model?.get?.('show_pins'));
  // Pins sit on the tissue or in the UMAP, each shown in its own space (XY's axes
  // depend on the genes chosen, so it has none).
  const view = () => viz_state.obs_store.landscape_view?.get?.() ?? 'spatial';
  const in_space = () => ['spatial', 'umap'].includes(view());
  const here = () =>
    pins().filter((pin) => (pin.space || 'spatial') === view());
  // Of several datasets: the one in focus, each pin's own, and whether they
  // are drawn side by side (on the tissue; an embedding is one dataset's).
  const datasets = () => viz_state.base_urls || [];
  const focus = () => viz_state.obs_store.current_dataset_index?.get?.() ?? 0;
  const side_by_side = () =>
    Boolean(viz_state.dataset_grid) &&
    !viz_state.dataset_grid.stacked &&
    view() === 'spatial';
  const dataset_of = (pin) => pin_dataset(pin, datasets());
  const elsewhere_dataset = (pin) => {
    const dataset = dataset_of(pin);
    return dataset !== null && dataset !== focus() && !side_by_side();
  };
  // The pins to draw, each where its dataset is drawn.
  const drawn = () =>
    here()
      .filter((pin) => !elsewhere_dataset(pin))
      .map((pin) => {
        const dataset = dataset_of(pin);
        if (dataset === null || dataset === focus()) return pin;
        const [dx, dy] = dataset_shift(viz_state, dataset);
        return {
          ...pin,
          target: [Number(pin.target[0]) + dx, Number(pin.target[1]) + dy],
        };
      });
  const dataset_label = (index) => {
    const entry = datasets()[index];
    return entry?.short_label || entry?.label || `dataset ${index + 1}`;
  };

  const draw_list = () => {
    hide_card();
    list.replaceChildren();
    pins().forEach((pin) => {
      const row = document.createElement('div');
      row.className = 'pins_list_item';
      // A pin in the other space (tissue or UMAP), or of a dataset that is not
      // shown, is listed too, marked; opening it switches to it.
      const other_space = (pin.space || 'spatial') !== view();
      const other_dataset = elsewhere_dataset(pin);
      const elsewhere = other_space || other_dataset;
      const where = [
        ...(other_dataset ? [dataset_label(dataset_of(pin))] : []),
        ...(other_space ? [pin.space === 'umap' ? 'UMAP' : 'tissue'] : []),
      ].join(', ');
      row.textContent = `${pin.name || 'Snapshot'}${elsewhere ? ` (${where})` : ''}`;
      row.setAttribute(
        'aria-label',
        pin.description
          ? `${pin.name || 'Snapshot'}: ${pin.description}`
          : pin.name || 'Snapshot'
      );
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      const is_active = pin.name === active;
      Object.assign(row.style, {
        cursor: 'pointer',
        fontSize: '12px',
        lineHeight: '17px',
        padding: '0 4px',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        userSelect: 'none',
        color: is_active ? 'blue' : elsewhere ? '#8a929b' : '#222',
        fontWeight: is_active ? 'bold' : 'normal',
        background: is_active ? ACTIVE_BACKGROUND : '',
      });
      row.addEventListener('mouseenter', () => show_card(row, pin));
      row.addEventListener('focus', () => show_card(row, pin));
      row.addEventListener('mouseleave', hide_card);
      row.addEventListener('blur', hide_card);
      row.addEventListener('click', () => open(pin));
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open(pin);
        }
      });
      list.appendChild(row);
    });
  };

  open = async (pin) => {
    if (!pin?.snapshot) return;
    active = pin.name;
    button.title = `Opening ${pin.name}…`;
    draw_list();
    try {
      viz_state.programmatic_view_at = Date.now();
      await restore(pin.snapshot);
      button.title = `Opened ${pin.name}`;
      // Linked Snapshot cards of the same name are marked shown.
      announce_view(model, String(pin.name || ''));
    } catch (error) {
      button.title = `Couldn't open ${pin.name}: ${error?.message || error}`;
    }
  };

  const sync = () => {
    const count = pins().length;
    const on = shown() && in_space() && count > 0;
    button.style.display = count ? '' : 'none';
    button.style.color = shown() ? 'blue' : 'gray';
    if (
      !button.title.startsWith('Open') &&
      !button.title.startsWith("Couldn't")
    )
      button.title = `${shown() ? 'Hide' : 'Show'} ${count} pinned Snapshot${
        count === 1 ? '' : 's'
      } (hover a pin for its memo; click to open its view)`;
    // The list stands in for the image controls while the pins are shown.
    const { image_controls, image_source } = viz_state.containers || {};
    if (on) {
      [image_controls, image_source].forEach((element) => {
        if (element) element.style.display = 'none';
      });
      viz_state.pins_list_shown = true;
    } else if (viz_state.pins_list_shown) {
      // Give the image controls back (XY hides them again in its own view).
      [image_controls, image_source].forEach((element) => {
        if (element && in_space()) element.style.display = '';
      });
      viz_state.pins_list_shown = false;
    }
    list.style.display = on ? '' : 'none';
    draw_list();
    layers_obj.pin_layer = make_pin_layer(drawn(), open, on);
    refresh_layer(viz_state, layers_obj, 'pin_layer');
  };

  const toggle = () => {
    if (typeof model?.set !== 'function') return;
    model.set('show_pins', !shown());
    model.save_changes?.();
    button.title = '';
    sync();
  };
  button.addEventListener('click', toggle);
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle();
    }
  });

  const events = ['change:pin_data', 'change:show_pins'];
  events.forEach((event) => model?.on?.(event, sync));
  // After the view's own handlers (XY swaps the image controls too).
  const on_view = () => setTimeout(sync, 0);
  const unsubscribe = viz_state.obs_store.landscape_view?.subscribe?.(on_view, {
    immediate: false,
  });
  // Another dataset in focus, or shown: the pins are drawn where theirs is
  // (once the switch is over, and the datasets are laid out about the new one).
  const dataset_events = ['current_dataset_index', 'dataset_switching']
    .map((name) =>
      viz_state.obs_store[name]?.subscribe?.(on_view, { immediate: false })
    )
    .filter(Boolean);
  sync();

  return {
    button,
    list,
    card,
    dispose: () => {
      events.forEach((event) => model?.off?.(event, sync));
      unsubscribe?.();
      dataset_events.forEach((stop) => stop());
      button.remove();
      list.remove();
      card.remove();
    },
  };
};
