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
 * @returns {{play: () => Promise<void>, stop: () => void, remove: () => void}}
 */
export const add_demo = (
  el,
  viz,
  script,
  { inset = {}, caption_size = CAPTION_SIZE, pace = 1 } = {}
) => {
  if (getComputedStyle(el).position === 'static')
    el.style.position = 'relative';
  const steps = Array.isArray(script) ? script : [script];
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
    gap: '4px',
    height: '8px',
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
  bar.append(segments, counter, close);
  el.append(blocker, svg, bar);

  // The largest canvas, in the element's pixels (the whole element without one).
  const canvas_box = () => {
    const box = el.getBoundingClientRect();
    const canvas = [...el.querySelectorAll('canvas')]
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
  // A segment for each step: done ones full, the playing one growing.
  const fills = steps.map(() => {
    const segment = document.createElement('div');
    Object.assign(segment.style, {
      flex: '1 1 0',
      background: 'rgba(0, 0, 0, 0.14)',
      overflow: 'hidden',
    });
    const fill = document.createElement('div');
    Object.assign(fill.style, { width: '0%', height: '100%' });
    segment.append(fill);
    segments.append(segment);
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

  // One demo at a time; `stop` rejects whatever the script is waiting on.
  let run = null;
  const pause = (ms) =>
    new Promise((resolve, reject) => {
      if (!run || run.stopped) return reject(new Stopped());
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
  const click_mark = (at) => {
    const mark = svg_el(
      'circle',
      { cx: at[0], cy: at[1], r: CLICK_RADIUS },
      {
        fill: CLICK_COLOR,
        stroke: 'black',
        strokeWidth: '3px',
        opacity: '0.5',
        transition: `opacity ${CLICK_FADE_MS}ms`,
      }
    );
    svg.append(mark);
    run?.marks.add(mark);
    return mark;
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
     * Mark a click: a green circle that fades, at a control (an element, or a
     * CSS selector in the visualization) or a place in the view (`[x, y]`,
     * fractions of it).
     */
    click: async (target, { double = false } = {}) => {
      const at = point(target);
      if (!at) return;
      const mark = click_mark(at);
      try {
        await pause(CLICK_HOLD_MS);
        mark.style.opacity = '0';
        if (double) {
          await pause(CLICK_FADE_MS);
          mark.style.transitionDuration = '50ms';
          mark.style.opacity = '0.5';
          await pause(50 + CLICK_HOLD_MS);
          mark.style.transitionDuration = `${CLICK_FADE_MS}ms`;
          mark.style.opacity = '0';
        }
        await pause(CLICK_FADE_MS + 50);
      } finally {
        mark.remove();
        run?.marks.delete(mark);
      }
    },
    /**
     * Drag a slider (an `<input type="range">`, or a CSS selector for one)
     * through `stops`, values it pauses at for `hold` ms, as a person would:
     * pressed, moved (an input event at each step, so the visualization shows
     * what dragging shows, such as a dendrogram's tree), then released. A green
     * circle follows its thumb.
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
      const mark = click_mark(thumb(slider.value));
      const move = (value) => {
        slider.value = String(value);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        const [x, y] = thumb(value);
        mark.setAttribute('cx', x);
        mark.setAttribute('cy', y);
      };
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
        mark.style.opacity = '0';
        setTimeout(() => {
          mark.remove();
          run?.marks.delete(mark);
        }, CLICK_FADE_MS);
      }
    },
    /** Change the visualization's settings (`viz.apply_state`). */
    apply: async (changes) => {
      if (!run || run.stopped) throw new Stopped();
      try {
        await viz.apply_state(changes);
      } catch (error) {
        console.warn('[demo] could not apply', changes, error);
      }
    },
    /**
     * Move the camera to `to` over `ms`: any of its camera settings (`target`,
     * `zoom`, and in a 3D view `rotationOrbit` and `rotationX`), numbers or
     * lists of numbers as the visualization's settings hold them.
     */
    view: async (to, ms = 1000) => {
      const from = defined(viz.get_replay_state().view);
      const keys = [
        ...new Set([
          ...['target', 'zoom'].filter((key) => key in from),
          ...Object.keys(to).filter((key) => key in from),
        ]),
      ];
      if (!keys.length) return;
      const end = { ...from, ...defined(to) };
      const start = performance.now();
      const duration = slow(ms);
      for (;;) {
        const t = Math.min(1, (performance.now() - start) / duration);
        await demo.apply({
          view: Object.fromEntries(
            keys.map((key) => [key, mix(from[key], end[key], ease(t))])
          ),
        });
        if (t >= 1) return;
        await pause(16);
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
  const scrolling = (on) => {
    ['wheel', 'touchmove'].forEach((type) =>
      el[on ? 'addEventListener' : 'removeEventListener'](type, no_scroll, {
        capture: true,
        passive: false,
      })
    );
  };
  const stop = () => {
    if (!run || run.stopped) return;
    run.stopped = true;
    [...run.waits].forEach((cancel) => cancel());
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
    run = { stopped: false, waits: new Set(), marks: new Set() };
    const before = viz.get_replay_state();
    show_button(false);
    lit(false);
    blocker.style.display = 'block';
    place_bar();
    progress(0, steps.length);
    bar.style.display = 'flex';
    requestAnimationFrame(() => {
      bar.style.opacity = '1';
    });
    document.addEventListener('keydown', on_key);
    scrolling(false);
    try {
      await pause(BUTTON_FADE_MS);
      await start_over();
      for (const [index, step] of steps.entries()) {
        progress(index, steps.length, true);
        await step(demo, viz);
        progress(index + 1, steps.length);
      }
      await pause(400);
    } catch (error) {
      if (!(error instanceof Stopped)) console.error('[demo]', error);
    } finally {
      document.removeEventListener('keydown', on_key);
      scrolling(true);
      run.marks.forEach((mark) => mark.remove());
      caption.style.opacity = '0';
      bar.style.opacity = '0';
      run = null;
      // The view as it was before the demo.
      try {
        await viz.apply_state(before);
      } catch (error) {
        console.warn('[demo] could not restore the view', error);
      }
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
      scrolling(true);
      svg.remove();
      blocker.remove();
      bar.remove();
    },
  };
};
