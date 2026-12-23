/* global require */

// A Landscape's tour (js/ui/tour_control.js), given and made, over a stand-in
// for a visualization and on fake timers. Given: a play button named after
// the tour plays its stops, each caption held for its segment; the caption can
// be slid out of the way for the rest of the tour, and opening a stop's
// details pauses the tour. Made: a bar along the view adds, selects, captions,
// deletes (with Undo), moves and saves stops, and previews the tour.

const fs = require('fs');
const path = require('path');

// A module of js/ui, without its imports (given here) and exports.
const load = (file, given, names) =>
  new Function(
    ...Object.keys(given),
    `${fs
      .readFileSync(path.join(__dirname, '..', 'ui', file), 'utf8')
      .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
      .replace(/^export (const|function) /gm, '$1 ')}
    return { ${names.join(', ')} };`
  )(...Object.values(given));
const { render_markdown } = load('markdown.js', {}, ['render_markdown']);
const { make_note } = load('demo_note.js', { render_markdown }, ['make_note']);
const demo_module = load('viz_demo.js', { make_note }, [
  'add_demo',
  'bar_button',
]);
const tour_module = load('tour.js', {}, [
  'SELECT_GLIDE_MS',
  'THUMBNAIL_SIZE',
  'add_stop',
  'delete_stop',
  'empty_tour',
  'local_time',
  'move_stop',
  'same_state',
  'stop_changes',
  'tour_file_name',
  'tour_json',
  'tour_label',
  'tour_steps',
  'tour_title',
  'update_stop',
  'valid_tour',
  'view_between',
]);
const { add_tour_control } = load(
  'tour_control.js',
  { ...tour_module, ...demo_module },
  ['add_tour_control']
);

// jsdom draws nothing: what the demo measures has a size here.
window.SVGElement.prototype.getBBox = () => ({
  x: 0,
  y: -20,
  width: 120,
  height: 24,
});
global.ResizeObserver = class {
  observe() {}
  disconnect() {}
};

// Promises settle between timers.
const settle = async () => {
  // eslint-disable-next-line no-await-in-loop -- one microtask turn after another
  for (let i = 0; i < 40; i += 1) await Promise.resolve();
};
// The clock, a frame at a time, as a browser's runs.
const advance = async (ms) => {
  for (let passed = 0; passed < ms; passed += 10) {
    jest.advanceTimersByTime(10);
    // eslint-disable-next-line no-await-in-loop -- time passes frame by frame
    await settle();
  }
};

const copy = (value) => JSON.parse(JSON.stringify(value));

// A visualization: settings that `apply_state` and `set_view` change.
const make_viz = () => {
  const viz = {
    settings: {
      space: 'spatial',
      view: { target: [0, 0, 0], zoom: 0 },
      clusters: [],
      selected_cells: [],
    },
    applied: [],
    get_replay_state: () => copy(viz.settings),
    get_state: () => ({}),
    apply_state: async (changes) => {
      viz.applied.push(copy(changes));
      const { view, ...rest } = copy(changes);
      Object.assign(viz.settings, rest);
      if (view) viz.settings.view = { ...viz.settings.view, ...view };
      return [];
    },
    set_view: (view) => {
      viz.settings.view = { ...viz.settings.view, ...copy(view) };
    },
    capture_raster: () => ({ png: 'PNG', thumb: 'THUMB' }),
  };
  return viz;
};

// A widget model: values, change events and (with a kernel) messages.
const make_model = (values = {}, { kernel = false } = {}) => {
  const state = { ...values };
  const listeners = new Map();
  const emit = (event, ...args) =>
    [...(listeners.get(event) || [])].forEach((listener) => listener(...args));
  const model = {
    sent: [],
    get: (key) => state[key] ?? null,
    set: (key, value) => {
      if (Object.is(state[key], value)) return;
      state[key] = value;
      emit(`change:${key}`);
    },
    on: (event, listener) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(listener);
    },
    off: (event, listener) => listeners.get(event)?.delete(listener),
    save_changes: () => {},
    emit,
  };
  if (kernel) model.send = (msg) => model.sent.push(copy(msg));
  return model;
};

const at = (x, zoom = 0) => ({
  space: 'spatial',
  view: { target: [x, 0, 0], zoom },
  clusters: [],
  selected_cells: [],
});
const TOUR = {
  celldega_tour: 1,
  name: 'glomeruli',
  stops: [
    { caption: 'Podocytes ring\neach glomerulus', details: '', state: at(100) },
    {
      caption: 'The ring breaks here',
      details: 'Longer **details** about the break.',
      state: at(200),
    },
    { caption: '', details: '', state: at(300) },
  ],
};

let mounted = [];
const mount = (values = {}, { kernel = false, ...options } = {}) => {
  const el = document.createElement('div');
  el.append(document.createElement('canvas'));
  document.body.append(el);
  const viz = make_viz();
  const model = make_model(values, { kernel });
  const control = add_tour_control({ el, viz, model, ...options });
  mounted.push({ el, control });
  const find = (selector) => el.querySelector(selector);
  return {
    el,
    viz,
    model,
    control,
    find,
    segments: () => [...el.querySelectorAll('.viz-demo-progress button')],
    stops: () => model.get('tour_data')?.stops || [],
    caption: () => find('.viz-demo-note-text')?.textContent,
    shown: (selector) => {
      const part = find(selector);
      return Boolean(part) && part.style.display !== 'none';
    },
    play: () =>
      find('.viz-demo-play').dispatchEvent(
        new MouseEvent('click', { bubbles: true })
      ),
  };
};
const key = (target, name, more = {}) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: name,
      bubbles: true,
      cancelable: true,
      ...more,
    })
  );

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(async () => {
  mounted.forEach(({ el, control }) => {
    control.dispose();
    el.remove();
  });
  mounted = [];
  await advance(1500);
  jest.useRealTimers();
});

describe('giving a tour', () => {
  test('the play button is named after the tour', () => {
    const page = mount({ tour_data: copy(TOUR) });
    const button = page.find('.viz-demo-play');
    expect(button.querySelector('title').textContent).toBe('glomeruli tour');
    expect(button.getAttribute('aria-label')).toBe('Play the glomeruli tour');
    // One stop is one segment of the bar.
    expect(page.segments()).toHaveLength(3);
    expect(page.find('.viz-tour-add')).toBeNull();
  });

  test('stops play in order, each caption held for its segment', async () => {
    const page = mount({ tour_data: copy(TOUR) });
    page.play();
    await advance(700);
    expect(page.caption()).toBe('Podocytes ring\neach glomerulus');
    expect(page.find('.viz-demo-note').style.opacity).toBe('1');
    // Through the glide and nearly all of its reading time: still up.
    await advance(3600);
    expect(page.caption()).toBe('Podocytes ring\neach glomerulus');
    expect(page.find('.viz-demo-note').style.opacity).toBe('1');
    expect(page.viz.settings.view.target[0]).toBeCloseTo(100);
    await advance(1000);
    expect(page.caption()).toBe('The ring breaks here');
    expect(page.find('.viz-demo-counter').textContent).toBe('2 / 3');
    await advance(4600);
    // A stop without a caption shows nothing.
    expect(page.find('.viz-demo-counter').textContent).toBe('3 / 3');
    expect(page.caption()).toBe('');
    await advance(2200);
    expect(page.viz.settings.view.target[0]).toBeCloseTo(300);
    await advance(3000);
    // Over: the view is back where it was when play was pressed.
    expect(page.control.demo().state()).toBe('idle');
    expect(page.viz.settings.view.target[0]).toBeCloseTo(0);
    expect(page.find('.viz-demo-replay').title).toBe('Play the tour again');
  });

  test('a tour has no cursor', async () => {
    const page = mount({ tour_data: copy(TOUR) });
    page.play();
    await advance(1500);
    expect(page.find('.viz-demo-cursor').style.opacity).toBe('0');
  });

  test('a caption slid away stays away for the rest of the tour', async () => {
    const page = mount({ tour_data: copy(TOUR) });
    page.play();
    await advance(700);
    const body = page.find('.viz-demo-note-body');
    expect(body.style.transform).toBe('none');
    expect(page.shown('.viz-demo-note-show')).toBe(false);
    page.find('.viz-demo-note-hide').click();
    expect(body.style.transform).toBe('translateX(-110%)');
    expect(page.shown('.viz-demo-note-show')).toBe(true);
    // The next stop's caption is written, and out of the way too.
    await advance(4600);
    expect(page.caption()).toBe('The ring breaks here');
    expect(body.style.transform).toBe('translateX(-110%)');
    // The tab at the view's edge brings it back.
    page.find('.viz-demo-note-show').click();
    expect(body.style.transform).toBe('none');
    expect(page.shown('.viz-demo-note-show')).toBe(false);
  });

  test('a caption slid away is back when the tour is played again', async () => {
    const page = mount({ tour_data: copy(TOUR) });
    page.play();
    await advance(700);
    page.find('.viz-demo-note-hide').click();
    page.find('.viz-demo-stop').click();
    await advance(1500);
    expect(page.control.demo().state()).toBe('idle');
    page.find('.viz-demo-replay').click();
    await advance(700);
    expect(page.find('.viz-demo-note-body').style.transform).toBe('none');
  });

  test('opening a stop’s details pauses the tour; closing them resumes it', async () => {
    const page = mount({ tour_data: copy(TOUR) });
    page.play();
    await advance(700);
    // (The first stop has no details: no control for them.)
    expect(page.shown('.viz-demo-note-expand')).toBe(false);
    await advance(4600);
    expect(page.caption()).toBe('The ring breaks here');
    const expand = page.find('.viz-demo-note-expand');
    expect(page.shown('.viz-demo-note-expand')).toBe(true);
    expand.click();
    expect(page.control.demo().state()).toBe('paused');
    const panel = page.find('.viz-demo-note-details');
    expect(panel.style.display).toBe('block');
    expect(panel.innerHTML).toContain('<strong>details</strong>');
    expect(expand.getAttribute('aria-expanded')).toBe('true');
    // However long they are read for, the tour waits at this stop.
    await advance(8000);
    expect(page.caption()).toBe('The ring breaks here');
    expect(page.find('.viz-demo-counter').textContent).toBe('2 / 3');
    expand.click();
    expect(panel.style.display).toBe('none');
    await advance(100);
    expect(page.control.demo().state()).toBe('playing');
    await advance(4600);
    expect(page.find('.viz-demo-counter').textContent).toBe('3 / 3');
  });

  test('Escape closes the details', async () => {
    const page = mount({ tour_data: copy(TOUR) });
    page.play();
    await advance(5300);
    page.find('.viz-demo-note-expand').click();
    expect(page.control.demo().state()).toBe('paused');
    key(window, 'Escape');
    expect(page.find('.viz-demo-note-details').style.display).toBe('none');
    await advance(100);
    expect(page.control.demo().state()).toBe('playing');
  });

  test('a tour paused by the viewer stays paused when details close', async () => {
    const page = mount({ tour_data: copy(TOUR) });
    page.play();
    await advance(5300);
    page.find('.viz-demo-pause').click();
    page.find('.viz-demo-note-expand').click();
    page.find('.viz-demo-note-expand').click();
    await advance(1000);
    expect(page.control.demo().state()).toBe('paused');
    // Resume closes details left open.
    page.find('.viz-demo-note-expand').click();
    page.find('.viz-demo-pause').click();
    await advance(100);
    expect(page.find('.viz-demo-note-details').style.display).toBe('none');
    expect(page.control.demo().state()).toBe('playing');
  });

  test('a tour of other data is refused, with a message', () => {
    const page = mount(
      { tour_data: copy(TOUR) },
      { differences: () => ['cells', 'genes'] }
    );
    expect(page.find('.viz-demo-play')).toBeNull();
    expect(page.find('.viz-tour-refused').textContent).toMatch(
      /other data \(its cells and genes differ/
    );
  });

  test('nothing is drawn without a tour, or for a tour without stops', () => {
    expect(mount({}).find('.viz-demo-play')).toBeNull();
    expect(
      mount({ tour_data: { ...copy(TOUR), stops: [] } }).find('.viz-demo-play')
    ).toBeNull();
  });
});

describe('making a tour', () => {
  const editing = (values = {}, options = {}) =>
    mount(
      {
        tour_edit: true,
        tour_data: { celldega_tour: 1, name: 'glomeruli', stops: [] },
        ...values,
      },
      options
    );
  const add = async (page, x) => {
    page.viz.settings.view.target = [x, 0, 0];
    page.find('.viz-tour-add').click();
    await settle();
  };
  const status = (page) => page.find('.viz-tour-status').textContent;

  test('an empty tour is a full-width bar with a +', () => {
    const page = editing();
    expect(page.find('.viz-demo-bar').style.display).toBe('flex');
    expect(page.find('.viz-demo-play').style.display).toBe('none');
    expect(page.shown('.viz-tour-add')).toBe(true);
    expect(page.shown('.viz-tour-preview')).toBe(true);
    expect(page.shown('.viz-tour-save')).toBe(true);
    expect(page.shown('.viz-demo-replay')).toBe(false);
    expect(page.segments()).toHaveLength(0);
    expect(status(page)).toBe('No stops yet');
    // No input blocker: the view stays the maker's to move in.
    expect(page.find('.viz-demo-blocker').style.display).toBe('none');
  });

  test('+ adds a stop of the view as it is, and selects it', async () => {
    const page = editing(
      {},
      { record: () => ({ source: { base_url: 'u' }, identity: { cells: 1 } }) }
    );
    await add(page, 100);
    expect(page.stops()).toHaveLength(1);
    expect(page.stops()[0]).toEqual({
      caption: '',
      details: '',
      state: at(100),
      thumbnail: 'data:image/png;base64,THUMB',
    });
    expect(page.segments()).toHaveLength(1);
    expect(status(page)).toBe('1 / 1');
    // What the tour records of the data, and that it is not saved yet.
    expect(page.model.get('tour_data')).toMatchObject({
      name: 'glomeruli',
      source: { base_url: 'u' },
      identity: { cells: 1 },
    });
    expect(page.model.get('tour_unsaved')).toBe(true);
    // Its caption is where it plays, to be written.
    expect(page.caption()).toBe('[add text]');
    expect(page.shown('.viz-demo-note-add')).toBe(true);
    // A stop is added after the selected one.
    await add(page, 200);
    await add(page, 300);
    page.segments()[0].click();
    await advance(800);
    await add(page, 150);
    expect(page.stops().map((each) => each.state.view.target[0])).toEqual([
      100, 150, 200, 300,
    ]);
    expect(status(page)).toBe('2 / 4');
  });

  test('a caption is written where it shows', async () => {
    const page = editing();
    await add(page, 100);
    page.find('.viz-demo-note-caption').click();
    const box = page.find('.viz-demo-note-input');
    expect(box.tagName).toBe('TEXTAREA');
    box.value = 'Podocytes ring';
    // Shift+Enter breaks the line; Enter keeps the caption.
    key(box, 'Enter', { shiftKey: true });
    expect(page.find('.viz-demo-note-input')).toBe(box);
    box.value = 'Podocytes ring\neach glomerulus';
    key(box, 'Enter');
    expect(page.find('.viz-demo-note-input')).toBeNull();
    expect(page.stops()[0].caption).toBe('Podocytes ring\neach glomerulus');
    expect(page.caption()).toBe('Podocytes ring\neach glomerulus');
    // Escape leaves the caption as it was.
    page.find('.viz-demo-note-caption').click();
    page.find('.viz-demo-note-input').value = 'Something else';
    key(page.find('.viz-demo-note-input'), 'Escape');
    expect(page.stops()[0].caption).toBe('Podocytes ring\neach glomerulus');
  });

  test('details are added under the caption, in Markdown', async () => {
    const page = editing();
    await add(page, 100);
    page.find('.viz-demo-note-add').click();
    const box = page.find('.viz-demo-note-details textarea');
    box.value = 'The ring **breaks** here.';
    box.dispatchEvent(new FocusEvent('blur'));
    expect(page.stops()[0].details).toBe('The ring **breaks** here.');
    // With details, the line is the control that opens them.
    expect(page.shown('.viz-demo-note-add')).toBe(false);
    expect(page.shown('.viz-demo-note-expand')).toBe(true);
    page.find('.viz-demo-note-expand').click();
    expect(page.find('.viz-demo-note-details').innerHTML).toContain(
      '<strong>breaks</strong>'
    );
  });

  test('moving in the view never changes a stop: "use this view" does', async () => {
    const page = editing();
    await add(page, 100);
    await advance(500);
    expect(page.shown('.viz-tour-use-view')).toBe(false);
    page.viz.settings.view.target = [640, 0, 0];
    await advance(500);
    expect(page.shown('.viz-tour-use-view')).toBe(true);
    expect(page.stops()[0].state.view.target[0]).toBe(100);
    page.find('.viz-tour-use-view').click();
    await settle();
    expect(page.stops()[0].state.view.target[0]).toBe(640);
    expect(page.shown('.viz-tour-use-view')).toBe(false);
  });

  test('a click on a segment selects its stop and shows its view', async () => {
    const page = editing();
    await add(page, 100);
    await add(page, 200);
    page.segments()[0].click();
    await settle();
    // Selected at once; the camera glides to the stop's view.
    expect(status(page)).toBe('1 / 2');
    expect(page.segments()[0].firstChild.style.background).toBe('black');
    expect(page.segments()[1].firstChild.style.background).not.toBe('black');
    await advance(350);
    expect(page.viz.settings.view.target[0]).toBeGreaterThan(100);
    expect(page.viz.settings.view.target[0]).toBeLessThan(200);
    // On its way, the view is not offered to re-take the stop from.
    expect(page.shown('.viz-tour-use-view')).toBe(false);
    await advance(500);
    expect(page.viz.settings.view.target[0]).toBe(100);
    expect(page.viz.applied.at(-1)).toEqual({
      view: { target: [100, 0, 0], zoom: 0 },
    });
    await advance(500);
    expect(page.shown('.viz-tour-use-view')).toBe(false);
  });

  test('a stop selected on the way to another is the one shown', async () => {
    const page = editing();
    await add(page, 100);
    await add(page, 200);
    await add(page, 300);
    page.segments()[0].click();
    await advance(200);
    page.segments()[1].click();
    await advance(900);
    expect(status(page)).toBe('2 / 3');
    expect(page.viz.settings.view.target[0]).toBe(200);
  });

  test('a stop added while the camera is on its way waits for it', async () => {
    const page = editing();
    await add(page, 100);
    await add(page, 200);
    page.segments()[0].click();
    await settle();
    page.find('.viz-tour-add').click();
    await advance(900);
    expect(page.stops().map((each) => each.state.view.target[0])).toEqual([
      100, 100, 200,
    ]);
  });

  test('the × deletes the selected stop at once, and Undo brings it back', async () => {
    const page = editing();
    await add(page, 100);
    await add(page, 200);
    await add(page, 300);
    page.segments()[1].click();
    await advance(800);
    page.find('.viz-tour-delete').click();
    await settle();
    expect(page.stops().map((each) => each.state.view.target[0])).toEqual([
      100, 300,
    ]);
    expect(status(page)).toBe('Stop deleted · Undo');
    // The stop now selected is the one shown.
    await advance(800);
    expect(page.viz.settings.view.target[0]).toBe(300);
    page.find('.viz-tour-undo').click();
    await settle();
    expect(page.stops().map((each) => each.state.view.target[0])).toEqual([
      100, 200, 300,
    ]);
    expect(status(page)).toBe('2 / 3');
    await advance(800);
    expect(page.viz.settings.view.target[0]).toBe(200);
  });

  test('Undo is offered for a few seconds', async () => {
    const page = editing();
    await add(page, 100);
    await add(page, 200);
    page.find('.viz-tour-delete').click();
    await settle();
    expect(status(page)).toBe('Stop deleted · Undo');
    await advance(5100);
    expect(status(page)).toBe('1 / 1');
    expect(page.find('.viz-tour-undo')).toBeNull();
  });

  test('Delete and Backspace on the selected segment delete its stop', async () => {
    const page = editing();
    await add(page, 100);
    await add(page, 200);
    await add(page, 300);
    // Not on a segment that is not the selected one.
    key(page.segments()[0], 'Delete');
    expect(page.stops()).toHaveLength(3);
    key(page.segments()[2], 'Delete');
    await settle();
    expect(page.stops()).toHaveLength(2);
    key(page.segments()[1], 'Backspace');
    await settle();
    expect(page.stops().map((each) => each.state.view.target[0])).toEqual([
      100,
    ]);
  });

  test('a key in a text box is the text’s, not the stop’s', async () => {
    const page = editing();
    await add(page, 100);
    page.find('.viz-demo-note-caption').click();
    key(page.find('.viz-demo-note-input'), 'Backspace');
    key(page.find('.viz-demo-note-input'), 'Delete');
    expect(page.stops()).toHaveLength(1);
  });

  test('Alt+arrows move the selected stop', async () => {
    const page = editing();
    await add(page, 100);
    await add(page, 200);
    await add(page, 300);
    key(page.segments()[2], 'ArrowLeft', { altKey: true });
    expect(page.stops().map((each) => each.state.view.target[0])).toEqual([
      100, 300, 200,
    ]);
    expect(status(page)).toBe('2 / 3');
    // The keyboard stays on the stop moved.
    expect(document.activeElement).toBe(page.segments()[1]);
    key(page.segments()[1], 'ArrowRight', { altKey: true });
    expect(page.stops().map((each) => each.state.view.target[0])).toEqual([
      100, 200, 300,
    ]);
    // An arrow alone moves nothing.
    key(page.segments()[2], 'ArrowLeft');
    expect(status(page)).toBe('3 / 3');
  });

  test('Preview plays from the selected stop, then returns to it', async () => {
    const page = editing();
    await add(page, 100);
    await add(page, 200);
    await add(page, 300);
    // Pressed while the camera is still on its way to the selected stop, the
    // preview starts from that stop's view (which it returns to).
    page.segments()[1].click();
    await settle();
    page.find('.viz-tour-preview').click();
    await advance(600);
    expect(page.control.demo().state()).toBe('idle');
    await advance(800);
    expect(page.control.demo().state()).toBe('playing');
    expect(page.find('.viz-demo-counter').textContent).toBe('2 / 3');
    // The stops' own × is not beside the bar's, which stops the preview.
    expect(page.shown('.viz-tour-marks')).toBe(false);
    expect(page.shown('.viz-tour-add')).toBe(false);
    expect(page.shown('.viz-demo-stop')).toBe(true);
    await advance(9000);
    expect(page.control.demo().state()).toBe('idle');
    expect(status(page)).toBe('2 / 3');
    expect(page.viz.settings.view.target[0]).toBeCloseTo(200);
    expect(page.shown('.viz-tour-marks')).toBe(true);
    expect(page.shown('.viz-tour-add')).toBe(true);
    expect(page.caption()).toBe('[add text]');
  });

  test('Save sends the tour to Python, which answers with its file', async () => {
    const page = editing({}, { kernel: true });
    await add(page, 100);
    expect(page.shown('.viz-tour-unsaved')).toBe(true);
    page.find('.viz-tour-save').click();
    expect(page.model.sent).toHaveLength(1);
    expect(page.model.sent[0]).toMatchObject({
      event: 'tour_save',
      id: 1,
      tour: { name: 'glomeruli', stops: [{ state: at(100) }] },
    });
    expect(status(page)).toBe('Saving…');
    page.model.emit('msg:custom', {
      event: 'tour_saved',
      id: 1,
      path: 'celldega_files/tours/glomeruli.json',
    });
    expect(status(page)).toBe('Saved celldega_files/tours/glomeruli.json');
    expect(page.model.get('tour_unsaved')).toBe(false);
    expect(page.shown('.viz-tour-unsaved')).toBe(false);
    // Saving does not leave the making of the tour.
    expect(page.shown('.viz-tour-add')).toBe(true);
  });

  test('an edit made while a save was on its way is still unsaved', async () => {
    const page = editing({}, { kernel: true });
    await add(page, 100);
    page.find('.viz-tour-save').click();
    await add(page, 200);
    page.model.emit('msg:custom', { event: 'tour_saved', id: 1, path: 'x' });
    expect(page.model.get('tour_unsaved')).toBe(true);
  });

  test('a tour that could not be saved says why', async () => {
    const page = editing({}, { kernel: true });
    await add(page, 100);
    page.find('.viz-tour-save').click();
    page.model.emit('msg:custom', {
      event: 'tour_error',
      id: 1,
      error: 'no room',
    });
    expect(status(page)).toBe('Not saved: no room');
    expect(page.model.get('tour_unsaved')).toBe(true);
  });

  test('without a kernel, Save downloads the tour', async () => {
    const click = jest
      .spyOn(window.HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function note_download() {
        click.downloaded = this.download;
      });
    const page = editing();
    await add(page, 100);
    page.find('.viz-tour-save').click();
    expect(click.downloaded).toBe('glomeruli.json');
    expect(page.model.get('tour_unsaved')).toBe(false);
    expect(status(page)).toBe('Downloaded glomeruli.json');
    click.mockRestore();
  });

  test('a kernel that does not answer: the tour is downloaded', async () => {
    const click = jest
      .spyOn(window.HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const page = editing({}, { kernel: true });
    await add(page, 100);
    page.find('.viz-tour-save').click();
    await advance(6100);
    expect(click).toHaveBeenCalledTimes(1);
    expect(status(page)).toMatch(/^No kernel answered: downloaded/);
    click.mockRestore();
  });

  test('turning tour_edit off gives the draft; on, goes back to making it', async () => {
    const page = editing();
    await add(page, 100);
    await add(page, 200);
    page.model.set('tour_edit', false);
    expect(page.find('.viz-tour-add')).toBeNull();
    expect(page.find('.viz-demo-play').style.display).not.toBe('none');
    expect(page.find('.viz-demo-play').querySelector('title').textContent).toBe(
      'glomeruli tour'
    );
    expect(page.segments()).toHaveLength(2);
    page.model.set('tour_edit', true);
    expect(page.shown('.viz-tour-add')).toBe(true);
    expect(page.stops()).toHaveLength(2);
    // The stop selected before is still the selected one.
    expect(status(page)).toBe('2 / 2');
  });
});
