/* global require */

// The guided demo (js/ui/viz_demo.js; the docs' demos are scripts for it, and a
// Landscape's tour is one of its stops): while one plays, or
// puts the view back, the visualization takes no input; Pause holds the
// script where it is and gives the visualization to the visitor to explore,
// and Resume puts back what they changed and goes on from there; the × alone
// stops it. The large play button is there until a demo has played; after it
// a small Replay button in the bar plays the demo again. Played over a
// stand-in for a visualization, on fake timers.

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
const { add_demo } = load('viz_demo.js', { make_note }, ['add_demo']);

// jsdom draws nothing: what the controller measures has a size here.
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

// A visualization: settings that `apply_state` changes, at once or (held) when
// released, as data that takes a while to load.
const make_viz = () => {
  const viz = {
    settings: { view: { target: [0, 0, 0], zoom: 0 }, clusters: [] },
    applied: [],
    held: [],
    hold: false,
    fail: null,
    get_replay_state: () => copy(viz.settings),
    get_state: () => ({ view_state: copy(viz.settings.view) }),
    apply_state: jest.fn((changes) => {
      viz.applied.push(copy(changes));
      const change = () => {
        const { view, ...rest } = changes;
        Object.assign(viz.settings, copy(rest));
        if (view) Object.assign(viz.settings.view, copy(view));
        return ['changed'];
      };
      if (viz.fail?.(changes)) return Promise.reject(new Error('refused'));
      if (!viz.hold) return Promise.resolve(change());
      return new Promise((resolve) => {
        viz.held.push(() => resolve(change()));
      });
    }),
    release: () => viz.held.splice(0).forEach((answer) => answer()),
  };
  return viz;
};

// A page with a visualization (a control panel with a search box, and a view),
// and a demo of it.
const make_demo = (steps, { viz = make_viz(), views = 1 } = {}) => {
  const el = document.createElement('div');
  const panel = document.createElement('div');
  panel.className = 'ui_container';
  const search = document.createElement('input');
  search.type = 'text';
  panel.append(search);
  const canvases = Array.from({ length: views }, () => {
    const holder = document.createElement('div');
    holder.append(document.createElement('canvas'));
    return holder;
  });
  el.append(panel, ...canvases);
  document.body.append(el);
  const listened = jest.spyOn(el, 'addEventListener');
  const unlistened = jest.spyOn(el, 'removeEventListener');
  const demo = add_demo(el, viz, steps);
  const part = (name) => el.querySelector(`.viz-demo-${name}`);
  return {
    el,
    viz,
    demo,
    panel,
    search,
    canvases,
    listened,
    unlistened,
    part,
    caption: () =>
      part('caption').style.opacity === '1'
        ? [...part('caption').querySelectorAll('text')]
            .map((text) => text.textContent)
            .join(' ')
        : '',
    locked: () => ({
      inert: [panel, ...canvases].map((child) => child.hasAttribute('inert')),
      blocker: part('blocker').style.display,
      busy: el.getAttribute('aria-busy'),
    }),
    // Which of the bar's parts show.
    bar: () => {
      const shown = (name) => part(name).style.display !== 'none';
      return shown('bar')
        ? ['progress', 'counter', 'replay', 'pause', 'stop'].filter(shown)
        : [];
    },
    large_button: () =>
      part('play').style.display !== 'none' &&
      part('play').style.opacity !== '0',
  };
};

// The bar while a demo plays; after one, Replay alone, and with the pointer or
// the keyboard on it its timeline too. (Before the first, there is no bar.)
const PLAYING_BAR = ['progress', 'counter', 'pause', 'stop'];
const REPLAY_BAR = ['replay'];
const TIMELINE_BAR = ['progress', 'replay'];

const LOCKED = (views = 1) => ({
  inert: Array(views + 1).fill(true),
  blocker: 'block',
  busy: 'true',
});
const UNLOCKED = (views = 1) => ({
  inert: Array(views + 1).fill(false),
  blocker: 'none',
  busy: null,
});

// What a person's event is to a listener: trusted, and cancelable.
const persons_event = (type, target) => ({
  type,
  target,
  isTrusted: true,
  cancelable: true,
  preventDefault: jest.fn(),
  stopPropagation: jest.fn(),
});

let warn;
let error;
beforeEach(() => {
  jest.useFakeTimers();
  document.body.replaceChildren();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  error = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('the lock: no input reaches a visualization whose demo plays', () => {
  test('locked while it plays, and given back when it ends', async () => {
    const page = make_demo([(demo) => demo.say('One', 1000)]);
    expect(page.demo.state()).toBe('idle');
    expect(page.locked()).toEqual(UNLOCKED());

    const played = page.demo.play();
    await settle();
    expect(page.demo.state()).toBe('playing');
    expect(page.locked()).toEqual(LOCKED());
    expect(page.bar()).toEqual(PLAYING_BAR);
    // The play button is out of reach while its demo plays.
    expect(page.part('play').getAttribute('tabindex')).toBe('-1');
    expect(page.part('play').style.pointerEvents).toBe('none');

    await advance(4000);
    await played;
    expect(page.demo.state()).toBe('idle');
    expect(page.locked()).toEqual(UNLOCKED());
    expect(page.bar()).toEqual(REPLAY_BAR);
    expect(page.caption()).toBe('');

    // Every listener the lock added is removed again.
    const added = page.listened.mock.calls.filter(
      ([, , options]) => options?.capture
    );
    expect(added.map(([type]) => type)).toEqual(
      expect.arrayContaining([
        'wheel',
        'pointerdown',
        'mousedown',
        'click',
        'dblclick',
        'contextmenu',
        'touchstart',
        'touchmove',
        'gesturestart',
        'keydown',
      ])
    );
    added.forEach(([type, listener]) =>
      expect(page.unlistened).toHaveBeenCalledWith(type, listener, {
        capture: true,
      })
    );
  });

  test("a person's input is stopped; the script's and the bar's go through", async () => {
    const page = make_demo([(demo) => demo.say('One', 60000)]);
    const keys = jest.spyOn(window, 'addEventListener');
    page.demo.play();
    await advance(700);
    const guard = page.listened.mock.calls.find(
      ([type, , options]) => type === 'wheel' && options?.capture
    )[1];
    const canvas = page.canvases[0].firstChild;

    // Wheel, pointer, click, touch and pinch on the view or its controls.
    for (const type of [
      'wheel',
      'pointerdown',
      'pointermove',
      'mousedown',
      'click',
      'dblclick',
      'contextmenu',
      'dragstart',
      'touchstart',
      'touchmove',
      'gesturechange',
    ]) {
      for (const target of [canvas, page.search, page.part('blocker')]) {
        const event = persons_event(type, target);
        guard(event);
        expect(event.preventDefault).toHaveBeenCalled();
        expect(event.stopPropagation).toHaveBeenCalled();
      }
    }

    // What the script dispatches is not a person's.
    const scripted = { ...persons_event('click', canvas), isTrusted: false };
    guard(scripted);
    expect(scripted.preventDefault).not.toHaveBeenCalled();
    expect(scripted.stopPropagation).not.toHaveBeenCalled();

    // The bar's buttons take the pointer; scrolling over the bar does nothing.
    const on_pause = persons_event('click', page.part('pause'));
    guard(on_pause);
    expect(on_pause.preventDefault).not.toHaveBeenCalled();
    expect(on_pause.stopPropagation).not.toHaveBeenCalled();
    const wheel_on_bar = persons_event('wheel', page.part('stop'));
    guard(wheel_on_bar);
    expect(wheel_on_bar.preventDefault).toHaveBeenCalled();
    expect(wheel_on_bar.stopPropagation).not.toHaveBeenCalled();

    // Keys: none reaches the visualization, nor a shortcut of the page; on the
    // bar's buttons they keep what a button does with them.
    const guard_keys = keys.mock.calls.find(
      ([type, , capture]) => type === 'keydown' && capture === true
    )[1];
    const in_view = persons_event('keydown', page.search);
    guard_keys(in_view);
    expect(in_view.preventDefault).toHaveBeenCalled();
    expect(in_view.stopPropagation).toHaveBeenCalled();
    const on_button = persons_event('keydown', page.part('pause'));
    guard_keys(on_button);
    expect(on_button.preventDefault).not.toHaveBeenCalled();
    expect(on_button.stopPropagation).toHaveBeenCalled();
    const elsewhere = persons_event('keydown', document.body);
    guard_keys(elsewhere);
    expect(elsewhere.preventDefault).not.toHaveBeenCalled();
    expect(elsewhere.stopPropagation).not.toHaveBeenCalled();

    page.demo.stop();
    await advance(100);
  });

  test('neither a click on the view nor Escape stops a demo: the × does', async () => {
    const page = make_demo([(demo) => demo.say('One', 60000)]);
    const played = page.demo.play();
    await advance(700);

    page
      .part('blocker')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    page.canvases[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    for (const target of [document, page.part('pause'), page.el])
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
    await advance(500);
    expect(page.demo.state()).toBe('playing');
    expect(page.caption()).toBe('One');

    page.part('stop').click();
    await advance(100);
    await played;
    expect(page.demo.state()).toBe('idle');
    expect(page.locked()).toEqual(UNLOCKED());
  });

  test('every view of a demo across linked views is locked', async () => {
    const page = make_demo([(demo) => demo.say('One', 1000)], { views: 3 });
    const played = page.demo.play();
    await advance(700);
    expect(page.locked()).toEqual(LOCKED(3));
    // Paused, every one of them is the visitor's; resumed, the script's.
    page.demo.pause();
    await advance(500);
    expect(page.locked()).toEqual(UNLOCKED(3));
    page.demo.resume();
    expect(page.locked()).toEqual(LOCKED(3));
    page.demo.stop();
    await advance(100);
    await played;
    expect(page.locked()).toEqual(UNLOCKED(3));
  });

  test('a part of the page inert before the demo stays so after it', async () => {
    const page = make_demo([(demo) => demo.say('One', 500)]);
    page.panel.setAttribute('inert', '');
    const played = page.demo.play();
    await advance(3000);
    await played;
    expect(page.panel.hasAttribute('inert')).toBe(true);
    expect(page.canvases[0].hasAttribute('inert')).toBe(false);
  });

  test('the bar has a labeled Pause beside the ×, both buttons', async () => {
    const page = make_demo([(demo) => demo.say('One', 60000)]);
    page.demo.play();
    await advance(700);
    const pause = page.part('pause');
    const stop = page.part('stop');
    expect(pause.tagName).toBe('BUTTON');
    expect(stop.tagName).toBe('BUTTON');
    expect(pause.nextElementSibling).toBe(stop);
    expect(pause.textContent).toBe('Pause');
    expect(pause.title).toBe('Pause the demo');
    expect(pause.getAttribute('aria-label')).toBe('Pause the demo');
    expect(stop.title).toBe('Stop the demo');
    expect(stop.getAttribute('aria-label')).toBe('Stop the demo');

    pause.click();
    expect(page.demo.state()).toBe('paused');
    expect(pause.textContent).toBe('Resume');
    expect(pause.title).toBe('Resume the demo where it paused');
    expect(pause.getAttribute('aria-label')).toBe(
      'Resume the demo where it paused'
    );
    pause.click();
    expect(page.demo.state()).toBe('playing');
    expect(pause.textContent).toBe('Pause');

    page.demo.stop();
    await advance(100);
  });

  test('the keyboard goes to Pause from the play button, and to Replay after', async () => {
    const page = make_demo([(demo) => demo.say('One', 60000)]);
    const play_button = page.part('play');
    play_button.focus();
    expect(document.activeElement).toBe(play_button);
    play_button.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    );
    await advance(700);
    expect(page.demo.state()).toBe('playing');
    expect(document.activeElement).toBe(page.part('pause'));

    page.part('stop').focus();
    page.part('stop').click();
    await advance(100);
    expect(page.demo.state()).toBe('idle');
    expect(document.activeElement).toBe(page.part('replay'));
    // With the keyboard on Replay, the timeline is in reach of it.
    expect(page.bar()).toEqual(TIMELINE_BAR);

    // And from Replay to Pause again.
    page.part('replay').click();
    await advance(700);
    expect(page.demo.state()).toBe('playing');
    expect(document.activeElement).toBe(page.part('pause'));
    page.demo.stop();
    await advance(100);
    expect(document.activeElement).toBe(page.part('replay'));

    // The keyboard gone from the bar, Replay is all there is of it.
    page.search.focus();
    expect(page.bar()).toEqual(REPLAY_BAR);
  });
});

describe('the play button, and Replay after it', () => {
  const point = (page, on) =>
    page
      .part('bar')
      .dispatchEvent(new MouseEvent(on ? 'mouseenter' : 'mouseleave'));

  test('before a demo has played: the large play button, and nothing else', async () => {
    const page = make_demo([(demo) => demo.say('One', 1000)]);
    expect(page.large_button()).toBe(true);
    expect(page.part('play').getAttribute('tabindex')).toBe('0');
    expect(page.bar()).toEqual([]);
    // Nothing is locked, and nothing has been asked of the visualization.
    expect(page.locked()).toEqual(UNLOCKED());
    expect(page.viz.apply_state).not.toHaveBeenCalled();
  });

  test('once pressed the large button is gone, and Replay plays the demo again', async () => {
    const said = [];
    const page = make_demo([
      async (demo) => {
        said.push('one');
        await demo.say('One', 1000);
      },
    ]);
    page.part('play').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(page.demo.state()).toBe('playing');
    expect(page.large_button()).toBe(false);
    expect(page.bar()).toEqual(PLAYING_BAR);
    await advance(4000);
    expect(page.demo.state()).toBe('idle');

    // Gone for good: not drawn, not in the tab order.
    expect(page.part('play').style.display).toBe('none');
    expect(page.part('play').getAttribute('tabindex')).toBe('-1');
    expect(page.bar()).toEqual(REPLAY_BAR);
    const replay = page.part('replay');
    expect(replay.tagName).toBe('BUTTON');
    expect(replay.textContent).toBe('Replay');
    expect(replay.title).toBe('Play the demo again');
    expect(replay.getAttribute('aria-label')).toBe('Play the demo again');

    replay.click();
    await settle();
    expect(page.demo.state()).toBe('playing');
    expect(page.locked()).toEqual(LOCKED());
    expect(page.bar()).toEqual(PLAYING_BAR);
    await advance(4000);
    expect(page.demo.state()).toBe('idle');
    expect(said).toEqual(['one', 'one']);
    expect(page.large_button()).toBe(false);
    expect(page.bar()).toEqual(REPLAY_BAR);
  });

  test('a demo stopped with the × leaves Replay too', async () => {
    const page = make_demo([(demo) => demo.say('One', 60000)]);
    page.demo.play();
    await advance(1000);
    page.part('stop').click();
    await advance(100);
    expect(page.demo.state()).toBe('idle');
    expect(page.large_button()).toBe(false);
    expect(page.bar()).toEqual(REPLAY_BAR);
  });

  test('pointing at Replay unfolds the timeline, empty again', async () => {
    const page = make_demo([
      { topic: 'First', run: (demo) => demo.say('One', 500) },
      { topic: 'Second', run: (demo) => demo.say('Two', 500) },
    ]);
    page.demo.play();
    await advance(6000);
    expect(page.demo.state()).toBe('idle');
    expect(page.bar()).toEqual(REPLAY_BAR);
    expect(page.part('bar').style.background).toBe('transparent');

    point(page, true);
    expect(page.bar()).toEqual(TIMELINE_BAR);
    expect(page.part('bar').style.background).not.toBe('transparent');
    const segments = [...page.part('progress').querySelectorAll('button')];
    expect(segments.map((each) => each.getAttribute('aria-label'))).toEqual([
      'Play 1. First',
      'Play 2. Second',
    ]);
    const fills = [
      ...page.part('progress').querySelectorAll('button > div > div'),
    ];
    expect(fills.map((fill) => fill.style.width)).toEqual(['0%', '0%']);

    point(page, false);
    expect(page.bar()).toEqual(REPLAY_BAR);
  });

  test('a tap on Replay does not leave the timeline unfolded', async () => {
    const page = make_demo([(demo) => demo.say('One', 500)]);
    page.demo.play();
    await advance(4000);
    expect(page.bar()).toEqual(REPLAY_BAR);

    // A tap, and the mouse events a browser makes of it: the demo plays.
    const replay = page.part('replay');
    replay.dispatchEvent(new Event('touchstart', { bubbles: true }));
    point(page, true);
    expect(page.bar()).toEqual(REPLAY_BAR);
    replay.click();
    await advance(4000);
    expect(page.demo.state()).toBe('idle');
    expect(page.bar()).toEqual(REPLAY_BAR);

    // A mouse, later, still unfolds it.
    await advance(2000);
    point(page, true);
    expect(page.bar()).toEqual(TIMELINE_BAR);
  });

  test('a click on the timeline after a demo plays it from that step', async () => {
    const said = [];
    const step = (name, words) => ({
      topic: name,
      run: async (demo) => {
        said.push(words);
        await demo.say(words, 500);
      },
    });
    const page = make_demo([
      step('First', 'One'),
      step('Second', 'Two'),
      step('Third', 'Three'),
    ]);
    const initial = copy(page.viz.settings);
    page.demo.play();
    await advance(8000);
    expect(page.demo.state()).toBe('idle');
    said.length = 0;

    // The visitor moved the view: the step still starts from the first view.
    page.viz.settings.view = { target: [50, 60, 0], zoom: 3 };
    point(page, true);
    const segments = [...page.part('progress').querySelectorAll('button')];
    segments[1].click();
    await advance(2000);
    expect(page.demo.state()).toBe('playing');
    expect(page.part('counter').textContent).toBe('2 / 3');
    expect(page.caption()).toBe('Two');
    await advance(6000);
    expect(page.demo.state()).toBe('idle');
    expect(said).toEqual(['Two', 'Three']);
    expect(page.viz.settings).toEqual(initial);
  });

  test('the bar spans the view while a demo plays; Replay sits at its lower right', async () => {
    const box = (left, top, width, height) => ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
    });
    jest
      .spyOn(window.HTMLCanvasElement.prototype, 'getBoundingClientRect')
      .mockImplementation(() => box(40, 100, 600, 400));
    jest
      .spyOn(window.HTMLDivElement.prototype, 'getBoundingClientRect')
      .mockImplementation(() => box(0, 0, 700, 520));
    const page = make_demo([(demo) => demo.say('One', 60000)]);
    const place = () =>
      ['left', 'top', 'width'].map((side) => page.part('bar').style[side]);

    page.demo.play();
    await advance(700);
    expect(place()).toEqual(['40px', '466px', '600px']);
    page.demo.stop();
    await advance(100);
    // As wide as its button, against the right and the bottom of the view.
    expect(place()).toEqual(['550px', '466px', '90px']);
    // With its timeline, wider to the left: the button stays where it is.
    point(page, true);
    expect(place()).toEqual(['340px', '466px', '300px']);
    point(page, false);
    expect(place()).toEqual(['550px', '466px', '90px']);
  });
});

describe('Pause and Resume', () => {
  test('a caption stays up while paused, and its time goes on after', async () => {
    const said = [];
    const page = make_demo([
      async (demo) => {
        said.push('one');
        await demo.say('One', 1000);
        said.push('two');
        await demo.say('Two', 1000);
        said.push('end');
      },
    ]);
    const played = page.demo.play();
    // The button fades (500 ms); the caption is up 250 + 1000 ms.
    await advance(1000);
    expect(page.caption()).toBe('One');
    const counter = page.part('counter').textContent;

    page.demo.pause();
    const applied = page.viz.applied.length;
    await advance(20000);
    expect(page.demo.state()).toBe('paused');
    expect(page.caption()).toBe('One');
    expect(said).toEqual(['one']);
    expect(page.part('counter').textContent).toBe(counter);
    expect(page.viz.applied).toHaveLength(applied);

    // 500 ms of the caption had passed: 750 ms are left, not 1250. Nothing
    // was changed in the meantime, so nothing is asked of the visualization.
    page.demo.resume();
    expect(page.viz.applied).toHaveLength(applied);
    await advance(600);
    expect(page.caption()).toBe('One');
    expect(said).toEqual(['one']);
    await advance(500);
    expect(said).toEqual(['one', 'two']);
    expect(page.caption()).toBe('Two');

    await advance(4000);
    await played;
    // Nothing started again, and nothing was skipped.
    expect(said).toEqual(['one', 'two', 'end']);
  });

  test('a camera move stands still while paused, and goes on from there', async () => {
    const reached = [];
    const page = make_demo([
      async (demo) => {
        await demo.view({ zoom: 4 }, 1000);
        reached.push(demo.settings().view.zoom);
        await demo.wait(60000);
      },
    ]);
    const played = page.demo.play();
    // Under way: the dot glides to where the zoom is made first.
    await advance(1300);
    const zooms = () =>
      page.viz.applied
        .filter((changes) => changes.view && 'zoom' in changes.view)
        .map((changes) => changes.view.zoom);
    const held = page.viz.settings.view.zoom;
    expect(held).toBeGreaterThan(0.2);
    expect(held).toBeLessThan(3.8);

    page.demo.pause();
    const frames = zooms().length;
    await advance(10000);
    expect(page.viz.settings.view.zoom).toBe(held);
    expect(zooms()).toHaveLength(frames);

    page.demo.resume();
    await advance(40);
    // From where it stood: no start over, and no leap to the end.
    const next = zooms()[frames];
    expect(next).toBeGreaterThanOrEqual(held);
    expect(next - held).toBeLessThan(0.5);
    await advance(3000);
    // To its end, and never back.
    expect(reached).toEqual([4]);
    expect(page.viz.settings.view.zoom).toBe(4);
    const moved = zooms();
    expect(moved).toEqual([...moved].sort((a, b) => a - b));
    page.demo.stop();
    await advance(50);
    await played;
  });

  test('a view that loads what it holds moves at once, and loads where the move ends', async () => {
    // A Landscape: `apply_state` answers once the view's data has loaded, and
    // `set_view` moves the camera without loading anything.
    const viz = make_viz();
    viz.frames = [];
    viz.set_view = (view) => {
      viz.frames.push(copy(view));
      Object.assign(viz.settings.view, copy(view));
    };
    const reached = [];
    const page = make_demo(
      [
        async (demo) => {
          viz.hold = true;
          await demo.view({ zoom: 4 }, 1000);
          reached.push('loaded');
          await demo.wait(60000);
        },
      ],
      { viz }
    );
    const played = page.demo.play();
    await advance(1300);
    // Under way, with no data arriving: the camera moves all the same.
    const held = viz.settings.view.zoom;
    expect(held).toBeGreaterThan(0.2);
    expect(held).toBeLessThan(3.8);
    expect(viz.held).toHaveLength(0);

    // Paused in the middle of the move: the view loads what it holds there
    // (the frames of a move load nothing), and is the visitor's once it has.
    page.demo.pause();
    const frames = viz.frames.length;
    await advance(5000);
    expect(viz.frames).toHaveLength(frames);
    expect(viz.held).toHaveLength(1);
    expect(viz.applied[viz.applied.length - 1]).toEqual({
      view: { target: [0, 0, 0], zoom: held },
    });
    expect(page.demo.exploring()).toBe(false);
    expect(page.locked()).toEqual(LOCKED());
    viz.release();
    await advance(500);
    expect(page.demo.exploring()).toBe(true);
    expect(page.locked()).toEqual(UNLOCKED());
    expect(viz.settings.view.zoom).toBe(held);
    page.demo.resume();
    expect(page.locked()).toEqual(LOCKED());

    await advance(3000);
    // At its end, one request for the view it rests on, which the script waits for.
    expect(viz.settings.view.zoom).toBe(4);
    const zooms = viz.frames.map((view) => view.zoom);
    expect(zooms).toEqual([...zooms].sort((a, b) => a - b));
    expect(zooms[zooms.length - 1]).toBe(4);
    expect(viz.held).toHaveLength(1);
    expect(viz.applied[viz.applied.length - 1]).toEqual({
      view: { target: [0, 0, 0], zoom: 4 },
    });
    expect(reached).toEqual([]);
    viz.hold = false;
    viz.release();
    await advance(20);
    expect(reached).toEqual(['loaded']);
    page.demo.stop();
    await advance(50);
    await played;
  });

  test('data that arrives while paused is waited on: the script goes no further', async () => {
    const said = [];
    const page = make_demo([
      async (demo) => {
        // The genes take a while to load.
        hold_answers();
        await demo.apply({ genes: ['G'] });
        said.push('loaded');
        await demo.say('Loaded', 1000);
      },
    ]);
    function hold_answers() {
      page.viz.hold = true;
    }
    const played = page.demo.play();
    await advance(800);
    expect(page.viz.held.length).toBe(1);

    page.demo.pause();
    page.viz.hold = false;
    page.viz.release();
    await advance(5000);
    expect(page.viz.settings.genes).toEqual(['G']);
    expect(said).toEqual([]);
    expect(page.caption()).toBe('');

    page.demo.resume();
    await advance(100);
    expect(said).toEqual(['loaded']);
    expect(page.caption()).toBe('Loaded');
    await advance(4000);
    await played;
  });

  test('the script asks nothing of the visualization while paused', async () => {
    const page = make_demo([
      async (demo) => {
        await demo.wait(500);
        await demo.apply({ clusters: ['1'] });
        await demo.wait(500);
      },
    ]);
    const played = page.demo.play();
    await advance(800);
    page.demo.pause();
    await advance(5000);
    expect(page.viz.settings.clusters).toEqual([]);
    page.demo.resume();
    await advance(400);
    expect(page.viz.settings.clusters).toEqual(['1']);
    await advance(3000);
    await played;
  });

  test('waiting for the view to show something is held too', async () => {
    let shown = false;
    const said = [];
    const page = make_demo([
      async (demo) => {
        said.push(await demo.until(() => shown, 2000));
      },
    ]);
    const played = page.demo.play();
    await advance(800);
    page.demo.pause();
    // Longer than it waits: the demo's time stands still.
    await advance(10000);
    expect(said).toEqual([]);
    shown = true;
    await advance(1000);
    expect(said).toEqual([]);
    page.demo.resume();
    await advance(200);
    expect(said).toEqual([true]);
    await advance(2000);
    await played;
  });

  test('the progress bar stops growing while paused', async () => {
    const page = make_demo([
      { topic: 'First', ms: 4000, run: (demo) => demo.say('One', 3000) },
      { topic: 'Second', run: (demo) => demo.say('Two', 1000) },
    ]);
    const played = page.demo.play();
    await advance(1500);
    const fill = page.part('progress').querySelector('button > div > div');
    // A step grows toward full over the time it says it takes.
    expect(fill.style.transition).toContain('4000ms');
    page.demo.pause();
    expect(fill.style.transition).toBe('none');
    const { width } = fill.style;
    await advance(8000);
    expect(fill.style.width).toBe(width);
    expect(page.part('counter').textContent).toBe('1 / 2');
    page.demo.resume();
    expect(fill.style.width).toBe('90%');
    await advance(8000);
    await played;
    expect(page.demo.state()).toBe('idle');
  });
});

describe('a zoom keeps one place where it is on screen', () => {
  // A view 700 x 450 px (jsdom lays nothing out), whose camera moves at once.
  const flat_view = (view, to = [200, 300]) => {
    const viz = make_viz();
    viz.settings.view = view;
    viz.frames = [];
    viz.set_view = (next) => {
      viz.frames.push(copy(next));
      Object.assign(viz.settings.view, copy(next));
    };
    const page = make_demo(
      [
        async (demo) => {
          await demo.view({ target: to, zoom: 2 }, 1000);
          await demo.wait(60000);
        },
      ],
      { viz }
    );
    page.canvases[0].querySelector('canvas').getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 700,
      height: 450,
    });
    return page;
  };
  // Where a view shows a place: px from the middle of the view.
  const on_screen = (view, place) =>
    [0, 1].map((axis) => (place[axis] - view.target[axis]) * 2 ** view.zoom);
  const finish = async (page, played) => {
    page.demo.stop();
    await advance(50);
    await played;
  };

  test('the place under the dot stays under it, as under a wheel turned there', async () => {
    const from = { target: [1000, 500, 0], zoom: -3 };
    const page = flat_view(copy(from));
    const played = page.demo.play();
    await advance(3000);
    const { frames } = page.viz;
    expect(frames.length).toBeGreaterThan(20);

    // The world point both views show at the same place: 103 px left of the
    // middle and 26 px above it, where the dot scrolls.
    const fixed = [0, 1].map(
      (axis) =>
        (from.target[axis] * 2 ** -3 - [200, 300][axis] * 2 ** 2) /
        (2 ** -3 - 2 ** 2)
    );
    const held = on_screen(from, fixed);
    expect(held.map(Math.round)).toEqual([-103, -26]);
    frames.forEach((view) => {
      const now = on_screen(view, fixed);
      expect(now[0]).toBeCloseTo(held[0], 6);
      expect(now[1]).toBeCloseTo(held[1], 6);
    });
    // So the place zoomed in on never leaves for the edge and sweeps back: it
    // nears the middle of the view all the way. (With the target and the zoom
    // each going straight to their ends it went 800 px out first.)
    const away = frames.map((view) =>
      Math.hypot(...on_screen(view, [200, 300]))
    );
    expect(Math.max(...away)).toBeLessThan(110);
    away.slice(1).forEach((far, i) => expect(far).toBeLessThanOrEqual(away[i]));
    // At its end, the view asked for.
    expect(page.viz.settings.view).toEqual({ target: [200, 300], zoom: 2 });
    await finish(page, played);
  });

  test('a place too far to point at comes into view and nears the middle all the way', async () => {
    // 500 px left of the middle of a view 700 px wide: the dot drags.
    const from = { target: [1000, 500, 0], zoom: -3 };
    const page = flat_view(copy(from), [-3000, 300]);
    const played = page.demo.play();
    await advance(3000);
    const away = page.viz.frames.map((view) =>
      Math.hypot(...on_screen(view, [-3000, 300]))
    );
    expect(away.length).toBeGreaterThan(20);
    expect(Math.round(away[0])).toBeLessThanOrEqual(501);
    away.slice(1).forEach((far, i) => expect(far).toBeLessThanOrEqual(away[i]));
    expect(page.viz.settings.view).toEqual({ target: [-3000, 300], zoom: 2 });
    await finish(page, played);
  });

  test("an orbiting view goes straight to its end: its axes are not the screen's", async () => {
    const from = { target: [1000, 500, 0], zoom: -3, rotationOrbit: 30 };
    const page = flat_view(copy(from));
    const played = page.demo.play();
    await advance(3000);
    page.viz.frames.forEach((view) => {
      const along = (view.zoom - from.zoom) / (2 - from.zoom);
      expect(view.target[0]).toBeCloseTo(1000 + (200 - 1000) * along, 6);
      expect(view.target[1]).toBeCloseTo(500 + (300 - 500) * along, 6);
    });
    expect(page.viz.settings.view.zoom).toBe(2);
    await finish(page, played);
  });
});

describe("paused, the visualization is the visitor's to explore", () => {
  // What a visitor does to the visualization, as its own controls would.
  const visit = (page, changes) => {
    const { view, ...rest } = changes;
    Object.assign(page.viz.settings, copy(rest));
    if (view) Object.assign(page.viz.settings.view, copy(view));
  };
  const two_captions = (said = []) => [
    async (demo) => {
      await demo.apply({ view: { zoom: 2 }, clusters: ['1'] });
      said.push('one');
      await demo.say('One', 1000);
      said.push('two');
      await demo.say('Two', 1000);
      said.push('end');
    },
  ];

  test('given to the visitor a moment after the pause, and taken back on Resume', async () => {
    const page = make_demo(two_captions());
    const played = page.demo.play();
    await advance(1000);
    expect(page.demo.exploring()).toBe(false);

    page.demo.pause();
    // Not at once: what follows the script's last change by itself is over.
    await advance(300);
    expect(page.locked()).toEqual(LOCKED());
    expect(page.demo.exploring()).toBe(false);
    await advance(200);
    expect(page.demo.state()).toBe('paused');
    expect(page.demo.exploring()).toBe(true);
    expect(page.locked()).toEqual(UNLOCKED());
    // The bar is still there, to resume or stop with.
    expect(page.bar()).toEqual(PLAYING_BAR);
    expect(page.part('pause').textContent).toBe('Resume');
    // A person's input reaches the visualization: nothing listens ahead of it.
    const guards = () =>
      page.listened.mock.calls.filter(([, , options]) => options?.capture);
    const guarded = guards().length;
    expect(guarded).toBeGreaterThan(10);
    guards().forEach(([type, listener]) =>
      expect(page.unlistened).toHaveBeenCalledWith(type, listener, {
        capture: true,
      })
    );

    page.demo.resume();
    expect(page.demo.state()).toBe('playing');
    expect(page.demo.exploring()).toBe(false);
    expect(page.locked()).toEqual(LOCKED());
    // The script's again: a person's input is stopped as before.
    expect(guards()).toHaveLength(guarded * 2);
    page.demo.stop();
    await advance(100);
    await played;
  });

  test('what the script asked for arrives first', async () => {
    const page = make_demo([
      async (demo) => {
        page.viz.hold = true;
        await demo.apply({ genes: ['G'] });
        await demo.say('Loaded', 1000);
      },
    ]);
    const played = page.demo.play();
    await advance(800);
    expect(page.viz.held).toHaveLength(1);

    page.demo.pause();
    await advance(5000);
    // Still loading: the visualization is not the visitor's yet.
    expect(page.demo.exploring()).toBe(false);
    expect(page.locked()).toEqual(LOCKED());
    page.viz.hold = false;
    page.viz.release();
    await advance(300);
    expect(page.locked()).toEqual(LOCKED());
    await advance(200);
    expect(page.demo.exploring()).toBe(true);
    expect(page.locked()).toEqual(UNLOCKED());
    expect(page.caption()).toBe('');

    page.demo.resume();
    await advance(400);
    expect(page.caption()).toBe('Loaded');
    await advance(3000);
    await played;
  });

  test('resumed and paused again before then: from that pause on', async () => {
    const page = make_demo(two_captions());
    const played = page.demo.play();
    await advance(1000);
    page.demo.pause();
    await advance(100);
    page.demo.resume();
    await advance(100);
    page.demo.pause();
    // 400 ms after the first pause, 200 after the second.
    await advance(250);
    expect(page.demo.exploring()).toBe(false);
    expect(page.locked()).toEqual(LOCKED());
    await advance(200);
    expect(page.demo.exploring()).toBe(true);
    page.demo.stop();
    await advance(100);
    await played;
  });

  test('Resume puts back what the visitor changed, then goes on', async () => {
    const said = [];
    const page = make_demo(two_captions(said));
    const played = page.demo.play();
    await advance(1100);
    expect(page.caption()).toBe('One');
    page.demo.pause();
    await advance(500);
    const left = copy(page.viz.settings);
    expect(left).toEqual({
      view: { target: [0, 0, 0], zoom: 2 },
      clusters: ['1'],
    });

    // The visitor zooms in, picks another cluster and types in the search box.
    visit(page, { view: { target: [40, 60, 0], zoom: 5 }, clusters: ['7'] });
    page.search.value = 'CD3E';
    const applied = page.viz.applied.length;
    // (The view takes a while to load again.)
    page.viz.hold = true;
    page.demo.resume();
    await advance(20);
    expect(page.demo.state()).toBe('resuming');
    expect(page.locked()).toEqual(LOCKED());
    expect(page.search.value).toBe('');
    expect(page.viz.applied).toHaveLength(applied + 1);
    expect(page.viz.applied[applied]).toEqual(left);
    // Pause waits with it: neither Pause nor Resume does anything meanwhile.
    expect(page.part('pause').getAttribute('aria-disabled')).toBe('true');
    page.part('pause').click();
    page.demo.pause();
    page.demo.resume();
    await advance(5000);
    expect(page.demo.state()).toBe('resuming');
    expect(page.viz.applied).toHaveLength(applied + 1);
    expect(page.caption()).toBe('One');
    expect(said).toEqual(['one']);

    page.viz.hold = false;
    page.viz.release();
    await advance(20);
    expect(page.demo.state()).toBe('playing');
    expect(page.part('pause').hasAttribute('aria-disabled')).toBe(false);
    expect(page.viz.settings).toEqual(left);
    // From where it paused: the caption's time goes on.
    expect(said).toEqual(['one']);
    await advance(1500);
    expect(said).toEqual(['one', 'two']);
    await advance(4000);
    await played;
    expect(said).toEqual(['one', 'two', 'end']);
  });

  test('a view that cannot be put back does not hold the demo', async () => {
    const said = [];
    const page = make_demo(two_captions(said));
    const played = page.demo.play();
    await advance(1100);
    page.demo.pause();
    await advance(500);
    visit(page, { clusters: ['7'] });
    page.viz.fail = () => true;
    page.demo.resume();
    await advance(20);
    expect(page.demo.state()).toBe('playing');
    expect(warn).toHaveBeenCalledWith(
      '[demo] could not put the view back',
      expect.any(Error)
    );
    page.viz.fail = null;
    await advance(6000);
    await played;
    expect(said).toEqual(['one', 'two', 'end']);
  });

  test('the × after exploring leaves the view as the visitor has it', async () => {
    const page = make_demo(two_captions());
    const played = page.demo.play();
    await advance(1100);
    page.demo.pause();
    await advance(500);
    visit(page, { view: { target: [40, 60, 0], zoom: 5 }, clusters: ['7'] });
    const applied = page.viz.applied.length;

    page.part('stop').click();
    await advance(100);
    await played;
    expect(page.demo.state()).toBe('idle');
    // Theirs: nothing is asked of the visualization, and it stays unlocked.
    expect(page.viz.applied).toHaveLength(applied);
    expect(page.viz.settings).toEqual({
      view: { target: [40, 60, 0], zoom: 5 },
      clusters: ['7'],
    });
    expect(page.locked()).toEqual(UNLOCKED());
    expect(page.caption()).toBe('');
    expect(page.bar()).toEqual(REPLAY_BAR);
  });

  test('the × on a paused view nobody changed puts it back as before the demo', async () => {
    const page = make_demo(two_captions());
    const played = page.demo.play();
    await advance(1100);
    page.demo.pause();
    await advance(500);
    expect(page.demo.exploring()).toBe(true);
    page.part('stop').click();
    await advance(100);
    await played;
    expect(page.viz.settings).toEqual({
      view: { target: [0, 0, 0], zoom: 0 },
      clusters: [],
    });
    expect(page.locked()).toEqual(UNLOCKED());
  });

  test('the × while the view is put back still stops the demo', async () => {
    const page = make_demo(two_captions());
    const played = page.demo.play();
    await advance(1100);
    page.demo.pause();
    await advance(500);
    visit(page, { clusters: ['7'] });
    page.viz.hold = true;
    page.demo.resume();
    await advance(20);
    expect(page.demo.state()).toBe('resuming');
    page.part('stop').click();
    await advance(100);
    // Locked until the view is back.
    expect(page.locked()).toEqual(LOCKED());
    page.viz.hold = false;
    page.viz.release();
    await advance(100);
    await played;
    expect(page.demo.state()).toBe('idle');
    expect(page.viz.settings).toEqual({
      view: { target: [0, 0, 0], zoom: 0 },
      clusters: [],
    });
    expect(page.locked()).toEqual(UNLOCKED());
    expect(page.part('pause').hasAttribute('aria-disabled')).toBe(false);
  });

  test('a step picked on the timeline while exploring plays from its own settings', async () => {
    const said = [];
    const page = make_demo([
      {
        topic: 'First',
        run: async (demo) => {
          await demo.apply({ clusters: ['1'] });
          await demo.say('One', 3000);
        },
      },
      {
        topic: 'Second',
        run: async (demo) => {
          said.push(copy(demo.settings().clusters));
          await demo.say('Two', 1000);
        },
      },
    ]);
    const played = page.demo.play();
    await advance(1100);
    page.demo.pause();
    await advance(500);
    visit(page, { clusters: ['7'] });

    const segments = [...page.part('progress').querySelectorAll('button')];
    segments[1].click();
    await advance(400);
    expect(page.demo.state()).toBe('playing');
    expect(page.locked()).toEqual(LOCKED());
    // Not what the visitor left, and not what the first step paused on: the
    // view that step starts from (it was not reached, so the first view).
    expect(said).toEqual([[]]);
    expect(page.caption()).toBe('Two');
    await advance(4000);
    await played;
  });
});

describe('hover: the script points at a place in the view', () => {
  // A view 600 by 400, 10 from the left of the page and 20 from its top.
  const make_hover_demo = (steps) => {
    const page = make_demo(steps);
    const box = {
      left: 10,
      top: 20,
      width: 600,
      height: 400,
      right: 610,
      bottom: 420,
    };
    page.el.getBoundingClientRect = () => box;
    const [canvas] = page.el.querySelectorAll('canvas');
    canvas.getBoundingClientRect = () => box;
    page.mouse = [];
    ['mousemove', 'mouseleave'].forEach((type) =>
      // Where a visualization listens: above its canvas.
      page.el.addEventListener(type, (event) =>
        page.mouse.push([
          event.type,
          event.target === canvas,
          event.clientX,
          event.clientY,
        ])
      )
    );
    page.dot = () => page.part('cursor').querySelector('.viz-demo-dot');
    return page;
  };

  test('a mouse rests there until the step ends', async () => {
    const page = make_hover_demo([
      async (demo) => {
        await demo.hover({ px: [100, 50] });
        await demo.say('A transcript', 1000);
      },
      (demo) => demo.say('Next', 1000),
    ]);
    const played = page.demo.play();
    // (The lock takes the visitor's pointer off the view first.)
    page.mouse.length = 0;
    await advance(1200);
    // On the view's own canvas, at the place on the page; it is not a
    // person's, so the lock lets it through.
    expect(page.mouse).toEqual([['mousemove', true, 110, 70]]);
    expect(page.locked()).toEqual(LOCKED());
    // The cursor is a ring around the place, which shows through it.
    expect(page.dot().style.fill).toBe('none');
    expect(page.part('cursor').style.opacity).toBe('1');

    await advance(1500);
    expect(page.caption()).toBe('Next');
    expect(page.mouse).toEqual([
      ['mousemove', true, 110, 70],
      ['mouseleave', true, 110, 70],
    ]);
    expect(page.dot().style.fill).not.toBe('none');
    await advance(3000);
    await played;
  });

  test('or until the script says', async () => {
    const page = make_hover_demo([
      async (demo) => {
        const leave = await demo.hover({ px: [100, 50] });
        await demo.wait(500);
        leave();
        // (Once is enough.)
        leave();
        await demo.wait(60000);
      },
    ]);
    const played = page.demo.play();
    // (The lock takes the visitor's pointer off the view first.)
    page.mouse.length = 0;
    await advance(1000);
    expect(page.mouse.map(([type]) => type)).toEqual(['mousemove']);
    await advance(600);
    expect(page.mouse.map(([type]) => type)).toEqual([
      'mousemove',
      'mouseleave',
    ]);
    expect(page.dot().style.fill).not.toBe('none');
    page.demo.stop();
    await advance(100);
    await played;
    expect(page.mouse).toHaveLength(2);
  });

  test('pointed at again after a pause, the visitor having moved their own mouse', async () => {
    const page = make_hover_demo([
      async (demo) => {
        await demo.hover({ px: [100, 50] });
        await demo.wait(60000);
      },
    ]);
    const played = page.demo.play();
    // (The lock takes the visitor's pointer off the view first.)
    page.mouse.length = 0;
    await advance(1200);
    page.demo.pause();
    await advance(500);
    expect(page.demo.exploring()).toBe(true);
    expect(page.mouse).toHaveLength(1);
    page.demo.resume();
    // The visitor's pointer is taken off the view (a tooltip it showed goes),
    // and the script's is back where it was.
    expect(page.mouse).toEqual([
      ['mousemove', true, 110, 70],
      ['mouseleave', true, 0, 0],
      ['mousemove', true, 110, 70],
    ]);
    // A stopped demo points at nothing.
    page.demo.stop();
    await advance(100);
    await played;
    expect(page.mouse[page.mouse.length - 1][0]).toBe('mouseleave');
    expect(page.dot().style.fill).not.toBe('none');
  });

  test('a place outside every view is not pointed at', async () => {
    const page = make_hover_demo([
      async (demo) => {
        await demo.hover({ px: [900, 50] });
        await demo.wait(500);
      },
    ]);
    const played = page.demo.play();
    // (The lock takes the visitor's pointer off the view first.)
    page.mouse.length = 0;
    await advance(3000);
    await played;
    expect(page.mouse).toEqual([]);
  });
});

describe('the ×: stopping a demo', () => {
  const zoomed_in = (page) => {
    // The visitor moved the view after the page loaded.
    page.viz.settings.view = { target: [50, 60, 0], zoom: 3 };
    page.viz.settings.clusters = ['7'];
    return copy(page.viz.settings);
  };

  test('played to its end, the view is as it first loaded', async () => {
    const page = make_demo([
      async (demo) => {
        await demo.apply({ clusters: ['1'] });
        await demo.view({ zoom: 2 }, 300);
      },
    ]);
    const initial = copy(page.viz.settings);
    zoomed_in(page);
    const played = page.demo.play();
    await advance(6000);
    await played;
    expect(page.viz.settings).toEqual(initial);
  });

  test('stopped while it plays, the view is as it was before the demo', async () => {
    const page = make_demo([
      async (demo) => {
        await demo.apply({ clusters: ['1'] });
        await demo.say('One', 60000);
      },
    ]);
    const before = zoomed_in(page);
    const played = page.demo.play();
    await advance(2500);
    expect(page.viz.settings.clusters).toEqual(['1']);
    expect(page.caption()).toBe('One');

    // Until the view is back, it stays locked and cannot be played again.
    page.viz.hold = true;
    page.part('stop').click();
    await advance(50);
    expect(page.demo.state()).toBe('restoring');
    expect(page.locked()).toEqual(LOCKED());
    expect(page.caption()).toBe('');
    page.demo.play();
    await advance(2000);
    expect(page.demo.state()).toBe('restoring');
    expect(page.locked()).toEqual(LOCKED());

    page.viz.hold = false;
    page.viz.release();
    await advance(50);
    await played;
    expect(page.viz.settings).toEqual(before);
    expect(page.demo.state()).toBe('idle');
    expect(page.locked()).toEqual(UNLOCKED());
  });

  test('stopped while paused', async () => {
    const page = make_demo([
      async (demo) => {
        await demo.apply({ clusters: ['1'] });
        await demo.say('One', 60000);
      },
    ]);
    const before = zoomed_in(page);
    const played = page.demo.play();
    await advance(2500);
    page.part('pause').click();
    await advance(3000);
    expect(page.demo.state()).toBe('paused');

    page.part('stop').click();
    await advance(50);
    await played;
    expect(page.viz.settings).toEqual(before);
    expect(page.demo.state()).toBe('idle');
    expect(page.locked()).toEqual(UNLOCKED());
    expect(page.part('pause').textContent).toBe('Pause');
    expect(page.caption()).toBe('');
  });

  test('stopped while the visualization loads: the load is not waited for', async () => {
    const said = [];
    const page = make_demo([
      async (demo) => {
        hold_answers();
        await demo.apply({ genes: ['G'] });
        said.push('loaded');
      },
    ]);
    function hold_answers() {
      page.viz.hold = true;
    }
    const before = copy(page.viz.settings);
    const played = page.demo.play();
    await advance(800);
    expect(page.viz.held.length).toBe(1);
    page.viz.hold = false;

    page.part('stop').click();
    await advance(50);
    await played;
    expect(said).toEqual([]);
    expect(page.demo.state()).toBe('idle');
    expect(page.locked()).toEqual(UNLOCKED());
    // The view is put back after whatever was still loading.
    expect(page.viz.applied[page.viz.applied.length - 1]).toEqual(before);
  });

  test('a demo plays again after it was stopped, from the first view', async () => {
    const said = [];
    const page = make_demo([
      async (demo) => {
        said.push(demo.settings().view.zoom);
        await demo.say('One', 60000);
      },
    ]);
    const before = zoomed_in(page);
    /* eslint-disable no-await-in-loop -- one play after the other */
    for (const plays of [1, 2]) {
      const played = page.demo.play();
      // (The camera goes to the first view before the script starts.)
      await advance(3000);
      expect(page.caption()).toBe('One');
      page.demo.stop();
      await advance(50);
      await played;
      // Each play starts from the view as it first loaded (zoom 0), and gives
      // back the visitor's.
      expect(said).toEqual(Array(plays).fill(0));
      expect(page.viz.settings).toEqual(before);
      expect(page.locked()).toEqual(UNLOCKED());
    }
    /* eslint-enable no-await-in-loop */
  });
});

describe('what a demo leaves behind', () => {
  test('outlines go when removed, with their step, and with a stopped demo', async () => {
    const outlines = (page) =>
      page.el.querySelectorAll('.viz-demo-outline').length;
    const page = make_demo([
      async (demo) => {
        const remove = demo.outline(page_panel());
        await demo.wait(300);
        remove();
        await demo.wait(600);
      },
      async (demo) => {
        // Left up: the step's end takes it.
        demo.outline(page_panel(), page_panel());
        await demo.wait(300);
      },
      async (demo) => {
        demo.outline(page_panel());
        await demo.say('Three', 60000);
      },
    ]);
    function page_panel() {
      return page.panel;
    }
    const played = page.demo.play();
    await advance(700);
    expect(outlines(page)).toBe(1);
    await advance(700);
    expect(outlines(page)).toBe(0);
    await advance(300);
    expect(outlines(page)).toBe(2);
    await advance(500);
    expect(page.caption()).toBe('Three');
    expect(outlines(page)).toBe(1);

    page.demo.stop();
    await advance(50);
    await played;
    expect(outlines(page)).toBe(0);
    expect(page.el.querySelector('.viz-demo-cursor').style.opacity).toBe('0');
  });

  test('a step that fails is skipped, and the demo still ends cleanly', async () => {
    const said = [];
    const page = make_demo([
      async (demo) => {
        demo.outline(page_panel());
        await demo.type(page_search(), 'ab');
        throw new Error('a control was not found');
      },
      async (demo) => {
        said.push('second');
        await demo.say('Two', 500);
      },
    ]);
    function page_panel() {
      return page.panel;
    }
    function page_search() {
      return page.search;
    }
    const initial = copy(page.viz.settings);
    const played = page.demo.play();
    await advance(8000);
    await played;
    expect(error).toHaveBeenCalledWith('[demo]', expect.any(Error));
    expect(said).toEqual(['second']);
    expect(page.search.value).toBe('');
    expect(page.el.querySelectorAll('.viz-demo-outline')).toHaveLength(0);
    expect(page.demo.state()).toBe('idle');
    expect(page.locked()).toEqual(UNLOCKED());
    expect(page.viz.settings).toEqual(initial);
  });

  test('a view that cannot be put back is still unlocked', async () => {
    const page = make_demo([(demo) => demo.say('One', 60000)]);
    const played = page.demo.play();
    await advance(1000);
    page.viz.fail = () => true;
    page.demo.stop();
    await advance(50);
    await played;
    expect(warn).toHaveBeenCalledWith(
      '[demo] could not restore the view',
      expect.any(Error)
    );
    expect(page.demo.state()).toBe('idle');
    expect(page.locked()).toEqual(UNLOCKED());
    expect(page.bar()).toEqual(REPLAY_BAR);
  });

  test('a change the visualization refuses does not end the demo', async () => {
    const said = [];
    const page = make_demo([
      async (demo) => {
        await demo.apply({ genes: ['NOT_A_GENE'] });
        said.push('went on');
      },
    ]);
    page.viz.fail = (changes) => Boolean(changes.genes);
    const played = page.demo.play();
    await advance(3000);
    await played;
    expect(said).toEqual(['went on']);
    expect(warn).toHaveBeenCalled();
    expect(page.locked()).toEqual(UNLOCKED());
  });

  test('what was typed is cleared when its step is stopped, not when searched', async () => {
    const page = make_demo([
      async (demo) => {
        await demo.type(page_search(), 'TRAC, CD8A', { ms: 10 });
        await demo.apply({ genes: ['TRAC', 'CD8A'] });
      },
      async (demo) => {
        await demo.type(page_search(), 'AQP2', { ms: 1000 });
      },
    ]);
    function page_search() {
      return page.search;
    }
    const played = page.demo.play();
    await advance(2000);
    // Searched for: the visualization's to show (here it stays as typed).
    expect(page.search.value).toBe('TRAC, CD8A');
    await advance(2500);
    expect(page.search.value).toMatch(/^AQ?P?2?$/);
    expect(page.search.value).not.toBe('');
    page.demo.stop();
    await advance(50);
    await played;
    expect(page.search.value).toBe('');
  });

  test('a control out of sight in a narrow panel is scrolled to, and the panel put back', async () => {
    const page = make_demo([
      async (demo) => {
        await demo.click(page_search());
        await demo.say('One', 60000);
      },
    ]);
    function page_search() {
      return page.search;
    }
    // A panel 300 px wide whose search box is 200 px past its right edge.
    page.panel.style.overflowX = 'auto';
    Object.defineProperty(page.panel, 'scrollWidth', { value: 600 });
    Object.defineProperty(page.panel, 'clientWidth', { value: 300 });
    const box = (left, right) => () => ({
      left,
      right,
      top: 0,
      bottom: 20,
      width: right - left,
      height: 20,
    });
    page.panel.getBoundingClientRect = box(0, 300);
    page.search.getBoundingClientRect = box(420, 500);
    page.panel.scrollLeft = 12;

    const played = page.demo.play();
    await advance(1500);
    // Far enough that its right edge is in the panel, with a little room.
    expect(page.panel.scrollLeft).toBe(12 + 500 - 300 + 8);
    page.demo.stop();
    await advance(50);
    await played;
    expect(page.panel.scrollLeft).toBe(12);
  });

  test('remove() takes the demo off the page', async () => {
    const page = make_demo([(demo) => demo.say('One', 60000)]);
    page.demo.play();
    await advance(1000);
    page.demo.remove();
    await advance(100);
    expect(page.el.querySelector('.viz-demo')).toBeNull();
    expect(page.el.querySelector('.viz-demo-bar')).toBeNull();
    expect(page.el.querySelector('.viz-demo-blocker')).toBeNull();
    expect(page.panel.hasAttribute('inert')).toBe(false);
    expect(page.el.getAttribute('aria-busy')).toBeNull();
  });
});
