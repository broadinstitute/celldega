// What the demo scripts share (visualization_previews.js, the Atera kidney
// Landscape's demo): finding a visualization's controls as a person names
// them, and typing into them.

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
