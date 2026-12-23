// A demo's held caption (demo.caption in ui/viz_demo.js): bold text on white
// bands at the top left of the view, as a demo's other captions are drawn, but
// one that stays up, and that the visitor can handle. A control at its left
// slides it out of the way, for the rest of the demo (as subtitles are turned
// off), leaving a tab at the view's edge that brings it back. With details
// (Markdown), a control under it opens them in a panel: large, in smaller
// text, scrolling when long.
//
// It is HTML, not the SVG the other captions are, so that its controls take
// the pointer, and so that a caption being written is edited where it shows:
// with `edit` (a tour being made, see ui/tour_control.js), a click on the
// caption makes it a text box of the same type and width, and a line under
// it adds the details.

import { render_markdown } from './markdown';

const SVG = 'http://www.w3.org/2000/svg';
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const BAND = 'rgba(255, 255, 255, 0.9)';
const FADE_MS = 250;
const SLIDE_MS = 300;
const LINE = 1.3; // line height, in font sizes
// A caption is set smaller in a narrow view, down to this size.
const MIN_SIZE = 15;
const FULL_WIDTH = 640;
// The details panel: at most this share of the view's width and height, and
// its text's size in px.
export const DETAILS_SHARE = 0.6;
const DETAILS_SIZE = 14;
// What stands for a caption, and for details, not written yet (while editing).
export const ADD_TEXT = '[add text]';
export const ADD_DETAILS = '[add details]';
const FAINT = 'rgba(0, 0, 0, 0.45)';

// What the details' Markdown is drawn with (the panel's own text is set on it).
const DETAILS_CSS = `
.viz-demo-note-details p { margin: 0 0 8px; }
.viz-demo-note-details > :last-child { margin-bottom: 0; }
.viz-demo-note-details h1, .viz-demo-note-details h2,
.viz-demo-note-details h3, .viz-demo-note-details h4 {
  margin: 10px 0 6px; font-size: 15px; font-weight: 700;
}
.viz-demo-note-details > :first-child { margin-top: 0; }
.viz-demo-note-details ul, .viz-demo-note-details ol {
  margin: 0 0 8px; padding-left: 20px;
}
.viz-demo-note-details code {
  font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 13px;
  background: rgba(0, 0, 0, 0.06); padding: 0 3px;
}
.viz-demo-note-details pre { margin: 0 0 8px; overflow: auto; }
.viz-demo-note-details a { color: #0b57d0; }
.viz-demo-note-details table { border-collapse: collapse; margin: 0 0 8px; }
.viz-demo-note-details th, .viz-demo-note-details td {
  border: 1px solid rgba(0, 0, 0, 0.2); padding: 2px 6px;
}
.viz-demo-note-details blockquote {
  margin: 0 0 8px; padding-left: 10px; border-left: 3px solid rgba(0, 0, 0, 0.2);
}
`;

const CHEVRONS = {
  left: 'M9.5 2 L4 7 L9.5 12',
  right: 'M4.5 2 L10 7 L4.5 12',
  down: 'M2 4.5 L7 10 L12 4.5',
  up: 'M2 9.5 L7 4 L12 9.5',
};

/** A chevron, as heavy as the caption's type. */
const chevron = (direction) => {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 14 14');
  svg.setAttribute('aria-hidden', 'true');
  Object.assign(svg.style, {
    width: '0.6em',
    height: '0.6em',
    display: 'block',
  });
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', CHEVRONS[direction]);
  Object.assign(path.style, {
    fill: 'none',
    stroke: 'black',
    strokeWidth: '3px',
  });
  svg.append(path);
  svg.point = (to) => path.setAttribute('d', CHEVRONS[to]);
  return svg;
};

/** A control of the note: a white band that takes the pointer. */
const control = (name, label) => {
  const made = document.createElement('button');
  made.type = 'button';
  made.className = name;
  made.title = label;
  made.setAttribute('aria-label', label);
  Object.assign(made.style, {
    flex: '0 0 auto',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    margin: '0',
    padding: '0',
    border: 'none',
    background: BAND,
    color: 'black',
    font: 'inherit',
    cursor: 'pointer',
    pointerEvents: 'auto',
  });
  return made;
};

/**
 * A held caption over a view.
 *
 * @param {object} options
 * @param {() => {left: number, top: number, width: number, height: number}}
 *   options.area - The part of the element captions sit in, in its px.
 * @param {number} [options.caption_size=26] - The caption's font size in px
 *   (smaller in a narrow view).
 * @param {(opened: boolean) => void} [options.on_details] - Called when the
 *   details are opened or closed.
 * @returns {object} `el` (to add to the element), `show(text, details,
 *   {edit})`, `clear()`, `reset()` (a caption slid away is back), `place()`,
 *   `open_details()`, `close_details()`, `hidden()`, `details_open()`,
 *   `editing()` and `remove()`. `edit` is `{caption(text), details(text)}`:
 *   the caption and its details can then be written in place, and each is
 *   called with what was written.
 */
export const make_note = ({
  area,
  caption_size = 26,
  on_details = () => {},
}) => {
  const root = document.createElement('div');
  root.className = 'viz-demo-note';
  Object.assign(root.style, {
    position: 'absolute',
    zIndex: '21',
    display: 'none',
    opacity: '0',
    transition: `opacity ${FADE_MS}ms`,
    // The caption slides out of it; the view under it takes the pointer.
    overflow: 'hidden',
    pointerEvents: 'none',
    fontFamily: FONT,
    fontWeight: '900',
    lineHeight: String(LINE),
    color: 'black',
    textAlign: 'left',
    boxSizing: 'border-box',
  });
  const style = document.createElement('style');
  style.textContent = DETAILS_CSS;

  const body = document.createElement('div');
  body.className = 'viz-demo-note-body';
  Object.assign(body.style, {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: '4px',
    transition: `transform ${SLIDE_MS}ms`,
  });
  const row = document.createElement('div');
  Object.assign(row.style, {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '3px',
    maxWidth: '100%',
  });
  // Slides the caption out of the way.
  const hide_button = control('viz-demo-note-hide', 'Hide the captions');
  Object.assign(hide_button.style, { width: '0.9em', height: '1.15em' });
  hide_button.append(chevron('left'));
  // The caption: each of its lines on a white band.
  const text_box = document.createElement('div');
  text_box.className = 'viz-demo-note-caption';
  Object.assign(text_box.style, { flex: '0 1 auto', minWidth: '0' });
  const words = document.createElement('span');
  words.className = 'viz-demo-note-text';
  Object.assign(words.style, {
    background: BAND,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    boxDecorationBreak: 'clone',
    WebkitBoxDecorationBreak: 'clone',
  });
  text_box.append(words);
  row.append(hide_button, text_box);
  // Under the caption: opens its details, or (editing) adds them.
  const more = control('viz-demo-note-expand', 'Show the details');
  Object.assign(more.style, { width: '1.4em', height: '0.9em' });
  const more_mark = chevron('down');
  more.append(more_mark);
  const add = control('viz-demo-note-add', 'Add details to this caption');
  add.textContent = ADD_DETAILS;
  Object.assign(add.style, {
    padding: '1px 8px',
    fontSize: `${DETAILS_SIZE}px`,
    color: FAINT,
  });
  const panel = document.createElement('div');
  panel.className = 'viz-demo-note-details';
  panel.tabIndex = -1;
  Object.assign(panel.style, {
    display: 'none',
    boxSizing: 'border-box',
    padding: '10px 14px',
    background: 'rgba(255, 255, 255, 0.96)',
    boxShadow: '0 1px 4px rgba(0, 0, 0, 0.3)',
    fontSize: `${DETAILS_SIZE}px`,
    fontWeight: '400',
    lineHeight: '1.45',
    overflow: 'auto',
    overscrollBehavior: 'contain',
    outline: 'none',
    pointerEvents: 'auto',
  });
  body.append(row, more, add, panel);
  // What is left of a caption slid away: brings it back.
  const tab = control('viz-demo-note-show', 'Show the captions');
  Object.assign(tab.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: '0.9em',
    height: '1.15em',
    display: 'none',
  });
  tab.append(chevron('right'));
  root.append(style, body, tab);

  let text = '';
  let details = '';
  let edit = null;
  let shown = false;
  let hidden = false;
  let open = false;
  // What is being written: 'caption', 'details' or null; and how to end it.
  let editing = null;
  let end_editing = null;
  let fade = null;

  const place = () => {
    const { left, top, width, height } = area();
    const size = Math.round(
      Math.max(
        Math.min(MIN_SIZE, caption_size),
        Math.min(caption_size, (caption_size * width) / FULL_WIDTH)
      )
    );
    const pad = Math.round(size / 2);
    const wide = Math.max(width - 2 * pad, 4 * size);
    Object.assign(root.style, {
      left: `${left + pad}px`,
      top: `${top + 2 * pad}px`,
      width: `${wide}px`,
      fontSize: `${size}px`,
    });
    words.style.padding = `0 ${pad}px`;
    Object.assign(panel.style, {
      maxWidth: `${Math.round(Math.min(wide, Math.max(width * DETAILS_SHARE, 240)))}px`,
      maxHeight: `${Math.round(Math.max(height * DETAILS_SHARE, 120))}px`,
    });
  };

  // The details, as the viewer reads them; clicked while editing, a text box.
  const draw_details = () => {
    if (editing === 'details') return;
    panel.innerHTML = render_markdown(details);
    panel.querySelectorAll('a[href]').forEach((link) => {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    });
    panel.style.cursor = edit ? 'text' : '';
    panel.title = edit ? 'Click to edit the details' : '';
  };

  const draw = () => {
    const editable = Boolean(edit);
    const has_details = Boolean(details.trim());
    if (editing !== 'caption') {
      words.textContent = text || (editable ? ADD_TEXT : '');
      words.style.color = text ? 'black' : FAINT;
    }
    row.style.display = text || editable ? 'flex' : 'none';
    // Sliding the caption away is the viewer's; clicking it, the maker's.
    hide_button.style.display = editable ? 'none' : 'flex';
    Object.assign(text_box.style, {
      pointerEvents: editable ? 'auto' : 'none',
      cursor: editable ? 'text' : '',
    });
    text_box.title = editable ? 'Click to edit the caption' : '';
    more.style.display = has_details ? 'flex' : 'none';
    more_mark.point(open ? 'up' : 'down');
    const label = open ? 'Hide the details' : 'Show the details';
    more.title = label;
    more.setAttribute('aria-label', label);
    more.setAttribute('aria-expanded', String(open));
    add.style.display = editable && !has_details && !open ? 'flex' : 'none';
    panel.style.display = open ? 'block' : 'none';
    if (open) draw_details();
    body.style.transform = hidden ? 'translateX(-110%)' : 'none';
    tab.style.display = hidden && shown ? 'flex' : 'none';
  };

  const set_open = (next) => {
    if (open === next) return;
    open = next;
    if (!open) end_editing?.(true);
    draw();
    if (open) panel.focus?.({ preventScroll: true });
    on_details(open);
  };

  // Escape closes the details (or leaves what is being written as it was),
  // wherever the keyboard is: heard before anything a page stops keys for.
  const on_key = (event) => {
    if (event.key !== 'Escape' || !root.isConnected) return;
    if (editing) end_editing?.(false);
    else if (open) set_open(false);
    else return;
    // Used here: not also a key for what is around the caption.
    event.preventDefault();
  };
  window.addEventListener('keydown', on_key, true);

  // A text box in place of the caption or the details: `done(value)` is
  // called with what was written when it is kept (Enter, or leaving the box).
  const write_in = (kind, box, done, { enter }) => {
    editing = kind;
    let over = false;
    const finish = (keep) => {
      if (over) return;
      over = true;
      editing = null;
      end_editing = null;
      const value = box.value.replace(/\s+$/, '');
      box.remove();
      done(keep ? value : null);
    };
    end_editing = finish;
    box.addEventListener('keydown', (event) => {
      // Typing stays out of a notebook's, and the page's, keyboard shortcuts.
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      } else if (event.key === 'Enter' && enter(event)) {
        event.preventDefault();
        finish(true);
      }
    });
    ['keyup', 'keypress'].forEach((type) =>
      box.addEventListener(type, (event) => event.stopPropagation())
    );
    box.addEventListener('blur', () => finish(true));
    box.focus({ preventScroll: true });
    box.setSelectionRange?.(box.value.length, box.value.length);
  };

  // The caption, written where it shows: the same type, the view's width.
  const edit_caption = () => {
    if (!edit || editing) return;
    const callbacks = edit;
    const box = document.createElement('textarea');
    box.className = 'viz-demo-note-input';
    box.value = text;
    box.placeholder = ADD_TEXT;
    box.rows = Math.max(1, text.split('\n').length);
    box.setAttribute('aria-label', 'Caption');
    Object.assign(box.style, {
      display: 'block',
      boxSizing: 'border-box',
      width: '100%',
      margin: '0',
      padding: words.style.padding,
      border: 'none',
      outline: '2px solid black',
      background: BAND,
      color: 'black',
      font: 'inherit',
      resize: 'none',
      overflow: 'hidden',
      pointerEvents: 'auto',
    });
    const fit = () => {
      box.style.height = 'auto';
      if (box.scrollHeight) box.style.height = `${box.scrollHeight}px`;
    };
    box.addEventListener('input', fit);
    words.style.display = 'none';
    Object.assign(text_box.style, { flex: '1 1 auto' });
    row.style.width = '100%';
    text_box.append(box);
    fit();
    write_in(
      'caption',
      box,
      (value) => {
        words.style.display = '';
        Object.assign(text_box.style, { flex: '0 1 auto' });
        row.style.width = '';
        const changed = value !== null && value !== text;
        if (changed) text = value;
        draw();
        if (changed) callbacks.caption(value);
      },
      // Shift+Enter breaks the line; Enter alone keeps the caption.
      { enter: (event) => !event.shiftKey }
    );
  };

  // The details, written as Markdown in their panel.
  const edit_details = () => {
    if (!edit || editing) return;
    const callbacks = edit;
    if (!open) {
      open = true;
      draw();
      on_details(true);
    }
    const box = document.createElement('textarea');
    box.className = 'viz-demo-note-input';
    box.value = details;
    box.placeholder =
      'Details, in Markdown: what the viewer reads when they open them.';
    box.setAttribute('aria-label', 'Details');
    Object.assign(box.style, {
      display: 'block',
      boxSizing: 'border-box',
      width: panel.style.maxWidth
        ? `calc(${panel.style.maxWidth} - 28px)`
        : '100%',
      maxWidth: '100%',
      height: '12em',
      margin: '0',
      padding: '6px 8px',
      border: '1px solid rgba(0, 0, 0, 0.4)',
      font: 'inherit',
      resize: 'vertical',
    });
    const hint = document.createElement('div');
    hint.textContent = 'Markdown. Click away to keep it, Esc to leave it.';
    Object.assign(hint.style, {
      marginTop: '4px',
      fontSize: '12px',
      color: FAINT,
    });
    panel.title = '';
    panel.style.cursor = '';
    panel.replaceChildren(box, hint);
    write_in(
      'details',
      box,
      (value) => {
        hint.remove();
        const changed = value !== null && value !== details;
        if (changed) details = value;
        // Nothing written: no panel to leave open.
        if (!details.trim() && open) {
          open = false;
          on_details(false);
        }
        draw();
        if (changed) callbacks.details(value);
      },
      // Enter breaks the line; with Ctrl or Cmd it keeps the details.
      { enter: (event) => event.metaKey || event.ctrlKey }
    );
  };

  hide_button.addEventListener('click', () => {
    hidden = true;
    if (open) set_open(false);
    else draw();
  });
  tab.addEventListener('click', () => {
    hidden = false;
    draw();
  });
  more.addEventListener('click', () => set_open(!open));
  add.addEventListener('click', edit_details);
  text_box.addEventListener('click', () => {
    if (edit && editing !== 'caption') edit_caption();
  });
  panel.addEventListener('click', (event) => {
    // (A link in the details opens; the rest of them is clicked to edit.)
    if (edit && !editing && !event.target.closest?.('a')) edit_details();
  });

  return {
    el: root,
    /**
     * Show a caption (lines split at "\n") and, with `details` (Markdown),
     * the control that opens them. With `edit`, both can be written in place.
     */
    show: (next_text, next_details = '', { edit: next_edit = null } = {}) => {
      end_editing?.(false);
      const was_open = open;
      open = false;
      text = String(next_text ?? '');
      details = String(next_details ?? '');
      edit = next_edit;
      shown = true;
      clearTimeout(fade);
      place();
      draw();
      root.style.display = 'block';
      root.getBoundingClientRect(); // so the change below transitions
      root.style.opacity = '1';
      if (was_open) on_details(false);
    },
    /** Take the caption down (one slid away stays away: see `reset`). */
    clear: () => {
      end_editing?.(false);
      shown = false;
      root.style.opacity = '0';
      clearTimeout(fade);
      fade = setTimeout(() => {
        if (!shown) root.style.display = 'none';
      }, FADE_MS);
      if (open) {
        open = false;
        draw();
        on_details(false);
      } else draw();
    },
    /** A caption slid out of the way is back (a new play of the demo). */
    reset: () => {
      hidden = false;
      draw();
    },
    place,
    open_details: () => set_open(true),
    close_details: () => set_open(false),
    hidden: () => hidden,
    details_open: () => open,
    editing: () => editing,
    remove: () => {
      clearTimeout(fade);
      window.removeEventListener('keydown', on_key, true);
      root.remove();
    },
  };
};
