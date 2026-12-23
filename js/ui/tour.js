// A tour: an ordered set of stops over a live visualization, each a saved
// view (the visualization's whole replay settings, never a change from the
// stop before, so stops can be reordered, deleted and jumped into), a short
// caption and optional longer details. This file holds what a tour is,
// whatever draws it: its record, the edits a maker makes to it, and the
// script the guided demo plays it as (ui/viz_demo.js). The controls are in
// ui/tour_control.js.
//
//   {
//     "celldega_tour": 1,
//     "name": "glomeruli",
//     "source": {...},      // where the data came from, as a Snapshot records
//     "identity": {...},    // what the data is: compared before a tour plays
//     "stops": [
//       { "caption": "...", "details": "Markdown", "state": {...},
//         "thumbnail": "data:image/png;base64,..." }
//     ]
//   }

/** The version of the tour record this code writes and reads. */
export const TOUR_VERSION = 1;

// A stop's segment lasts as long as the camera takes to get to its view and
// its caption takes to read: so long a character, and no less than the
// shortest. A stop without a caption rests a moment. Then every stop rests
// half a second more before the camera leaves for the next. Details add
// nothing: opening them pauses the tour.
export const GLIDE_MS = 2000;
// How long the camera takes to a stop selected while a tour is made.
export const SELECT_GLIDE_MS = 700;
export const READ_MS_PER_CHARACTER = 60;
export const READ_MIN_MS = 2500;
export const BLANK_MS = 1500;
/** The rest at the end of every stop, after its caption's reading time. */
export const END_PAUSE_MS = 500;
/** The longest side of a stop's thumbnail, in px (a PNG kept in the tour). */
export const THUMBNAIL_SIZE = 96;

/** Settings without the ones a saved view leaves empty. */
const defined = (settings) =>
  Object.fromEntries(
    Object.entries(settings || {}).filter(([, value]) => value != null)
  );

// The same whatever order an object's keys are in (a tour that has been
// through Python and a file has them as written, not as the browser reads
// them now).
const canonical = (value) => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((key) => value[key] != null)
        .map((key) => [key, canonical(value[key])])
    );
  return value;
};
const same = (a, b) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** A caption's first line with something on it: what the timeline calls a stop. */
export const first_line = (text) =>
  String(text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) || '';

/** How long a caption takes to read, in ms. */
export const reading_ms = (caption) => {
  const text = String(caption ?? '').trim();
  return text
    ? Math.max(READ_MIN_MS, text.length * READ_MS_PER_CHARACTER)
    : BLANK_MS;
};

/** How long a stop's segment is expected to take, in ms. */
export const stop_ms = (stop) =>
  GLIDE_MS + reading_ms(stop?.caption) + END_PAUSE_MS;

/** Whether `tour` is a tour record this code reads. */
export const valid_tour = (tour) =>
  Boolean(
    tour &&
      typeof tour === 'object' &&
      !Array.isArray(tour) &&
      Array.isArray(tour.stops) &&
      (tour.celldega_tour ?? TOUR_VERSION) === TOUR_VERSION
  );

/** A tour with no stops yet. */
export const empty_tour = (name = 'tour') => ({
  celldega_tour: TOUR_VERSION,
  name: String(name || 'tour'),
  stops: [],
});

/** The play button's tooltip: "glomeruli tour". */
export const tour_title = (tour) => (tour?.name ? `${tour.name} tour` : 'Tour');
/** What the play button is called for a screen reader. */
export const tour_label = (tour) =>
  tour?.name ? `Play the ${tour.name} tour` : 'Play the tour';

/**
 * The settings of `wanted` that are not `now`'s: what a stop changes of the
 * view as it is. Applying a setting again is not free (a selection of
 * clusters redraws the cells, and clears the cells selected), so a stop
 * applies only what differs.
 */
export const changed_settings = (wanted, now = {}) => {
  const changed = Object.fromEntries(
    Object.entries(defined(wanted)).filter(
      ([key, value]) => !same(value, now[key])
    )
  );
  // Selecting clusters clears the selected cells: they are set again after.
  if ('clusters' in changed && wanted.selected_cells != null)
    changed.selected_cells = wanted.selected_cells;
  return changed;
};

const mean_zoom = (zoom) =>
  Array.isArray(zoom)
    ? zoom.reduce((sum, value) => sum + value, 0) / (zoom.length || 1)
    : Number(zoom) || 0;

// Two cameras a person would not tell apart: within a hundredth of a zoom
// level, a pixel on screen and a tenth of a degree.
const same_view = (a, b) => {
  if (!a || !b) return !a && !b;
  if (Math.abs(mean_zoom(a.zoom) - mean_zoom(b.zoom)) > 0.01) return false;
  const scale = 2 ** mean_zoom(a.zoom);
  const [from, to] = [a.target || [], b.target || []];
  for (let axis = 0; axis < Math.max(from.length, to.length); axis += 1)
    if (Math.abs((from[axis] ?? 0) - (to[axis] ?? 0)) * scale > 1) return false;
  return ['rotationOrbit', 'rotationX'].every(
    (key) => Math.abs((a[key] ?? 0) - (b[key] ?? 0)) <= 0.1
  );
};

/**
 * Whether two replay settings are of the same view: while the view is not the
 * one the selected stop saved, Save takes it and Cancel puts it back.
 */
export const same_state = (a, b) => {
  const { view: view_a, ...rest_a } = a || {};
  const { view: view_b, ...rest_b } = b || {};
  return same(rest_a, rest_b) && same_view(view_a, view_b);
};

/**
 * The script a tour plays as: a step a stop, for the guided demo (`add_demo`
 * with `whole_steps`). A stop shows its caption, held for the whole segment;
 * brings the space and, of several datasets, the one its view is of (a camera
 * is a place in them); glides the camera to its view; then shows the rest of
 * its settings, and waits while the caption is read.
 *
 * @param {object} tour - A tour record.
 * @returns {Array<{topic: string, ms: number, thumbnail?: string,
 *   run: (demo: object) => Promise<void>}>}
 */
export const tour_steps = (tour) =>
  (tour?.stops || []).map((stop) => ({
    topic: first_line(stop.caption),
    ms: stop_ms(stop),
    ...(stop.thumbnail ? { thumbnail: stop.thumbnail } : {}),
    run: async (demo) => {
      const { view, space, dataset, ...rest } = stop.state || {};
      demo.caption(stop.caption || '', { details: stop.details || '' });
      const first = changed_settings({ dataset, space }, demo.settings());
      if (Object.keys(first).length) await demo.apply(first);
      if (view) await demo.view(defined(view), GLIDE_MS);
      const changes = changed_settings(rest, demo.settings());
      if (Object.keys(changes).length) await demo.apply(changes);
      // The stop is shown: a tour sent here by a click on its segment pauses.
      demo.arrived?.();
      await demo.wait(reading_ms(stop.caption) + END_PAUSE_MS);
    },
  }));

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/**
 * The camera part of the way from one view to another, for a move drawn frame
 * by frame: `t` goes from 0 to 1 and is eased. A flat view that also zooms
 * keeps where it is on screen the place both views show at the same spot (as
 * scrolling at a pointer does), so that zooming in on a far place does not
 * sweep off the tissue and back. Anything else goes straight to its end.
 * @param {object} from - The view now (`target`, `zoom`, maybe rotations).
 * @param {object} to - The view to end on: what it leaves out stays.
 * @param {number} t - How far along, 0 to 1.
 * @returns {object} The view to show.
 */
export const view_between = (from, to, t) => {
  const end = { ...from, ...defined(to) };
  if (t >= 1) return end;
  const at = ease(Math.max(0, t));
  const mix = (a, b) =>
    typeof a === 'number' && typeof b === 'number' ? a + (b - a) * at : b;
  const view = Object.fromEntries(
    Object.keys(end).map((key) => [
      key,
      Array.isArray(end[key])
        ? end[key].map((value, i) => mix(from[key]?.[i] ?? value, value))
        : mix(from[key] ?? end[key], end[key]),
    ])
  );
  const flat = !('rotationOrbit' in end) && !('rotationX' in end);
  const zooms = [from.zoom, end.zoom, view.zoom];
  if (!flat || !zooms.every((zoom) => typeof zoom === 'number')) return view;
  const [s0, s1, s] = zooms.map((zoom) => 2 ** zoom);
  if (Math.abs(s1 - s0) < 1e-9 || !Array.isArray(from.target)) return view;
  view.target = view.target.map((value, axis) => {
    const [t0, t1] = [from.target[axis], end.target[axis]];
    if (axis > 1 || t0 === t1 || typeof t0 !== 'number') return value;
    const fixed = (t1 * s1 - t0 * s0) / (s1 - s0);
    return fixed - ((fixed - t0) * s0) / s;
  });
  return view;
};

/**
 * What showing a stop changes of the view as it is (a segment selected while
 * a tour is made): the settings that differ, and the stop's view if the
 * camera is somewhere else.
 */
export const stop_changes = (stop, now) => {
  const { view, ...rest } = stop?.state || {};
  return {
    ...changed_settings(rest, now),
    ...(view && !same_view(view, now?.view) ? { view: defined(view) } : {}),
  };
};

// --- edits: each gives a new tour, and the stop then selected ---------------

/** Add `stop` after the stop at `after` (at the end without one). */
export const add_stop = (tour, stop, after = -1) => {
  const stops = [...tour.stops];
  const index = after >= 0 && after < stops.length ? after + 1 : stops.length;
  stops.splice(index, 0, stop);
  return { tour: { ...tour, stops }, index };
};

/** Delete the stop at `index`: the one after it (or the last) is selected. */
export const delete_stop = (tour, index) => {
  if (index < 0 || index >= tour.stops.length) return { tour, index };
  const stops = tour.stops.filter((_, at) => at !== index);
  return { tour: { ...tour, stops }, index: Math.min(index, stops.length - 1) };
};

/** Move the stop at `index` by `by` places (-1: earlier, 1: later). */
export const move_stop = (tour, index, by) => {
  const to = index + by;
  if (index < 0 || index >= tour.stops.length) return { tour, index };
  if (to < 0 || to >= tour.stops.length) return { tour, index };
  const stops = [...tour.stops];
  const [moved] = stops.splice(index, 1);
  stops.splice(to, 0, moved);
  return { tour: { ...tour, stops }, index: to };
};

/** Change the stop at `index`: its caption, details, state or thumbnail. */
export const update_stop = (tour, index, changes) => {
  if (index < 0 || index >= tour.stops.length) return { tour, index };
  const stops = tour.stops.map((stop, at) =>
    at === index ? { ...stop, ...changes } : stop
  );
  return { tour: { ...tour, stops }, index };
};

// --- the file ---------------------------------------------------------------

const TOUR_KEYS = [
  'celldega_tour',
  'name',
  'author',
  'created',
  'updated',
  'celldega_version',
  'source',
  'identity',
  'identity_dataset',
];
const STOP_KEYS = ['caption', 'details', 'state', 'thumbnail'];

const ordered = (record, keys) => ({
  ...Object.fromEntries(
    keys.filter((key) => record[key] != null).map((key) => [key, record[key]])
  ),
  ...Object.fromEntries(
    Object.entries(record).filter(([key]) => !keys.includes(key))
  ),
});

/** Now, as a tour's `created` and `updated` are written: local time, with its offset. */
export const local_time = (date = new Date()) => {
  const two = (value) => String(Math.trunc(Math.abs(value))).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  return (
    `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}` +
    `T${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}` +
    `${offset < 0 ? '-' : '+'}${two(offset / 60)}:${two(offset % 60)}`
  );
};

/**
 * A tour as its file holds it: its keys in one order, its stops last, indented,
 * so that tours compare well in git. (Python's `write_tour` writes the same.)
 */
export const tour_json = (tour) => {
  const { stops = [], ...rest } = tour;
  return `${JSON.stringify(
    {
      ...ordered(rest, TOUR_KEYS),
      stops: stops.map((stop) => ordered(stop, STOP_KEYS)),
    },
    null,
    2
  )}\n`;
};

/** A file name for a tour: its name, without what a file name cannot hold. */
export const tour_file_name = (tour) =>
  `${
    String(tour?.name || 'tour')
      .trim()
      .replace(/[^\w.-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'tour'
  }.json`;
