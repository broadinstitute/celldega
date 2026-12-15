/**
 * What cells are shown by (clusters, another per-cell attribute, or a label set
 * such as cell types), named in small text under the CELL button and slider,
 * above the cell bars, with a ▾ after it (ui/text_menu.js). Shown only when
 * there is more than one choice; the cell bars give up its height meanwhile.
 */
import { cell_attribute_options } from '../global_variables/cell_attributes';

import { BAR_BOX_HEIGHT, BAR_BOX_HEIGHT_VARIABLE } from './control_style';
import { TEXT_MENU_HEIGHT, make_text_menu } from './text_menu';

/** Height in px of the attribute's name, taken from the cell bars below it. */
export const CELL_ATTRIBUTE_MENU_HEIGHT = TEXT_MENU_HEIGHT;

/**
 * @param {object} viz_state - Landscape state (`cats`, `model`).
 * @param {HTMLElement} cell_button - The CELL button; the menu goes under its
 *   row (the button and slider), above the cell bars.
 * @param {(name: string) => void} on_pick - Called with the picked attribute.
 * @returns {{update: () => void, element: HTMLElement}}
 */
export const make_cell_attribute_menu = (viz_state, cell_button, on_pick) => {
  const { menu, label, select } = make_text_menu({
    class_name: 'cell_attribute_menu',
    label_class: 'cell_attribute_label',
    select_class: 'cell_attribute_select',
    aria_label: 'Show cells by',
  });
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
