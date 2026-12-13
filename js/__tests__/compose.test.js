/* global require */

const fs = require('fs');
const path = require('path');

const strip = (source) =>
  source
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');

const { stack } = new Function(
  'CONTROL_FONT_SIZE',
  `${strip(fs.readFileSync(path.join(__dirname, '../widgets/stack_switch.js'), 'utf8'))}; return { stack };`
)('9px');
const { render_arrangement, render_stack_widget, scoped_model } = new Function(
  'stack',
  `${strip(fs.readFileSync(path.join(__dirname, '../widgets/compose.js'), 'utf8'))}; return { render_arrangement, render_stack_widget, scoped_model };`
)(stack);

// A widget model like ipywidgets' (Backbone): listeners can carry a context, and
// off(null, null, context) lets go of all of a context's.
const widget_model = (values = {}, widget_manager = null) => {
  const state = { ...values };
  let handlers = [];
  return {
    widget_manager,
    get: (key) => state[key],
    set: (key, value) => {
      if (Object.is(state[key], value)) return;
      state[key] = value;
      handlers
        .filter(([event]) => event === `change:${key}`)
        .forEach(([, callback]) => callback());
    },
    on: (event, callback, context) => {
      handlers.push([event, callback, context]);
    },
    off: (event, callback, context) => {
      handlers = handlers.filter(
        ([e, cb, ctx]) =>
          !(
            (event == null || e === event) &&
            (callback == null || cb === callback) &&
            (context == null || ctx === context)
          )
      );
    },
    save_changes: jest.fn(),
    listening: () => handlers.length,
  };
};

const manager = (models) => ({ get_model: async (id) => models[id] });

// Stands in for Celldega's render: names the widget, and listens to it.
const render_child = async ({ model, el }) => {
  el.textContent = model.get('component');
  model.on('change:view_request', () => {});
  return () => {
    el.dataset.undrawn = 'yes';
  };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Celldega layouts', () => {
  test('a row draws each widget into a place sized by its layout', async () => {
    const models = {
      a: widget_model({ component: 'Landscape' }),
      b: widget_model({ component: 'Matrix' }),
    };
    const row = widget_model(
      {
        children: ['IPY_MODEL_a', 'IPY_MODEL_b'],
        child_css: [{ width: '600px', flex: '0 0 auto' }, { width: '400px' }],
        own_css: { width: '100%' },
      },
      manager(models)
    );
    const el = document.createElement('div');
    const cleanup = await render_arrangement({
      model: row,
      el,
      render_child,
      direction: 'row',
    });
    // The places are in a box of the row's own; the row's element takes its CSS.
    const box = el.firstElementChild;
    expect(box.className).toBe('celldega-layout');
    const places = [...box.children];
    expect(places.map((place) => place.textContent)).toEqual([
      'Landscape',
      'Matrix',
    ]);
    expect(places[0].style.width).toBe('600px');
    expect(places[0].style.getPropertyValue('flex')).not.toBe('');
    expect([
      box.style.display,
      box.style.flexDirection,
      box.style.overflow,
    ]).toEqual(['flex', 'row', 'auto']);
    expect([el.style.width, el.style.display]).toEqual(['100%', '']);

    // ipywidgets styles a widget's element from its layout and clears what that
    // leaves unset: the row stays a row.
    el.style.removeProperty('display');
    el.style.removeProperty('overflow');
    expect(getComputedStyle(box).display).toBe('flex');

    // A layout changed in Python resizes the place, and clears what it dropped.
    row.set('child_css', [{ width: '500px' }, { width: '400px' }]);
    expect(places[0].style.width).toBe('500px');
    expect(places[0].style.getPropertyValue('flex')).toBe('');

    // Removed, the row lets go of everything its widgets listened to.
    cleanup();
    await flush();
    expect(places[0].dataset.undrawn).toBe('yes');
    expect(models.a.listening()).toBe(0);
    expect(row.listening()).toBe(0);
    expect(el.children.length).toBe(0);
  });

  test('a row that scrolls itself lets its box overflow into it', async () => {
    const models = { a: widget_model({ component: 'Landscape' }) };
    const row = widget_model(
      {
        children: ['IPY_MODEL_a'],
        child_css: [{ width: '900px' }],
        own_css: { width: '100%', overflow: 'auto hidden' },
      },
      manager(models)
    );
    const el = document.createElement('div');
    await render_arrangement({ model: row, el, render_child });
    const box = el.firstElementChild;
    expect(el.style.overflow).toBe('auto hidden');
    expect(box.style.overflow).toBe('visible');

    row.set('own_css', { width: '100%' });
    expect(el.style.overflow).toBe('');
    expect(box.style.overflow).toBe('auto');
  });

  test('a place is sized before its widget draws', async () => {
    const models = { a: widget_model({ component: 'Yearbook' }) };
    const row = widget_model(
      {
        children: ['IPY_MODEL_a'],
        child_css: [{ width: '820px', height: '900px' }],
        own_css: {},
      },
      manager(models)
    );
    const seen = [];
    const measuring = async ({ el }) => {
      // Celldega's render may measure its place before its first await.
      seen.push([el.style.width, el.style.height]);
    };
    await render_arrangement({
      model: row,
      el: document.createElement('div'),
      render_child: measuring,
    });
    expect(seen).toEqual([['820px', '900px']]);
  });

  test('a column puts its widgets one under another and draws again when they change', async () => {
    const models = {
      a: widget_model({ component: 'Landscape' }),
      b: widget_model({ component: 'Yearbook' }),
      c: widget_model({ component: 'Clerk' }),
    };
    const column = widget_model(
      {
        children: ['IPY_MODEL_a', 'IPY_MODEL_b'],
        child_css: [{}, {}],
        own_css: {},
      },
      manager(models)
    );
    const el = document.createElement('div');
    await render_arrangement({
      model: column,
      el,
      render_child,
      direction: 'column',
    });
    expect(el.firstElementChild.style.flexDirection).toBe('column');
    expect(el.firstElementChild.children.length).toBe(2);

    column.set('children', ['IPY_MODEL_c']);
    await flush();
    expect(el.children.length).toBe(1);
    expect(
      [...el.firstElementChild.children].map((place) => place.textContent)
    ).toEqual(['Clerk']);
    expect(models.a.listening()).toBe(0);
  });

  test('a stack shows one widget, follows Python and saved views, and reports switches', async () => {
    const models = {
      t: widget_model({ component: 'Landscape' }),
      c: widget_model({ component: 'Yearbook' }),
    };
    const model = widget_model(
      {
        children: ['IPY_MODEL_t', 'IPY_MODEL_c'],
        labels: ['Tissue', 'Cells'],
        selected: 0,
        child_css: [{ width: '600px' }, { width: '600px' }],
        own_css: { flex: '0 0 auto' },
      },
      manager(models)
    );
    const el = document.createElement('div');
    let measured = null;
    const cleanup = await render_stack_widget({
      model,
      el,
      render_child: async (options) => {
        if (options.model.get('component') === 'Yearbook') {
          const { display, visibility } = options.el.style;
          measured = { display, visibility };
        }
        return render_child(options);
      },
    });
    const buttons = el.querySelectorAll('button');
    expect([...buttons].map((b) => b.textContent)).toEqual(['TISSUE', 'CELLS']);
    const panels = [...el.querySelectorAll('.celldega-stack-panel')];
    // The hidden Yearbook drew laid out but unseen (so it can measure its
    // place), then hid.
    expect(measured).toEqual({ display: '', visibility: 'hidden' });
    expect(panels.map((p) => [p.style.display, p.style.visibility])).toEqual([
      ['', ''],
      ['none', ''],
    ]);
    expect(panels[1].style.width).toBe('600px');
    expect(el.style.position).toBe('relative');

    // A click reports the switch to Python...
    buttons[1].click();
    expect(model.get('selected')).toBe(1);
    expect(model.save_changes).toHaveBeenCalled();
    expect(panels.map((p) => p.style.display)).toEqual(['none', '']);
    // ...and Python switches it.
    model.set('selected', 0);
    expect(panels.map((p) => p.style.display)).toEqual(['', 'none']);

    // A saved view opened in the Yearbook brings it forward; an old one doesn't.
    models.c.set('view_request', { id: 'old', at: Date.now() - 60_000 });
    expect(model.get('selected')).toBe(0);
    models.c.set('view_request', { id: 'new', at: Date.now() + 1 });
    expect(model.get('selected')).toBe(1);

    cleanup();
    await flush();
    expect(models.c.listening()).toBe(0);
    expect(model.listening()).toBe(0);
    expect(el.children.length).toBe(0);
  });

  test('a scoped model lets go of only what it listened to', () => {
    const model = widget_model({ x: 1 });
    const theirs = jest.fn();
    model.on('change:x', theirs);
    const scoped = scoped_model(model);
    const mine = jest.fn();
    scoped.model.on('change:x', mine);
    model.set('x', 2);
    scoped.release();
    model.set('x', 3);
    expect(mine).toHaveBeenCalledTimes(1);
    expect(theirs).toHaveBeenCalledTimes(2);
  });

  test('a layout waits for a widget that arrives after it', async () => {
    const late = widget_model({ component: 'Clerk' });
    let asked = 0;
    const row = widget_model(
      { children: ['IPY_MODEL_late'], child_css: [{}], own_css: {} },
      {
        get_model: async () => {
          asked += 1;
          if (asked < 3) throw new Error('widget model not found');
          return late;
        },
      }
    );
    const el = document.createElement('div');
    await render_arrangement({ model: row, el, render_child });
    expect(asked).toBe(3);
    expect(el.textContent).toBe('Clerk');
  });

  test('a page without a widget manager says the layout cannot be shown', async () => {
    const row = widget_model({
      children: ['IPY_MODEL_a'],
      child_css: [{}],
      own_css: {},
    });
    const el = document.createElement('div');
    await render_arrangement({ model: row, el, render_child });
    expect(el.textContent).toMatch("couldn't be shown");
  });
});
