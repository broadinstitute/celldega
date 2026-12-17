// What the docs' live views and their demo scripts share
// (visualization_previews.js, linked_examples.js, the Atera kidney Landscape's
// demo): when a view loads, what its scroll wheel does, finding a
// visualization's controls as a person names them, and typing into them.

// The boxes of a page's live views, and whether `el` is the first of them down
// the page (whichever script gets to its view first).
const LIVE_VIEWS = '.viz-preview, .linked-example';
const first_on_page = (el) => document.querySelector(LIVE_VIEWS) === el;
const on_a_phone = () =>
  Boolean(window.matchMedia?.('(max-width: 800px)').matches);

// A button in the live view's box that loads it.
const ask_first = (el, start) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'viz-load-button md-button';
  button.textContent = 'Load this live view';
  el.classList.add('viz-tap-to-load');
  el.append(button);
  button.addEventListener(
    'click',
    () => {
      button.remove();
      el.classList.remove('viz-tap-to-load');
      start();
    },
    { once: true }
  );
};

/**
 * Runs `start` once `el` is on screen or within `margin` px of it, so a page
 * of several live views loads each as the visitor gets near it. On a phone,
 * only the page's first live view loads on its own: each of the others shows a
 * button that loads it, since several at once can take more memory than a
 * phone gives a page.
 */
export const when_near = (el, start, margin = 600) => {
  if (on_a_phone() && !first_on_page(el)) {
    ask_first(el, start);
    return;
  }
  if (!('IntersectionObserver' in window)) {
    start();
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      start();
    },
    { rootMargin: `${margin}px 0px` }
  );
  observer.observe(el);
};

/**
 * Leaves the scroll wheel to the page over the live view in `el` until the
 * visitor clicks in it, or presses its play button: scrolling down a page of
 * several views does not zoom each one the pointer passes over. A page asks
 * for this with `data-wheel-gate` on the element; it reads "open" from then.
 */
export const gate_wheel = (el) => {
  // Not seen by the view, and not prevented: the page scrolls.
  const pass = (event) => {
    if (event.isTrusted) event.stopPropagation();
  };
  const OPENERS = ['pointerdown', 'click'];
  const open = (event) => {
    if (!event.isTrusted) return;
    el.removeEventListener('wheel', pass, true);
    OPENERS.forEach((type) => el.removeEventListener(type, open, true));
    el.dataset.wheelGate = 'open';
  };
  el.addEventListener('wheel', pass, { capture: true, passive: true });
  OPENERS.forEach((type) => el.addEventListener(type, open, true));
};

// The docs' demos play their scripts' timings 10% slower than written.
export const DEMO_PACE = 1.1;

/**
 * A step of a demo: its topic (the progress bar's tooltip names it) and, where
 * it is far from the usual few seconds, how long it takes in ms.
 */
export const step = (topic, run, ms) => ({
  topic,
  run,
  ...(ms ? { ms } : {}),
});

/** A control of the visualization in `el`, by the text it shows. */
export const by_text = (el, text) =>
  [...el.querySelectorAll('.ui_container div, .ui_container button')].find(
    (each) =>
      each.children.length === 0 &&
      each.textContent.trim() === text &&
      each.getBoundingClientRect().width > 0
  );

// The control panel's bar charts that show (it holds hidden ones too): the
// boxes they scroll in.
const shown_bar_boxes = (el) => {
  const panel = el.querySelector('.ui_container')?.getBoundingClientRect();
  if (!panel) return [];
  return [
    ...new Set(
      [...el.querySelectorAll('.ui_container svg')]
        .filter((svg) => svg.querySelector('g text'))
        .map((svg) => svg.parentElement)
    ),
  ].filter((box) => {
    const rect = box.getBoundingClientRect();
    return (
      rect.width > 0 && rect.top >= panel.top && rect.bottom <= panel.bottom + 1
    );
  });
};

/**
 * A bar of a control panel's bar chart, by its name, scrolled into its box
 * (only a chart that shows: the panel holds hidden ones too).
 */
export const bar = (el, name) => {
  const boxes = shown_bar_boxes(el);
  const found = [...el.querySelectorAll('.ui_container svg g')].find(
    (each) =>
      each.querySelector('text')?.textContent === String(name) &&
      boxes.includes(each.closest('svg')?.parentElement)
  );
  const box = found?.closest('svg')?.parentElement;
  if (box) {
    const offset =
      found.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (offset < 0 || offset > box.clientHeight - 16) box.scrollTop += offset;
  }
  return found;
};

/**
 * The control panel's bar charts that show, in its order (a Landscape's cell
 * cluster bars, then its gene bars), each back at its top: to outline them.
 */
export const bar_charts = (el) =>
  shown_bar_boxes(el).map((box) => {
    box.scrollTop = 0;
    return box;
  });

/** Types `text` into an input a letter at a time, as a person would. */
export const type_into = (demo, input, text, options) =>
  demo.type(input, text, options);
