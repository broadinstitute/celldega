// A tour over a live visualization (ui/tour.js): given, or made.
//
// Given (`tour_edit` off), it is a guided demo (ui/viz_demo.js) whose steps are
// the tour's stops: a large play button over the view, named after the tour,
// then the demo's bar, a segment a stop.
//
// Made (`tour_edit` on), the same bar is always there, along the bottom of the
// view, and the view stays the maker's to move in:
//
//   Preview | segments ... | + | 3 / 5 | Cancel | Save
//
// "+" adds a stop after the selected one, the view as it is now. (The bar
// calls a stop a section.) A click on a segment selects its stop and shows its
// view; its caption is then in the view, where it plays, to be written in
// place, with its details under it. Moving in the view does not change the
// stop by itself: while the view is not the one the stop saved, Save is blue
// and takes the view for the stop (and writes the tour), and Cancel, or
// Escape, puts the view back. The × at the segment's corner deletes the stop
// (Undo, for a few seconds, brings it back), as Delete or Backspace on the
// segment does; Alt+← and Alt+→ move it. Preview plays the tour as it is,
// from its first stop, and returns to the view it started from.
//
// What is made is kept in the model's `tour_data` as it is made (so turning
// `tour_edit` off plays it, saved or not), and Save writes it: Python does,
// to the tour's file, where there is a kernel; without one it is downloaded.
// A tour has its own capture and its own file: it does not go through SNAP.

/* eslint-disable no-console -- a stop that cannot be shown or read says so in
   the console, beside the message in the bar */

import {
  SELECT_GLIDE_MS,
  THUMBNAIL_SIZE,
  add_stop,
  delete_stop,
  empty_tour,
  local_time,
  move_stop,
  same_state,
  stop_changes,
  tour_file_name,
  tour_json,
  tour_label,
  tour_steps,
  tour_title,
  update_stop,
  valid_tour,
  view_between,
} from './tour';
import { add_demo, bar_button } from './viz_demo';

const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
// How often the view is compared with the selected stop's (Save and Cancel).
const DIRTY_EVERY_MS = 400;
// How long a deleted stop can be brought back, and a message stays up.
const UNDO_MS = 5000;
const SAID_MS = 4000;
// How long Python is waited for before a tour is downloaded instead (a page
// saved from a notebook has a model to send with, and no kernel to answer).
const SAVE_REPLY_MS = 6000;

const list = (names) =>
  names.length > 1
    ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    : names[0] || '';

/**
 * Give or make the tour of a visualization.
 *
 * @param {object} options
 * @param {HTMLElement} options.el - The element the visualization is in.
 * @param {object} options.viz - The visualization: `get_replay_state()`,
 *   `apply_state(changes)`, and where it has them `set_view(view)`,
 *   `capture_raster(options)` (a stop's thumbnail) and `settle()`.
 * @param {object} options.model - Its model: `tour_data` (the tour), `tour_edit`
 *   (whether it is being made) and `tour_unsaved`. It may be a plain object.
 * @param {() => object} [options.record] - What a tour records of the data it
 *   is of (`source`, `identity`), as it is edited.
 * @param {(tour: object) => string[]} [options.differences] - What of a
 *   tour's data is not this visualization's (none: the tour is of it). A tour
 *   of other data is not played: a message says so.
 * @returns {{dispose: () => void, demo: () => object|null}}
 */
export const add_tour_control = ({
  el,
  viz,
  model,
  record = () => ({}),
  differences = () => [],
}) => {
  // A model without `set` (a plain object) keeps what is made here.
  const local = {};
  const read = (key) => (key in local ? local[key] : model?.get?.(key));
  const write = (key, value) => {
    if (typeof model?.set === 'function') model.set(key, value);
    else local[key] = value;
  };
  const tour_now = () => {
    const tour = read('tour_data');
    return valid_tour(tour) ? tour : null;
  };

  let demo = null;
  let editor = null;
  let refused = null;
  let disposed = false;
  // Writing `tour_data` here: its change is not one to rebuild for.
  let writing = false;
  // The stop selected while the tour is made (kept while it is given).
  let selected = -1;

  const base_options = (tour) => ({
    cursor: false,
    whole_steps: true,
    // A segment clicked while the tour plays pauses it there.
    pause_on_pick: true,
    restore: 'before',
    noun: 'tour',
    part: 'Section',
    title: tour_title(tour),
    label: tour_label(tour),
  });

  // A tour of other data: said where its bar would be, and not played.
  const refuse = (parts) => {
    if (getComputedStyle(el).position === 'static')
      el.style.position = 'relative';
    refused = document.createElement('div');
    refused.className = 'viz-tour-refused';
    refused.setAttribute('role', 'status');
    refused.textContent =
      `This tour is of other data (its ${list(parts)} differ from the data ` +
      'shown), so it is not played here.';
    Object.assign(refused.style, {
      position: 'absolute',
      left: '8px',
      bottom: '8px',
      zIndex: '21',
      maxWidth: '80%',
      padding: '4px 8px',
      background: 'rgba(255, 255, 255, 0.92)',
      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.25)',
      fontFamily: FONT,
      fontWeight: '900',
      fontSize: '13px',
      color: 'black',
    });
    el.append(refused);
    console.warn(`[tour] ${refused.textContent}`);
  };

  // --- making a tour ---------------------------------------------------------
  const make_editor = () => {
    const tour = () => tour_now() || empty_tour(read('tour_name') || 'tour');
    const stop = () => tour().stops[selected];

    const preview = bar_button('viz-tour-preview');
    preview.textContent = 'Preview';
    const plus = bar_button('viz-tour-add');
    plus.textContent = '+';
    plus.title = 'Add a section: the view as it is now';
    plus.setAttribute('aria-label', plus.title);
    Object.assign(plus.style, { minWidth: '30px', fontSize: '18px' });
    const status = document.createElement('span');
    status.className = 'viz-tour-status';
    status.setAttribute('role', 'status');
    Object.assign(status.style, {
      flex: '0 0 auto',
      minWidth: '44px',
      textAlign: 'right',
      whiteSpace: 'nowrap',
      fontSize: '14px',
      fontVariantNumeric: 'tabular-nums',
    });
    // Cancel and Save, side by side in the room of one button. Save is blue
    // while there is something to save: the view is not the selected
    // section's any more, or the tour has edits that are not in its file.
    // Cancel (and Escape) puts the view back to the selected section's.
    const cancel = bar_button('viz-tour-cancel');
    cancel.textContent = 'Cancel';
    const save = bar_button('viz-tour-save');
    save.textContent = 'Save';
    [cancel, save].forEach((button) => {
      button.style.minWidth = '58px';
    });

    // Over the selected segment, at its corner: the × that deletes its section.
    const marks = document.createElement('div');
    marks.className = 'viz-tour-marks';
    Object.assign(marks.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '0',
      height: '0',
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'viz-tour-delete';
    remove.textContent = '×';
    remove.title = 'Delete this section';
    remove.setAttribute('aria-label', remove.title);
    Object.assign(remove.style, {
      position: 'absolute',
      top: '-8px',
      width: '18px',
      height: '18px',
      boxSizing: 'border-box',
      padding: '0 0 2px',
      border: '2px solid black',
      borderRadius: '50%',
      background: 'white',
      color: 'black',
      fontFamily: FONT,
      fontWeight: '900',
      fontSize: '13px',
      lineHeight: '1',
      cursor: 'pointer',
    });
    marks.append(remove);

    let playing = false;
    // The view is not the selected section's: Save takes it, Cancel leaves it.
    let dirty = false;
    let saving = false;
    // A request to the visualization under way: its view is on its way.
    let applying = 0;
    let adding = false;
    // A stop just deleted: {tour, selected, timer}.
    let undo = null;
    // A message in place of the count: {text, timer}.
    let said = null;
    // The save Python has not answered: its id and the tour sent, and the
    // wait for it.
    let request = 0;
    let pending = null;
    let waiting = null;
    // Saved, unless the tour has been edited since it was sent.
    const mark_saved = (sent) => {
      if (tour_json(tour()) !== tour_json(sent)) return;
      write('tour_unsaved', false);
      model?.save_changes?.();
    };

    const place_marks = () => {
      const part = demo?.segments()[selected];
      if (!part) return;
      const { offsetLeft: left, offsetWidth: width } = part.button;
      remove.style.left = `${left + width - 10}px`;
    };

    // Save and Cancel as there is something to save or to put back: redrawn
    // only when that changes (the view is looked at several times a second).
    let save_key = null;
    const dress_save = () => {
      const unsaved = Boolean(read('tour_unsaved'));
      const file = tour_file_name(tour());
      const key = [dirty, unsaved, selected, file].join('|');
      if (key === save_key) return;
      save_key = key;
      const ready = dirty || unsaved;
      save.dataset.ready = String(ready);
      Object.assign(
        save.style,
        ready
          ? { background: 'blue', borderColor: 'blue', color: 'white' }
          : {
              background: 'white',
              borderColor: 'rgba(0, 0, 0, 0.35)',
              color: 'rgba(0, 0, 0, 0.45)',
            }
      );
      save.title = dirty
        ? `Save this view as section ${selected + 1}, and the tour (${file})`
        : `Save the tour (${file})`;
      save.setAttribute('aria-label', save.title);
      cancel.disabled = !dirty;
      cancel.style.opacity = dirty ? '1' : '0.4';
      cancel.style.cursor = dirty ? 'pointer' : 'default';
      cancel.title = dirty
        ? `Put the view back to section ${selected + 1} (Esc)`
        : 'The view is the selected section’s: nothing to cancel';
      cancel.setAttribute('aria-label', cancel.title);
    };

    // What the status shows, redrawn only when it changes: its Undo is not
    // replaced under a click on it.
    let status_key = null;
    const say = () => {
      const { stops } = tour();
      const count = `${selected >= 0 ? selected + 1 : '–'} / ${stops.length}`;
      const key = undo ? 'undo' : said?.text || (stops.length ? count : 'none');
      if (key === status_key) return;
      status_key = key;
      status.replaceChildren();
      if (undo) {
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'viz-tour-undo';
        back.textContent = 'Undo';
        Object.assign(back.style, {
          padding: '0',
          border: 'none',
          background: 'transparent',
          color: 'black',
          font: 'inherit',
          textDecoration: 'underline',
          cursor: 'pointer',
        });
        // eslint-disable-next-line no-use-before-define -- called on a click
        back.addEventListener('click', () => undo_delete());
        status.append('Section deleted · ', back);
      } else if (said) status.textContent = said.text;
      else status.textContent = stops.length ? count : 'No sections yet';
    };
    const say_for = (text, ms = SAID_MS) => {
      if (said) clearTimeout(said.timer);
      said = {
        text,
        timer: setTimeout(() => {
          said = null;
          say();
        }, ms),
      };
      say();
    };
    const forget_undo = () => {
      if (undo) clearTimeout(undo.timer);
      undo = null;
    };

    // The selected stop's caption, where it plays, to be written in place.
    const show_selected = () => {
      const chosen = stop();
      const note = demo.note();
      if (!chosen) {
        note.clear();
        return;
      }
      const at = selected;
      const change = (changes) => {
        forget_undo();
        // eslint-disable-next-line no-use-before-define -- called on an edit
        commit(update_stop(tour(), at, changes).tour, at);
      };
      note.show(chosen.caption || '', chosen.details || '', {
        edit: {
          caption: (text) => change({ caption: text }),
          details: (text) => change({ details: text }),
        },
      });
    };

    const check_dirty = () => {
      if (playing || applying) return;
      let next = false;
      try {
        next =
          Boolean(stop()) && !same_state(viz.get_replay_state(), stop().state);
      } catch {
        next = false;
      }
      dirty = next;
      dress_save();
    };

    // What the bar shows of the tour as it is: called by the demo whenever it
    // dresses its bar (a preview started or ended, the stops changed).
    const decorate = ({ playing: now_playing }) => {
      if (!demo) return;
      const started = !playing && now_playing;
      const ended = playing && !now_playing;
      playing = now_playing;
      const { stops } = tour();
      demo.segments().forEach(({ track }, index) => {
        track.style.background =
          !playing && index === selected ? 'black' : 'rgba(0, 0, 0, 0.14)';
      });
      demo.quiet(playing ? -1 : selected);
      // (Not beside the bar's own ×, which stops a preview.)
      marks.style.display = playing || !stop() ? 'none' : 'block';
      place_marks();
      preview.disabled = !stops.length;
      preview.style.opacity = stops.length ? '1' : '0.4';
      preview.title = stops.length
        ? 'Play the tour as it is, from its first section'
        : 'Add a section to preview the tour';
      preview.setAttribute('aria-label', preview.title);
      dress_save();
      say();
      // A preview shows each stop's caption as it plays: the one being
      // written goes, and is back when the preview is over.
      if (started) demo.note().clear();
      // eslint-disable-next-line no-use-before-define -- after a preview
      if (ended) refresh();
    };

    const refresh = ({ focus = false } = {}) => {
      const { stops } = tour();
      if (selected >= stops.length) selected = stops.length - 1;
      demo.set_steps(tour_steps(tour()));
      if (playing) return;
      show_selected();
      check_dirty();
      if (focus)
        (demo.segments()[selected]?.button || plus).focus({
          preventScroll: true,
        });
    };

    // The tour as edited: kept in the model, with what it records of the data.
    const commit = (next, index = selected, options = {}) => {
      selected = index;
      writing = true;
      try {
        write('tour_data', { ...next, ...record() });
        write('tour_unsaved', true);
        model?.save_changes?.();
      } finally {
        writing = false;
      }
      refresh(options);
    };

    // The camera's way to a stop's view, a frame at a time (as the tour moves
    // between stops, but quicker): `gone` says a later selection took over.
    const glide_to = async (view, gone) => {
      const from = viz.get_replay_state().view;
      if (!from || typeof viz.set_view !== 'function') return;
      const start = performance.now();
      for (;;) {
        const t = Math.min(1, (performance.now() - start) / SELECT_GLIDE_MS);
        if (gone() || t >= 1) return;
        viz.set_view(view_between(from, view, t));
        // eslint-disable-next-line no-await-in-loop -- one frame after another
        await new Promise((resolve) => {
          setTimeout(resolve, 16);
        });
      }
    };

    // Shows a stop (a segment clicked, a stop deleted): its dataset and space
    // first, then the camera glides to its view, where the rest is applied.
    let showing = 0;
    const show = async (index) => {
      if (playing) return;
      selected = index;
      decorate({ playing });
      show_selected();
      const chosen = stop();
      if (!chosen) return;
      // On its way, the view is not one to save in the section.
      dirty = false;
      dress_save();
      applying += 1;
      showing += 1;
      const mine = showing;
      const gone = () => mine !== showing || playing || disposed;
      try {
        const { dataset, space, ...rest } = stop_changes(
          chosen,
          viz.get_replay_state()
        );
        const first = Object.fromEntries(
          Object.entries({ dataset, space }).filter(
            ([, value]) => value != null
          )
        );
        if (Object.keys(first).length) await viz.apply_state(first);
        if (rest.view && !gone()) await glide_to(rest.view, gone);
        // At rest: the view loads what it holds, and the other settings go on.
        if (Object.keys(rest).length && !gone()) await viz.apply_state(rest);
      } catch (error) {
        console.warn('[tour] could not show the stop', error);
        say_for('This section could not be shown');
      } finally {
        applying -= 1;
      }
      check_dirty();
    };
    // The stop last selected, once it is shown: what reads the view (a stop
    // added, a preview started) waits for the camera to arrive.
    let arrived = Promise.resolve();
    const select = (index) => {
      arrived = show(index);
      return arrived;
    };

    // A small picture of the view, for the timeline's tooltip.
    const thumbnail = () => {
      try {
        const shot = viz.capture_raster?.({
          max_size: 4 * THUMBNAIL_SIZE,
          thumb_size: THUMBNAIL_SIZE,
        });
        return shot?.thumb ? `data:image/png;base64,${shot.thumb}` : null;
      } catch {
        return null;
      }
    };
    // The view as it is, once it is at rest (see the Landscape's `settle`).
    const view_now = async () => {
      await arrived;
      await viz.settle?.();
      return { state: viz.get_replay_state(), thumbnail: thumbnail() };
    };

    const add = async () => {
      if (playing || adding) return;
      adding = true;
      try {
        const { state, thumbnail: picture } = await view_now();
        forget_undo();
        const added = add_stop(
          tour(),
          {
            caption: '',
            details: '',
            state,
            ...(picture ? { thumbnail: picture } : {}),
          },
          selected
        );
        commit(added.tour, added.index);
      } catch (error) {
        console.warn('[tour] could not add a stop', error);
        say_for('The view could not be read');
      } finally {
        adding = false;
      }
    };

    // The selected section takes the view as it is now (Save does this).
    const use_view = async () => {
      if (playing || !stop()) return;
      const at = selected;
      const now = await view_now();
      forget_undo();
      commit(update_stop(tour(), at, now).tour, at);
    };

    // Cancel, and Escape: the view goes back to the selected section's, and
    // what was changed in it since (the camera, the genes or clusters, the
    // layers) is left. Text already kept in the section stays.
    const cancel_view = () => {
      check_dirty();
      if (playing || !dirty || !stop()) return false;
      select(selected);
      return true;
    };

    const delete_selected = ({ focus = false } = {}) => {
      if (playing || !stop()) return;
      const before = { tour: tour(), selected };
      const after = delete_stop(before.tour, selected);
      forget_undo();
      undo = {
        ...before,
        timer: setTimeout(() => {
          undo = null;
          say();
        }, UNDO_MS),
      };
      commit(after.tour, after.index, { focus });
      // The stop now selected is the one shown.
      select(after.index);
    };
    const undo_delete = () => {
      if (!undo || playing) return;
      const { tour: was, selected: at } = undo;
      forget_undo();
      commit(was, at);
      select(at);
    };

    const move_selected = (by) => {
      if (playing || !stop()) return;
      const moved = move_stop(tour(), selected, by);
      if (moved.index === selected) return;
      forget_undo();
      commit(moved.tour, moved.index, { focus: true });
    };

    const download = (now) => {
      const stamp = local_time();
      const file = tour_json({
        ...now,
        created: now.created || stamp,
        updated: stamp,
      });
      const url = URL.createObjectURL(
        new Blob([file], { type: 'application/json' })
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = tour_file_name(now);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      mark_saved(now);
      decorate({ playing });
      say_for(`Downloaded ${tour_file_name(now)}`);
    };
    const save_tour = () => {
      if (playing) return;
      const now = tour();
      forget_undo();
      if (typeof model?.send !== 'function') {
        download(now);
        return;
      }
      request += 1;
      const id = request;
      pending = { id, tour: now };
      model.send({ event: 'tour_save', id, tour: now });
      say_for('Saving…', SAVE_REPLY_MS + 1000);
      clearTimeout(waiting);
      waiting = setTimeout(() => {
        if (pending?.id !== id) return;
        pending = null;
        download(now);
        say_for(`No kernel answered: downloaded ${tour_file_name(now)}`);
      }, SAVE_REPLY_MS);
    };
    // Save: what the view shows is what its section saves, then the tour is
    // written.
    const save_all = async () => {
      if (playing || saving) return;
      check_dirty();
      if (!dirty || !stop()) {
        save_tour();
        return;
      }
      saving = true;
      try {
        await use_view();
        save_tour();
      } catch (error) {
        console.warn('[tour] could not save the view', error);
        say_for('The view could not be read');
      } finally {
        saving = false;
      }
    };
    // Python's answer: tour_saved {id, path}, or tour_error {id, error}.
    const on_message = (msg) => {
      if (!['tour_saved', 'tour_error'].includes(msg?.event)) return;
      if (msg.id !== pending?.id) return;
      const sent = pending.tour;
      pending = null;
      clearTimeout(waiting);
      if (msg.event === 'tour_saved') {
        mark_saved(sent);
        decorate({ playing });
        say_for(`Saved ${msg.path}`);
      } else say_for(`Not saved: ${msg.error}`, 2 * SAID_MS);
    };

    // Escape cancels what was changed in the view, with the pointer over the
    // visualization or the keyboard in it: not while text is being written
    // (Escape leaves the text box) or a section's details are open (Escape
    // closes them).
    const on_escape = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || playing) return;
      if (
        event.target?.closest?.(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
        )
      )
        return;
      const note = demo?.note();
      if (note?.editing?.() || note?.details_open?.()) return;
      if (!el.matches(':hover') && !el.contains(document.activeElement)) return;
      if (cancel_view()) event.preventDefault();
    };

    // Delete or Backspace on the selected segment deletes its stop, and
    // Alt+← / Alt+→ move it: with the keyboard on the segment, not in a text
    // box.
    const on_key = (event) => {
      if (playing) return;
      const index = demo
        .segments()
        .findIndex(({ button }) => button === event.target);
      if (index < 0 || index !== selected) return;
      if (event.key === 'Delete' || event.key === 'Backspace')
        delete_selected({ focus: true });
      else if (event.altKey && event.key === 'ArrowLeft') move_selected(-1);
      else if (event.altKey && event.key === 'ArrowRight') move_selected(1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };

    demo = add_demo(el, viz, tour_steps(tour()), {
      ...base_options(tour()),
      open: true,
      extras: { before: [preview], after: [plus, status, cancel, save] },
      on_pick: (index) => select(index),
      on_dress: decorate,
    });
    demo.bar.append(marks);
    demo.timeline.addEventListener('keydown', on_key);
    preview.addEventListener('click', async () => {
      // The whole tour, from its first stop. (Once the camera is where it
      // was going: the preview returns to the view it started from.)
      await arrived;
      if (!playing && tour().stops.length) demo.play(0);
    });
    plus.addEventListener('click', add);
    cancel.addEventListener('click', cancel_view);
    remove.addEventListener('click', () => delete_selected());
    save.addEventListener('click', save_all);
    model?.on?.('msg:custom', on_message);
    const on_unsaved = () => decorate({ playing });
    model?.on?.('change:tour_unsaved', on_unsaved);
    const resized =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(place_marks)
        : null;
    resized?.observe(el);
    const poll = setInterval(check_dirty, DIRTY_EVERY_MS);
    refresh();
    // (After the caption's own Escape, which the first refresh sets up.)
    window.addEventListener('keydown', on_escape, true);

    return {
      refresh,
      busy: () => playing,
      dispose: () => {
        clearInterval(poll);
        clearTimeout(waiting);
        if (said) clearTimeout(said.timer);
        forget_undo();
        resized?.disconnect();
        window.removeEventListener('keydown', on_escape, true);
        model?.off?.('msg:custom', on_message);
        model?.off?.('change:tour_unsaved', on_unsaved);
        marks.remove();
      },
    };
  };

  const teardown = () => {
    editor?.dispose();
    demo?.remove();
    refused?.remove();
    editor = null;
    demo = null;
    refused = null;
  };

  // The tour as the model has it now: given, made, or (of other data) refused.
  const build = () => {
    teardown();
    if (disposed) return;
    const tour = tour_now();
    const edit = Boolean(read('tour_edit'));
    if (!tour && !edit) return;
    const parts = tour ? differences(tour) : [];
    if (parts.length) {
      refuse(parts);
      return;
    }
    if (edit) editor = make_editor();
    else if (tour.stops.length)
      demo = add_demo(el, viz, tour_steps(tour), base_options(tour));
  };

  const on_data = () => {
    if (writing) return;
    // A tour set from outside (Python): the one being made shows it; a
    // preview under way shows it when it is over.
    if (editor && !refused) {
      if (!editor.busy()) editor.refresh();
    } else build();
  };
  const on_edit = () => build();
  model?.on?.('change:tour_data', on_data);
  model?.on?.('change:tour_edit', on_edit);
  build();

  return {
    demo: () => demo,
    dispose: () => {
      disposed = true;
      model?.off?.('change:tour_data', on_data);
      model?.off?.('change:tour_edit', on_edit);
      teardown();
    },
  };
};
