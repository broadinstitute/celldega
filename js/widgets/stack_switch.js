/**
 * The switch of a stack: one text button per widget, the shown one in blue.
 * Several visualizations share one place and one is shown at a time; the others
 * stay rendered, hidden, so switching back is instant.
 *
 * `stack()` draws a stack into a web page (the standalone API). A notebook's
 * `Stack` widget (Python's `dega.viz.Stack`, see compose.js) draws its widgets into
 * the panels of the same `stack()`.
 */

import { CONTROL_FONT_SIZE } from '../ui/control_style';

// The Clustergram's text-button colors.
const ACTIVE = '#3355ff';
const INACTIVE = '#9aa0a6';
const FONT =
  '-apple-system, BlinkMacSystemFont, "San Francisco", "Helvetica Neue", Helvetica, Arial, sans-serif';

/**
 * Draw the switch's buttons into `el`.
 * @param {HTMLElement} el
 * @param {string[]} labels
 * @param {(index: number) => void} on_select
 * @returns {{set_active: (index: number) => void, element: HTMLElement}}
 */
export const make_stack_buttons = (el, labels, on_select) => {
  const bar = document.createElement('div');
  bar.className = 'celldega-stack-switch';
  Object.assign(bar.style, {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    padding: '2px 4px',
    fontFamily: FONT,
    fontSize: CONTROL_FONT_SIZE,
    fontWeight: 'bold',
    userSelect: 'none',
  });
  const buttons = labels.map((label, index) => {
    if (index > 0) {
      const separator = document.createElement('span');
      separator.textContent = '|';
      separator.style.color = INACTIVE;
      bar.appendChild(separator);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = String(label).toUpperCase();
    button.title = `Show ${label}`;
    Object.assign(button.style, {
      border: 'none',
      background: 'transparent',
      padding: '0',
      margin: '0',
      font: 'inherit',
      cursor: 'pointer',
      color: INACTIVE,
    });
    button.addEventListener('click', () => on_select(index));
    bar.appendChild(button);
    return button;
  });
  el.appendChild(bar);
  return {
    element: bar,
    set_active: (active) =>
      buttons.forEach((button, index) => {
        button.style.color = index === active ? ACTIVE : INACTIVE;
        button.setAttribute('aria-pressed', String(index === active));
      }),
  };
};

/**
 * A stack: a switch above one panel per label, one shown at a time. Render a
 * visualization into each panel, then `watch(index, viz.model)` so a saved view
 * opened in it (e.g. a Clerk link) shows it.
 *
 * @param {HTMLElement} el - Container
 * @param {string[]} labels - One per panel, in switch order
 * @param {{selected?: number, on_select?: (index: number) => void}} [options] -
 *   `on_select` hears each switch after the first: a click, a view request or
 *   `select`.
 * @returns {{panels: HTMLElement[], select: (index: number) => void,
 *   watch: (index: number, model: object) => () => void, selected: () => number}}
 *   `watch` returns a function that stops watching.
 */
export const stack = (el, labels, { selected = 0, on_select = null } = {}) => {
  let current = 0;
  let controls = null;
  const panels = labels.map(() => {
    const panel = document.createElement('div');
    panel.className = 'celldega-stack-panel';
    return panel;
  });
  const valid = (index) =>
    Number.isInteger(index) && index >= 0 && index < panels.length;
  const show = (index) => {
    current = index;
    panels.forEach((panel, i) => {
      panel.style.display = i === index ? '' : 'none';
    });
    controls?.set_active(index);
  };
  const select = (index) => {
    if (!valid(index)) return;
    show(index);
    on_select?.(index);
  };
  controls = make_stack_buttons(el, labels, select);
  panels.forEach((panel) => el.appendChild(panel));
  show(valid(selected) ? selected : 0);
  return {
    panels,
    select,
    selected: () => current,
    watch: (index, model) => {
      // Requests saved before the page loaded (e.g. when a notebook reopens) are
      // old news: only newer ones bring a widget forward.
      const since = Date.now();
      const listener = () => {
        const request = model.get('view_request') || {};
        if (request.id && !(Number.isFinite(request.at) && request.at < since))
          select(index);
      };
      model?.on?.('change:view_request', listener);
      return () => model?.off?.('change:view_request', listener);
    },
  };
};
