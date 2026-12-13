/* global require */

// The dataset menu under the IMG row (ui/dataset_dropdown.js): the dataset
// shown, named in small text with a ▾ (ui/text_menu.js), above the image
// channels, which give up its height. A Landscape that shows one of several
// datasets at a time switches with it, as does a Yearbook of cells; with every
// dataset drawn at once (a grid, or a Yearbook's portraits of datasets) there
// is nothing to choose, so it is left out.

const fs = require('fs');
const path = require('path');

const strip = (file) =>
  fs
    .readFileSync(path.join(__dirname, file), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');

const load = (switch_dataset) =>
  new Function(
    'switch_dataset',
    `const CONTROL_FONT_SIZE = '9px';
     ${strip('../ui/text_menu.js')}
     ${strip('../ui/dataset_dropdown.js')}
     return { make_dataset_dropdown, add_dataset_menu };`
  )(switch_dataset);

const { make_dataset_dropdown, add_dataset_menu } = load(async () => {});

// An observable as the obs_store's (get, set, subscribe).
const observable = (value) => {
  const listeners = [];
  return {
    get: () => value,
    set: (next) => {
      value = next;
      listeners.forEach((listener) => listener(value));
    },
    subscribe: (listener) => listeners.push(listener),
  };
};

const viz_state = (extra = {}) => ({
  base_urls: [
    { url: 'https://host/P1', label: 'Patient 1', short_label: 'P1' },
    { url: 'https://host/P2', label: 'P2' },
  ],
  obs_store: {
    current_dataset_index: observable(0),
    dataset_switching: { get: () => false },
  },
  ...extra,
});

const pick = async (menu, index) => {
  const select = menu.querySelector('select');
  select.value = String(index);
  select.dispatchEvent(new Event('change'));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('make_dataset_dropdown', () => {
  it('lists the datasets when one is shown at a time', () => {
    const menu = make_dataset_dropdown(viz_state(), {}, {});
    const labels = [...menu.querySelectorAll('option')].map(
      (option) => option.textContent
    );
    expect(labels).toEqual(['P1', 'P2']);
  });

  it('names the dataset shown, with a ▾, over an invisible select', () => {
    const menu = make_dataset_dropdown(viz_state(), {}, {});
    const label = menu.querySelector('.dataset-label');
    const select = menu.querySelector('select.dataset-dropdown');
    expect(menu.style.display).toBe('flex');
    expect(menu.style.height).toBe('12px');
    expect(label.textContent).toBe('P1');
    expect(label.nextSibling.textContent).toBe('▾');
    expect(select.style.opacity).toBe('0');
    expect(select.title).toContain('Patient 1');
  });

  it('follows the dataset shown, however it was chosen', () => {
    const state = viz_state();
    const menu = make_dataset_dropdown(state, {}, {});
    state.obs_store.current_dataset_index.set(1);
    expect(menu.querySelector('.dataset-label').textContent).toBe('P2');
    expect(menu.querySelector('select').value).toBe('1');
  });

  it("switches a Landscape's dataset when one is picked", async () => {
    const calls = [];
    const state = viz_state();
    const menu = load(async (index, given) => {
      calls.push([index, given === state]);
      state.obs_store.current_dataset_index.set(index);
    }).make_dataset_dropdown(state, {}, {});
    await pick(menu, 1);
    expect(calls).toEqual([[1, true]]);
    expect(menu.querySelector('.dataset-label').textContent).toBe('P2');
  });

  it('calls back instead when given how to show a dataset', async () => {
    const picked = [];
    const menu = make_dataset_dropdown(
      viz_state(),
      {},
      {},
      {
        on_pick: async (index) => picked.push(index),
      }
    );
    await pick(menu, 1);
    expect(picked).toEqual([1]);
    // Not shown (the callback did not switch): the name stays the dataset's.
    expect(menu.querySelector('.dataset-label').textContent).toBe('P1');
    expect(menu.querySelector('select').value).toBe('0');
  });

  it('keeps the dataset shown when the switch fails', async () => {
    const menu = make_dataset_dropdown(
      viz_state(),
      {},
      {},
      {
        on_pick: async () => {
          throw new Error('no such dataset');
        },
      }
    );
    await pick(menu, 1);
    const select = menu.querySelector('select');
    expect(select.value).toBe('0');
    expect(select.disabled).toBe(false);
    expect(menu.style.opacity).toBe('1');
  });

  it('is left out when every dataset is drawn at once', () => {
    const menu = make_dataset_dropdown(
      viz_state({ dataset_grid: { grid: { rows: 1, cols: 2 } } }),
      {},
      {}
    );
    expect(menu).toBeNull();
  });

  it('is left out with one dataset', () => {
    const menu = make_dataset_dropdown(
      viz_state({ base_urls: [{ url: 'https://host/P1', label: 'P1' }] }),
      {},
      {}
    );
    expect(menu).toBeNull();
  });
});

describe('add_dataset_menu', () => {
  // An image column: the IMG row, then the image channels' box.
  const make_column = () => {
    const column = document.createElement('div');
    const row = document.createElement('div');
    const channels = document.createElement('div');
    channels.style.height = '72px';
    column.appendChild(row);
    return { column, row, channels };
  };

  it('goes under the IMG row, and the channels give up its height', () => {
    const { column, row, channels } = make_column();
    const menu = add_dataset_menu(column, channels, viz_state(), {}, {});
    column.appendChild(channels);
    expect(row.nextSibling).toBe(menu);
    expect(menu.nextSibling).toBe(channels);
    expect(channels.style.height).toBe('60px');
  });

  it('leaves the channels alone with nothing to choose', () => {
    const { column, channels } = make_column();
    const menu = add_dataset_menu(
      column,
      channels,
      viz_state({ base_urls: [{ url: 'https://host/P1' }] }),
      {},
      {}
    );
    expect(menu).toBeNull();
    expect(channels.style.height).toBe('72px');
  });
});
