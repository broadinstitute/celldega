// A guided demo over a live visualization, after Clustergrammer's
// (https://github.com/MaayanLab/clustergrammer/tree/master/src/demo): a
// transparent play button over the view. Pressing it plays a script of captions
// and actions on the visualization itself, then gives the view back as it was.
//
//   add_demo(el, viz, async (demo) => {
//     await demo.say('Zoom and pan by\nscrolling and dragging', 4000);
//     await demo.click('select.reorder-dropdown-row');
//     await demo.apply({ order: { row: 'rank' } });
//   });
//
// `viz` is what a standalone entry point returns (celldega.clustergram, ...):
// the demo drives it with `apply_state`, the same settings a saved view holds,
// so a script names what to show, not where to click. While a demo plays the
// view takes no input; a click, or Escape, stops it.

const SVG = 'http://www.w3.org/2000/svg';
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';

// The play button, a click and a caption, as Clustergrammer drew them.
const BUTTON_RADIUS = 45;
const BUTTON_PATH = 'M-15,-22 l 40,22 l -40,22 z';
const BUTTON_FADE_MS = 500;
const CLICK_RADIUS = 25;
const CLICK_COLOR = '#007f00';
// Held a moment before it fades (Clustergrammer's faded at once), to be seen.
const CLICK_HOLD_MS = 250;
const CLICK_FADE_MS = 300;
const CAPTION_FADE_MS = 250;
const CAPTION_LINE = 1.3; // line height, in font sizes

/** Thrown inside a script when its demo is stopped. */
class Stopped extends Error {}

const svg_el = (name, attrs = {}, style = {}) => {
  const el = document.createElementNS(SVG, name);
  Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, value));
  Object.assign(el.style, style);
  return el;
};

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/**
 * Add a demo to a visualization.
 *
 * @param {HTMLElement} el - The element the visualization was rendered in.
 * @param {object} viz - The visualization, with `apply_state(changes)` and
 *   `get_replay_state()` (its settings, to give the view back as it was).
 * @param {(demo: object, viz: object) => Promise<void>} script - The demo: it
 *   awaits the methods of `demo` (`say`, `wait`, `click`, `apply`, `view`,
 *   `hover`), in order.
 * @param {object} [options]
 * @param {{left?: number, top?: number, right?: number, bottom?: number}}
 *   [options.inset] - The part of the canvas the button is centered on and
 *   captions sit in, as margins in px (a Clustergram's labels and dendrograms).
 * @param {number} [options.caption_size=20] - Caption font size in px.
 * @returns {{play: () => Promise<void>, stop: () => void, remove: () => void}}
 */
export const add_demo = (
  el,
  viz,
  script,
  { inset = {}, caption_size = 20 } = {}
) => {
  if (getComputedStyle(el).position === 'static')
    el.style.position = 'relative';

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
  el.append(blocker, svg);

  // The area of the view, in the element's pixels: the largest canvas, less the
  // inset.
  const area = () => {
    const box = el.getBoundingClientRect();
    const canvas = [...el.querySelectorAll('canvas')]
      .map((each) => each.getBoundingClientRect())
      .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const view = canvas?.width ? canvas : box;
    const left = view.left - box.left + (inset.left || 0);
    const top = view.top - box.top + (inset.top || 0);
    return {
      left,
      top,
      width: view.width - (inset.left || 0) - (inset.right || 0),
      height: view.height - (inset.top || 0) - (inset.bottom || 0),
    };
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
    caption.setAttribute('transform', `translate(${left + 20}, ${top + 40})`);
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
            x: -10,
            y: box.y,
            width: box.width + 20,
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

  const point = (target) => {
    const box = el.getBoundingClientRect();
    if (typeof target === 'string' || target instanceof Element) {
      const found =
        typeof target === 'string' ? el.querySelector(target) : target;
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

  const demo = {
    /** Wait `ms`. */
    wait: pause,
    /**
     * Show a caption (lines split at "\n") for `read_ms`, fading in and out.
     * Not awaited, it stays up while the script goes on: await what it returns
     * once the actions it describes are done.
     */
    say: async (text, read_ms = 4000) => {
      write(text);
      caption.style.opacity = '1';
      try {
        await pause(CAPTION_FADE_MS + read_ms);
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
     * Move the camera to `to` (`{target: [x, y], zoom: [x, y]}`, either part)
     * over `ms`.
     */
    view: async (to, ms = 1000) => {
      const from = viz.get_replay_state().view;
      const end = {
        target: to.target || from.target,
        zoom: to.zoom || from.zoom,
      };
      const mix = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);
      const start = performance.now();
      for (;;) {
        const t = Math.min(1, (performance.now() - start) / ms);
        await demo.apply({
          view: {
            target: mix(from.target, end.target, ease(t)),
            zoom: mix(from.zoom, end.zoom, ease(t)),
          },
        });
        if (t >= 1) return;
        await pause(16);
      }
    },
    /** The visualization's settings now (`viz.get_replay_state`). */
    settings: () => viz.get_replay_state(),
    /** What the visualization shows now (`viz.get_state`). */
    state: (options) => viz.get_state(options),
  };

  const on_key = (event) => {
    if (event.key === 'Escape') stop();
  };
  const stop = () => {
    if (!run || run.stopped) return;
    run.stopped = true;
    [...run.waits].forEach((cancel) => cancel());
  };

  const play = async () => {
    if (run) return;
    run = { stopped: false, waits: new Set(), marks: new Set() };
    const before = viz.get_replay_state();
    show_button(false);
    lit(false);
    blocker.style.display = 'block';
    document.addEventListener('keydown', on_key);
    try {
      await pause(BUTTON_FADE_MS);
      await script(demo, viz);
    } catch (error) {
      if (!(error instanceof Stopped)) console.error('[demo]', error);
    } finally {
      document.removeEventListener('keydown', on_key);
      run.marks.forEach((mark) => mark.remove());
      caption.style.opacity = '0';
      run = null;
      // The view as it was before the demo.
      try {
        await viz.apply_state(before);
      } catch (error) {
        console.warn('[demo] could not restore the view', error);
      }
      blocker.style.display = 'none';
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
  const resized = new ResizeObserver(place_button);
  resized.observe(el);
  place_button();

  return {
    play,
    stop,
    remove: () => {
      stop();
      resized.disconnect();
      document.removeEventListener('keydown', on_key);
      svg.remove();
      blocker.remove();
    },
  };
};
