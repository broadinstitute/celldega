/**
 * A choice named in small text with a ▾ after it: the attribute under CELL
 * (ui/cell_attribute_menu.js) and the dataset under IMG (ui/dataset_dropdown.js).
 * A native <select> lies over the name, so clicking it opens the list, like the
 * view-mode and image dropdowns. It takes one short line of a control column,
 * from the box under it, instead of widening the column's row of buttons.
 */
import { CONTROL_FONT_SIZE } from './control_style';

/** Height in px of a text menu, taken from the box below it. */
export const TEXT_MENU_HEIGHT = 12;

/**
 * @param {object} options
 * @param {string} options.class_name - Class of the menu's element.
 * @param {string} options.label_class - Class of the name shown.
 * @param {string} options.select_class - Class of the <select> over it.
 * @param {string} options.aria_label - What the <select> chooses.
 * @param {string} [options.max_width] - A longer name is cut short. By default
 *   in line with the bars' box under CELL (ui/bar_plot.js), and no wider.
 * @returns {{menu: HTMLElement, label: HTMLElement, select: HTMLSelectElement}}
 *   The menu (not shown until its `display` is set to `flex`), the name's
 *   element, and the select.
 */
export const make_text_menu = ({
  class_name,
  label_class,
  select_class,
  aria_label,
  max_width = '109px',
}) => {
  const menu = document.createElement('div');
  menu.className = class_name;
  Object.assign(menu.style, {
    position: 'relative',
    display: 'none',
    alignItems: 'center',
    flexShrink: '0',
    height: `${TEXT_MENU_HEIGHT}px`,
    lineHeight: `${TEXT_MENU_HEIGHT}px`,
    marginLeft: '5px',
    maxWidth: max_width,
    fontSize: CONTROL_FONT_SIZE,
    color: '#333',
    userSelect: 'none',
  });
  const label = document.createElement('span');
  label.className = label_class;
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
  select.className = select_class;
  select.setAttribute('aria-label', aria_label);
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
  return { menu, label, select };
};
