/* global require */

// PINS: Snapshots pinned on the Landscape; a pin opens its Snapshot's view.
const fs = require('fs');
const path = require('path');

const strip = (file) =>
  fs
    .readFileSync(path.join(__dirname, file), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');

class IconLayer {
  constructor(props) {
    this.props = props;
    this.id = props.id;
  }
}

const load = () =>
  new Function(
    'IconLayer',
    'refresh_layer',
    'dataset_shift',
    `${strip('../ui/control_style.js')}
     ${strip('../deck-gl/layers/pin_layer.js')}
     ${strip('../ui/pins.js')}
     return { add_pins_control, valid_pins, pin_card_html, pin_dataset, PIN_ICON };`
  );

const observable = (value) => {
  const subscribers = new Set();
  return {
    get: () => value,
    set: (next) => {
      value = next;
      subscribers.forEach((fn) => fn(value));
    },
    subscribe: (fn) => {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
  };
};

const PIN = {
  name: 'Glomerulus',
  description: 'Podocytes around the tuft.',
  target: [10, 20],
  snapshot: { schema: 'celldega.view', kind: 'landscape', state: {} },
};

// Three datasets side by side, 1000 apart: how far each is drawn from where
// it is while in focus.
const shift_from = (viz_state, index) => [
  (index - viz_state.obs_store.current_dataset_index.get()) * 1000,
  0,
];

const setup = (pins = [PIN], show = false, more = {}) => {
  const refresh_layer = jest.fn();
  const api = load()(IconLayer, refresh_layer, shift_from);
  const state = { pin_data: pins, show_pins: show };
  const listeners = {};
  const model = {
    get: (key) => state[key],
    set: (key, value) => {
      state[key] = value;
      (listeners[`change:${key}`] || []).forEach((fn) => fn());
    },
    save_changes: jest.fn(),
    on: (event, fn) => {
      (listeners[event] ||= []).push(fn);
    },
    off: jest.fn(),
  };
  const viz_state = {
    model,
    obs_store: { landscape_view: observable('spatial') },
    ...more,
  };
  if (more.base_urls) {
    viz_state.obs_store.current_dataset_index = observable(0);
    viz_state.obs_store.dataset_switching = observable(false);
  }
  const layers_obj = {};
  const container = document.createElement('div');
  const restore = jest.fn(async () => ['restored']);
  const control = api.add_pins_control({
    viz_state,
    layers_obj,
    container,
    restore,
  });
  return { api, model, viz_state, layers_obj, control, restore, refresh_layer };
};

describe('PINS', () => {
  test('the button appears only with pins and toggles them', () => {
    const empty = setup([]);
    expect(empty.control.button.style.display).toBe('none');

    const { control, model, layers_obj, refresh_layer } = setup();
    expect(control.button.style.display).toBe('');
    expect(control.button.textContent).toBe('PINS');
    expect(layers_obj.pin_layer.props.visible).toBe(false);
    control.button.click();
    expect(model.get('show_pins')).toBe(true);
    expect(control.button.style.color).toBe('blue');
    expect(layers_obj.pin_layer.props.visible).toBe(true);
    expect(refresh_layer).toHaveBeenLastCalledWith(
      expect.anything(),
      layers_obj,
      'pin_layer'
    );
  });

  test('pins sit at their view center and open their view on click', async () => {
    const { layers_obj, restore } = setup([PIN], true);
    const layer = layers_obj.pin_layer;
    expect(layer.id).toBe('pin-layer');
    expect(layer.props.getPosition(PIN)).toEqual([10, 20]);
    expect(layer.props.pickable).toBe(true);
    layer.props.onClick({ object: PIN });
    await Promise.resolve();
    expect(restore).toHaveBeenCalledWith(PIN.snapshot);
  });

  test('each pin shows in its own space: the tissue or the UMAP, not XY', async () => {
    const umap_pin = { ...PIN, name: 'Island', space: 'umap', target: [5, 6] };
    const { viz_state, layers_obj, control } = setup([PIN, umap_pin], true);
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const drawn = () =>
      layers_obj.pin_layer.props.visible
        ? layers_obj.pin_layer.props.data.map((pin) => pin.name)
        : [];
    expect(drawn()).toEqual(['Glomerulus']);
    viz_state.obs_store.landscape_view.set('umap');
    await tick();
    expect(drawn()).toEqual(['Island']);
    // The list has them all; the one in the other space is marked.
    expect(
      [...control.list.querySelectorAll('.pins_list_item')].map(
        (row) => row.textContent
      )
    ).toEqual(['Glomerulus (tissue)', 'Island']);
    viz_state.obs_store.landscape_view.set('xy');
    await tick();
    expect(drawn()).toEqual([]);
  });

  test('while shown, a list of the pins replaces the image controls', async () => {
    const image = document.createElement('div');
    const image_controls = document.createElement('div');
    image.appendChild(image_controls);
    const refresh_layer = jest.fn();
    const api = load()(IconLayer, refresh_layer);
    const state = {
      pin_data: [PIN, { ...PIN, name: 'Medulla', target: [3, 4] }],
      show_pins: false,
    };
    const model = {
      get: (key) => state[key],
      set: (key, value) => {
        state[key] = value;
      },
      save_changes: jest.fn(),
      on: jest.fn(),
      off: jest.fn(),
    };
    const restore = jest.fn(async () => []);
    const control = api.add_pins_control({
      viz_state: {
        model,
        obs_store: { landscape_view: observable('spatial') },
        containers: { image, image_controls },
      },
      layers_obj: {},
      container: document.createElement('div'),
      restore,
    });
    expect(control.list.parentNode).toBe(image);
    expect(control.list.style.display).toBe('none');
    control.button.click();
    expect(control.list.style.display).toBe('');
    expect(image_controls.style.display).toBe('none');
    const rows = [...control.list.querySelectorAll('.pins_list_item')];
    expect(rows.map((row) => row.textContent)).toEqual([
      'Glomerulus',
      'Medulla',
    ]);
    expect(rows[0].getAttribute('aria-label')).toBe(
      'Glomerulus: Podocytes around the tuft.'
    );
    // Hovering a row shows the pin's card beside it, as its tooltip on the tissue.
    const { card } = control;
    expect(card.parentNode).toBe(document.body);
    expect(card.style.display).toBe('none');
    rows[0].dispatchEvent(new Event('mouseenter'));
    expect(card.style.display).toBe('block');
    expect(card.textContent).toBe('GlomerulusPodocytes around the tuft.');
    rows[0].dispatchEvent(new Event('mouseleave'));
    expect(card.style.display).toBe('none');
    rows[1].click();
    await Promise.resolve();
    expect(restore).toHaveBeenCalledWith(PIN.snapshot);
    // The opened pin is marked; hiding the pins gives the image controls back.
    expect(
      control.list.querySelectorAll('.pins_list_item')[1].style.color
    ).toBe('blue');
    control.button.click();
    expect(control.list.style.display).toBe('none');
    expect(image_controls.style.display).toBe('');
  });

  describe('of several datasets', () => {
    const DATASETS = ['P1', 'P2', 'P5'].map((name) => ({
      url: `https://data.example/${name}`,
      short_label: name,
    }));
    // A Snapshot taken in the third dataset (P5): its place is in P5's
    // coordinates.
    const P5_PIN = {
      ...PIN,
      name: 'Crypts',
      target: [10, 20],
      snapshot: {
        ...PIN.snapshot,
        state: { dataset: 2 },
        source: { base_url: 'https://data.example/P5/' },
      },
    };
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const places = (layers_obj) =>
      layers_obj.pin_layer.props.data.map((pin) =>
        layers_obj.pin_layer.props.getPosition(pin)
      );
    const rows = (control) =>
      [...control.list.querySelectorAll('.pins_list_item')].map(
        (row) => row.textContent
      );

    test('a pin is of the dataset its Snapshot was taken in', () => {
      const { api } = setup();
      // By the Snapshot's URL (whatever the order of the datasets), else by
      // the position it saved, or the one the pin names.
      expect(api.pin_dataset(P5_PIN, DATASETS)).toBe(2);
      expect(api.pin_dataset(P5_PIN, [...DATASETS].reverse())).toBe(0);
      const by_position = { ...PIN, snapshot: { state: { dataset: 1 } } };
      expect(api.pin_dataset(by_position, DATASETS)).toBe(1);
      expect(api.pin_dataset({ ...PIN, dataset: 2 }, DATASETS)).toBe(2);
      // A Snapshot from before the dataset was a setting names it in what
      // it observed.
      const old = {
        ...PIN,
        snapshot: { state: {}, observed_state: { dataset: { index: 1 } } },
      };
      expect(api.pin_dataset(old, DATASETS)).toBe(1);
      // One dataset, or a pin that says nothing of its dataset.
      expect(api.pin_dataset(P5_PIN, DATASETS.slice(0, 1))).toBeNull();
      expect(api.pin_dataset(PIN, DATASETS)).toBeNull();
      // A local server's port is new each session.
      const local = {
        ...PIN,
        snapshot: { source: { base_url: 'http://localhost:5001/P2' } },
      };
      expect(
        api.pin_dataset(local, [
          { url: 'http://localhost:6002/P1' },
          { url: 'http://localhost:6002/P2' },
        ])
      ).toBe(1);
    });

    test('side by side, a pin stays on its dataset whichever is in focus', async () => {
      const { viz_state, layers_obj, restore } = setup([P5_PIN], true, {
        base_urls: DATASETS,
        dataset_grid: { entries: [] },
      });
      // P1 in focus: P5 is drawn two datasets to the right.
      expect(places(layers_obj)).toEqual([[2010, 20]]);
      viz_state.obs_store.current_dataset_index.set(2);
      await tick();
      expect(places(layers_obj)).toEqual([[10, 20]]);
      viz_state.obs_store.current_dataset_index.set(1);
      await tick();
      expect(places(layers_obj)).toEqual([[1010, 20]]);
      // Clicked where it is drawn, it opens its Snapshot.
      layers_obj.pin_layer.props.onClick({
        object: layers_obj.pin_layer.props.data[0],
      });
      await Promise.resolve();
      expect(restore).toHaveBeenCalledWith(P5_PIN.snapshot);
    });

    test('one at a time, a pin is drawn while its dataset is shown', async () => {
      const { viz_state, layers_obj, control } = setup([PIN, P5_PIN], true, {
        base_urls: DATASETS,
      });
      // P1 shown: the pin of P5 is not on this tissue; the list marks it.
      expect(places(layers_obj)).toEqual([[10, 20]]);
      expect(layers_obj.pin_layer.props.data[0].name).toBe('Glomerulus');
      expect(rows(control)).toEqual(['Glomerulus', 'Crypts (P5)']);
      viz_state.obs_store.current_dataset_index.set(2);
      await tick();
      expect(layers_obj.pin_layer.props.data.map((pin) => pin.name)).toEqual([
        'Glomerulus',
        'Crypts',
      ]);
      expect(rows(control)).toEqual(['Glomerulus', 'Crypts']);
    });
  });

  test("a pin's card shows its name, memo and preview, safely", () => {
    const { api, control } = setup();
    const html = api.pin_card_html({
      name: '<b>Tuft</b>',
      description: 'Podocytes & "capillaries"',
      thumb: 'QUJD',
    });
    const box = document.createElement('div');
    box.innerHTML = html;
    expect(box.querySelector('b').textContent).toBe('<b>Tuft</b>');
    expect(box.textContent).toContain('Podocytes & "capillaries"');
    expect(box.querySelector('img').getAttribute('src')).toBe(
      'data:image/jpeg;base64,QUJD'
    );
    // Only plain base64 becomes an image.
    expect(
      api.pin_card_html({ name: 'x', thumb: '" onerror="x' })
    ).not.toContain('<img');
    // The card leaves with the control.
    const cards = () => document.body.querySelectorAll('.pins_card').length;
    const before = cards();
    control.dispose();
    expect(cards()).toBe(before - 1);
  });

  test('pins without a position are left out', () => {
    const { api } = setup();
    expect(
      api.valid_pins([PIN, { name: 'x' }, { target: ['a', 1] }, null])
    ).toEqual([PIN]);
  });
});

describe('view-mode menu', () => {
  const { collapse_view_modes } = new Function(
    `${strip('../ui/control_style.js')}
     ${strip('../ui/view_mode_menu.js')}
     return { collapse_view_modes };`
  )();

  const make = () => {
    const row = document.createElement('div');
    const clicks = [];
    const button = (text) => {
      const el = document.createElement('div');
      el.textContent = text;
      el.addEventListener('click', () => clicks.push(text));
      row.appendChild(el);
      return el;
    };
    const umap = button('UMAP');
    const spatial = button('SPATIAL');
    const img = button('IMG');
    const xy = button('XY');
    xy.title = 'Plot expression of two genes';
    const view = observable('spatial');
    const viz_state = {
      buttons: { buttons: { spatial: { node: () => spatial }, umap, xy } },
      obs_store: { landscape_view: view },
    };
    collapse_view_modes(viz_state, row);
    const select = row.querySelector('select');
    return { row, select, spatial, umap, xy, img, view, clicks };
  };

  const pick = (select, mode) => {
    select.value = mode;
    select.dispatchEvent(new Event('change'));
  };

  test('one dropdown shows the current mode, like the Clustergram order', () => {
    const { row, select, spatial, umap, xy, img } = make();
    expect(row.firstChild.className).toBe('view_mode_menu');
    expect(row.children[1]).toBe(img); // IMG and the rest stay after the menu
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'SPATIAL',
      'UMAP',
      'XY',
    ]);
    expect(select.options[2].title).toBe('Plot expression of two genes');
    expect(select.value).toBe('spatial');
    expect(select.style.appearance).toBe('none'); // no arrow
    // The mode buttons are kept (their handlers), out of sight.
    [spatial, umap, xy].forEach((b) =>
      expect(b.parentNode.style.display).toBe('none')
    );
  });

  test('picking a mode runs its button; the dropdown follows the view', () => {
    const { select, view, clicks } = make();
    pick(select, 'xy');
    expect(clicks).toEqual(['XY']);
    expect(select.value).toBe('spatial'); // until the switch lands
    view.set('xy');
    expect(select.value).toBe('xy');
    view.set('umap'); // e.g. from Python or a restored view
    expect(select.value).toBe('umap');
  });
});
