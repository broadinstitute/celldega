/**
 * Celldega's own layouts (Python's `dega.viz.Row`, `Column` and `Stack`): widgets
 * side by side, one under another, or in one place with a switch that shows one
 * at a time.
 *
 * A layout draws its widgets itself. It looks up their models from its `children`
 * references with `widget_manager.get_model`, the one part of the widget manager
 * it uses, and renders each with Celldega's render. It needs no ipywidgets boxes,
 * layouts or links.
 *
 * Python sends the CSS of each widget's place (`child_css`, from the widgets'
 * `layout`) and of the layout's own (`own_css`).
 */

import { stack } from './stack_switch';

const MODEL_PREFIX = 'IPY_MODEL_';

// Like an ipywidgets box, and the room Jupyter leaves around a widget in one.
const BOX = { display: 'flex', 'box-sizing': 'border-box', overflow: 'auto' };
const PLACE = {
  margin: 'var(--jp-widgets-margin, 2px)',
  'box-sizing': 'border-box',
};

// A front end may draw a layout before every widget in it has arrived (large
// widgets take a while, notably in VS Code): wait for them this long.
const MODEL_WAIT_MS = 10_000;
const MODEL_RETRY_MS = 100;

/** A widget's model, once the widget manager has it. */
const wait_for_model = (manager, id, deadline = Date.now() + MODEL_WAIT_MS) =>
  Promise.resolve()
    .then(() => manager.get_model(id))
    .then((found) => {
      if (!found) throw new Error(`widget model ${id} not found`);
      return found;
    })
    .catch((error) => {
      if (Date.now() >= deadline) throw error;
      return new Promise((resolve) => setTimeout(resolve, MODEL_RETRY_MS)).then(
        () => wait_for_model(manager, id, deadline)
      );
    });

/**
 * The models of a layout's widgets, from their references (`IPY_MODEL_<id>`).
 * @param {object} model - The layout's model
 * @returns {Promise<object[]>}
 */
export const child_models = (model) => {
  const refs = model.get('children') || [];
  return Promise.all(
    refs.map((ref) => {
      if (ref && typeof ref.get === 'function') return ref;
      if (typeof model.widget_manager?.get_model !== 'function') {
        throw new Error("this page can't look up the widgets of a layout");
      }
      const id = String(ref ?? '');
      return wait_for_model(
        model.widget_manager,
        id.startsWith(MODEL_PREFIX) ? id.slice(MODEL_PREFIX.length) : id
      );
    })
  );
};

/**
 * A widget's model as anywidget hands one to a view: everything it listens to
 * can be let go at once (`release`) when the layout is removed.
 * @param {object} model
 * @returns {{model: object, release: () => void}}
 */
export const scoped_model = (model) => {
  const context = {};
  return {
    model: {
      get: (...args) => model.get(...args),
      set: (...args) => model.set(...args),
      save_changes: (...args) => model.save_changes?.(...args),
      send: (...args) => model.send?.(...args),
      on: (name, callback) => model.on(name, callback, context),
      off: (name, callback) => model.off?.(name, callback, context),
      widget_manager: model.widget_manager,
    },
    release: () => {
      try {
        model.off?.(null, null, context);
      } catch {
        // A model without Backbone's off-by-context (a web page's options model).
      }
    },
  };
};

/**
 * A function that sets an element's CSS, clearing what it set before and isn't
 * given again.
 * @param {HTMLElement} element
 */
const restyler = (element) => {
  let previous = [];
  return (css = {}) => {
    const entries = Object.entries(css || {}).filter(
      ([, value]) => value !== null && value !== undefined && value !== ''
    );
    const names = new Set(entries.map(([name]) => name));
    previous
      .filter((name) => !names.has(name))
      .forEach((name) => element.style.removeProperty(name));
    entries.forEach(([name, value]) =>
      element.style.setProperty(name, String(value))
    );
    previous = [...names];
  };
};

/** Draw one widget into its place; resolves to its cleanup. */
const render_into = async (scoped, place, render_child) => {
  let cleanup = null;
  try {
    cleanup = await render_child({ model: scoped.model, el: place });
  } catch (error) {
    place.textContent = `This widget couldn't be shown: ${error?.message || error}`;
  }
  return () => {
    try {
      if (typeof cleanup === 'function') cleanup();
    } finally {
      scoped.release();
    }
  };
};

/**
 * Draw a layout's widgets into the places `build` makes, and keep them current:
 * the CSS follows `own_css` and `child_css`, and new `children` (or another of
 * `redraw_on`) draw again. `after_draw` runs once they have all drawn.
 *
 * @returns {Promise<() => void>} Cleanup
 */
const draw_layout = async ({
  model,
  el,
  render_child,
  base = {},
  place_base = {},
  build,
  redraw_on = [],
  after_draw = null,
}) => {
  const style_self = restyler(el);
  let current = null;
  let generation = 0;

  const restyle = () => {
    const own = model.get('own_css') || {};
    style_self({ ...base, ...own });
    current?.style_box?.(own);
    const css = model.get('child_css') || [];
    current?.styles.forEach((style, index) =>
      style({ ...place_base, ...(css[index] || {}) })
    );
  };

  const clear = () => {
    if (!current) return;
    const { pending, cleanup } = current;
    current = null;
    pending.forEach((drawn) => drawn.then((undraw) => undraw()));
    cleanup?.();
    el.replaceChildren();
  };

  const draw = async () => {
    const mine = ++generation;
    clear();
    let models = [];
    try {
      models = await child_models(model);
    } catch (error) {
      if (mine === generation) {
        el.textContent = `This layout couldn't be shown: ${error?.message || error}`;
      }
      return;
    }
    if (mine !== generation) return;
    const children = models.map(scoped_model);
    const { places, cleanup, style_box } = build(children);
    // Places take their sizes before their widgets draw: a widget may measure
    // its place as it draws.
    const pending = [];
    current = { pending, cleanup, style_box, styles: places.map(restyler) };
    restyle();
    children.forEach((child, index) =>
      pending.push(
        places[index]
          ? render_into(child, places[index], render_child)
          : Promise.resolve(child.release)
      )
    );
    await Promise.all(pending);
    if (mine === generation) after_draw?.();
  };

  const listeners = [
    ['change:own_css', restyle],
    ['change:child_css', restyle],
    ...['children', ...redraw_on].map((name) => [`change:${name}`, draw]),
  ];
  listeners.forEach(([event, listener]) => model.on(event, listener));
  await draw();
  return () => {
    generation += 1;
    listeners.forEach(([event, listener]) => model.off?.(event, listener));
    clear();
  };
};

/**
 * Render a Row or Column (Python's `dega.viz.Row` / `Column`): its widgets side
 * by side, or one under another.
 *
 * The places go in a box of the layout's own, inside `el`. Shown in a notebook,
 * `el` is a widget view's element, which ipywidgets styles from the layout's
 * `layout`; each time it does, it clears the properties that `layout` leaves
 * unset (`display` and `overflow` among them), so a flex box set on `el` itself
 * would not last. `el` takes the layout's own CSS (`own_css`, the same as
 * ipywidgets gives it); where that scrolls (an `overflow`), `el` scrolls and the
 * box overflows into it, and otherwise the box scrolls, like an ipywidgets box.
 *
 * @param {{model: object, el: HTMLElement, render_child: Function,
 *   direction?: 'row' | 'column'}} options - `render_child` is Celldega's render.
 * @returns {Promise<() => void>} Cleanup
 */
export const render_arrangement = ({
  model,
  el,
  render_child,
  direction = 'row',
}) =>
  draw_layout({
    model,
    el,
    render_child,
    place_base: PLACE,
    build: (children) => {
      const box = document.createElement('div');
      box.className = 'celldega-layout';
      el.appendChild(box);
      const style_box = restyler(box);
      return {
        places: children.map(() => {
          const place = document.createElement('div');
          place.className = 'celldega-place';
          box.appendChild(place);
          return place;
        }),
        style_box: (own) =>
          style_box({
            ...BOX,
            'flex-direction': direction,
            // Fills a layout given a height, so its widgets stretch to it.
            height: '100%',
            overflow: own.overflow ? 'visible' : BOX.overflow,
          }),
      };
    },
  });

// A hidden panel while its widget first draws: laid out, unseen and out of the way.
const MEASURING = {
  position: 'absolute',
  top: '0',
  left: '0',
  visibility: 'hidden',
  'pointer-events': 'none',
};
const measure = (panel) => {
  panel.style.display = '';
  Object.entries(MEASURING).forEach(([name, value]) =>
    panel.style.setProperty(name, value)
  );
};
const settle = (panel) =>
  Object.keys(MEASURING).forEach((name) => panel?.style.removeProperty(name));

/**
 * Render a Stack (Python's `dega.viz.Stack`): its widgets in one place, a switch
 * above them showing one at a time. The shown one is the model's `selected`,
 * which the switch and Python both set. A saved view opened in a widget (a
 * Snapshot card, a pin, a Clerk link) brings it forward, without a kernel too.
 *
 * @param {{model: object, el: HTMLElement, render_child: Function}} options
 * @returns {Promise<() => void>} Cleanup
 */
export const render_stack_widget = async ({ model, el, render_child }) => {
  let page = null;
  const report = (index) => {
    if (page) settle(page.panels[index]);
    if (model.get('selected') === index) return;
    model.set('selected', index);
    model.save_changes?.();
  };
  const follow = () => page?.select(model.get('selected'));
  model.on('change:selected', follow);
  const cleanup = await draw_layout({
    model,
    el,
    render_child,
    base: { position: 'relative' },
    redraw_on: ['labels'],
    build: (children) => {
      page = stack(el, model.get('labels') || [], {
        selected: model.get('selected') ?? 0,
        on_select: report,
      });
      // The hidden widgets first draw laid out but unseen, so a widget that
      // measures its place as it draws (a Yearbook without a width) gets its
      // real size rather than none.
      page.panels.forEach((panel, index) => {
        if (index !== page.selected()) measure(panel);
      });
      const stops = children.map((child, index) =>
        page.watch(index, child.model)
      );
      return {
        places: page.panels,
        cleanup: () => stops.forEach((stop) => stop()),
      };
    },
    after_draw: () =>
      page?.panels.forEach((panel, index) => {
        settle(panel);
        panel.style.display = index === page.selected() ? '' : 'none';
      }),
  });
  return () => {
    model.off?.('change:selected', follow);
    cleanup();
  };
};
