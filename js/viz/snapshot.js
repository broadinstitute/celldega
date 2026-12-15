import { version as CELLDEGA_VERSION } from '../../package.json';

import { model_source } from './source';

// A saved view is independent of Clerk and of the transport (web or notebook).
export const SNAPSHOT_SCHEMA = 'celldega.view';
// 2: name-based data identity and canvas size in CSS pixels (1 hashed all loaded data).
export const SNAPSHOT_VERSION = 2;

export const wait_for_canvas = (deck, disposed) =>
  new Promise((resolve, reject) => {
    const deadline = Date.now() + 10000;
    const check = () => {
      if (disposed()) return reject(new Error('Visualization was disposed'));
      const canvas = deck.getCanvas?.();
      if (
        canvas?.width &&
        canvas?.height &&
        deck.isInitialized &&
        deck.getViewports().length
      )
        return resolve();
      if (Date.now() >= deadline)
        return reject(new Error('Visualization canvas did not become ready'));
      setTimeout(check, 16);
    };
    check();
  });

/** A timeout is an error acknowledgement; it does not promise rollback/cancellation. */
export const wait_for_operation = (operation, timeout_ms = 30000) => {
  if (!Number.isFinite(timeout_ms) || timeout_ms <= 0)
    return Promise.reject(new Error('timeout_ms must be positive and finite'));
  let timer;
  return Promise.race([
    Promise.resolve().then(operation),
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('Visualization operation timed out')),
        timeout_ms
      );
    }),
  ]).finally(() => clearTimeout(timer));
};

/**
 * wait_for_operation, its deadline noted on `state.operation_deadlines` while
 * it runs. What waits within the operation for something that may not come
 * (genes loading in several datasets: expression_wait_ms in
 * viz/landscape_datasets.js) reads it, to end early enough to show what there
 * is and be acknowledged for it, not reported as timed out a moment before.
 */
export const wait_for_operation_by = (state, operation, timeout_ms = 30000) => {
  const deadlines = (state.operation_deadlines ??= new Map());
  const noted = {};
  deadlines.set(noted, Date.now() + timeout_ms);
  return wait_for_operation(operation, timeout_ms).finally(() =>
    deadlines.delete(noted)
  );
};

const canonical = (value) => {
  if (ArrayBuffer.isView(value)) return Array.from(value, canonical);
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((key) => value[key] !== undefined)
        .map((key) => [key, canonical(value[key])])
    );
  return value;
};
const serialize = (value) => JSON.stringify(canonical(value));
const copy = (value) => JSON.parse(serialize(value));

/**
 * A fast 53-bit hash of a list of names (cyrb53). It tells datasets apart; it is
 * not a cryptographic proof of content (declare a `data_revision` for that).
 * @param {Iterable<unknown>} names
 * @returns {string} 14 hex digits.
 */
export const hash_names = (names) => {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (const name of names) {
    const text = String(name);
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ code, 2654435761);
      h2 = Math.imul(h2 ^ code, 1597334677);
    }
    // A separator, so ['ab', 'c'] and ['a', 'bc'] differ.
    h1 = Math.imul(h1 ^ 0x1f, 2654435761);
    h2 = Math.imul(h2 ^ 0x1f, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0))
    .toString(16)
    .padStart(14, '0');
};

// Loaded name arrays are replaced, not edited, when data changes, so a signature
// is computed once per array (and again only if its length changes).
const signatures = new WeakMap();

/**
 * How many names there are and a hash of them, in order.
 * @param {ArrayLike<unknown>|null|undefined} names
 * @returns {{count: number, hash: string}}
 */
export const names_signature = (names) => {
  if (!names || typeof names !== 'object' || !Number.isFinite(names.length))
    return { count: 0, hash: '' };
  const cached = signatures.get(names);
  if (cached?.count === names.length) return { ...cached };
  const signature = { count: names.length, hash: hash_names(names) };
  signatures.set(names, signature);
  return { ...signature };
};

const IDENTITY_LABELS = {
  revision: 'data revision',
  cells: 'cells',
  genes: 'genes',
  clusters: 'cluster labels',
  rows: 'rows',
  cols: 'columns',
};

/**
 * The parts of a saved view's data identity that differ from the loaded data.
 * Parts the saved view doesn't record are not compared; a declared revision is
 * compared only when both sides declare one.
 * @returns {string[]} Readable names of the differing parts.
 */
export const identity_differences = (saved = {}, current = {}) =>
  Object.keys(saved)
    .filter((key) =>
      key === 'revision'
        ? Boolean(saved.revision && current.revision) &&
          saved.revision !== current.revision
        : key in current && serialize(saved[key]) !== serialize(current[key])
    )
    .map((key) => IDENTITY_LABELS[key] || key);

const canvas_size = (value) => ({
  width: Math.round(Number(value?.width) || 0),
  height: Math.round(Number(value?.height) || 0),
});

const has_size = (viewport) => {
  const { width, height } = canvas_size(viewport());
  return width > 0 && height > 0;
};

/**
 * Whether the canvas has a size, waiting up to `timeout_ms` for one. A widget a
 * stack just brought forward is laid out within a frame or two; one still hidden
 * (another widget shown in its place) has no size: nothing to capture, and no
 * canvas to match a saved view's.
 * @returns {Promise<boolean>}
 */
export const wait_for_size = (viewport, timeout_ms = 3000) =>
  new Promise((resolve) => {
    const deadline = Date.now() + timeout_ms;
    const check = () => {
      if (has_size(viewport)) return resolve(true);
      if (Date.now() >= deadline) return resolve(false);
      return setTimeout(check, 16);
    };
    check();
  });

const hidden = (kind) =>
  new Error(
    `The ${kind.charAt(0).toUpperCase()}${kind.slice(1)} is hidden (another view is shown in its place); show it first`
  );

/**
 * Saved views for a visualization: `snapshot()` and `restore_snapshot()`.
 *
 * @param {object} api
 * @param {'landscape'|'clustergram'} api.kind
 * @param {(options: object) => object} api.get_state - Bounded observations.
 * @param {() => object} api.get_replay_state - Complete supported settings.
 * @param {(options: object) => object|null} api.capture_raster
 * @param {(state: object) => Promise<string[]>|string[]} api.apply_state - Applies a
 *   saved view's replay settings.
 * @param {() => object} api.identity - What the loaded data is (see
 *   `landscape_identity`): small, comparable, cheap to compute.
 * @param {() => object} [api.source] - Where the data came from (URLs, name).
 * @param {() => {width: number, height: number}} api.viewport - Canvas size in
 *   CSS pixels (what the camera framing depends on).
 * @param {string[]} [api.layout_identity] - Parts of the identity that describe
 *   the layout rather than the data (e.g. a Yearbook's portrait grid): like the
 *   canvas size, `allow_resize` accepts a difference, and `apply_state` gets the
 *   saved ones (in the replay settings, under the same keys) to fit the view to
 *   this layout.
 * @param {() => Promise<void>} [api.ready]
 * @param {(snapshot: object) => Promise<(() => Promise<void>)|null>} [api.prepare] -
 *   Shows the data a saved view is of before its identity is compared, where a
 *   visualization holds several and shows one at a time (a Landscape's
 *   datasets). Returns what puts the data shown before back, called when the
 *   view does not match after all, or null when nothing changed.
 * @param {() => (() => void)} [api.busy] - Shows that a saved view is loading
 *   (e.g. dims the visualization under the Celldega mark); returns its remover.
 * @param {() => Promise<void>} [api.settled] - Resolves once a restored view has
 *   finished loading (its tiles, expression...); `busy` shows until then.
 */
export const create_snapshot_api = ({
  kind,
  get_state,
  get_replay_state,
  capture_raster,
  apply_state,
  identity,
  source,
  viewport,
  layout_identity = [],
  ready,
  prepare,
  busy,
  settled,
}) => ({
  /** Image, observations, replay settings and identity, all read in one JS task. */
  snapshot: async (options = {}) => {
    for (const key of ['description', 'author']) {
      if (key in options && typeof options[key] !== 'string')
        throw new Error(`${key} must be a string`);
    }
    if (ready) await ready();
    if (!has_size(viewport) && !(await wait_for_size(viewport)))
      throw hidden(kind);
    const image = capture_raster(options);
    if (!image?.png) throw new Error('No canvas to capture');
    return {
      schema: SNAPSHOT_SCHEMA,
      version: SNAPSHOT_VERSION,
      renderer: { name: 'celldega', version: CELLDEGA_VERSION },
      kind,
      source: copy(source ? source() : {}),
      captured_at: new Date().toISOString(),
      description: options.description || '',
      author: options.author || '',
      state: copy(get_replay_state()),
      observed_state: copy(get_state(options.state || {})),
      image: copy(image),
      viewport: canvas_size(viewport()),
      capture: {
        max_size: options.max_size ?? 1024,
        thumb_size: options.thumb_size ?? 192,
        // capture_deck's default; null kept the canvas's transparency.
        background:
          options.background === undefined ? 'white' : options.background,
        state: copy(options.state || {}),
      },
      restoration: 'partial',
      identity: copy(identity()),
    };
  },
  restore_snapshot: async (snapshot, { allow_resize = false } = {}) => {
    if (typeof allow_resize !== 'boolean')
      throw new Error('allow_resize must be a boolean');
    if (
      snapshot?.schema !== SNAPSHOT_SCHEMA ||
      snapshot.version !== SNAPSHOT_VERSION
    )
      throw new Error(
        `Unsupported saved-view schema/version (${snapshot?.schema} v${snapshot?.version}); this Celldega reads ${SNAPSHOT_SCHEMA} v${SNAPSHOT_VERSION}`
      );
    if (snapshot.kind !== kind)
      throw new Error(`Saved view is for ${snapshot.kind}, not ${kind}`);
    if (
      !snapshot.state ||
      typeof snapshot.state !== 'object' ||
      Array.isArray(snapshot.state)
    )
      throw new Error('Saved view has no replay settings');
    if (
      !snapshot.identity ||
      typeof snapshot.identity !== 'object' ||
      !Object.keys(snapshot.identity).length
    )
      throw new Error('Saved view has no data identity');
    snapshot = copy(snapshot);
    if (ready) await ready();
    // Still hidden: a view that may take another canvas size is applied anyway
    // (it shows when the widget does); one that must match it can't be checked.
    if (
      !has_size(viewport) &&
      !(await wait_for_size(viewport)) &&
      !allow_resize
    )
      throw hidden(kind);
    if (!allow_resize) {
      const saved = canvas_size(snapshot.viewport);
      const now = canvas_size(viewport());
      if (saved.width !== now.width || saved.height !== now.height)
        throw new Error(
          `Saved view canvas size (${saved.width}x${saved.height}) differs from this one (${now.width}x${now.height}); match it, or use allow_resize`
        );
    }
    const compared = Object.fromEntries(
      Object.entries(snapshot.identity).filter(
        ([key]) => !(allow_resize && layout_identity.includes(key))
      )
    );
    // The identity is of the data on screen: a view of other data the
    // visualization holds is compared once that data shows.
    const put_back = prepare ? await prepare(snapshot) : null;
    const differences = identity_differences(compared, identity());
    if (differences.length) {
      await put_back?.();
      throw new Error(
        `Saved view does not match the loaded data: ${differences.join(', ')} differ`
      );
    }
    const replay = copy(snapshot.state);
    layout_identity.forEach((key) => {
      if (!(key in replay) && key in snapshot.identity)
        replay[key] = copy(snapshot.identity[key]);
    });
    // No mutation, including model traits, until every compatibility check passes
    // (but for the data shown, see prepare).
    const stop_busy = busy?.();
    try {
      const done = await apply_state(replay);
      // Still loading the restored view: keep showing it, but never fail on it.
      if (settled) await settled().catch(() => {});
      return done;
    } finally {
      stop_busy?.();
    }
  },
});

/**
 * Resolves once `ready` (an observable flag, e.g. the Landscape's deck_ready) is
 * true, checked after a frame so a change just made has started loading; or after
 * `timeout_ms`, whichever comes first.
 */
export const wait_until_ready = (ready, timeout_ms = 15000) =>
  new Promise((resolve) => {
    let unsubscribe = null;
    let timer = null;
    const done = () => {
      clearTimeout(timer);
      unsubscribe?.();
      resolve();
    };
    timer = setTimeout(done, timeout_ms);
    const check = () => {
      if (!ready || ready.get()) return done();
      unsubscribe = ready.subscribe((value) => value && done(), {
        immediate: false,
      });
      return undefined;
    };
    if (typeof requestAnimationFrame === 'function')
      requestAnimationFrame(check);
    else setTimeout(check, 16);
  });

/** Common notebook protocol; the same methods are public on standalone instances. */
export const handle_snapshot_message = async (model, api, msg) => {
  if (msg?.event === 'capture_snapshot') {
    try {
      const snapshot = await api.snapshot(msg.options || {});
      model.send({ event: 'snapshot', id: msg.id, snapshot });
    } catch (error) {
      model.send({
        event: 'snapshot_error',
        id: msg.id,
        error: String(error.message || error),
      });
    }
  } else if (msg?.event === 'restore_snapshot') {
    try {
      const done = await api.restore_snapshot(msg.snapshot, msg.options || {});
      model.send({ event: 'applied', id: msg.id, done });
    } catch (error) {
      model.send({
        event: 'apply_error',
        id: msg.id,
        error: String(error.message || error),
      });
    }
  }
};

/**
 * What a Landscape's loaded data is: its cells, genes and per-cell cluster labels
 * (by name, in order), plus a producer-declared revision when there is one.
 */
export const landscape_identity = (state) => ({
  revision: String(state.model?.get?.('data_revision') || ''),
  cells: names_signature(state.cats?.cell_names_array),
  genes: names_signature(state.genes?.gene_names),
  // The clusters, whatever attribute the cells are shown by (cell_attributes.js).
  clusters: {
    attribute:
      state.cats?.base?.attribute ?? state.cats?.inst_cell_attr ?? null,
    ...names_signature(state.cats?.base?.cell_cats ?? state.cats?.cell_cats),
  },
});

/**
 * Where a Landscape's data came from (recorded, not compared). With several
 * datasets side by side, `grid` is the shape they are laid out in ([rows,
 * cols], the model's `grid_shape`): a Landscape made from the same options shows
 * them side by side again, not one at a time.
 */
export const landscape_source = (state) => {
  const source = model_source(state.model, 'landscape');
  const shape = state.model?.get?.('grid_shape');
  const options = { ...source.options };
  if (Array.isArray(shape) && shape.length === 2) options.grid = [...shape];
  else delete options.grid;
  return {
    ...source,
    options,
    base_url: state.global_base_url || '',
    zarr_url: state.model?.get?.('zarr_url') || '',
    data_revision: String(state.model?.get?.('data_revision') || ''),
  };
};

/**
 * Where the data of a Yearbook of datasets (`entity` 'dataset', also a
 * multiverse Yearbook) came from, and what makes it one. It is drawn as a
 * Landscape is, so its saved views are of kind 'landscape'; its source names the
 * Yearbook and the options that give its portraits (the attributes and titles
 * of a multiverse, and the grid drawn), for `from_png` to construct a Yearbook
 * of the same portraits. `canvas` is the size of the whole canvas in CSS
 * pixels: a saved view's `viewport` is one portrait's, which the camera frames.
 *
 * @param {object} state - The visualization state.
 * @param {{width?: number, height?: number}} [canvas] - The canvas's size.
 */
export const yearbook_datasets_source = (state, canvas = {}) => {
  const source = landscape_source(state);
  const get = (key) => state.model?.get?.(key);
  const grid = state.panels?.grid;
  const options = {
    ...source.options,
    entity: 'dataset',
    num_rows: grid?.rows ?? get('num_rows'),
    num_cols: grid?.cols ?? get('num_cols'),
  };
  const color = get('color');
  if (Array.isArray(color) && color.length) options.color = color.map(String);
  const labels = get('color_labels');
  if (labels && typeof labels === 'object' && Object.keys(labels).length)
    options.color_labels = { ...labels };
  Object.keys(options).forEach((key) => {
    if (options[key] === undefined || options[key] === null)
      delete options[key];
  });
  const size = canvas_size(canvas);
  return {
    ...source,
    widget: 'Yearbook',
    options,
    ...(size.width > 0 && size.height > 0 ? { canvas: size } : {}),
  };
};

/** Python from_png queues replay before display; consume once after render. */
export const consume_initial_snapshot = async (model, api, element) => {
  const request = model.get?.('_initial_snapshot');
  if (!request || !Object.keys(request).length) return;
  // Clear before awaiting so duplicate views cannot apply the same request twice.
  model.set('_initial_snapshot', {});
  model.save_changes?.();
  try {
    if (request.event !== 'restore_snapshot' || !api?.restore_snapshot)
      throw new Error(
        'This visualization cannot restore the queued saved view'
      );
    const done = await api.restore_snapshot(
      request.snapshot,
      request.options || {}
    );
    model.send({ event: 'applied', id: request.id, done });
  } catch (error) {
    const message = String(error.message || error);
    model.send({ event: 'apply_error', id: request.id, error: message });
    if (element?.appendChild) {
      const notice = document.createElement('div');
      notice.setAttribute('role', 'alert');
      notice.textContent = `Saved view was not restored: ${message}`;
      element.appendChild(notice);
    }
  }
};
