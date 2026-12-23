/* eslint-disable no-await-in-loop -- a script's steps, and the frames of what
   each animates, happen one after another */
/* eslint-disable no-console -- a script that fails says so in the console; the
   demo goes on */
// A guided demo over a live visualization, after Clustergrammer's
// (https://github.com/MaayanLab/clustergrammer/tree/master/src/demo): a
// transparent play button over the view. The docs' demos are scripts written
// for it (docs/assets/js); a Landscape's tour is one made of its stops
// (ui/tour.js, ui/tour_control.js). Pressing it plays a script of captions
// and actions on the visualization itself, then gives the view back as it was.
// The large button is an invitation: once pressed it is gone for good, and
// after the demo a small Replay button at the lower right of the view plays it
// again.
//
//   add_demo(el, viz, [
//     async (demo) => {
//       await demo.say('Zoom and pan by\nscrolling and dragging', 4000);
//     },
//     async (demo) => {
//       await demo.click('select.reorder-dropdown-row');
//       await demo.apply({ order: { row: 'rank' } });
//     },
//   ]);
//
// A script is a list of steps; a bar along the bottom of the view grows a
// segment a step, with a Pause button (Resume, once paused) and an × that
// stops the demo. Once a demo has played, what is left of the bar is the
// Replay button, at the lower right of the view; pointing at it (or reaching it
// with the keyboard) unfolds the timeline beside it, where a click on a segment
// plays the demo from that step. A dot, like a cursor, shows each click, drag,
// pan and zoom
// where a person would make it. `viz` is what a standalone entry point returns
// (celldega.clustergram, ...): the demo drives it with `apply_state`, the same
// settings a saved view holds, so a script names what to show, not where to
// click.
//
// A demo starts from the view as it first loaded (the visitor may have zoomed
// in). While it plays, and until the view is back after it, the visualization
// takes no input: no click, drag, scroll, pinch, touch or key reaches it, only
// the script does. Paused, the visualization is the visitor's to explore, as
// the demo left it: Resume asks it for its settings (`get_replay_state`), puts
// back the ones the visitor changed (`apply_state`), and goes on from where the
// demo paused. The × alone stops a demo (a click on the view or Escape does
// not): the view then returns to what it was before the demo, unless the
// visitor changed it during a pause (it is theirs then, and stays). A demo
// that plays to its end leaves the view as it first loaded.

import { make_note } from './demo_note';

const SVG = 'http://www.w3.org/2000/svg';
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';

// The play button and captions, as Clustergrammer drew them.
const BUTTON_RADIUS = 45;
const BUTTON_PATH = 'M-15,-22 l 40,22 l -40,22 z';
const BUTTON_FADE_MS = 500;
// How opaque the play button is until it is pointed at (then it is solid):
// the view shows through it. (Clustergrammer's was 0.5.)
const BUTTON_OPACITY = '0.75';
const CAPTION_FADE_MS = 250;
const CAPTION_LINE = 1.3; // line height, in font sizes
const CAPTION_SIZE = 26;
// The cursor: a dot that glides to what the demo uses next, a ring at each
// click (growing as the dot zooms in, shrinking as it zooms out), larger while
// it holds a drag, and gone after a moment's rest.
const DOT_COLOR = '#007f00';
const DOT_RADIUS = 7;
const DOT_HELD_RADIUS = 10;
// Pointing at something small (demo.hover), the dot is a ring around it.
const DOT_RING_RADIUS = 12;
const RING_RADIUS = 24;
const RING_MS = 500;
const ZOOM_RING_EVERY_MS = 380;
const GLIDE_MS = 500;
const CLICK_HOLD_MS = 400;
const DOT_REST_MS = 1200;
// The progress bar: its height, and how long a step is expected to take unless
// it says (`ms`): its segment grows toward full over that, then fills when the
// step ends.
const BAR_HEIGHT = 34;
const STEP_GUESS_MS = 9000;
// After a demo, the bar is as wide as its Replay button; with its timeline
// unfolded, this wide (the view's width, in a narrower view).
const REPLAY_BAR_WIDTH = 90;
const TIMELINE_BAR_WIDTH = 300;
// The name of the step a segment is for, above it: at most this wide, and
// under a picture of the step (a tour stop's thumbnail) this large.
const TIP_WIDTH = 280;
const TIP_PICTURE = 120;
// How long after a tap the mouse events a browser makes of it may come.
const TAP_MOUSE_MS = 1500;
// A dragged slider moves in steps this far apart.
const DRAG_FRAME_MS = 40;
// An outline around what a caption is about (demo.outline).
const OUTLINE_COLOR = '#d97706';
const OUTLINE_FADE_MS = 300;
// A caption is set smaller in a narrow view, down to this size, and wrapped.
const CAPTION_MIN_SIZE = 15;
const CAPTION_FULL_WIDTH = 640;
// How often demo.until looks.
const UNTIL_EVERY_MS = 100;
// A paused demo gives the visualization to the visitor this long after what
// the script last asked of it has arrived: what follows an answer by itself (a
// slider sliding to a selection's size) is over by then, and is not taken for
// the visitor's doing.
const HAND_OVER_MS = 400;
// What a person can do to a visualization: none of it reaches one while its
// demo plays, is paused, or puts the view back.
const USER_INPUT = [
  'wheel',
  'pointerdown',
  'pointermove',
  'pointerup',
  'pointercancel',
  'mousedown',
  'mousemove',
  'mouseup',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
  'dragstart',
  'touchstart',
  'touchmove',
  'touchend',
  'touchcancel',
  'gesturestart',
  'gesturechange',
  'gestureend',
  'keydown',
  'keypress',
  'keyup',
];

/** Thrown inside a script when its demo is stopped. */
class Stopped extends Error {}

const svg_el = (name, attrs = {}, style = {}) => {
  const el = document.createElementNS(SVG, name);
  Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, value));
  Object.assign(el.style, style);
  return el;
};

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** `a` toward `b` by `t`: numbers, or lists of numbers. */
const mix = (a, b, t) =>
  Array.isArray(a)
    ? a.map((value, i) => value + ((b?.[i] ?? value) - value) * t)
    : a + (b - a) * t;

/** Settings without the ones a saved view leaves empty. */
const defined = (settings) =>
  Object.fromEntries(
    Object.entries(settings || {}).filter(([, value]) => value != null)
  );

/** The mean of a zoom: a number, or one per axis (a Clustergram's). */
const mean_zoom = (zoom) =>
  Array.isArray(zoom)
    ? zoom.reduce((sum, value) => sum + value, 0) / zoom.length
    : Number(zoom) || 0;

/** How many pixels a zoom draws a unit of the world as, along an axis. */
const zoom_scale = (zoom, axis) =>
  2 ** (Array.isArray(zoom) ? zoom[axis] : Number(zoom) || 0);

/**
 * The target of a view at `zoom` that keeps the world points `fixed` ([x, y];
 * null along an axis whose target is `target`'s) where the view `from` shows
 * them: what scrolling at a pointer does to the place under it.
 */
const target_about = (fixed, from, zoom, target) =>
  target.map((value, axis) =>
    fixed[axis] == null
      ? value
      : fixed[axis] -
        ((fixed[axis] - from.target[axis]) * zoom_scale(from.zoom, axis)) /
          zoom_scale(zoom, axis)
  );

const pointer = (type) =>
  typeof PointerEvent === 'function'
    ? new PointerEvent(type, { bubbles: true })
    : new Event(type, { bubbles: true });

/**
 * A button of a demo's bar, labeled with a word: heavy black on white, as its
 * Pause and Replay are (and the controls of a tour being made).
 * @param {string} name - Its class.
 * @returns {HTMLButtonElement}
 */
export const bar_button = (name) => {
  const made = document.createElement('button');
  made.className = name;
  made.type = 'button';
  Object.assign(made.style, {
    flex: '0 0 auto',
    minWidth: '78px',
    height: '24px',
    padding: '0 8px',
    border: '2px solid black',
    borderRadius: '3px',
    background: 'white',
    color: 'black',
    fontFamily: FONT,
    fontWeight: '900',
    fontSize: '13px',
    lineHeight: '1',
    cursor: 'pointer',
  });
  return made;
};

/**
 * Add a demo to a visualization.
 *
 * @param {HTMLElement} el - The element the visualization was rendered in.
 * @param {object} viz - The visualization, with `apply_state(changes)` and
 *   `get_replay_state()` (its settings: the demo starts from them as they are
 *   now, and gives the view back as it was when the demo started).
 * @param {Array<(demo: object, viz: object) => Promise<void>>|Function} script -
 *   The demo's steps, each awaiting the methods of `demo` (`say`, `wait`,
 *   `until`, `click`, `hover`, `type`, `drag`, `outline`, `apply`, `view`), in
 *   order; or
 *   one function. The progress bar has a segment for each: a step may be
 *   `{topic, run, ms}`, its name there and how long it is expected to take. A
 *   step waits through those methods only: they are what a pause holds and the
 *   × ends.
 * @param {object} [options]
 * @param {{left?: number, top?: number, right?: number, bottom?: number}}
 *   [options.inset] - The part of the canvas the button is centered on and
 *   captions sit in, as margins in px (a Clustergram's labels and dendrograms).
 * @param {{left?: number, top?: number, right?: number, bottom?: number}}
 *   [options.caption_inset] - Other margins for the captions alone, where they
 *   would hide what they are about (the button stays centered on `inset`).
 * @param {number} [options.caption_size=26] - Caption font size in px.
 * @param {number} [options.pace=1] - Stretches the script's waits, captions,
 *   camera moves and drags (2 plays it at half speed).
 * @param {HTMLElement} [options.frame] - What the button, captions and bar are
 *   placed over (the inset taken from it): by default the largest canvas in
 *   `el`; `el` itself for a demo across several linked views.
 * @param {boolean} [options.cursor=true] - Whether a dot shows each click, drag
 *   and camera move where a person would make it (a tour has none).
 * @param {boolean} [options.whole_steps=false] - Each step sets the whole view
 *   it shows (a tour's stops): a play starts from the view as it is, not from
 *   the view as it first loaded, and a jump to a step puts nothing back first.
 * @param {'initial'|'before'} [options.restore='initial'] - The view a demo
 *   that played to its end leaves: as it first loaded, or as it was when the
 *   play button was pressed.
 * @param {string} [options.noun='demo'] - What its controls call it ('tour').
 * @param {string} [options.title] - The play button's tooltip ("glomeruli
 *   tour"), and `options.label`, what it is called for a screen reader.
 * @param {string} [options.part='Part'] - What the timeline calls a step
 *   without a topic ('Stop').
 * @param {boolean} [options.open=false] - The bar stays along the bottom of
 *   the view, with its timeline, while no demo plays, and there is no large
 *   play button and no Replay: a script being made (a tour being edited). Its
 *   maker's own controls are `options.extras`.
 * @param {{before?: HTMLElement[], after?: HTMLElement[]}} [options.extras] -
 *   Controls of an open bar, left and right of its timeline, shown while no
 *   demo plays.
 * @param {(index: number) => void} [options.on_pick] - Called with a step's
 *   index when its segment is clicked while no demo plays, in place of playing
 *   the demo from it.
 * @param {boolean} [options.pause_on_pick=false] - A segment clicked while the
 *   demo plays pauses it, as the Pause button does: the segment of the step
 *   playing where it is (clicked again, it resumes), another once its step's
 *   view has arrived (see `demo.arrived`). Without it, a click on a segment
 *   plays on from its step.
 * @param {(bar: {playing: boolean}) => void} [options.on_dress] - Called when
 *   what the bar holds changes: a demo started or ended, or its steps changed.
 * @returns {{play: (from?: number) => Promise<void>, pause: () => void,
 *   resume: () => void, stop: () => void, remove: () => void,
 *   state: () => string, exploring: () => boolean,
 *   set_steps: (script: Array|Function) => void,
 *   segments: () => Array<{button: HTMLElement, track: HTMLElement}>,
 *   timeline: HTMLElement, bar: HTMLElement, quiet: (index: number) => void,
 *   note: () => object}} `play(from)` plays the
 *   demo from the step at that index (from the first without one). `state()`
 *   is 'idle', 'playing', 'paused', 'resuming' (a paused demo's view being put
 *   back where it paused) or 'restoring' (the view being put back after the
 *   demo). `exploring()` says whether a paused demo's visualization takes the
 *   visitor's input. `set_steps` replaces the script while no demo plays;
 *   `segments()` are its steps' parts of the `timeline`; `note()` is the held
 *   caption (see `demo.caption`), for a maker to show a step's caption in.
 */
export const add_demo = (
  el,
  viz,
  script,
  {
    inset = {},
    caption_inset = inset,
    caption_size = CAPTION_SIZE,
    pace = 1,
    frame = null,
    cursor = true,
    whole_steps = false,
    restore = 'initial',
    noun = 'demo',
    title: button_title = null,
    label: button_label = null,
    part: part_name = 'Part',
    open = false,
    extras = {},
    on_pick = null,
    pause_on_pick = false,
    on_dress = null,
  } = {}
) => {
  if (getComputedStyle(el).position === 'static')
    el.style.position = 'relative';
  // The demo's parts stack over the visualization and nothing else: scrolled
  // up the page, the play button passes under the page's header, not over it.
  el.style.isolation = 'isolate';
  const as_steps = (given) =>
    (Array.isArray(given) ? given : [given]).map((step) =>
      typeof step === 'function' ? { topic: '', run: step } : step
    );
  // (Replaced by set_steps: a script being made.)
  let steps = as_steps(script);
  const slow = (ms) => ms * pace;
  // How long a step is expected to take (`ms` of a step, where it says).
  const guess = (index) => slow(steps[index]?.ms ?? STEP_GUESS_MS);
  // The view as it first loaded: each demo starts from it.
  const initial = viz.get_replay_state();

  // Over the visualization: drawn on, but clicked through, except the button.
  const svg = svg_el(
    'svg',
    { class: 'viz-demo', 'aria-hidden': 'true' },
    {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      zIndex: '20',
      overflow: 'visible',
    }
  );
  // Over the whole element (every view of a demo across linked views) while a
  // demo plays, is paused, or puts the view back: a pointer finds it, not the
  // visualization under it. See lock.
  const blocker = document.createElement('div');
  blocker.className = 'viz-demo-blocker';
  blocker.setAttribute('aria-hidden', 'true');
  Object.assign(blocker.style, {
    position: 'absolute',
    inset: '0',
    zIndex: '19',
    display: 'none',
    cursor: 'default',
    touchAction: 'none',
  });

  // How far the demo has got, a segment a step, a button to pause it and an ×
  // to stop it: drawn as the captions are, heavy black on a white band. After
  // a demo, the button that plays it again (see dress_bar).
  const bar = document.createElement('div');
  bar.className = 'viz-demo-bar';
  bar.setAttribute('role', 'group');
  bar.setAttribute(
    'aria-label',
    `${noun[0].toUpperCase()}${noun.slice(1)} controls`
  );
  Object.assign(bar.style, {
    position: 'absolute',
    zIndex: '21',
    display: 'none',
    alignItems: 'center',
    gap: '12px',
    height: `${BAR_HEIGHT}px`,
    boxSizing: 'border-box',
    fontFamily: FONT,
    fontWeight: '900',
    fontSize: '16px',
    color: 'black',
    opacity: '0',
    transition: 'opacity 300ms',
  });
  const segments = document.createElement('div');
  segments.className = 'viz-demo-progress';
  Object.assign(segments.style, {
    flex: '1 1 auto',
    display: 'flex',
    alignSelf: 'stretch',
    gap: '4px',
  });
  // The topic of the segment under the pointer, above it.
  const tip = document.createElement('div');
  tip.className = 'viz-demo-topic';
  Object.assign(tip.style, {
    position: 'absolute',
    bottom: `${BAR_HEIGHT + 4}px`,
    display: 'none',
    padding: '3px 8px',
    background: 'rgba(255, 255, 255, 0.92)',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.25)',
    whiteSpace: 'nowrap',
    fontSize: '14px',
    pointerEvents: 'none',
    transform: 'translateX(-50%)',
    maxWidth: `${TIP_WIDTH}px`,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  });
  const counter = document.createElement('span');
  counter.className = 'viz-demo-counter';
  Object.assign(counter.style, {
    minWidth: '44px',
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums',
  });
  // Plays the demo again, once it has played (the large play button is gone
  // then): in the bar while no demo plays, where Pause is while one does.
  const replay_button = bar_button('viz-demo-replay');
  replay_button.textContent = 'Replay';
  replay_button.title = `Play the ${noun} again`;
  replay_button.setAttribute('aria-label', replay_button.title);
  let played = false;
  // Pause, and once paused Resume.
  const pause_button = bar_button('viz-demo-pause');
  const label_pause = (paused) => {
    pause_button.textContent = paused ? 'Resume' : 'Pause';
    pause_button.title = paused
      ? `Resume the ${noun} where it paused`
      : `Pause the ${noun}`;
    pause_button.setAttribute('aria-label', pause_button.title);
    pause_button.style.background = paused ? 'black' : 'white';
    pause_button.style.color = paused ? 'white' : 'black';
  };
  label_pause(false);
  const close = document.createElement('button');
  close.className = 'viz-demo-stop';
  close.type = 'button';
  close.textContent = '×';
  close.title = `Stop the ${noun}`;
  close.setAttribute('aria-label', `Stop the ${noun}`);
  Object.assign(close.style, {
    flex: '0 0 auto',
    border: 'none',
    background: 'transparent',
    color: 'black',
    fontFamily: FONT,
    fontWeight: '900',
    fontSize: '26px',
    lineHeight: '1',
    padding: '0 6px 3px',
    cursor: 'pointer',
  });
  // An open bar's own controls (its maker's), beside the timeline.
  const extra_parts = [...(extras.before || []), ...(extras.after || [])];
  bar.append(
    ...(extras.before || []),
    segments,
    ...(extras.after || []),
    counter,
    replay_button,
    pause_button,
    close,
    tip
  );
  el.append(blocker, svg, bar);
  // The demo's own parts of the element: the rest is the visualization.
  const own = [blocker, svg, bar];
  // One demo at a time. Its clock stands still while it is paused, so that a
  // caption, a camera move, a drag and the progress bar go on from where they
  // stopped: what the script waits on is counted on it (see sleep).
  let run = null;
  let paused_at = null;
  let paused_for = 0;
  const now = () => (paused_at ?? performance.now()) - paused_for;

  // The largest canvas, in the element's pixels (the whole element without one).
  const canvas_box = () => {
    const box = el.getBoundingClientRect();
    const canvas = frame
      ? frame.getBoundingClientRect()
      : [...el.querySelectorAll('canvas')]
          .map((each) => each.getBoundingClientRect())
          .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const view = canvas?.width ? canvas : box;
    return {
      left: view.left - box.left,
      top: view.top - box.top,
      width: view.width,
      height: view.height,
    };
  };
  // The area of the view: the canvas, less the inset (or other margins).
  const area = (margins = inset) => {
    const view = canvas_box();
    return {
      left: view.left + (margins.left || 0),
      top: view.top + (margins.top || 0),
      width: view.width - (margins.left || 0) - (margins.right || 0),
      height: view.height - (margins.top || 0) - (margins.bottom || 0),
    };
  };
  // The held caption (demo.caption): made when a script first asks for one,
  // or a maker does (a tour's stop being captioned). Opening its details
  // pauses the demo, and closing them resumes it (see hooks.details).
  const hooks = { details: () => {}, arrived: () => {} };
  let note = null;
  const held_note = () => {
    if (note) return note;
    note = make_note({
      area: () => area(caption_inset),
      caption_size,
      on_details: (opened) => hooks.details(opened),
    });
    el.append(note.el);
    own.push(note.el);
    return note;
  };
  // The bar after a demo: its timeline shows while the pointer is on the bar,
  // or the keyboard is.
  let pointed = false;
  let keyed = false;
  const keyboard_within = () => {
    try {
      return Boolean(bar.querySelector(':focus-visible'));
    } catch {
      return bar.contains(document.activeElement);
    }
  };
  // The bar: along the bottom of the view while a demo plays; after one, at
  // its lower right, as small as it can be, so that the view shows beside it.
  const place_bar = () => {
    const { left, top, width, height } = canvas_box();
    const unfolded = pointed || keyed;
    const wide =
      run || open
        ? width
        : Math.min(width, unfolded ? TIMELINE_BAR_WIDTH : REPLAY_BAR_WIDTH);
    Object.assign(bar.style, {
      left: `${left + width - wide}px`,
      top: `${top + height - BAR_HEIGHT}px`,
      width: `${wide}px`,
    });
  };
  // What the bar holds. While a demo plays: the timeline, how far the demo has
  // got, Pause and the ×, on a white band. After one: Replay alone, and the
  // timeline on a band beside it when pointed at. Before the first: nothing
  // (the large play button is the way in). An open bar (a script being made)
  // is there while no demo plays too, along the view, with its timeline and
  // its maker's controls in place of Replay.
  const dress_bar = () => {
    const playing = Boolean(run);
    const unfolded = playing || open || pointed || keyed;
    bar.style.display = playing || played || open ? 'flex' : 'none';
    const idle = open ? extra_parts : [replay_button];
    const hidden_idle = open ? [replay_button] : extra_parts;
    const [come, go] = playing
      ? [
          [counter, pause_button, close],
          [replay_button, ...extra_parts],
        ]
      : [idle, [counter, pause_button, close, ...hidden_idle]];
    come.forEach((part) => {
      part.style.display = '';
    });
    // The keyboard, on a button that goes, moves to the one in its place
    // first: Replay becomes Pause, and Pause or the × becomes Replay.
    if (go.includes(document.activeElement))
      (playing ? pause_button : idle[0])?.focus?.({ preventScroll: true });
    go.forEach((part) => {
      part.style.display = 'none';
    });
    segments.style.display = unfolded ? 'flex' : 'none';
    Object.assign(bar.style, {
      padding: unfolded ? '0 6px 0 14px' : '0 6px',
      background: unfolded ? 'rgba(255, 255, 255, 0.9)' : 'transparent',
      borderTopLeftRadius: playing || open ? '0' : '4px',
    });
    if (!unfolded) tip.style.display = 'none';
    place_bar();
    on_dress?.({ playing });
  };
  // A tap is not pointing: the mouse events a browser makes of one are passed
  // over, or the timeline would stay unfolded on a phone, with nothing to
  // move off it.
  let tapped_at = -Infinity;
  bar.addEventListener(
    'touchstart',
    () => {
      tapped_at = performance.now();
    },
    { passive: true }
  );
  bar.addEventListener('mouseenter', () => {
    if (performance.now() - tapped_at < TAP_MOUSE_MS) return;
    pointed = true;
    dress_bar();
  });
  bar.addEventListener('mouseleave', () => {
    pointed = false;
    dress_bar();
  });
  bar.addEventListener('focusin', () => {
    keyed = keyboard_within();
    dress_bar();
  });
  bar.addEventListener('focusout', (event) => {
    keyed = keyed && bar.contains(event.relatedTarget);
    dress_bar();
  });
  // A segment for each step (see build_segments): its fill, and its parts.
  let fills = [];
  let parts = [];
  // The step whose segment names nothing when pointed at (see `quiet`).
  let quiet_index = -1;

  // The segment growing now, and when (on the demo's clock) it started.
  let growing_fill = null;
  let growing_since = 0;
  let growing_for = slow(STEP_GUESS_MS);
  const progress = (done, playing = false) => {
    counter.textContent = `${Math.min(done + 1, steps.length)} / ${steps.length}`;
    growing_fill = null;
    fills.forEach((fill, index) => {
      const growing = playing && index === done;
      // Toward full while its step plays; full at once when it ends.
      fill.style.transition = growing
        ? `width ${guess(index)}ms cubic-bezier(0.2, 0.6, 0.35, 1)`
        : 'width 250ms';
      fill.style.background = index < done ? 'black' : 'rgba(0, 0, 0, 0.7)';
      fill.style.width = index < done ? '100%' : growing ? '90%' : '0%';
      if (growing) {
        growing_fill = fill;
        growing_since = now();
        growing_for = guess(index);
      }
    });
  };
  // A paused demo's segment stands still where it got to, and grows on from
  // there when the demo resumes.
  const hold_progress = () => {
    const fill = growing_fill;
    if (!fill) return;
    const track = fill.parentElement.getBoundingClientRect().width;
    const share = track
      ? fill.getBoundingClientRect().width / track
      : 0.9 * Math.min(1, (now() - growing_since) / growing_for);
    fill.style.transition = 'none';
    fill.style.width = `${(100 * Math.min(share, 0.9)).toFixed(2)}%`;
  };
  const grow_progress = () => {
    const fill = growing_fill;
    if (!fill) return;
    const left = Math.max(300, growing_for - (now() - growing_since));
    fill.getBoundingClientRect(); // so the change below transitions
    fill.style.transition = `width ${left}ms cubic-bezier(0.2, 0.6, 0.35, 1)`;
    fill.style.width = '90%';
  };

  // The play button.
  const button = svg_el(
    'g',
    {
      class: 'viz-demo-play',
      role: 'button',
      tabindex: '0',
      'aria-label': button_label || 'Play a demo of this visualization',
    },
    {
      pointerEvents: 'all',
      cursor: 'pointer',
      transition: `opacity ${BUTTON_FADE_MS}ms`,
      outline: 'none',
    }
  );
  const circle = svg_el(
    'circle',
    { r: BUTTON_RADIUS },
    {
      fill: 'white',
      stroke: 'black',
      strokeWidth: '3px',
      opacity: BUTTON_OPACITY,
    }
  );
  const triangle = svg_el(
    'path',
    { d: BUTTON_PATH },
    { fill: 'black', opacity: BUTTON_OPACITY }
  );
  const title = svg_el('title');
  title.textContent = button_title || 'Play a demo';
  button.append(title, circle, triangle);
  svg.append(button);
  const lit = (on) => {
    circle.style.opacity = on ? '1' : BUTTON_OPACITY;
    triangle.style.opacity = on ? '1' : BUTTON_OPACITY;
    triangle.style.fill = on ? 'red' : 'black';
  };
  // Scrolling over the button, or over the bar while no demo plays, zooms the
  // view under it, as anywhere else.
  const scroll_through = (part, shown) =>
    part.addEventListener(
      'wheel',
      (event) => {
        if (run) return;
        part.style.pointerEvents = 'none';
        const below = document.elementFromPoint(event.clientX, event.clientY);
        part.style.pointerEvents = shown;
        if (!below || below === event.target) return;
        event.preventDefault();
        below.dispatchEvent(new WheelEvent('wheel', event));
      },
      { passive: false }
    );
  scroll_through(button, 'all');
  scroll_through(bar, '');
  button.addEventListener('mouseenter', () => lit(true));
  button.addEventListener('mouseleave', () => lit(false));
  button.addEventListener('focus', () => lit(true));
  button.addEventListener('blur', () => lit(false));
  const place_button = () => {
    const { left, top, width, height } = area();
    button.setAttribute(
      'transform',
      `translate(${left + width / 2}, ${top + height / 2})`
    );
  };
  const show_button = (shown) => {
    button.style.opacity = shown ? '1' : '0';
    button.style.pointerEvents = shown ? 'all' : 'none';
  };

  // The caption: lines of bold text, each on a white band.
  const caption = svg_el(
    'g',
    { class: 'viz-demo-caption' },
    { opacity: '0', transition: `opacity ${CAPTION_FADE_MS}ms` }
  );
  svg.append(caption);
  // A line of a caption, in the caption's type.
  const caption_line = (text, size, y = 0) => {
    const words = svg_el(
      'text',
      { y },
      {
        fontFamily: FONT,
        fontWeight: '900',
        fontSize: `${size}px`,
        fill: 'black',
      }
    );
    words.textContent = text;
    return words;
  };
  // The caption's lines, broken further where one is wider than `width`.
  const wrapped = (text, size, width) => {
    const probe = caption_line('', size);
    caption.append(probe);
    const fits = (line) => {
      probe.textContent = line;
      // (Nothing to measure with: a view not laid out.)
      return (
        typeof probe.getComputedTextLength !== 'function' ||
        probe.getComputedTextLength() <= width
      );
    };
    const lines = String(text)
      .split('\n')
      .flatMap((line) => {
        const broken = [];
        let current = '';
        line.split(' ').forEach((word) => {
          const longer = current ? `${current} ${word}` : word;
          if (current && !fits(longer)) {
            broken.push(current);
            current = word;
          } else current = longer;
        });
        return [...broken, current];
      });
    probe.remove();
    return lines;
  };
  const write = (text) => {
    const { left, top, width } = area(caption_inset);
    caption.replaceChildren();
    // Smaller in a narrow view, and wrapped to it.
    const size = Math.round(
      Math.max(
        Math.min(CAPTION_MIN_SIZE, caption_size),
        Math.min(caption_size, (caption_size * width) / CAPTION_FULL_WIDTH)
      )
    );
    const pad = Math.round(size / 2);
    caption.setAttribute(
      'transform',
      `translate(${left + 2 * pad}, ${top + 2 * pad + size})`
    );
    wrapped(text, size, Math.max(width - 4 * pad, 4 * size)).forEach(
      (line, index) => {
        const words = caption_line(line, size, index * size * CAPTION_LINE);
        caption.append(words);
        const box = words.getBBox();
        const band = svg_el(
          'rect',
          {
            x: -pad,
            y: box.y,
            width: box.width + 2 * pad,
            height: box.height,
          },
          { fill: 'white', opacity: '0.9' }
        );
        caption.insertBefore(band, words);
      }
    );
  };

  // `stop`, or a jump to another step, rejects whatever the script is waiting
  // on (and anything it waits on next); a pause holds it.
  const halted = () => !run || run.stopped || run.jump != null;
  // After `ms` of the demo's time (not counted while it is paused), unless
  // cancelled first: {cancel, hold, go}, kept in `run.waits`.
  const timer = (ms, done) => {
    let left = ms;
    let started = 0;
    let id = null;
    const wait = {
      cancel: () => {
        clearTimeout(id);
        run?.waits.delete(wait);
      },
      hold: () => {
        if (id === null) return;
        clearTimeout(id);
        id = null;
        left -= performance.now() - started;
      },
      go: () => {
        if (id !== null) return;
        started = performance.now();
        id = setTimeout(
          () => {
            run?.waits.delete(wait);
            done();
          },
          Math.max(0, left)
        );
      },
    };
    run.waits.add(wait);
    if (!run.paused) wait.go();
    return wait;
  };
  // Resolves after `ms` of the demo's time: never while it is paused, so a
  // script that waits (and every method of `demo` does) stops there.
  const sleep = (ms) =>
    new Promise((resolve, reject) => {
      if (halted()) return reject(new Stopped());
      const wait = timer(ms, resolve);
      wait.stop = () => {
        wait.cancel();
        reject(new Stopped());
      };
      return undefined;
    });
  // What the visualization is asked for (its settings, its data loading): not
  // to be paused, but given up on at once when the demo is stopped. An answer
  // that arrives while the demo is paused is kept until it resumes, so the
  // script goes no further meanwhile.
  const stoppable = (promise) =>
    new Promise((resolve, reject) => {
      if (halted()) return reject(new Stopped());
      const asked_by = run;
      let finish = null;
      asked_by.asking += 1;
      const wait = {
        cancel: () => asked_by.waits.delete(wait),
        hold: () => {},
        go: () => finish?.(),
        stop: () => {
          wait.cancel();
          reject(new Stopped());
        },
      };
      asked_by.waits.add(wait);
      const settle = (settled) => (value) => {
        // Arrived, whether or not the script hears of it yet.
        asked_by.asking -= 1;
        if (!asked_by.asking)
          asked_by.landed.splice(0).forEach((tell) => tell());
        const done = () => {
          wait.cancel();
          settled(value);
        };
        if (asked_by.paused && asked_by.waits.has(wait)) finish = done;
        else done();
      };
      Promise.resolve(promise).then(settle(resolve), settle(reject));
      return undefined;
    });

  const element = (target) =>
    typeof target === 'string' ? el.querySelector(target) : target;
  // A control out of sight in a panel that scrolls (a control panel wider than
  // a narrow page) is scrolled to before the demo uses it; the panel goes back
  // to where it was when the demo ends.
  const reveal = (control) => {
    if (!(control instanceof Element) || !el.contains(control)) return;
    for (
      let box = control.parentElement;
      box && box !== el.parentElement;
      box = box.parentElement
    ) {
      const style = getComputedStyle(box);
      const scrolls = (overflow, size, shown) =>
        /auto|scroll/.test(overflow) && size > shown + 1;
      const across = scrolls(style.overflowX, box.scrollWidth, box.clientWidth);
      const down = scrolls(style.overflowY, box.scrollHeight, box.clientHeight);
      if (!across && !down) continue;
      const shown = box.getBoundingClientRect();
      const rect = control.getBoundingClientRect();
      const was = [box.scrollLeft, box.scrollTop];
      if (across) {
        if (rect.right > shown.right)
          box.scrollLeft += Math.min(
            rect.right - shown.right + 8,
            rect.left - shown.left
          );
        else if (rect.left < shown.left)
          box.scrollLeft -= shown.left - rect.left + 8;
      }
      if (down) {
        if (rect.bottom > shown.bottom)
          box.scrollTop += Math.min(
            rect.bottom - shown.bottom + 4,
            rect.top - shown.top
          );
        else if (rect.top < shown.top)
          box.scrollTop -= shown.top - rect.top + 4;
      }
      if (run && !run.scrolled.has(box)) run.scrolled.set(box, was);
    }
  };
  const point = (target) => {
    if (!target) return null;
    // A place in an element: {in: element, at: [x, y]}, fractions of its box.
    if (target.in) {
      const inside = element(target.in);
      if (!inside) return null;
      reveal(inside);
      const box = el.getBoundingClientRect();
      const rect = inside.getBoundingClientRect();
      return [
        rect.left - box.left + target.at[0] * rect.width,
        rect.top - box.top + target.at[1] * rect.height,
      ];
    }
    if (typeof target === 'string' || target instanceof Element) {
      const found = element(target);
      if (!found) return null;
      reveal(found);
      const box = el.getBoundingClientRect();
      const rect = found.getBoundingClientRect();
      return [
        rect.left - box.left + rect.width / 2,
        rect.top - box.top + rect.height / 2,
      ];
    }
    // A place in the view, in pixels from its top left: {px: [x, y]} (what a
    // visualization's own `pick` gives).
    if (target.px) {
      const view = canvas_box();
      return [view.left + target.px[0], view.top + target.px[1]];
    }
    // [x, y] as fractions of the view's area.
    const { left, top, width, height } = area();
    return [left + target[0] * width, top + target[1] * height];
  };
  // The cursor: a dot over the view and its control panel.
  const dot = svg_el(
    'g',
    { class: 'viz-demo-cursor' },
    { opacity: '0', transition: 'opacity 250ms' }
  );
  // (Under the dot while it is a ring: the ring's edges, see ring_dot.)
  const dot_halo = svg_el(
    'circle',
    { r: DOT_RING_RADIUS },
    { fill: 'none', stroke: DOT_COLOR, strokeWidth: '6px', display: 'none' }
  );
  const dot_circle = svg_el(
    'circle',
    { class: 'viz-demo-dot', r: DOT_RADIUS },
    {
      fill: DOT_COLOR,
      stroke: 'white',
      strokeWidth: '2px',
      filter: 'drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.6))',
    }
  );
  dot.append(dot_halo, dot_circle);
  svg.append(dot);
  let dot_at = null;
  let dot_shown = false;
  let rest_timer = null;
  const place_dot = (at) => {
    dot_at = at;
    dot.setAttribute('transform', `translate(${at[0]}, ${at[1]})`);
  };
  const show_dot = () => {
    rest_timer?.cancel();
    dot_shown = true;
    dot.style.opacity = '1';
  };
  const hide_dot = () => {
    rest_timer?.cancel();
    dot_shown = false;
    dot.style.opacity = '0';
  };
  // Gone after a moment's rest (not while the demo is paused); back where it
  // was when next used.
  const rest_dot = () => {
    rest_timer?.cancel();
    rest_timer = run ? timer(slow(DOT_REST_MS), hide_dot) : null;
  };
  const hold_dot = (held) => {
    dot_circle.setAttribute('r', held ? DOT_HELD_RADIUS : DOT_RADIUS);
  };
  // Pointing at something small (a hover): a ring around it, so that it shows
  // through; white between edges of the dot's color, to stand out on a view
  // of any color.
  const ring_dot = (ringed) => {
    dot_circle.setAttribute('r', ringed ? DOT_RING_RADIUS : DOT_RADIUS);
    dot_circle.style.fill = ringed ? 'none' : DOT_COLOR;
    dot_circle.style.strokeWidth = ringed ? '2.5px' : '2px';
    dot_halo.style.display = ringed ? '' : 'none';
  };
  // To `to`: gliding from where it is, or appearing there after a rest.
  const glide = async (to) => {
    if (!cursor) return;
    const from = dot_shown ? dot_at : null;
    show_dot();
    if (!from) {
      place_dot(to);
      await sleep(250);
      return;
    }
    const start = now();
    const duration = slow(GLIDE_MS);
    for (;;) {
      const t = Math.min(1, (now() - start) / duration);
      place_dot(mix(from, to, ease(t)));
      if (t >= 1) return;
      await sleep(16);
    }
  };
  // A ring from the dot: a click, or a zoom (growing in, shrinking out).
  const ring = (at, grow = true) => {
    if (!cursor) return;
    const mark = svg_el(
      'circle',
      { cx: at[0], cy: at[1], r: RING_RADIUS },
      {
        fill: 'none',
        stroke: DOT_COLOR,
        strokeWidth: '3px',
        opacity: '0.85',
        transformBox: 'fill-box',
        transformOrigin: 'center',
        transform: `scale(${grow ? 0.25 : 1})`,
      }
    );
    svg.insertBefore(mark, dot);
    run?.marks.add(mark);
    mark.getBoundingClientRect(); // so the change below transitions
    mark.style.transition = `transform ${RING_MS}ms ease-out, opacity ${RING_MS}ms ease-in`;
    mark.style.transform = `scale(${grow ? 1 : 0.25})`;
    mark.style.opacity = '0';
    setTimeout(() => {
      mark.remove();
      run?.marks.delete(mark);
    }, RING_MS + 50);
  };

  // A camera move as the gesture that makes it: a zoom where the point that
  // stays put is (where a person would scroll), else a drag across the
  // middle of the view (a pan, or in 3D an orbit and tilt).
  const gesture = (from, end) => {
    const { left, top, width, height } = area();
    const center = [left + width / 2, top + height / 2];
    const zoom_change = mean_zoom(end.zoom) - mean_zoom(from.zoom);
    const zooming = Math.abs(zoom_change) > 0.05 ? Math.sign(zoom_change) : 0;
    // Along each axis, the world point at the same place on screen before
    // and after (none where the target stays: the middle of the view does),
    // and how far from the middle that place is.
    const fixed = [null, null];
    const offset = [0, 1].map((axis) => {
      const s0 = zoom_scale(from.zoom, axis);
      const s1 = zoom_scale(end.zoom, axis);
      const t0 = from.target?.[axis] ?? 0;
      const t1 = end.target?.[axis] ?? t0;
      if (t0 === t1) return 0;
      if (Math.abs(s1 - s0) < 1e-6) return null;
      fixed[axis] = (t0 * s0 - t1 * s1) / (s0 - s1);
      return (fixed[axis] - t0) * s0;
    });
    const inside =
      offset.every((value) => value !== null) &&
      Math.abs(offset[0]) < width * 0.45 &&
      Math.abs(offset[1]) < height * 0.45;
    // A zoom in a flat view keeps those points where they are on screen all
    // the way (an orbiting view turns its axes away from the screen's).
    const flat = !('rotationOrbit' in from) && !('rotationX' in from);
    const about = zooming && flat && from.target ? fixed : null;
    if (zooming && inside) {
      const at = [center[0] + offset[0], center[1] + offset[1]];
      return { start: at, end: at, zooming, drag: false, fixed: about };
    }
    // A drag moves the world with the cursor, and 180 degrees an orbit or
    // tilt across the view's width or height (deck.gl's OrbitController).
    let dx = 0;
    let dy = 0;
    if (from.target && end.target) {
      dx -= (end.target[0] - from.target[0]) * zoom_scale(end.zoom, 0);
      dy -= (end.target[1] - from.target[1]) * zoom_scale(end.zoom, 1);
    }
    if ('rotationOrbit' in from && 'rotationOrbit' in end)
      dx += ((end.rotationOrbit - from.rotationOrbit) / 180) * width;
    if ('rotationX' in from && 'rotationX' in end)
      dy += ((end.rotationX - from.rotationX) / 180) * height;
    // Within the middle of the view, however far the camera goes.
    const fit = Math.min(
      1,
      (0.6 * width) / (Math.abs(dx) || 1),
      (0.6 * height) / (Math.abs(dy) || 1)
    );
    dx *= fit;
    dy *= fit;
    return {
      start: [center[0] - dx / 2, center[1] - dy / 2],
      end: [center[0] + dx / 2, center[1] + dy / 2],
      fixed: about,
      zooming,
      drag: Math.hypot(dx, dy) > 4,
    };
  };

  // The camera: a Yearbook's portraits share one zoom; the others have a view.
  // A Landscape loads what a view holds (transcripts, cell boundaries) before
  // `apply_state` answers, which no frame of a move may wait for: `frame`
  // moves its camera at once, and the move's end loads the view it rests on.
  const camera = () => {
    const settings = viz.get_replay_state();
    if (settings.view)
      return {
        view: defined(settings.view),
        frame:
          typeof viz.set_view === 'function'
            ? (view) => viz.set_view(view)
            : null,
      };
    if (typeof viz.update_zoom === 'function' && Number.isFinite(settings.zoom))
      return {
        view: { zoom: settings.zoom },
        set: (view) => viz.update_zoom(view.zoom),
      };
    return { view: {} };
  };

  const demo = {
    /** Wait `ms` (stretched by `pace`). */
    wait: (ms) => sleep(slow(ms)),
    /**
     * Show a caption (lines split at "\n") for `read_ms`, fading in and out.
     * Not awaited, it stays up while the script goes on: await what it returns
     * once the actions it describes are done.
     */
    say: async (text, read_ms = 4000) => {
      write(text);
      caption.style.opacity = '1';
      try {
        await sleep(CAPTION_FADE_MS + slow(read_ms));
        caption.style.opacity = '0';
        await sleep(CAPTION_FADE_MS);
      } catch (error) {
        // A caption left up while the script goes on is not awaited: a stopped
        // demo ends at the script's next step instead.
        if (!(error instanceof Stopped)) throw error;
      }
    },
    /**
     * Show a caption that stays up (lines split at "\n"): until the next one
     * (an empty one shows nothing) or the demo's end. The visitor can slide it
     * out of the way, for the rest of the demo. With `details` (Markdown), it
     * has a control that opens them in a panel under it: the demo pauses
     * while they are open, and resumes when they are closed.
     */
    caption: (text, { details = '' } = {}) => {
      held_note().show(text, details);
    },
    /**
     * Click, as a person would: the dot glides to a control (an element, or a
     * CSS selector in the visualization) or a place in the view (`[x, y]`,
     * fractions of it) and rings there. The click itself is the script's.
     */
    click: async (target, { double = false } = {}) => {
      const at = point(target);
      if (!at) return;
      await glide(at);
      await sleep(120);
      ring(at);
      if (double) {
        await sleep(160);
        ring(at);
      }
      await sleep(CLICK_HOLD_MS);
      rest_dot();
    },
    /**
     * Point at a place in the view, as a mouse resting there does: the dot
     * glides to it (`target` as `click`'s, or `{px: [x, y]}`, pixels from the
     * view's top left) and rings it, and what the visualization draws there
     * shows its tooltip. Until the function this resolves to is called, the
     * step ends, or the demo does.
     */
    hover: async (target) => {
      const at = point(target);
      if (!at) return () => {};
      await glide(at);
      const box = el.getBoundingClientRect();
      const [x, y] = [box.left + at[0], box.top + at[1]];
      // The view under the place: the pointer's events are its own.
      const view = [...el.querySelectorAll('canvas')].find((canvas) => {
        const rect = canvas.getBoundingClientRect();
        return (
          x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
        );
      });
      if (!view) return () => {};
      const mouse = (type) =>
        view.dispatchEvent(
          new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
          })
        );
      const hovering = {
        point: () => mouse('mousemove'),
        leave: () => mouse('mouseleave'),
      };
      const hovered_by = run;
      hovered_by.hovers.add(hovering);
      ring_dot(true);
      hovering.point();
      return () => {
        if (!hovered_by.hovers.delete(hovering)) return;
        hovering.leave();
        if (!hovered_by.hovers.size) ring_dot(false);
        if (run === hovered_by) rest_dot();
      };
    },
    /**
     * Type `text` into a search box (an `<input>`, or a CSS selector for one)
     * a letter at a time, as a person would: the dot clicks it first. The
     * search itself is the script's (`apply`); what is typed is cleared when
     * the step is left half done.
     */
    type: async (target, text, { ms = 140 } = {}) => {
      const input = element(target);
      if (!input) return;
      await demo.click(input);
      run.typed.add(input);
      input.value = '';
      for (const letter of String(text)) {
        input.value += letter;
        await sleep(slow(ms));
      }
    },
    /**
     * Drag a slider (an `<input type="range">`, or a CSS selector for one)
     * through `stops`, values it pauses at for `hold` ms, as a person would:
     * pressed, moved (an input event at each step, so the visualization shows
     * what dragging shows, such as a dendrogram's tree), then released. The dot
     * holds its thumb.
     */
    drag: async (target, stops, { ms = 1800, hold = 1200 } = {}) => {
      const slider = element(target);
      if (!slider) return;
      reveal(slider);
      const min = Number(slider.min || 0);
      const max = Number(slider.max || 100);
      const thumb = (value) => {
        const box = el.getBoundingClientRect();
        const rect = slider.getBoundingClientRect();
        const share = (Number(value) - min) / (max - min || 1);
        return [
          rect.left - box.left + share * rect.width,
          rect.top - box.top + rect.height / 2,
        ];
      };
      const move = (value) => {
        slider.value = String(value);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        place_dot(thumb(value));
      };
      await glide(thumb(slider.value));
      hold_dot(true);
      slider.dispatchEvent(pointer('pointerdown'));
      try {
        await sleep(CLICK_HOLD_MS);
        for (const stop of [stops].flat()) {
          const from = Number(slider.value);
          const start = now();
          let last = from;
          for (;;) {
            const t = Math.min(1, (now() - start) / slow(ms));
            const value = Math.round(mix(from, Number(stop), ease(t)));
            if (value !== last) move(value);
            last = value;
            if (t >= 1) break;
            await sleep(DRAG_FRAME_MS);
          }
          await sleep(slow(hold));
        }
      } finally {
        slider.dispatchEvent(new Event('change', { bubbles: true }));
        window.dispatchEvent(pointer('pointerup'));
        hold_dot(false);
        rest_dot();
      }
    },
    /**
     * Show a message going from one view to another, as linked views send
     * one: a line drawn from `from` to `to` (places, as `click` takes them),
     * and a dot labeled `label` travelling along it. Await it, then make the
     * change the message brings.
     */
    send: async (from, to, label = '', { ms = 1500 } = {}) => {
      const a = point(from);
      const b = point(to);
      if (!a || !b) return;
      // Bowed to one side, so a message and its answer take different paths.
      const bend = 0.22;
      const control = [
        (a[0] + b[0]) / 2 + (b[1] - a[1]) * bend,
        (a[1] + b[1]) / 2 - (b[0] - a[0]) * bend,
      ];
      const line = svg_el(
        'path',
        { d: `M${a} Q${control} ${b}`, fill: 'none' },
        {
          stroke: DOT_COLOR,
          strokeWidth: '3px',
          strokeLinecap: 'round',
          opacity: '0.85',
          transition: 'opacity 400ms',
        }
      );
      svg.insertBefore(line, dot);
      const length = line.getTotalLength();
      line.style.strokeDasharray = `${length}`;
      line.style.strokeDashoffset = `${length}`;
      const packet = svg_el('g', {}, { transition: 'opacity 400ms' });
      const ball = svg_el(
        'circle',
        { r: DOT_RADIUS + 1 },
        {
          fill: DOT_COLOR,
          stroke: 'white',
          strokeWidth: '2px',
          filter: 'drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.6))',
        }
      );
      packet.append(ball);
      if (label) {
        const words = svg_el(
          'text',
          { x: 14, y: -12 },
          {
            fontFamily: FONT,
            fontWeight: '900',
            fontSize: `${Math.round(caption_size * 0.6)}px`,
            fill: 'black',
          }
        );
        words.textContent = label;
        packet.append(words);
        // On the side of the dot with room for it, within the frame.
        const frame_box = canvas_box();
        if (
          b[0] + words.getBBox().width + 24 >
          frame_box.left + frame_box.width
        ) {
          words.setAttribute('x', -14);
          words.setAttribute('text-anchor', 'end');
        }
        const box = words.getBBox();
        packet.insertBefore(
          svg_el(
            'rect',
            {
              x: box.x - 5,
              y: box.y - 2,
              width: box.width + 10,
              height: box.height + 4,
            },
            { fill: 'white', opacity: '0.92' }
          ),
          words
        );
      }
      svg.insertBefore(packet, dot);
      run?.marks.add(line);
      run?.marks.add(packet);
      const start = now();
      const duration = slow(ms);
      try {
        for (;;) {
          const t = Math.min(1, (now() - start) / duration);
          const along = length * ease(t);
          line.style.strokeDashoffset = `${length - along}`;
          const at = line.getPointAtLength(along);
          packet.setAttribute('transform', `translate(${at.x}, ${at.y})`);
          if (t >= 1) break;
          await sleep(16);
        }
        ring(b);
        await sleep(250);
      } finally {
        line.style.opacity = '0';
        packet.style.opacity = '0';
        setTimeout(() => {
          line.remove();
          packet.remove();
          run?.marks.delete(line);
          run?.marks.delete(packet);
        }, 450);
      }
    },
    /**
     * Change the visualization's settings (`viz.apply_state`), and wait for
     * the change (its data loading). Not started while the demo is paused; one
     * under way when it is paused ends, and the script goes on from there once
     * the demo resumes. A stopped demo does not wait for it.
     */
    apply: async (changes) => {
      await sleep(0);
      try {
        await stoppable(viz.apply_state(changes));
      } catch (error) {
        if (error instanceof Stopped) throw error;
        console.warn('[demo] could not apply', changes, error);
      }
    },
    /**
     * Wait until `test()` is true (what the visualization shows, once its
     * data has arrived: `demo.state()`), looking every 100 ms, for `ms` of the
     * demo's time at most. Resolves to whether it became true.
     */
    until: async (test, ms = 8000) => {
      const start = now();
      for (;;) {
        let met = false;
        try {
          met = Boolean(test());
        } catch {
          met = false;
        }
        if (met) return true;
        if (now() - start >= ms) return false;
        await sleep(UNTIL_EVERY_MS);
      }
    },
    /**
     * Outline what a caption is about (elements, or CSS selectors in the
     * visualization: a bar chart whose values change) until the returned
     * function is called, the step ends, or the demo does.
     */
    outline: (...targets) => {
      const outlined = targets.flat().map(element).filter(Boolean);
      outlined.forEach(reveal);
      const box = el.getBoundingClientRect();
      const marks = outlined.map((target) => {
        const rect = target.getBoundingClientRect();
        const mark = svg_el(
          'rect',
          {
            class: 'viz-demo-outline',
            x: rect.left - box.left - 3,
            y: rect.top - box.top - 3,
            width: rect.width + 6,
            height: rect.height + 6,
            rx: 4,
          },
          {
            fill: 'none',
            stroke: OUTLINE_COLOR,
            strokeWidth: '2px',
            opacity: '0',
            transition: `opacity ${OUTLINE_FADE_MS}ms`,
            filter: 'drop-shadow(0 0 2px rgba(255, 255, 255, 0.9))',
          }
        );
        svg.insertBefore(mark, dot);
        run?.marks.add(mark);
        mark.getBoundingClientRect(); // so the change below transitions
        mark.style.opacity = '0.9';
        return mark;
      });
      return () =>
        marks.forEach((mark) => {
          mark.style.opacity = '0';
          setTimeout(() => {
            mark.remove();
            run?.marks.delete(mark);
          }, OUTLINE_FADE_MS + 50);
        });
    },
    /**
     * Move the camera to `to` over `ms`: any of its camera settings (`target`,
     * `zoom`, and in a 3D view `rotationOrbit` and `rotationX`), numbers or
     * lists of numbers as the visualization's settings hold them. The dot
     * makes the gesture: it scrolls where a zoom stays put, or drags. A zoom
     * in a flat view keeps that place where it is on screen for the whole
     * move, as under a pointer whose wheel is turned: under the dot, where
     * the dot scrolls. (With the target and the zoom each going straight to
     * their ends, a place zoomed in on from afar left the view first and
     * swept back in at the end.)
     */
    view: async (to, ms = 1000) => {
      const { view: from, set, frame: move } = camera();
      const keys = [
        ...new Set([
          ...['target', 'zoom'].filter((key) => key in from),
          ...Object.keys(to).filter((key) => key in from),
        ]),
      ];
      if (!keys.length) return;
      const end = { ...from, ...defined(to) };
      // Equal as far as `b` goes (a 2D target is [x, y], a read one [x, y, z]).
      const same = (a, b) =>
        [b].flat().every((v, i) => Math.abs(([a].flat()[i] ?? v) - v) < 0.01);
      if (keys.every((key) => same(from[key], end[key]))) return;
      const path = gesture(from, end);
      await glide(path.start);
      hold_dot(path.drag);
      const start = now();
      const duration = slow(ms);
      let ringed = -Infinity;
      const moved_by = run;
      // Frames that load nothing: a pause among them loads what its view
      // holds (see hand_over).
      if (move) moved_by.moving += 1;
      try {
        for (;;) {
          const at = now();
          const t = Math.min(1, (at - start) / duration);
          const view = Object.fromEntries(
            keys.map((key) => [key, mix(from[key], end[key], ease(t))])
          );
          if (path.fixed && t < 1)
            view.target = target_about(
              path.fixed,
              from,
              view.zoom,
              view.target
            );
          if (set) set(view);
          else if (move) move(view);
          else await demo.apply({ view });
          place_dot(mix(path.start, path.end, ease(t)));
          if (path.zooming && at - ringed > ZOOM_RING_EVERY_MS && t < 0.9) {
            ring(dot_at, path.zooming > 0);
            ringed = at;
          }
          if (t >= 1) break;
          await sleep(16);
        }
      } finally {
        if (move) moved_by.moving -= 1;
        hold_dot(false);
        rest_dot();
      }
      // At rest: what the view holds loads now.
      if (move)
        await demo.apply({
          view: Object.fromEntries(keys.map((key) => [key, end[key]])),
        });
    },
    /**
     * Says the step's view has arrived (its camera move and settings are
     * done, and what is left is time to read): a demo sent to this step by a
     * click on its segment pauses here (`options.pause_on_pick`).
     */
    arrived: () => hooks.arrived(),
    /** The visualization's settings now (`viz.get_replay_state`). */
    settings: () => viz.get_replay_state(),
    /** What the visualization shows now (`viz.get_state`). */
    state: (options) => viz.get_state(options),
    /** The view's settings when it first loaded. */
    initial: () => initial,
  };

  // --- the lock: no input reaches the visualization -------------------------
  // What a person does in the element, but for the demo's own controls, stops
  // here. What the script does (events it dispatches are not a person's) goes
  // through, and so does the visualization's own code.
  const from_person = (event) => event.isTrusted !== false;
  const guard = (event) => {
    if (!from_person(event)) return;
    // The held caption's controls and details are the visitor's.
    if (event.target instanceof Node && note?.el.contains(event.target)) return;
    if (event.target instanceof Node && bar.contains(event.target)) {
      // The bar's buttons work, by pointer and by key. Scrolling over the bar
      // does nothing either: the page stays under a playing demo.
      if (event.type === 'wheel' || event.type === 'touchmove')
        event.preventDefault();
      return;
    }
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  };
  // Keys go to what has the focus: nothing of the visualization can have it
  // (see lock), and a key pressed on the demo's own controls is theirs alone,
  // so it never reaches a shortcut the page or the visualization listens for.
  const guard_keys = (event) => {
    if (!from_person(event) || !(event.target instanceof Node)) return;
    if (!el.contains(event.target)) return;
    event.stopPropagation();
    const own_control =
      bar.contains(event.target) || note?.el.contains(event.target);
    if (!own_control && event.cancelable) event.preventDefault();
  };
  const KEYS = ['keydown', 'keypress', 'keyup'];
  let locked = null;
  const lock = () => {
    if (locked) return;
    // The visualization's own elements take no pointer, no focus and no key
    // (`inert`), whatever is drawn over them.
    const made_inert = [...el.children].filter(
      (child) => !own.includes(child) && !child.hasAttribute('inert')
    );
    made_inert.forEach((child) => child.setAttribute('inert', ''));
    blocker.style.display = 'block';
    el.setAttribute('aria-busy', 'true');
    USER_INPUT.forEach((type) =>
      el.addEventListener(type, guard, { capture: true, passive: false })
    );
    KEYS.forEach((type) => window.addEventListener(type, guard_keys, true));
    locked = { made_inert };
    // The visitor's pointer is over the view no longer, as far as the
    // visualization can tell: a tooltip it showed for it goes.
    el.querySelectorAll('canvas').forEach((canvas) =>
      canvas.dispatchEvent(
        new MouseEvent('mouseleave', { bubbles: true, cancelable: true })
      )
    );
  };
  const unlock = () => {
    if (!locked) return;
    locked.made_inert.forEach((child) => child.removeAttribute('inert'));
    blocker.style.display = 'none';
    el.removeAttribute('aria-busy');
    USER_INPUT.forEach((type) =>
      el.removeEventListener(type, guard, { capture: true })
    );
    KEYS.forEach((type) => window.removeEventListener(type, guard_keys, true));
    locked = null;
  };

  // --- pause, resume, stop ---------------------------------------------------
  // Pausing holds the script wherever it waits: the caption stays up, the dot
  // and the camera stand still, the bar stops growing, and the next action
  // does not start. Something the visualization was asked for just before (a
  // gene loading) arrives, and the script waits after it. Then the
  // visualization is the visitor's (see hand_over, and pause after it).
  // The visualization's settings, to tell whether the visitor changed them.
  const settings_key = () => JSON.stringify(viz.get_replay_state());
  // What the visitor may type in, or scroll: text boxes, and the panels the
  // demo scrolled.
  const text_boxes = () =>
    [...el.querySelectorAll('input')].filter(
      (input) =>
        !own.some((part) => part.contains(input)) &&
        ['text', 'search', ''].includes(input.getAttribute('type') || '')
    );
  // A paused demo's visualization is the visitor's to explore, as the demo
  // left it: to hover, zoom, pan and select in. First what the script last
  // asked of it arrives, and a view paused in the middle of a camera move
  // loads what it holds (the frames of a move load nothing); then its
  // settings are noted, for Resume to put back (see put_back).
  const hand_over = async () => {
    const pausing = run;
    // (Resumed and paused again since: that pause's own turn comes.)
    pausing.pauses += 1;
    const turn = pausing.pauses;
    const still_paused = () =>
      run === pausing &&
      pausing.pauses === turn &&
      pausing.paused &&
      !pausing.stopped &&
      !pausing.resuming &&
      !pausing.exploring;
    if (pausing.asking)
      await new Promise((resolve) => {
        pausing.landed.push(resolve);
      });
    if (!still_paused()) return;
    if (pausing.moving) {
      try {
        const { view } = viz.get_replay_state();
        if (view) await viz.apply_state({ view });
      } catch (error) {
        console.warn('[demo] could not load the paused view', error);
      }
    }
    await new Promise((resolve) => {
      setTimeout(resolve, HAND_OVER_MS);
    });
    if (!still_paused()) return;
    pausing.held = {
      settings: viz.get_replay_state(),
      key: settings_key(),
      typed: text_boxes().map((input) => [input, input.value]),
      scrolled: [...pausing.scrolled.keys()].map((box) => [
        box,
        box.scrollLeft,
        box.scrollTop,
      ]),
    };
    pausing.exploring = true;
    unlock();
  };
  const pause = () => {
    if (!run || run.stopped || run.paused || run.resuming) return;
    run.paused = true;
    paused_at = performance.now();
    [...run.waits].forEach((wait) => wait.hold());
    hold_progress();
    label_pause(true);
    hand_over();
  };
  // Whether the visualization's settings are as they were noted.
  const settings_matches = (held) => settings_key() === held.key;
  // Whether the visitor changed the visualization's settings during a pause.
  const explored = () =>
    Boolean(run?.exploring && run.held && !settings_matches(run.held));
  // The visualization as the demo left it when it paused: asked for its
  // settings, and given back the ones that changed.
  const put_back = async ({ settings, key, typed, scrolled }) => {
    typed.forEach(([input, value]) => {
      input.value = value;
    });
    scrolled.forEach(([box, left, top]) => {
      box.scrollLeft = left;
      box.scrollTop = top;
    });
    if (settings_matches({ key })) return;
    try {
      await viz.apply_state(defined(settings));
    } catch (error) {
      console.warn('[demo] could not put the view back', error);
    }
  };
  const go_on = () => {
    paused_for += performance.now() - paused_at;
    paused_at = null;
    run.paused = false;
    label_pause(false);
    grow_progress();
    [...run.waits].forEach((wait) => wait.go());
  };
  // From the same point: nothing starts again, and nothing is skipped. The
  // visualization is the script's again, and first as the demo left it
  // (unless the demo jumps to another step, which starts from its own
  // settings).
  const resume = ({ as_paused = true } = {}) => {
    if (!run || run.stopped || !run.paused || run.resuming) return;
    const resuming = run;
    if (!resuming.exploring) {
      go_on();
      return;
    }
    const { held } = resuming;
    resuming.exploring = false;
    resuming.held = null;
    lock();
    // The pointer is the script's again: on what it pointed at when it paused
    // (the visitor's own pointer has been over the view since).
    const point_again = () =>
      resuming.hovers.forEach((hovering) => hovering.point());
    if (!as_paused || settings_matches(held)) {
      if (as_paused) {
        put_back(held);
        point_again();
      }
      go_on();
      return;
    }
    resuming.resuming = true;
    pause_button.setAttribute('aria-disabled', 'true');
    pause_button.style.opacity = '0.5';
    resuming.putting_back = put_back(held).then(() => {
      resuming.resuming = false;
      resuming.putting_back = null;
      pause_button.removeAttribute('aria-disabled');
      pause_button.style.opacity = '1';
      if (run !== resuming || resuming.stopped) return;
      point_again();
      go_on();
    });
  };
  // The held caption's details: opening them pauses a demo that plays, and
  // closing them resumes it (one the visitor paused stays paused).
  hooks.details = (opened) => {
    if (!run || run.stopped) return;
    if (opened) {
      run.for_details = !run.paused;
      if (run.for_details) pause();
    } else if (run.for_details) {
      run.for_details = false;
      resume();
    }
  };
  // A step whose view has arrived (demo.arrived): the demo pauses there if it
  // was sent to the step by a click on its segment.
  hooks.arrived = () => {
    if (!run?.rest || run.stopped) return;
    run.rest = false;
    pause();
  };
  // The × alone stops a demo: while it plays, while it is paused, and while it
  // waits for the visualization (which is not waited for any longer). A view
  // the visitor changed during a pause is theirs: it stays as it is.
  const stop = () => {
    if (!run || run.stopped) return;
    run.keep_view = explored();
    run.stopped = true;
    run.cancelled = true;
    [...run.waits].forEach((wait) => (wait.stop ?? wait.cancel)());
  };
  // To another step: the one playing stops where it is, then that one plays
  // (a paused demo resumes with it).
  const jump = (index) => {
    if (!run || run.stopped || run.resuming) return false;
    run.jump = index;
    resume({ as_paused: false });
    [...run.waits].forEach((wait) => (wait.stop ?? wait.cancel)());
    return true;
  };
  // Pause, pressed (or the segment of the step playing clicked, see
  // `options.pause_on_pick`): pauses a demo that plays, resumes a paused one.
  const toggle_pause = () => {
    if (!run || run.stopped) return;
    if (!run.paused) {
      pause();
      return;
    }
    // Resumed with the caption's details open: they close. (And a demo on its
    // way to a step it was to pause at plays on: it was told to.)
    run.for_details = false;
    run.rest = false;
    note?.close_details();
    resume();
  };
  // What the script pointed at is pointed at no longer.
  const end_hovers = () => {
    run.hovers.forEach((hovering) => hovering.leave());
    run.hovers.clear();
    ring_dot(false);
  };
  // The outlines a step left up go with it, and what it pointed at.
  const clear_outlines = () => {
    [...run.marks]
      .filter((mark) => mark.classList?.contains('viz-demo-outline'))
      .forEach((mark) => {
        mark.remove();
        run.marks.delete(mark);
      });
    end_hovers();
  };
  // Clears what a step left half done: its caption, marks, outlines and typing.
  const tidy = () => {
    run.marks.forEach((mark) => mark.remove());
    run.marks.clear();
    end_hovers();
    hide_dot();
    hold_dot(false);
    caption.style.opacity = '0';
    note?.clear();
    run.typed.forEach((input) => {
      input.value = '';
    });
    run.typed.clear();
  };

  // Back to the view as it first loaded: the camera moves there, then the
  // other settings follow.
  const start_over = async () => {
    const { view, ...rest } = defined(initial);
    if (view) await demo.view(view, 900);
    await demo.apply(view ? rest : defined(initial));
  };

  // Plays the demo: from its first step, or from the step at index `from` (a
  // segment of the timeline clicked while no demo played).
  const play = async (from = 0) => {
    if (run) return;
    const first =
      Number.isInteger(from) && from > 0 && from < steps.length ? from : 0;
    run = {
      stopped: false,
      paused: false,
      cancelled: false,
      jump: null,
      // The step playing, and whether the demo pauses once its view has
      // arrived (its segment was clicked: see `options.pause_on_pick`).
      at: first,
      rest: false,
      waits: new Set(),
      marks: new Set(),
      typed: new Set(),
      // What the script points at (see demo.hover).
      hovers: new Set(),
      // Panels the demo scrolled, and where each was.
      scrolled: new Map(),
      // What the visualization was asked for and has not answered, and who
      // waits for the last of it to arrive.
      asking: 0,
      landed: [],
      // How many times it has been paused.
      pauses: 0,
      // Camera moves under way whose frames load nothing.
      moving: 0,
      // Paused, and the visitor's to explore: its settings as the demo left
      // them (`held`), until Resume puts them back (`resuming`).
      exploring: false,
      held: null,
      resuming: false,
      putting_back: null,
      // Stopped with the view the visitor's own: it stays as it is.
      keep_view: false,
      // Paused by the held caption's details being opened (see hooks.details).
      for_details: false,
    };
    // A caption slid out of the way in an earlier play is back.
    note?.reset();
    paused_at = null;
    paused_for = 0;
    // The settings each step started from, to play it again from them.
    const starts = [];
    const before = viz.get_replay_state();
    // The focus was on the play button (pressed, or clicked): it goes to Pause,
    // within reach of the ×, as it does from Replay (see dress_bar). The large
    // play button leaves the tab order, and the page: it was an invitation,
    // and it has been taken.
    const from_button = button.contains(document.activeElement);
    let completed = false;
    played = true;
    show_button(false);
    lit(false);
    button.setAttribute('tabindex', '-1');
    lock();
    progress(first);
    label_pause(false);
    dress_bar();
    requestAnimationFrame(() => {
      bar.style.opacity = '1';
    });
    if (from_button) pause_button.focus({ preventScroll: true });
    try {
      await sleep(BUTTON_FADE_MS);
      // (Steps that each set the whole view start from the view as it is.)
      if (!whole_steps) await start_over();
      let index = first;
      while (index < steps.length) {
        run.at = index;
        progress(index, true);
        starts[index] = starts[index] || viz.get_replay_state();
        try {
          await steps[index].run(demo, viz);
          // A step that left without waiting waits here while paused.
          await sleep(0);
          clear_outlines();
          // What it typed was searched for: the visualization's to show now.
          run.typed.clear();
          index += 1;
        } catch (error) {
          if (run.stopped) throw error;
          if (run.jump == null) {
            // A step that fails is skipped; the demo goes on.
            console.error('[demo]', error);
            tidy();
            index += 1;
            continue;
          }
          // Jumped: from the settings that step started from (or, not yet
          // reached, the first view), at once.
          index = run.jump;
          run.jump = null;
          tidy();
          if (!whole_steps) await demo.apply(defined(starts[index] || initial));
        }
        if (index < steps.length) progress(index);
      }
      progress(steps.length);
      await sleep(400);
      completed = true;
    } catch (error) {
      if (!(error instanceof Stopped)) console.error('[demo]', error);
    } finally {
      // Over, but the visualization stays locked, and the demo is not to be
      // played again, until the view is back.
      run.stopped = true;
      run.paused = false;
      paused_at = null;
      // (A caption left up while the script went on is still waiting.)
      [...run.waits].forEach((wait) => (wait.stop ?? wait.cancel)());
      tidy();
      tip.style.display = 'none';
      bar.style.opacity = '0';
      run.restoring = true;
      // (Stopped while paused: the visualization was the visitor's.)
      run.exploring = false;
      run.held = null;
      lock();
      // A view on its way back to where the demo paused gets there first.
      await run.putting_back;
      pause_button.removeAttribute('aria-disabled');
      pause_button.style.opacity = '1';
      // Played to its end: the view as it first loaded (the whole of it, a
      // script's last step having moved the camera there). Stopped, or failed:
      // the view as it was before the demo, unless the visitor changed it
      // during a pause.
      if (!run.keep_view) {
        try {
          await viz.apply_state(
            completed && restore === 'initial' ? defined(initial) : before
          );
        } catch (error) {
          console.warn('[demo] could not restore the view', error);
        }
      }
      run.scrolled.forEach(([left, top], box) => {
        box.scrollLeft = left;
        box.scrollTop = top;
      });
      run = null;
      unlock();
      // What is left of the bar: Replay, at the right where Pause was (the
      // keyboard goes to it from Pause or the ×), and a timeline empty again.
      // The large play button does not come back.
      label_pause(false);
      progress(0);
      dress_bar();
      bar.style.opacity = '1';
      button.style.display = 'none';
    }
  };

  // A segment for each step: done ones full, the playing one growing. Each
  // plays its step when clicked, and names it when pointed at.
  const build_segments = () => {
    segments.replaceChildren();
    tip.style.display = 'none';
    parts = [];
    fills = steps.map((step, index) => {
      const segment = document.createElement('button');
      segment.type = 'button';
      const label = `${index + 1}. ${step.topic || `${part_name} ${index + 1}`}`;
      segment.setAttribute('aria-label', `Play ${label}`);
      Object.assign(segment.style, {
        flex: '1 1 0',
        display: 'flex',
        alignItems: 'center',
        minWidth: '0',
        padding: '0',
        border: 'none',
        background: 'transparent',
        cursor: 'pointer',
      });
      const track = document.createElement('div');
      Object.assign(track.style, {
        flex: '1 1 auto',
        height: '8px',
        background: 'rgba(0, 0, 0, 0.14)',
        overflow: 'hidden',
        transition: 'height 120ms',
      });
      const fill = document.createElement('div');
      Object.assign(fill.style, { width: '0%', height: '100%' });
      track.append(fill);
      segment.append(track);
      segments.append(segment);
      parts.push({ button: segment, track });
      const point_at = (shown) => {
        track.style.height = shown ? '12px' : '8px';
        tip.style.display = shown && index !== quiet_index ? 'block' : 'none';
        if (!shown || index === quiet_index) return;
        tip.replaceChildren();
        // A picture of the step, where it has one (a tour stop's thumbnail).
        if (step.thumbnail) {
          const picture = document.createElement('img');
          picture.src = step.thumbnail;
          picture.alt = '';
          Object.assign(picture.style, {
            display: 'block',
            maxWidth: `${TIP_PICTURE}px`,
            maxHeight: `${TIP_PICTURE}px`,
            margin: '3px auto 4px',
          });
          tip.append(picture);
        }
        tip.append(label);
        const bar_box = bar.getBoundingClientRect();
        const box = segment.getBoundingClientRect();
        const half = tip.offsetWidth / 2;
        const x = box.left - bar_box.left + box.width / 2;
        // Within the view: left of a bar that does not span it, where need be.
        const room = bar.offsetLeft - canvas_box().left;
        tip.style.left = `${Math.min(Math.max(x, half + 4 - room), bar_box.width - half - 4)}px`;
      };
      segment.addEventListener('mouseenter', () => point_at(true));
      segment.addEventListener('mouseleave', () => point_at(false));
      segment.addEventListener('focus', () => point_at(true));
      segment.addEventListener('blur', () => point_at(false));
      // To that step of the demo playing (which pauses there, with
      // pause_on_pick: at once at the step it plays, on arriving at another);
      // after a demo, plays it from that step (a script being made picks the
      // step instead: on_pick).
      segment.addEventListener('click', () => {
        if (!run) {
          if (on_pick) on_pick(index);
          else play(index);
        } else if (!pause_on_pick) jump(index);
        else if (index !== run.at || run.jump != null) {
          if (jump(index)) run.rest = true;
        }
        // (Clicked again on the way to it, a double click: it pauses there
        // all the same, not here in the middle of the camera's move.)
        else if (run.paused || !run.rest) toggle_pause();
      });
      return fill;
    });
  };

  button.addEventListener('click', () => play());
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      play();
    }
  });
  replay_button.addEventListener('click', () => play());
  pause_button.addEventListener('click', toggle_pause);
  close.addEventListener('click', stop);
  // The view may change size while the element keeps its own.
  const resized = new ResizeObserver(() => {
    place_button();
    place_bar();
    note?.place();
  });
  resized.observe(el);
  const view_el =
    frame ||
    [...el.querySelectorAll('canvas')].sort(
      (a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight
    )[0];
  if (view_el && view_el !== el) resized.observe(view_el);
  build_segments();
  place_button();
  // A script being made has no large play button: its maker's controls are
  // in the bar, which is there from the start.
  if (open) {
    button.style.display = 'none';
    bar.style.opacity = '1';
  }
  progress(0);
  dress_bar();

  return {
    play,
    pause,
    resume,
    stop,
    state: () => {
      if (!run) return 'idle';
      if (run.restoring) return 'restoring';
      if (run.resuming) return 'resuming';
      return run.paused ? 'paused' : 'playing';
    },
    exploring: () => Boolean(run?.exploring),
    set_steps: (next) => {
      if (run) return;
      steps = as_steps(next);
      build_segments();
      progress(0);
      dress_bar();
    },
    segments: () => parts.map((each) => ({ ...each })),
    timeline: segments,
    bar,
    // The step whose segment shows no name when pointed at (-1: none): the
    // one a maker has selected, its caption being in the view.
    quiet: (index) => {
      quiet_index = index;
      tip.style.display = 'none';
    },
    note: held_note,
    remove: () => {
      stop();
      resized.disconnect();
      unlock();
      svg.remove();
      blocker.remove();
      bar.remove();
      note?.remove();
    },
  };
};
