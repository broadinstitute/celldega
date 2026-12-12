import { OrthographicView, OrbitView } from 'deck.gl';

import { is_orbit_technology } from '../../global_variables/image_info';

/** View ids of a Yearbook's portraits of datasets (`panels`): 'panel-0', ... */
export const PANEL_VIEW_PREFIX = 'panel-';

/** The panel a view id names, or -1. */
export const panel_index = (view_id) => {
  const text = String(view_id ?? '');
  if (!text.startsWith(PANEL_VIEW_PREFIX)) return -1;
  const index = Number(text.slice(PANEL_VIEW_PREFIX.length));
  return Number.isInteger(index) ? index : -1;
};

/**
 * The size of one view of a `width` x `height` canvas: a panel's with panels
 * (the camera frames one panel), else the canvas's own.
 */
export const view_size = (viz_state, width, height) => {
  const grid = viz_state?.panels?.grid;
  return grid
    ? { width: width / grid.cols, height: height / grid.rows }
    : { width, height };
};

/**
 * A move in one panel moves them all: the panels read the shared view state
 * (make_panel_views), which deck.gl otherwise keeps per view for the view that
 * moved. Called from the deck's onViewStateChange.
 */
export const link_panel_views = (deck, { viewId, viewState } = {}) => {
  if (panel_index(viewId) < 0 || !viewState) return;
  // The view's own size is not shared (each panel takes its own).
  const { width: _width, height: _height, ...shared } = viewState;
  deck.setProps({ initialViewState: shared });
};

/**
 * A grid of views, one per panel (see viz/yearbook_panels.js), placed in
 * percentages so they follow the canvas when it resizes. Every panel shows the
 * same camera: each reads the shared view state (id 'ortho', the single 2D
 * view's), and a move in one is copied to all (link_panel_views).
 *
 * @param {{count: number, grid: {cols: number, rows: number}}} panels
 * @param {{minZoom: number, maxZoom: number}|null} [zoom_limits]
 */
export const make_panel_views = (panels, zoom_limits = null) => {
  const { cols, rows } = panels.grid;
  return Array.from({ length: panels.count }, (_, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    return new OrthographicView({
      id: `${PANEL_VIEW_PREFIX}${index}`,
      x: `${(100 * col) / cols}%`,
      y: `${(100 * row) / rows}%`,
      width: `${100 / cols}%`,
      height: `${100 / rows}%`,
      controller: { doubleClickZoom: false },
      viewState: { id: 'ortho', ...(zoom_limits || {}) },
    });
  });
};

/**
 * @param {string} [technology]
 * @param {{minZoom: number, maxZoom: number}|null} [zoom_limits] - For 2D
 *   views (see landscape_zoom_limits).
 * @param {object|null} [panels] - A Yearbook's portraits of datasets (2D
 *   only): a grid of views, one per panel (make_panel_views).
 */
export const set_views = (
  technology = '',
  zoom_limits = null,
  panels = null
) => {
  if (panels && !is_orbit_technology(technology)) {
    return make_panel_views(panels, zoom_limits);
  }
  if (is_orbit_technology(technology)) {
    return [
      new OrbitView({
        id: 'orbit',
        // Override the controller's default ±90° pitch limits for every view
        // state, including programmatic camera updates.
        viewState: {
          id: 'orbit',
          minRotationX: -Infinity,
          maxRotationX: Infinity,
        },
      }),
    ];
  }
  return [
    new OrthographicView({
      id: 'ortho',
      // Like the orbit pitch limits above: merged into every view state, so
      // the controller clamps zooming however the camera got there.
      ...(zoom_limits ? { viewState: { id: 'ortho', ...zoom_limits } } : {}),
    }),
  ];
};
