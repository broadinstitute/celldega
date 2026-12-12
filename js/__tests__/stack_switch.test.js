/* global require */

const fs = require('fs');
const path = require('path');

const strip = (source) =>
  source
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');

const { make_options_model } = new Function(
  `${strip(fs.readFileSync(path.join(__dirname, '../utils/options_model.js'), 'utf8'))}; return { make_options_model };`
)();
const { stack } = new Function(
  'CONTROL_FONT_SIZE',
  `${strip(fs.readFileSync(path.join(__dirname, '../widgets/stack_switch.js'), 'utf8'))}; return { stack };`
)('9px');

describe('stack switch', () => {
  test('a web page stack shows one panel, follows view requests and reports switches', () => {
    const el = document.createElement('div');
    const on_select = jest.fn();
    const page = stack(el, ['Tissue', 'Cells'], { on_select });
    expect(
      [...el.querySelectorAll('button')].map((b) => b.textContent)
    ).toEqual(['TISSUE', 'CELLS']);
    expect(page.panels.map((p) => p.style.display)).toEqual(['', 'none']);
    expect(on_select).not.toHaveBeenCalled(); // not for the first one shown

    const model = make_options_model({});
    const stop = page.watch(1, model);
    model.set('view_request', { id: 'x', at: Date.now() + 1 });
    expect(page.selected()).toBe(1);
    expect(on_select).toHaveBeenLastCalledWith(1);
    expect(page.panels.map((p) => p.style.display)).toEqual(['none', '']);

    el.querySelectorAll('button')[0].click();
    expect(page.selected()).toBe(0);
    expect(on_select).toHaveBeenLastCalledWith(0);

    // A request saved before the page loaded is old news.
    model.set('view_request', { id: 'old', at: Date.now() - 60_000 });
    expect(page.selected()).toBe(0);
    // Stopped, a newer request no longer switches.
    stop();
    model.set('view_request', { id: 'y', at: Date.now() + 1 });
    expect(page.selected()).toBe(0);
  });

  test('a selection out of range shows the first panel', () => {
    const page = stack(document.createElement('div'), ['A', 'B'], {
      selected: 5,
    });
    expect(page.selected()).toBe(0);
    expect(page.panels.map((p) => p.style.display)).toEqual(['', 'none']);
  });
});
