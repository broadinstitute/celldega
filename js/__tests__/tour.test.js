/* global require */

// A tour (js/ui/tour.js): what it plays as (a step a stop: its caption, then
// the space and dataset its view is of, the camera, the rest of its settings),
// how long each stop lasts, the edits a maker makes, and the file it is kept in.

const fs = require('fs');
const path = require('path');

const source = fs
  .readFileSync(path.join(__dirname, '..', 'ui', 'tour.js'), 'utf8')
  .replace(/^export (const|function) /gm, '$1 ');
const tour_module = new Function(
  `${source}
  return {
    BLANK_MS, END_PAUSE_MS, GLIDE_MS, READ_MIN_MS, READ_MS_PER_CHARACTER,
    TOUR_VERSION,
    add_stop, changed_settings, delete_stop, empty_tour, first_line,
    local_time, move_stop, reading_ms, same_state, stop_changes, stop_ms,
    tour_file_name, tour_json, tour_label, tour_steps, tour_title,
    update_stop, valid_tour, view_between,
  };`
)();
const {
  BLANK_MS,
  END_PAUSE_MS,
  GLIDE_MS,
  READ_MIN_MS,
  READ_MS_PER_CHARACTER,
  add_stop,
  changed_settings,
  delete_stop,
  empty_tour,
  first_line,
  local_time,
  move_stop,
  reading_ms,
  same_state,
  stop_changes,
  stop_ms,
  tour_file_name,
  tour_json,
  tour_label,
  tour_steps,
  tour_title,
  update_stop,
  valid_tour,
  view_between,
} = tour_module;

const copy = (value) => JSON.parse(JSON.stringify(value));

const STATE = {
  space: 'spatial',
  view: { target: [100, 200, 0], zoom: -2 },
  clusters: ['Podocyte'],
  layers: { cells: true },
  selected_cells: [],
};
const stop = (caption, state = STATE, more = {}) => ({
  caption,
  details: '',
  state: copy(state),
  ...more,
});

// A demo that records what a step asks of it, over settings that change as
// they are applied.
const make_demo = (settings) => {
  const calls = [];
  const now = copy(settings);
  return {
    calls,
    caption: (text, options) => calls.push(['caption', text, options]),
    settings: () => copy(now),
    apply: async (changes) => {
      calls.push(['apply', copy(changes)]);
      Object.assign(now, copy(changes));
    },
    view: async (view, ms) => {
      calls.push(['view', copy(view), ms]);
      now.view = { ...now.view, ...copy(view) };
    },
    arrived: () => calls.push(['arrived']),
    wait: async (ms) => calls.push(['wait', ms]),
  };
};

describe('how long a stop lasts', () => {
  test('a caption is read at a pace, and never in less than the shortest', () => {
    expect(reading_ms('Short')).toBe(READ_MIN_MS);
    const long = 'x'.repeat(100);
    expect(reading_ms(long)).toBe(100 * READ_MS_PER_CHARACTER);
    expect(stop_ms({ caption: long })).toBe(
      GLIDE_MS + 100 * READ_MS_PER_CHARACTER + END_PAUSE_MS
    );
  });

  test('every stop rests half a second more at its end', () => {
    expect(END_PAUSE_MS).toBe(500);
    expect(stop_ms({ caption: 'Short' })).toBe(
      GLIDE_MS + READ_MIN_MS + END_PAUSE_MS
    );
  });

  test('a stop without a caption rests a moment after the glide', () => {
    expect(reading_ms('')).toBe(BLANK_MS);
    expect(reading_ms('  \n ')).toBe(BLANK_MS);
    expect(reading_ms(undefined)).toBe(BLANK_MS);
    expect(stop_ms({})).toBe(GLIDE_MS + BLANK_MS + END_PAUSE_MS);
  });

  test('details add no time', () => {
    expect(stop_ms({ caption: 'Read me', details: 'x'.repeat(5000) })).toBe(
      stop_ms({ caption: 'Read me' })
    );
  });
});

describe('the script a tour plays as', () => {
  test('a step a stop, named by its caption’s first line', () => {
    const steps = tour_steps({
      stops: [
        stop('Podocytes ring\neach glomerulus'),
        stop('', STATE, { thumbnail: 'data:image/png;base64,AAAA' }),
      ],
    });
    expect(steps.map((step) => step.topic)).toEqual(['Podocytes ring', '']);
    expect(steps[0].ms).toBe(
      stop_ms({ caption: 'Podocytes ring\neach glomerulus' })
    );
    expect(steps[0]).not.toHaveProperty('thumbnail');
    expect(steps[1].thumbnail).toBe('data:image/png;base64,AAAA');
    expect(first_line('\n  \nSecond line')).toBe('Second line');
  });

  test('a stop shows its caption, moves the camera, then the rest', async () => {
    const [step] = tour_steps({
      stops: [stop('Podocytes', STATE, { details: 'More **here**' })],
    });
    const demo = make_demo({
      space: 'spatial',
      view: { target: [0, 0, 0], zoom: 0 },
      clusters: [],
      layers: { cells: true },
      selected_cells: [],
    });
    await step.run(demo);
    expect(demo.calls).toEqual([
      ['caption', 'Podocytes', { details: 'More **here**' }],
      ['view', { target: [100, 200, 0], zoom: -2 }, GLIDE_MS],
      // Selecting clusters clears the selected cells: they are set after.
      ['apply', { clusters: ['Podocyte'], selected_cells: [] }],
      // Shown: a tour sent here by a click on its segment pauses now, with
      // the reading time (and the rest at its end) still to come.
      ['arrived'],
      ['wait', READ_MIN_MS + END_PAUSE_MS],
    ]);
  });

  test('the space and the dataset come before the camera', async () => {
    const [step] = tour_steps({
      stops: [stop('In the UMAP', { ...STATE, space: 'umap', dataset: 2 })],
    });
    const demo = make_demo({
      dataset: 0,
      space: 'spatial',
      view: { target: [0, 0, 0], zoom: 0 },
      clusters: ['Podocyte'],
      layers: { cells: true },
      selected_cells: [],
    });
    await step.run(demo);
    expect(demo.calls.map(([name]) => name)).toEqual([
      'caption',
      'apply',
      'view',
      'arrived',
      'wait',
    ]);
    expect(demo.calls[1]).toEqual(['apply', { dataset: 2, space: 'umap' }]);
  });

  test('a stop of the view as it is asks for nothing but the wait', async () => {
    const [step] = tour_steps({ stops: [stop('')] });
    const demo = make_demo(STATE);
    await step.run(demo);
    expect(demo.calls).toEqual([
      ['caption', '', { details: '' }],
      // (The demo itself makes no move to the view it is at.)
      ['view', { target: [100, 200, 0], zoom: -2 }, GLIDE_MS],
      ['arrived'],
      ['wait', BLANK_MS + END_PAUSE_MS],
    ]);
  });

  test('a tour without stops plays as no steps', () => {
    expect(tour_steps({ stops: [] })).toEqual([]);
    expect(tour_steps(null)).toEqual([]);
  });
});

describe('what a stop changes', () => {
  test('only the settings that differ, whatever order their keys are in', () => {
    expect(
      changed_settings(
        { layers: { a: 1, b: 2 }, genes: ['NPHS1'], space: 'umap' },
        { layers: { b: 2, a: 1 }, genes: ['NPHS2'], space: 'umap' }
      )
    ).toEqual({ genes: ['NPHS1'] });
  });

  test('settings a saved view leaves empty are not applied', () => {
    expect(changed_settings({ dataset: undefined, space: null }, {})).toEqual(
      {}
    );
  });

  test('a stop shown at once is one request, with its camera', () => {
    const now = { ...copy(STATE), view: { target: [0, 0, 0], zoom: 0 } };
    expect(stop_changes(stop('x'), now)).toEqual({
      view: { target: [100, 200, 0], zoom: -2 },
    });
    expect(stop_changes(stop('x'), copy(STATE))).toEqual({});
  });
});

describe('whether the view is a stop’s', () => {
  test('cameras a person would not tell apart are the same', () => {
    const moved = copy(STATE);
    moved.view.target = [100.5, 200.5, 0]; // at zoom -2: an eighth of a pixel
    moved.view.zoom = -2.004;
    expect(same_state(STATE, moved)).toBe(true);
  });

  test('a pan, a zoom or another selection is another view', () => {
    const panned = copy(STATE);
    panned.view.target = [140, 200, 0];
    expect(same_state(STATE, panned)).toBe(false);
    const zoomed = copy(STATE);
    zoomed.view.zoom = -1.5;
    expect(same_state(STATE, zoomed)).toBe(false);
    expect(same_state(STATE, { ...copy(STATE), clusters: [] })).toBe(false);
  });
});

describe('editing a tour', () => {
  const tour = { ...empty_tour('glomeruli'), stops: [stop('a'), stop('b')] };
  const captions = (edited) => edited.tour.stops.map((each) => each.caption);

  test('a stop is added after the selected one, or at the end', () => {
    const after_first = add_stop(tour, stop('new'), 0);
    expect(captions(after_first)).toEqual(['a', 'new', 'b']);
    expect(after_first.index).toBe(1);
    const at_end = add_stop(tour, stop('new'));
    expect(captions(at_end)).toEqual(['a', 'b', 'new']);
    expect(at_end.index).toBe(2);
    // The tour edited is a new one: the one before is as it was (for Undo).
    expect(tour.stops.map((each) => each.caption)).toEqual(['a', 'b']);
  });

  test('deleting a stop selects the one after it, or the last', () => {
    expect(delete_stop(tour, 0)).toMatchObject({ index: 0 });
    expect(captions(delete_stop(tour, 0))).toEqual(['b']);
    expect(delete_stop(tour, 1).index).toBe(0);
    const one = { ...tour, stops: [stop('only')] };
    expect(delete_stop(one, 0)).toMatchObject({ index: -1 });
    expect(delete_stop(tour, 5).tour).toBe(tour);
  });

  test('a stop moves a place earlier or later, and stays at the ends', () => {
    expect(captions(move_stop(tour, 0, 1))).toEqual(['b', 'a']);
    expect(move_stop(tour, 0, 1).index).toBe(1);
    expect(move_stop(tour, 0, -1)).toEqual({ tour, index: 0 });
    expect(move_stop(tour, 1, 1)).toEqual({ tour, index: 1 });
  });

  test('a stop’s caption, details or view is changed in place', () => {
    const edited = update_stop(tour, 1, { caption: 'B', details: 'more' });
    expect(edited.tour.stops[1]).toMatchObject({
      caption: 'B',
      details: 'more',
      state: STATE,
    });
    expect(edited.tour.stops[0]).toBe(tour.stops[0]);
  });
});

describe('a tour’s record and file', () => {
  test('a tour is named in its play button', () => {
    expect(tour_title({ name: 'glomeruli' })).toBe('glomeruli tour');
    expect(tour_label({ name: 'glomeruli' })).toBe('Play the glomeruli tour');
    expect(tour_title({})).toBe('Tour');
  });

  test('a record with stops of this version is a tour', () => {
    expect(valid_tour(empty_tour('x'))).toBe(true);
    expect(valid_tour({ stops: [] })).toBe(true);
    expect(valid_tour({})).toBe(false);
    expect(valid_tour({ celldega_tour: 2, stops: [] })).toBe(false);
    expect(valid_tour(null)).toBe(false);
  });

  test('the file holds its keys in one order, its stops last', () => {
    const file = tour_json({
      stops: [{ thumbnail: 't', state: {}, details: '', caption: 'a' }],
      identity: { cells: {} },
      name: 'glomeruli',
      extra: 1,
      celldega_tour: 1,
    });
    expect(Object.keys(JSON.parse(file))).toEqual([
      'celldega_tour',
      'name',
      'identity',
      'extra',
      'stops',
    ]);
    expect(Object.keys(JSON.parse(file).stops[0])).toEqual([
      'caption',
      'details',
      'state',
      'thumbnail',
    ]);
    expect(file.endsWith('}\n')).toBe(true);
    expect(file).toContain('\n  "name": "glomeruli"');
  });

  test('a file is named after its tour', () => {
    expect(tour_file_name({ name: 'glomeruli' })).toBe('glomeruli.json');
    expect(tour_file_name({ name: 'a tour / of kidney' })).toBe(
      'a_tour_of_kidney.json'
    );
    expect(tour_file_name({})).toBe('tour.json');
  });

  test('times are written as local time with its offset', () => {
    expect(local_time(new Date(2026, 11, 23, 12, 5, 9))).toMatch(
      /^2026-12-23T12:05:09[+-]\d\d:\d\d$/
    );
  });
});

describe("the camera's way to a stop selected while a tour is made", () => {
  const from = { target: [0, 0, 0], zoom: 0 };

  test('it starts where the view is and ends on the stop', () => {
    const to = { target: [1000, 400, 0], zoom: 3 };
    expect(view_between(from, to, 0)).toEqual(from);
    expect(view_between(from, to, 1)).toEqual(to);
    // What the stop's view leaves out stays as it is.
    expect(view_between(from, { zoom: 2 }, 1)).toEqual({
      target: [0, 0, 0],
      zoom: 2,
    });
  });

  test('a pan goes straight there, eased', () => {
    const to = { target: [1000, 0, 0], zoom: 0 };
    expect(view_between(from, to, 0.5).target[0]).toBeCloseTo(500);
    expect(view_between(from, to, 0.25).target[0]).toBeLessThan(250);
    expect(view_between(from, to, 0.75).target[0]).toBeGreaterThan(750);
  });

  test('a zoom in on a far place keeps it in the view all the way', () => {
    // 1000 px to the right at the start, and three zoom levels in.
    const to = { target: [1000, 0, 0], zoom: 3 };
    const offsets = [0.1, 0.25, 0.5, 0.75, 0.9].map((t) => {
      const view = view_between(from, to, t);
      // How far from the middle of the view the stop's place is drawn, px.
      return (to.target[0] - view.target[0]) * 2 ** view.zoom;
    });
    offsets.forEach((offset) => {
      expect(offset).toBeGreaterThanOrEqual(0);
      expect(offset).toBeLessThanOrEqual(1000 + 1e-6);
    });
    // Nearer the middle as the camera goes.
    expect([...offsets].sort((a, b) => b - a)).toEqual(offsets);
  });

  test('an orbiting view turns as it goes', () => {
    const orbit = { target: [0, 0, 0], zoom: 0, rotationOrbit: 0 };
    const view = view_between(orbit, { rotationOrbit: 90, zoom: 2 }, 0.5);
    expect(view.rotationOrbit).toBeCloseTo(45);
    expect(view.zoom).toBeCloseTo(1);
  });
});
