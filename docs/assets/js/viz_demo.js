// A guided demo over a live visualization, after Clustergrammer's
// (https://github.com/MaayanLab/clustergrammer/tree/master/src/demo): a
// transparent play button over the view. Pressing it plays a script of captions
// and actions on the visualization itself, then gives the view back as it was.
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
// segment a step, with an × that stops it. A dot, like a cursor, shows each
// click, drag, pan and zoom where a person would make it. `viz` is what a
// standalone entry
// point returns (celldega.clustergram, ...): the demo drives it with
// `apply_state`, the same settings a saved view holds, so a script names what to
// show, not where to click. A demo starts from the view as it first loaded (the
// visitor may have zoomed in), takes no input while it plays (scrolling over it
// does nothing) and stops on a click, Escape or the ×.

const SVG = 'http://www.w3.org/2000/svg';
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';

// The play button and captions, as Clustergrammer drew them.
const BUTTON_RADIUS = 45;
const BUTTON_PATH = 'M-15,-22 l 40,22 l -40,22 z';
const BUTTON_FADE_MS = 500;
const CAPTION_FADE_MS = 250;
const CAPTION_LINE = 1.3; // line height, in font sizes
const CAPTION_SIZE = 26;
// The cursor: a dot that glides to what the demo uses next, a ring at each
// click (growing as the dot zooms in, shrinking as it zooms out), larger while
// it holds a drag, and gone after a moment's rest.
const DOT_COLOR = '#007f00';
const DOT_RADIUS = 7;
const DOT_HELD_RADIUS = 10;
const RING_RADIUS = 24;
const RING_MS = 500;
const ZOOM_RING_EVERY_MS = 380;
const GLIDE_MS = 500;
const CLICK_HOLD_MS = 400;
const DOT_REST_MS = 1200;
// The progress bar: its height, and how long a step is expected to take (its
// segment grows toward full over that, then fills when the step ends).
const BAR_HEIGHT = 34;
const STEP_GUESS_MS = 9000;
// A dragged slider moves in steps this far apart.
const DRAG_FRAME_MS = 40;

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

const pointer = (type) =>
  typeof PointerEvent === 'function'
    ? new PointerEvent(type, { bubbles: true })
    : new Event(type, { bubbles: true });

/**
 * Add a demo to a visualization.
 *
 * @param {HTMLElement} el - The element the visualization was rendered in.
 * @param {object} viz - The visualization, with `apply_state(changes)` and
 *   `get_replay_state()` (its settings: the demo starts from them as they are
 *   now, and gives the view back as it was when the demo started).
 * @param {Array<(demo: object, viz: object) => Promise<void>>|Function} script -
 *   The demo's steps, each awaiting the methods of `demo` (`say`, `wait`,
 *   `click`, `drag`, `apply`, `view`), in order; or one function. The progress
 *   bar has a segment for each.
 * @param {object} [options]
 * @param {{left?: number, top?: number, right?: number, bottom?: number}}
 *   [options.inset] - The part of the canvas the button is centered on and
 *   captions sit in, as margins in px (a Clustergram's labels and dendrograms).
 * @param {number} [options.caption_size=26] - Caption font size in px.
 * @param {number} [options.pace=1] - Stretches the script's waits, captions,
 *   camera moves and drags (2 plays it at half speed).
 * @param {HTMLElement} [options.frame] - What the button, captions and bar are
 *   placed over (the inset taken from it): by default the largest canvas in
 *   `el`; `el` itself for a demo across several linked views.
 * @returns {{play: () => Promise<void>, stop: () => void, remove: () => void}}
 */
export const add_demo = (
  el,
  viz,
  script,
  { inset = {}, caption_size = CAPTION_SIZE, pace = 1, frame = null } = {}
) => {
  if (getComputedStyle(el).position === 'static')
    el.style.position = 'relative';
  const steps = (Array.isArray(script) ? script : [script]).map((step) =>
    typeof step === 'function' ? { topic: '', run: step } : step
  );
  const slow = (ms) => ms * pace;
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
  // Takes the view's input while a demo plays; a click on it stops the demo.
  const blocker = document.createElement('div');
  blocker.className = 'viz-demo-blocker';
  blocker.title = 'Click to stop the demo';
  Object.assign(blocker.style, {
    position: 'absolute',
    inset: '0',
    zIndex: '19',
    display: 'none',
    cursor: 'default',
  });

  // How far the demo has got, a segment a step, and an × to stop it: drawn as
  // the captions are, heavy black on a white band.
  const bar = document.createElement('div');
  bar.className = 'viz-demo-bar';
  Object.assign(bar.style, {
    position: 'absolute',
    zIndex: '21',
    display: 'none',
    alignItems: 'center',
    gap: '12px',
    height: `${BAR_HEIGHT}px`,
    padding: '0 6px 0 14px',
    boxSizing: 'border-box',
    background: 'rgba(255, 255, 255, 0.9)',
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
  });
  const counter = document.createElement('span');
  counter.className = 'viz-demo-counter';
  Object.assign(counter.style, {
    minWidth: '44px',
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums',
  });
  const close = document.createElement('button');
  close.className = 'viz-demo-stop';
  close.type = 'button';
  close.textContent = '×';
  close.title = 'Stop the demo (Esc)';
  close.setAttribute('aria-label', 'Stop the demo');
  Object.assign(close.style, {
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
  bar.append(segments, counter, close, tip);
  el.append(blocker, svg, bar);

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
  // The area of the view: the canvas, less the inset.
  const area = () => {
    const view = canvas_box();
    return {
      left: view.left + (inset.left || 0),
      top: view.top + (inset.top || 0),
      width: view.width - (inset.left || 0) - (inset.right || 0),
      height: view.height - (inset.top || 0) - (inset.bottom || 0),
    };
  };
  const place_bar = () => {
    const { left, top, width, height } = canvas_box();
    Object.assign(bar.style, {
      left: `${left}px`,
      top: `${top + height - BAR_HEIGHT}px`,
      width: `${width}px`,
    });
  };
  // A segment for each step: done ones full, the playing one growing. Each
  // plays its step when clicked, and names it when pointed at.
  const fills = steps.map((step, index) => {
    const segment = document.createElement('button');
    segment.type = 'button';
    const label = `${index + 1}. ${step.topic || `Part ${index + 1}`}`;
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
    const point_at = (shown) => {
      track.style.height = shown ? '12px' : '8px';
      tip.style.display = shown ? 'block' : 'none';
      if (!shown) return;
      tip.textContent = label;
      const bar_box = bar.getBoundingClientRect();
      const box = segment.getBoundingClientRect();
      const half = tip.offsetWidth / 2;
      const x = box.left - bar_box.left + box.width / 2;
      tip.style.left = `${Math.min(Math.max(x, half + 4), bar_box.width - half - 4)}px`;
    };
    segment.addEventListener('mouseenter', () => point_at(true));
    segment.addEventListener('mouseleave', () => point_at(false));
    segment.addEventListener('focus', () => point_at(true));
    segment.addEventListener('blur', () => point_at(false));
    segment.addEventListener('click', () => jump(index));
    return fill;
  });
  const progress = (done, playing = false) => {
    counter.textContent = `${Math.min(done + 1, steps.length)} / ${steps.length}`;
    fills.forEach((fill, index) => {
      const growing = playing && index === done;
      // Toward full while its step plays; full at once when it ends.
      fill.style.transition = growing
        ? `width ${slow(STEP_GUESS_MS)}ms cubic-bezier(0.2, 0.6, 0.35, 1)`
        : 'width 250ms';
      fill.style.background = index < done ? 'black' : 'rgba(0, 0, 0, 0.7)';
      fill.style.width = index < done ? '100%' : growing ? '90%' : '0%';
    });
  };

  // The play button.
  const button = svg_el(
    'g',
    {
      class: 'viz-demo-play',
      role: 'button',
      tabindex: '0',
      'aria-label': 'Play a demo of this visualization',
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
    { fill: 'white', stroke: 'black', strokeWidth: '3px', opacity: '0.5' }
  );
  const triangle = svg_el(
    'path',
    { d: BUTTON_PATH },
    { fill: 'black', opacity: '0.5' }
  );
  const title = svg_el('title');
  title.textContent = 'Play a demo';
  button.append(title, circle, triangle);
  svg.append(button);
  const lit = (on) => {
    circle.style.opacity = on ? '1' : '0.5';
    triangle.style.opacity = on ? '1' : '0.5';
    triangle.style.fill = on ? 'red' : 'black';
  };
  // Scrolling over the button zooms the view under it, as anywhere else.
  button.addEventListener(
    'wheel',
    (event) => {
      button.style.pointerEvents = 'none';
      const below = document.elementFromPoint(event.clientX, event.clientY);
      button.style.pointerEvents = 'all';
      if (!below || below === event.target) return;
      event.preventDefault();
      below.dispatchEvent(new WheelEvent('wheel', event));
    },
    { passive: false }
  );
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
  const write = (text) => {
    const { left, top } = area();
    caption.replaceChildren();
    const pad = Math.round(caption_size / 2);
    caption.setAttribute(
      'transform',
      `translate(${left + 2 * pad}, ${top + 2 * pad + caption_size})`
    );
    String(text)
      .split('\n')
      .forEach((line, index) => {
        const words = svg_el(
          'text',
          { y: index * caption_size * CAPTION_LINE },
          {
            fontFamily: FONT,
            fontWeight: '900',
            fontSize: `${caption_size}px`,
            fill: 'black',
          }
        );
        words.textContent = line;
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
      });
  };

  // One demo at a time; `stop`, or a jump to another step, rejects whatever
  // the script is waiting on (and anything it waits on next).
  let run = null;
  const halted = () => !run || run.stopped || run.jump != null;
  const pause = (ms) =>
    new Promise((resolve, reject) => {
      if (halted()) return reject(new Stopped());
      const timer = setTimeout(() => {
        run?.waits.delete(cancel);
        resolve();
      }, ms);
      const cancel = () => {
        clearTimeout(timer);
        reject(new Stopped());
      };
      run.waits.add(cancel);
    });

  const element = (target) =>
    typeof target === 'string' ? el.querySelector(target) : target;
  const point = (target) => {
    const box = el.getBoundingClientRect();
    if (!target) return null;
    // A place in an element: {in: element, at: [x, y]}, fractions of its box.
    if (target.in) {
      const inside = element(target.in);
      if (!inside) return null;
      const rect = inside.getBoundingClientRect();
      return [
        rect.left - box.left + target.at[0] * rect.width,
        rect.top - box.top + target.at[1] * rect.height,
      ];
    }
    if (typeof target === 'string' || target instanceof Element) {
      const found = element(target);
      if (!found) return null;
      const rect = found.getBoundingClientRect();
      return [
        rect.left - box.left + rect.width / 2,
        rect.top - box.top + rect.height / 2,
      ];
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
  const dot_circle = svg_el(
    'circle',
    { r: DOT_RADIUS },
    {
      fill: DOT_COLOR,
      stroke: 'white',
      strokeWidth: '2px',
      filter: 'drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.6))',
    }
  );
  dot.append(dot_circle);
  svg.append(dot);
  let dot_at = null;
  let dot_shown = false;
  let rest_timer = null;
  const place_dot = (at) => {
    dot_at = at;
    dot.setAttribute('transform', `translate(${at[0]}, ${at[1]})`);
  };
  const show_dot = () => {
    clearTimeout(rest_timer);
    dot_shown = true;
    dot.style.opacity = '1';
  };
  const hide_dot = () => {
    clearTimeout(rest_timer);
    dot_shown = false;
    dot.style.opacity = '0';
  };
  // Gone after a moment's rest; back where it was when next used.
  const rest_dot = () => {
    clearTimeout(rest_timer);
    rest_timer = setTimeout(hide_dot, slow(DOT_REST_MS));
  };
  const hold_dot = (held) => {
    dot_circle.setAttribute('r', held ? DOT_HELD_RADIUS : DOT_RADIUS);
  };
  // To `to`: gliding from where it is, or appearing there after a rest.
  const glide = async (to) => {
    const from = dot_shown ? dot_at : null;
    show_dot();
    if (!from) {
      place_dot(to);
      await pause(250);
      return;
    }
    const start = performance.now();
    const duration = slow(GLIDE_MS);
    for (;;) {
      const t = Math.min(1, (performance.now() - start) / duration);
      place_dot(mix(from, to, ease(t)));
      if (t >= 1) return;
      await pause(16);
    }
  };
  // A ring from the dot: a click, or a zoom (growing in, shrinking out).
  const ring = (at, grow = true) => {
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
    const scale = (zoom, axis) =>
      2 ** (Array.isArray(zoom) ? zoom[axis] : Number(zoom) || 0);
    const offset = [0, 1].map((axis) => {
      const s0 = scale(from.zoom, axis);
      const s1 = scale(end.zoom, axis);
      const t0 = from.target?.[axis] ?? 0;
      const t1 = end.target?.[axis] ?? t0;
      if (t0 === t1) return 0;
      if (Math.abs(s1 - s0) < 1e-6) return null;
      // The world point at the same place on screen before and after.
      const fixed = (t0 * s0 - t1 * s1) / (s0 - s1);
      return (fixed - t0) * s0;
    });
    const inside =
      offset.every((value) => value !== null) &&
      Math.abs(offset[0]) < width * 0.4 &&
      Math.abs(offset[1]) < height * 0.4;
    if (zooming && inside) {
      const at = [center[0] + offset[0], center[1] + offset[1]];
      return { start: at, end: at, zooming, drag: false };
    }
    // A drag moves the world with the cursor, and 180 degrees an orbit or
    // tilt across the view's width or height (deck.gl's OrbitController).
    let dx = 0;
    let dy = 0;
    if (from.target && end.target) {
      dx -= (end.target[0] - from.target[0]) * scale(end.zoom, 0);
      dy -= (end.target[1] - from.target[1]) * scale(end.zoom, 1);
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
      zooming,
      drag: Math.hypot(dx, dy) > 4,
    };
  };

  // The camera: a Yearbook's portraits share one zoom; the others have a view.
  const camera = () => {
    const settings = viz.get_replay_state();
    if (settings.view) return { view: defined(settings.view) };
    if (typeof viz.update_zoom === 'function' && Number.isFinite(settings.zoom))
      return {
        view: { zoom: settings.zoom },
        set: (view) => viz.update_zoom(view.zoom),
      };
    return { view: {} };
  };

  const demo = {
    /** Wait `ms` (stretched by `pace`). */
    wait: (ms) => pause(slow(ms)),
    /**
     * Show a caption (lines split at "\n") for `read_ms`, fading in and out.
     * Not awaited, it stays up while the script goes on: await what it returns
     * once the actions it describes are done.
     */
    say: async (text, read_ms = 4000) => {
      write(text);
      caption.style.opacity = '1';
      try {
        await pause(CAPTION_FADE_MS + slow(read_ms));
        caption.style.opacity = '0';
        await pause(CAPTION_FADE_MS);
      } catch (error) {
        // A caption left up while the script goes on is not awaited: a stopped
        // demo ends at the script's next step instead.
        if (!(error instanceof Stopped)) throw error;
      }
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
      await pause(120);
      ring(at);
      if (double) {
        await pause(160);
        ring(at);
      }
      await pause(CLICK_HOLD_MS);
      rest_dot();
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
        await pause(CLICK_HOLD_MS);
        for (const stop of [stops].flat()) {
          const from = Number(slider.value);
          const start = performance.now();
          let last = from;
          for (;;) {
            const t = Math.min(1, (performance.now() - start) / slow(ms));
            const value = Math.round(mix(from, Number(stop), ease(t)));
            if (value !== last) move(value);
            last = value;
            if (t >= 1) break;
            await pause(DRAG_FRAME_MS);
          }
          await pause(slow(hold));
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
      const start = performance.now();
      const duration = slow(ms);
      try {
        for (;;) {
          const t = Math.min(1, (performance.now() - start) / duration);
          const along = length * ease(t);
          line.style.strokeDashoffset = `${length - along}`;
          const at = line.getPointAtLength(along);
          packet.setAttribute('transform', `translate(${at.x}, ${at.y})`);
          if (t >= 1) break;
          await pause(16);
        }
        ring(b);
        await pause(250);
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
    /** Change the visualization's settings (`viz.apply_state`). */
    apply: async (changes) => {
      if (halted()) throw new Stopped();
      try {
        await viz.apply_state(changes);
      } catch (error) {
        console.warn('[demo] could not apply', changes, error);
      }
    },
    /**
     * Move the camera to `to` over `ms`: any of its camera settings (`target`,
     * `zoom`, and in a 3D view `rotationOrbit` and `rotationX`), numbers or
     * lists of numbers as the visualization's settings hold them. The dot
     * makes the gesture: it scrolls where a zoom stays put, or drags.
     */
    view: async (to, ms = 1000) => {
      const { view: from, set } = camera();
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
      const start = performance.now();
      const duration = slow(ms);
      let ringed = -Infinity;
      try {
        for (;;) {
          const now = performance.now();
          const t = Math.min(1, (now - start) / duration);
          const view = Object.fromEntries(
            keys.map((key) => [key, mix(from[key], end[key], ease(t))])
          );
          if (set) set(view);
          else await demo.apply({ view });
          place_dot(mix(path.start, path.end, ease(t)));
          if (path.zooming && now - ringed > ZOOM_RING_EVERY_MS && t < 0.9) {
            ring(dot_at, path.zooming > 0);
            ringed = now;
          }
          if (t >= 1) break;
          await pause(16);
        }
      } finally {
        hold_dot(false);
        rest_dot();
      }
    },
    /** The visualization's settings now (`viz.get_replay_state`). */
    settings: () => viz.get_replay_state(),
    /** What the visualization shows now (`viz.get_state`). */
    state: (options) => viz.get_state(options),
    /** The view's settings when it first loaded. */
    initial: () => initial,
  };

  const on_key = (event) => {
    if (event.key === 'Escape') stop();
  };
  // Scrolling over a playing demo does nothing: it neither zooms the view nor
  // scrolls the page out from under it.
  const no_scroll = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const block_scrolling = (blocked) => {
    ['wheel', 'touchmove'].forEach((type) =>
      el[blocked ? 'addEventListener' : 'removeEventListener'](
        type,
        no_scroll,
        {
          capture: true,
          passive: false,
        }
      )
    );
  };
  const stop = () => {
    if (!run || run.stopped) return;
    run.stopped = true;
    [...run.waits].forEach((cancel) => cancel());
  };
  // To another step: the one playing stops where it is, then that one plays.
  const jump = (index) => {
    if (!run || run.stopped) return;
    run.jump = index;
    [...run.waits].forEach((cancel) => cancel());
  };
  // Clears what a step left half done: its caption, marks and typing.
  const tidy = () => {
    run.marks.forEach((mark) => mark.remove());
    run.marks.clear();
    hide_dot();
    hold_dot(false);
    caption.style.opacity = '0';
    el.querySelectorAll('.ui_container input[type="text"]').forEach((input) => {
      input.value = '';
    });
  };

  // Back to the view as it first loaded: the camera moves there, then the
  // other settings follow.
  const start_over = async () => {
    const { view, ...rest } = defined(initial);
    if (view) await demo.view(view, 900);
    await demo.apply(view ? rest : defined(initial));
  };

  const play = async () => {
    if (run) return;
    run = { stopped: false, jump: null, waits: new Set(), marks: new Set() };
    // The settings each step started from, to play it again from them.
    const starts = [];
    const before = viz.get_replay_state();
    show_button(false);
    lit(false);
    blocker.style.display = 'block';
    place_bar();
    progress(0);
    bar.style.display = 'flex';
    requestAnimationFrame(() => {
      bar.style.opacity = '1';
    });
    document.addEventListener('keydown', on_key);
    block_scrolling(true);
    try {
      await pause(BUTTON_FADE_MS);
      await start_over();
      let index = 0;
      while (index < steps.length) {
        progress(index, true);
        starts[index] = starts[index] || viz.get_replay_state();
        try {
          await steps[index].run(demo, viz);
          index += 1;
        } catch (error) {
          if (run.stopped) throw error;
          if (run.jump == null) {
            // A step that fails is skipped; the demo goes on.
            console.error('[demo]', error);
            index += 1;
            continue;
          }
          // Jumped: from the settings that step started from (or, not yet
          // reached, the first view), at once.
          index = run.jump;
          run.jump = null;
          tidy();
          await demo.apply(defined(starts[index] || initial));
        }
        if (index < steps.length) progress(index);
      }
      progress(steps.length);
      await pause(400);
    } catch (error) {
      if (!(error instanceof Stopped)) console.error('[demo]', error);
    } finally {
      document.removeEventListener('keydown', on_key);
      block_scrolling(false);
      tidy();
      tip.style.display = 'none';
      bar.style.opacity = '0';
      // Over, but not to be played again until the view is back (the play
      // button keeps the keyboard's focus, so Enter could start it meanwhile).
      run.stopped = true;
      // The view as it was before the demo.
      try {
        await viz.apply_state(before);
      } catch (error) {
        console.warn('[demo] could not restore the view', error);
      }
      run = null;
      blocker.style.display = 'none';
      bar.style.display = 'none';
      place_button();
      show_button(true);
    }
  };

  button.addEventListener('click', play);
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      play();
    }
  });
  blocker.addEventListener('click', stop);
  close.addEventListener('click', stop);
  const resized = new ResizeObserver(() => {
    place_button();
    place_bar();
  });
  resized.observe(el);
  place_button();

  return {
    play,
    stop,
    remove: () => {
      stop();
      resized.disconnect();
      document.removeEventListener('keydown', on_key);
      block_scrolling(false);
      svg.remove();
      blocker.remove();
      bar.remove();
    },
  };
};
