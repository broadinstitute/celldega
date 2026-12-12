/**
 * What cells are shown by (clusters, another per-cell attribute, or a label set
 * such as cell types), named in small text under the CELL button and slider,
 * above the cell bars, with a ▾ after it. A native <select> lies over it, so
 * clicking it opens the list, like the view-mode and image dropdowns. Shown only
 * when there is more than one choice; the cell bars give up its height meanwhile.
 */
import { cell_attribute_options } from '../global_variables/cell_attributes';

import {
  BAR_BOX_HEIGHT,
  BAR_BOX_HEIGHT_VARIABLE,
  CONTROL_FONT_SIZE,
} from './control_style';

/** Height in px of the attribute's name, taken from the cell bars below it. */
export const CELL_ATTRIBUTE_MENU_HEIGHT = 12;

/**
 * @param {object} viz_state - Landscape state (`cats`, `model`).
 * @param {HTMLElement} cell_button - The CELL button; the menu goes under its
 *   row (the button and slider), above the cell bars.
 * @param {(name: string) => void} on_pick - Called with the picked attribute.
 * @returns {{update: () => void, element: HTMLElement}}
 */
export const make_cell_attribute_menu = (viz_state, cell_button, on_pick) => {
  const menu = document.createElement('div');
  menu.className = 'cell_attribute_menu';
  Object.assign(menu.style, {
    position: 'relative',
    display: 'none',
    alignItems: 'center',
    flexShrink: '0',
    height: `${CELL_ATTRIBUTE_MENU_HEIGHT}px`,
    lineHeight: `${CELL_ATTRIBUTE_MENU_HEIGHT}px`,
    // In line with the cell bars' box (ui/bar_plot.js), and no wider.
    marginLeft: '5px',
    maxWidth: '109px',
    fontSize: CONTROL_FONT_SIZE,
    color: '#333',
    userSelect: 'none',
  });
  const label = document.createElement('span');
  label.className = 'cell_attribute_label';
  // A long name is cut short (the select's title gives it whole); the ▾ stays.
  Object.assign(label.style, {
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  });
  const caret = document.createElement('span');
  caret.textContent = '▾';
  caret.setAttribute('aria-hidden', 'true');
  Object.assign(caret.style, {
    flex: 'none',
    paddingLeft: '2px',
    fontWeight: 'bold',
    color: 'blue',
  });
  const select = document.createElement('select');
  select.className = 'cell_attribute_select';
  select.setAttribute('aria-label', 'Show cells by');
  // Invisible over the name and caret: they show, the native list opens on click.
  Object.assign(select.style, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    opacity: '0',
    cursor: 'pointer',
    border: 'none',
    padding: '0',
    margin: '0',
    fontSize: CONTROL_FONT_SIZE,
  });
  menu.append(label, caret, select);
  // Under the CELL button's row, else (a row not yet in its column) after the
  // button.
  const row = cell_button.parentElement;
  (row?.parentElement ? row : cell_button).after(menu);

  const update = () => {
    const options = cell_attribute_options(viz_state);
    const current = viz_state.cats.attribute || '';
    select.replaceChildren(
      ...options.map((each) => {
        const option = document.createElement('option');
        option.value = each.value;
        option.textContent = each.label;
        return option;
      })
    );
    select.value = options.some((o) => o.value === current) ? current : '';
    const name = options.find((o) => o.value === select.value)?.label ?? '';
    label.textContent = name;
    select.title = `Show cells by: ${name} (click for other attributes)`;
    const shown = options.length > 1;
    menu.style.display = shown ? 'flex' : 'none';
    // The cell bars below give up the name's height while it shows.
    const column = menu.parentElement;
    if (column && column !== row) {
      if (shown) {
        column.style.setProperty(
          BAR_BOX_HEIGHT_VARIABLE,
          `${BAR_BOX_HEIGHT - CELL_ATTRIBUTE_MENU_HEIGHT}px`
        );
      } else {
        column.style.removeProperty(BAR_BOX_HEIGHT_VARIABLE);
      }
    }
  };
  select.addEventListener('change', () => {
    const picked = select.value;
    update(); // shows the current choice until the switch lands
    on_pick(picked);
  });
  update();
  return { update, element: menu };
};
