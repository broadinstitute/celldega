/**
 * A mini map: the outline of the tissue (or of each tissue of a group
 * landscape), small, with the field of view as a blue rectangle. A DOM overlay
 * like the scale bar (utils/scale_bar.js), which it sits above.
 *
 * It shows while the view is moving and fades once the view rests, so that it
 * takes no room when it is not needed. Pinned (a click on the scale bar), it
 * stays, and the field of view can be dragged, or put somewhere with a click.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export const MINI_MAP_WIDTH = 110;
export const MINI_MAP_MAX_HEIGHT = 110;
/** How long the mini map stays after the view last moved. */
export const MINI_MAP_LINGER_MS = 1200;
/** How long the mini map takes to go from a group to one dataset, or back. */
export const MINI_MAP_SCOPE_MS = 250;
const MINI_MAP_FADE_MS = 250;
const MARGIN = 5;
/** The field of view is drawn at least this large, so it is never lost. */
const MIN_VIEW_PX = 4;

const OUTLINE_COLOR = '#222';
const OUTLINE_FOCUS_FILL = 'rgba(0, 0, 0, 0.10)';
const OUTLINE_FILL = 'rgba(0, 0, 0, 0.04)';
const VIEW_STROKE = '#1f77ff';
const VIEW_FILL = 'rgba(31, 119, 255, 0.18)';
const PANEL_FILL = 'rgba(255, 255, 255, 0.6)';
const PANEL_BORDER = 'rgba(0, 0, 0, 0.3)';

/** `'auto'` (shown while the view moves), `'on'` (pinned) or `'off'`. */
export const mini_map_mode = (value) => {
  if (value === false) return 'off';
  if (value === true) return 'on';
  const text = String(value ?? 'auto').toLowerCase();
  return text === 'on' || text === 'off' ? text : 'auto';
};

/**
 * How `bounds` (`[x_min, y_min, x_max, y_max]`, in data coordinates) fit a
 * mini map `width` wide and at most `max_height` high: its size and the
 * mapping from data to mini map pixels (`x * scale + dx`).
 */
export const fit_mini_map = (
  bounds,
  width = MINI_MAP_WIDTH,
  max_height = MINI_MAP_MAX_HEIGHT,
  margin = MARGIN
) => {
  const [x_min, y_min, x_max, y_max] = bounds;
  const span_x = Math.max(x_max - x_min, 1e-9);
  const span_y = Math.max(y_max - y_min, 1e-9);
  const scale = Math.min(
    (width - 2 * margin) / span_x,
    (max_height - 2 * margin) / span_y
  );
  const height = Math.min(
    max_height,
    Math.max(2 * margin + 1, Math.ceil(span_y * scale + 2 * margin))
  );
  return {
    width,
    height,
    scale,
    dx: (width - span_x * scale) / 2 - x_min * scale,
    dy: (height - span_y * scale) / 2 - y_min * scale,
  };
};

/**
 * The field of view of an orthographic `view` (`target`, `zoom`) in a
 * `width` x `height` pixel view, in data coordinates:
 * `[x_min, y_min, x_max, y_max]`, or null.
 */
export const view_bounds = (view, width, height) => {
  const target = view?.target;
  const zoom = Array.isArray(view?.zoom) ? view.zoom[0] : view?.zoom;
  if (
    !Array.isArray(target) ||
    !Number.isFinite(zoom) ||
    !(width > 0) ||
    !(height > 0)
  ) {
    return null;
  }
  const per_pixel = 1 / Math.pow(2, zoom);
  const half_x = (width * per_pixel) / 2;
  const half_y = (height * per_pixel) / 2;
  return [
    target[0] - half_x,
    target[1] - half_y,
    target[0] + half_x,
    target[1] + half_y,
  ];
};

/**
 * The field of view in mini map pixels (`{x, y, width, height}`), at least
 * `MIN_VIEW_PX` a side and clipped to the mini map.
 */
export const view_rect = (bounds, fit) => {
  if (!bounds || !fit) return null;
  let x0 = bounds[0] * fit.scale + fit.dx;
  let y0 = bounds[1] * fit.scale + fit.dy;
  let x1 = bounds[2] * fit.scale + fit.dx;
  let y1 = bounds[3] * fit.scale + fit.dy;
  if (x1 - x0 < MIN_VIEW_PX) {
    const mid = (x0 + x1) / 2;
    x0 = mid - MIN_VIEW_PX / 2;
    x1 = mid + MIN_VIEW_PX / 2;
  }
  if (y1 - y0 < MIN_VIEW_PX) {
    const mid = (y0 + y1) / 2;
    y0 = mid - MIN_VIEW_PX / 2;
    y1 = mid + MIN_VIEW_PX / 2;
  }
  // Half a pixel in, so the stroke of a view larger than the tissue shows.
  x0 = Math.max(0.5, Math.min(fit.width - 0.5, x0));
  x1 = Math.max(0.5, Math.min(fit.width - 0.5, x1));
  y0 = Math.max(0.5, Math.min(fit.height - 0.5, y0));
  y1 = Math.max(0.5, Math.min(fit.height - 0.5, y1));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};

/** Rings (closed, of `[x, y]`) as an SVG path in mini map pixels. */
export const rings_path = (rings, fit) =>
  (rings || [])
    .filter((ring) => ring.length >= 3)
    .map(
      (ring) =>
        `${ring
          .map(
            ([x, y], index) =>
              `${index === 0 ? 'M' : 'L'}${(x * fit.scale + fit.dx).toFixed(1)},${(
                y * fit.scale +
                fit.dy
              ).toFixed(1)}`
          )
          .join('')}Z`
    )
    .join('');

const union_bounds = (regions) => {
  let out = null;
  regions.forEach(({ rings }) => {
    rings.forEach((ring) => {
      ring.forEach(([x, y]) => {
        if (!out) out = [x, y, x, y];
        if (x < out[0]) out[0] = x;
        if (y < out[1]) out[1] = y;
        if (x > out[2]) out[2] = x;
        if (y > out[3]) out[3] = y;
      });
    });
  });
  return out;
};

/**
 * @param {object} [options]
 * @param {string|boolean} [options.mode='auto'] - See `mini_map_mode`.
 * @param {number} [options.bottom=10] - Pixels above the widget's bottom edge
 *   (above the scale bar, when there is one).
 * @param {number} [options.left=18]
 * @param {(target: number[], done: boolean) => void} [options.on_move] -
 *   Pinned, the field of view was dragged (or the mini map clicked): move the
 *   view's center to `target`, in data coordinates. `done` on release.
 * @returns {object} `element` and the functions below.
 */
export const create_mini_map = ({
  mode = 'auto',
  bottom = 10,
  left = 18,
  width = MINI_MAP_WIDTH,
  max_height = MINI_MAP_MAX_HEIGHT,
  linger_ms = MINI_MAP_LINGER_MS,
  scope_ms = MINI_MAP_SCOPE_MS,
  on_move = null,
} = {}) => {
  const state = {
    mode: mini_map_mode(mode),
    pinned: mini_map_mode(mode) === 'on',
    // Not in a view the mini map describes (a UMAP).
    available: true,
    regions: [],
    // The one region the mini map is of (its index), or -1: all of them.
    scope: -1,
    // The move from one scope to another: `{frame}`, while it lasts.
    glide: null,
    fit: null,
    bounds: null,
    shown: false,
    timer: null,
    // The field of view being dragged: `{offset}` from its center.
    drag: null,
  };

  const element = document.createElement('div');
  element.className = 'celldega-mini-map';
  Object.assign(element.style, {
    position: 'absolute',
    left: `${left}px`,
    bottom: `${bottom}px`,
    width: `${width}px`,
    backgroundColor: PANEL_FILL,
    border: `1px solid ${PANEL_BORDER}`,
    borderRadius: '3px',
    boxSizing: 'content-box',
    pointerEvents: 'none',
    zIndex: '10',
    opacity: '0',
    visibility: 'hidden',
    transition: `opacity ${MINI_MAP_FADE_MS}ms ease`,
    lineHeight: '0',
  });

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', '0');
  svg.style.display = 'block';
  const outlines = document.createElementNS(SVG_NS, 'g');
  const view = document.createElementNS(SVG_NS, 'rect');
  view.setAttribute('fill', VIEW_FILL);
  view.setAttribute('stroke', VIEW_STROKE);
  view.setAttribute('stroke-width', '1');
  view.style.display = 'none';
  svg.appendChild(outlines);
  svg.appendChild(view);
  element.appendChild(svg);

  const can_show = () =>
    state.mode !== 'off' && state.available && Boolean(state.fit);

  const apply_shown = (shown) => {
    state.shown = shown;
    if (shown) element.style.visibility = 'visible';
    element.style.opacity = shown ? '1' : '0';
  };
  // Hidden for good once faded, so that a capture or a test reads its state.
  element.addEventListener('transitionend', () => {
    if (!state.shown) element.style.visibility = 'hidden';
  });

  const in_scope = (scope, index) => scope < 0 || index === scope;
  const scope_fit = (scope) => {
    const bounds = union_bounds(
      state.regions.filter((_, index) => in_scope(scope, index))
    );
    return bounds ? fit_mini_map(bounds, width, max_height) : null;
  };
  // The outlines as `state.fit` has them; `opacity(index)` of each.
  const draw_outlines = (opacity) => {
    const { fit } = state;
    svg.setAttribute('height', fit.height.toFixed(1));
    svg.setAttribute('viewBox', `0 0 ${width} ${fit.height.toFixed(1)}`);
    Array.from(outlines.childNodes).forEach((path, index) => {
      const alpha = opacity(index);
      path.style.display = alpha > 0 ? '' : 'none';
      if (alpha <= 0) return;
      path.setAttribute('opacity', alpha.toFixed(2));
      path.setAttribute('d', rings_path(state.regions[index].rings, fit));
    });
  };
  const stop_glide = () => {
    if (state.glide) globalThis.cancelAnimationFrame?.(state.glide.frame);
    state.glide = null;
  };

  const draw_view = () => {
    const rect = view_rect(state.bounds, state.fit);
    if (!rect) {
      view.style.display = 'none';
      return;
    }
    view.style.display = '';
    view.setAttribute('x', rect.x.toFixed(1));
    view.setAttribute('y', rect.y.toFixed(1));
    view.setAttribute('width', rect.width.toFixed(1));
    view.setAttribute('height', rect.height.toFixed(1));
  };

  // Pinned, the mini map takes the pointer (to move the field of view);
  // while it only lingers, the pointer goes through to the view under it.
  const sync_pointer = () => {
    const active =
      Boolean(on_move) && state.pinned && state.shown && can_show();
    element.style.pointerEvents = active ? 'auto' : 'none';
    element.style.cursor = active ? (state.drag ? 'grabbing' : 'grab') : '';
  };

  const sync = () => {
    clearTimeout(state.timer);
    state.timer = null;
    apply_shown(can_show() && state.pinned);
    sync_pointer();
  };

  // The data coordinates under a pointer event.
  const pointer_point = (event) => {
    const box = svg.getBoundingClientRect();
    return [
      (event.clientX - box.left - state.fit.dx) / state.fit.scale,
      (event.clientY - box.top - state.fit.dy) / state.fit.scale,
    ];
  };
  const move_to = (event, done) => {
    const [x, y] = pointer_point(event);
    const target = [x - state.drag.offset[0], y - state.drag.offset[1]];
    // The rectangle follows at once; the view reports back as it moves.
    if (state.bounds) {
      const half_x = (state.bounds[2] - state.bounds[0]) / 2;
      const half_y = (state.bounds[3] - state.bounds[1]) / 2;
      state.bounds = [
        target[0] - half_x,
        target[1] - half_y,
        target[0] + half_x,
        target[1] + half_y,
      ];
      draw_view();
    }
    on_move(target, done);
  };
  if (on_move) {
    element.addEventListener('pointerdown', (event) => {
      if (!state.fit || !state.pinned || event.button > 0) return;
      event.preventDefault();
      event.stopPropagation();
      const [x, y] = pointer_point(event);
      const b = state.bounds;
      const inside = b && x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
      // Grabbed, the field of view keeps its place under the pointer;
      // a press elsewhere centers it there.
      state.drag = {
        offset: inside
          ? [x - (b[0] + b[2]) / 2, y - (b[1] + b[3]) / 2]
          : [0, 0],
      };
      element.setPointerCapture?.(event.pointerId);
      sync_pointer();
      move_to(event, false);
    });
    element.addEventListener('pointermove', (event) => {
      if (!state.drag) return;
      event.preventDefault();
      move_to(event, false);
    });
    const end_drag = (event) => {
      if (!state.drag) return;
      move_to(event, true);
      state.drag = null;
      element.releasePointerCapture?.(event.pointerId);
      sync_pointer();
    };
    element.addEventListener('pointerup', end_drag);
    element.addEventListener('pointercancel', end_drag);
    // The view under the mini map does not select through it.
    ['click', 'dblclick'].forEach((type) =>
      element.addEventListener(type, (event) => event.stopPropagation())
    );
    // Pinned, scrolling over the mini map does nothing: the view does not
    // zoom and the page does not scroll. (While it only lingers the pointer
    // goes through, so zooming right above the scale bar still works.)
    element.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        event.stopPropagation();
      },
      { passive: false }
    );
  }

  return {
    element,
    /**
     * The tissues to outline: `[{rings, focused}]`, in the coordinates the
     * view is in. `focused` marks the dataset in focus of a group landscape.
     */
    set_regions: (regions) => {
      stop_glide();
      state.regions = (regions || []).filter(
        (region) => region?.rings?.length > 0
      );
      state.scope = -1;
      state.fit = scope_fit(-1);
      while (outlines.firstChild) outlines.removeChild(outlines.firstChild);
      if (!state.fit) {
        apply_shown(false);
        sync_pointer();
        return;
      }
      const several = state.regions.length > 1;
      state.regions.forEach((region) => {
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('fill-rule', 'evenodd');
        path.setAttribute(
          'fill',
          several && region.focused ? OUTLINE_FOCUS_FILL : OUTLINE_FILL
        );
        path.setAttribute('stroke', OUTLINE_COLOR);
        path.setAttribute('stroke-width', '0.75');
        path.setAttribute('stroke-linejoin', 'round');
        outlines.appendChild(path);
      });
      draw_outlines(() => 1);
      draw_view();
      // Pinned before there was anything to outline (mode 'on').
      if (state.pinned && can_show()) apply_shown(true);
      sync_pointer();
    },
    /**
     * Show one region alone (`index` among those of `set_regions`), or all of
     * them (-1). The mini map glides from one to the other unless `animate`
     * is false.
     */
    set_scope: (index, { animate = true } = {}) => {
      const scope = state.regions[index] ? index : -1;
      if (scope === state.scope) return;
      const from_scope = state.scope;
      const from = state.fit;
      const to = scope_fit(scope);
      stop_glide();
      state.scope = scope;
      if (!to) return;
      const raf = globalThis.requestAnimationFrame;
      if (!animate || !from || !(scope_ms > 0) || typeof raf !== 'function') {
        state.fit = to;
        draw_outlines((i) => (in_scope(scope, i) ? 1 : 0));
        draw_view();
        return;
      }
      let start = null;
      const mix = (a, b, t) => a + (b - a) * t;
      const step = (now) => {
        if (start === null) start = now;
        const raw = Math.min(1, (now - start) / scope_ms);
        // Ease in and out.
        const t = raw < 0.5 ? 2 * raw * raw : 1 - 2 * (1 - raw) * (1 - raw);
        state.fit =
          raw >= 1
            ? to
            : {
                width,
                height: mix(from.height, to.height, t),
                scale: mix(from.scale, to.scale, t),
                dx: mix(from.dx, to.dx, t),
                dy: mix(from.dy, to.dy, t),
              };
        // Regions that leave fade out; those that come back fade in.
        draw_outlines((i) =>
          mix(in_scope(from_scope, i) ? 1 : 0, in_scope(scope, i) ? 1 : 0, t)
        );
        draw_view();
        state.glide = raw >= 1 ? null : { frame: raf(step) };
      };
      state.glide = { frame: raf(step) };
    },
    /** The field of view, in data coordinates (`view_bounds`). */
    set_view: (bounds) => {
      // While the field of view is dragged it is where the pointer has it.
      if (state.drag) return;
      state.bounds = bounds;
      draw_view();
    },
    /** The view moved: show now, and fade once it has rested (unless pinned). */
    touch: () => {
      if (!can_show()) return;
      apply_shown(true);
      clearTimeout(state.timer);
      state.timer = null;
      if (!state.pinned) {
        state.timer = setTimeout(() => {
          state.timer = null;
          if (!state.pinned) apply_shown(false);
        }, linger_ms);
      }
    },
    set_pinned: (pinned) => {
      state.pinned = Boolean(pinned) && state.mode !== 'off';
      sync();
    },
    toggle_pinned: () => {
      // While it lingers, a click keeps it; pinned, a click lets it go.
      state.pinned = !state.pinned && state.mode !== 'off';
      sync();
      return state.pinned;
    },
    is_pinned: () => state.pinned,
    /** Whether its field of view is being dragged. */
    is_dragging: () => Boolean(state.drag),
    is_shown: () => state.shown,
    has_regions: () => Boolean(state.fit),
    set_available: (available) => {
      // Told again what it already knows, a mini map that lingers stays.
      if (state.available === Boolean(available)) return;
      state.available = Boolean(available);
      if (!state.available) {
        clearTimeout(state.timer);
        state.timer = null;
        apply_shown(false);
        sync_pointer();
      } else {
        sync();
      }
    },
    /**
     * Paint the mini map on a 2D canvas (a saved capture), its top left corner
     * at (`x`, `y`), `scale` canvas pixels per CSS pixel.
     */
    draw_on: (ctx, { x = 0, y = 0, scale = 1 } = {}) => {
      const { fit } = state;
      if (!fit || !ctx) return false;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.fillStyle = PANEL_FILL;
      ctx.fillRect(0, 0, fit.width, fit.height);
      ctx.strokeStyle = PANEL_BORDER;
      ctx.lineWidth = 1;
      ctx.strokeRect(0, 0, fit.width, fit.height);
      const several = state.regions.length > 1;
      state.regions.forEach((region, region_index) => {
        if (!in_scope(state.scope, region_index)) return;
        ctx.beginPath();
        region.rings.forEach((ring) => {
          ring.forEach(([px, py], index) => {
            const cx = px * fit.scale + fit.dx;
            const cy = py * fit.scale + fit.dy;
            if (index === 0) ctx.moveTo(cx, cy);
            else ctx.lineTo(cx, cy);
          });
          ctx.closePath();
        });
        ctx.fillStyle =
          several && region.focused ? OUTLINE_FOCUS_FILL : OUTLINE_FILL;
        ctx.fill('evenodd');
        ctx.strokeStyle = OUTLINE_COLOR;
        ctx.lineWidth = 0.75;
        ctx.stroke();
      });
      const rect = view_rect(state.bounds, fit);
      if (rect) {
        ctx.fillStyle = VIEW_FILL;
        ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
        ctx.strokeStyle = VIEW_STROKE;
        ctx.lineWidth = 1;
        ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
      }
      ctx.restore();
      return true;
    },
    /** Its size in CSS pixels, or null with nothing to show. */
    size: () =>
      state.fit ? { width: state.fit.width, height: state.fit.height } : null,
    destroy: () => {
      stop_glide();
      clearTimeout(state.timer);
      state.timer = null;
      element.remove();
    },
  };
};
