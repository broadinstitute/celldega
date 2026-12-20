/**
 * A Landscape's tissue outlines, and the two places they are drawn: the mini
 * map (utils/mini_map.js) and the tissue border over the cells
 * (deck-gl/layers/tissue_border_layer.js).
 *
 * One dataset: its tissue outline. A group landscape (several datasets in a
 * grid, viz/landscape_datasets.js): every dataset's outline where the grid
 * puts it, the one in focus marked; zoomed in on one dataset, the mini map
 * shows that dataset alone (mini_map_scope). In a UMAP the mini map outlines the
 * embedding instead, and there is no border.
 *
 * An outline is the one given for the dataset (the Landscape's
 * `tissue_border`: for example an alpha shape, with the tissue's holes), else
 * computed from the dataset's cell centroids (utils/tissue_outline.js) and
 * kept; a dataset whose cells have not loaded is its image's rectangle until
 * they do.
 */
import { view_size } from '../deck-gl/core/views';
import { is_orbit_technology } from '../global_variables/image_info';
import { create_mini_map, mini_map_mode, view_bounds } from '../utils/mini_map';
import { rotate_point } from '../utils/rotation';
import { outline_from_positions, rings_bounds } from '../utils/tissue_outline';

import { dataset_matrix } from './landscape_datasets';

/** The outline's coarseness. */
export const OUTLINE_RESOLUTION_UM = 100;
// Above the scale bar (10px from the bottom, about 33px high), when there is one.
const ABOVE_SCALE_BAR_PX = 48;

/** Whether a Landscape of this kind has tissue outlines: 2D tissue, one camera. */
export const has_tissue_outlines = (viz_state) => {
  const technology = viz_state.img?.landscape_parameters?.technology;
  return (
    technology !== 'Chromium' &&
    !is_orbit_technology(technology) &&
    !viz_state.nbhd_cloud?.is_nbhd_cloud &&
    !viz_state.panels
  );
};

const rectangle = ({ width, height }) => [
  [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ],
];

// The outline of the cells at `positions`, in their own coordinates, kept per
// positions array. `bin`: the bin's side (null: by the cells' extent).
const local_outline = (viz_state, positions, size, count, bin, dimensions) => {
  const cache = (viz_state.outline_cache ??= new WeakMap());
  if (positions && count > 0) {
    if (!cache.has(positions)) {
      cache.set(
        positions,
        outline_from_positions(positions, { size, count, bin }).rings
      );
    }
    const rings = cache.get(positions);
    if (rings.length > 0) return rings;
  }
  return dimensions?.width > 1 && dimensions?.height > 1
    ? rectangle(dimensions)
    : [];
};

/**
 * The outlines given for the datasets (`tissue_border_rings`:
 * `[{dataset, rings}]`, in each dataset's image coordinates), by the
 * dataset's position.
 */
export const given_outlines = (given) => {
  const by_dataset = new Map();
  (Array.isArray(given) ? given : []).forEach((item) => {
    const rings = (item?.rings || []).filter((ring) => ring?.length >= 3);
    if (rings.length === 0) return;
    const index = Number(item.dataset) || 0;
    by_dataset.set(index, [...(by_dataset.get(index) || []), ...rings]);
  });
  return by_dataset;
};

const tissue_bin = (viz_state) =>
  viz_state.microns_per_pixel
    ? OUTLINE_RESOLUTION_UM / viz_state.microns_per_pixel
    : null;

const map_rings = (rings, point) =>
  rings.map((ring) => ring.map(([x, y]) => point(x, y)));

const active_index = (viz_state) =>
  viz_state.obs_store?.current_dataset_index?.get?.() ?? 0;

const focused_rings = (viz_state) => {
  const scatter = viz_state.spatial?.cell_scatter_data;
  const position = scatter?.attributes?.getPosition;
  const rings =
    viz_state.given_outlines?.get(active_index(viz_state)) ||
    local_outline(
      viz_state,
      position?.value,
      position?.size || 2,
      scatter?.length || 0,
      tissue_bin(viz_state),
      viz_state.dimensions
    );
  return viz_state.rotation?.hasRotation
    ? map_rings(rings, (x, y) => rotate_point(x, y, viz_state.rotation))
    : rings;
};

/** `'spatial'`, `'umap'` or `'xy'` (genes on the axes). */
const view_kind = (viz_state) =>
  viz_state.obs_store?.landscape_view?.get?.() ?? 'spatial';

/**
 * Where each dataset is drawn: `[{index, focused, entry, point}]`, `point`
 * taking the dataset's own coordinates to the camera's.
 */
const dataset_placements = (viz_state) => {
  const focused_point = viz_state.rotation?.hasRotation
    ? (x, y) => rotate_point(x, y, viz_state.rotation)
    : (x, y) => [x, y];
  const active = active_index(viz_state);
  const grid = viz_state.dataset_grid;
  if (!grid || grid.stacked) {
    return [
      { index: active, focused: true, entry: null, point: focused_point },
    ];
  }
  const angle = viz_state.rotation?.angleRadians ?? 0;
  return grid.entries
    .filter((entry) => entry.dimensions)
    .map((entry) => {
      if (entry.index === active) {
        return { index: active, focused: true, entry, point: focused_point };
      }
      const m = dataset_matrix(grid, entry, angle);
      return {
        index: entry.index,
        focused: false,
        entry,
        point: (x, y) => [
          m[0] * x + m[4] * y + m[12],
          m[1] * x + m[5] * y + m[13],
        ],
      };
    });
};

/**
 * The tissues outlined, in the coordinates the camera is in:
 * `[{rings, focused}]`.
 */
export const tissue_regions = (viz_state) =>
  dataset_placements(viz_state).map(({ focused, entry, point }) => {
    if (focused) return { rings: focused_rings(viz_state), focused: true };
    const rings =
      viz_state.given_outlines?.get(entry.index) ||
      local_outline(
        viz_state,
        entry.cells?.positions,
        entry.cells?.size || 2,
        entry.cells?.count || 0,
        tissue_bin(viz_state),
        entry.dimensions
      );
    return { rings: map_rings(rings, point), focused: false };
  });

/**
 * The cluster outlines given (`cluster_nbhd_rings`:
 * `[{dataset, cat, rings}]`, in each dataset's image coordinates) as closed
 * paths in the camera's coordinates, by cluster name.
 */
export const cluster_paths = (viz_state) => {
  const paths = new Map();
  const given = viz_state.given_cluster_outlines || [];
  if (given.length === 0) return paths;
  const points = new Map(
    dataset_placements(viz_state).map(({ index, point }) => [index, point])
  );
  given.forEach(({ dataset, cat, rings }) => {
    const point = points.get(Number(dataset) || 0);
    if (!point) return;
    const name = String(cat);
    const closed = (rings || [])
      .filter((ring) => ring?.length >= 3)
      .map((ring) => {
        const placed = ring.map(([x, y]) => point(x, y));
        return [...placed, placed[0]];
      });
    paths.set(name, [...(paths.get(name) || []), ...closed]);
  });
  return paths;
};

/** A UMAP's outline: the islands of the embedding. */
export const umap_regions = (viz_state) => {
  const positions = viz_state.spatial?.cell_umap_scatter_positions;
  if (!positions) return [];
  return [
    {
      rings: local_outline(
        viz_state,
        positions,
        2,
        positions.length / 2,
        null,
        null
      ),
      focused: true,
    },
  ];
};

/**
 * Which tissue the mini map shows alone: the position in `regions` of the one
 * tissue the field of view (`bounds`) is on, or -1 for all of them (the view
 * is on several, or on none). Zoomed in on one dataset of a group landscape,
 * the mini map is that dataset's; zoomed out, the group's.
 */
export const mini_map_scope = (regions, bounds) => {
  if (!bounds || !regions || regions.length < 2) return -1;
  let found = -1;
  for (let index = 0; index < regions.length; index++) {
    const box = regions[index].bounds ?? rings_bounds(regions[index].rings);
    if (
      !box ||
      box[0] > bounds[2] ||
      box[2] < bounds[0] ||
      box[1] > bounds[3] ||
      box[3] < bounds[1]
    ) {
      continue;
    }
    if (found >= 0) return -1;
    found = index;
  }
  return found;
};

// What the outlines were computed from: computed again when any of it changes.
const regions_key = (viz_state) => {
  const grid = viz_state.dataset_grid;
  return [
    view_kind(viz_state),
    viz_state.spatial?.cell_scatter_data?.attributes?.getPosition?.value,
    viz_state.spatial?.cell_umap_scatter_positions,
    viz_state.obs_store?.current_dataset_index?.get?.() ?? 0,
    grid?.token ?? 0,
    grid?.origin?.[0] ?? 0,
    grid?.origin?.[1] ?? 0,
    viz_state.rotation?.angleRadians ?? 0,
    viz_state.dimensions?.width ?? 0,
  ];
};

const same_key = (a, b) =>
  Boolean(a) && a.length === b.length && a.every((value, i) => value === b[i]);

/**
 * Make a Landscape's outlines: `viz_state.mini_map` (in `root`, above the
 * scale bar; a click on the scale bar pins it, and pinned, its field of view
 * can be dragged), `viz_state.tissue_border` (read by the tissue border layer)
 * and `viz_state.outlines`, which keeps both current.
 *
 * @param {object} viz_state
 * @param {HTMLElement} root
 * @param {object} options
 * @param {() => object|null} options.get_deck - The deck.gl instance, for the
 *   view's size.
 * @param {string|boolean} [options.mini_map] - `'auto'`, `'on'` or `'off'`.
 * @param {boolean} [options.tissue_border] - Draw the border over the cells.
 * @param {object[]} [options.tissue_border_rings] - Outlines given for the
 *   datasets (`given_outlines`), used in place of the computed ones.
 * @param {object[]} [options.cluster_nbhd_rings] - Each cluster's outline
 *   (`cluster_paths`), drawn while the cluster is selected.
 * @param {(target: number[], done: boolean) => void} [options.move_view] -
 *   Move the camera to `target`; `done` ends the move (what the view shows
 *   then loads).
 * @param {() => void} [options.redraw] - Draw the layers again.
 */
export const ini_landscape_outlines = (
  viz_state,
  root,
  {
    get_deck,
    mini_map: mode = 'auto',
    tissue_border = true,
    tissue_border_rings = [],
    cluster_nbhd_rings = [],
    move_view = null,
    redraw = () => {},
  } = {}
) => {
  if (!has_tissue_outlines(viz_state)) return null;

  viz_state.given_outlines = given_outlines(tissue_border_rings);
  viz_state.given_cluster_outlines = Array.isArray(cluster_nbhd_rings)
    ? cluster_nbhd_rings
    : [];
  const border = {
    enabled: tissue_border !== false,
    paths: [],
    // The given cluster outlines, by cluster name (cluster_paths).
    cluster_paths: new Map(),
    token: 0,
  };
  viz_state.tissue_border = border;

  const mini_map =
    mini_map_mode(mode) === 'off'
      ? null
      : create_mini_map({
          mode,
          bottom: viz_state.scale_bar ? ABOVE_SCALE_BAR_PX : 10,
          on_move: move_view,
        });
  if (mini_map) root.appendChild(mini_map.element);

  // The tissues outlined, and which of them the mini map shows alone
  // (mini_map_scope; -1: all of them, null: not shown yet).
  let all_regions = [];
  let scope = null;
  const show_scope = (bounds) => {
    // Not while its field of view is dragged: the map would jump under the
    // pointer.
    if (!mini_map || mini_map.is_dragging()) return;
    const next = mini_map_scope(all_regions, bounds);
    if (next === scope) return;
    // The first scope of these regions is set at once; later ones glide.
    mini_map.set_scope(next, { animate: scope !== null });
    scope = next;
  };

  // A view that moves before the scientist has touched the Landscape is its
  // own doing (laid out, framed, resized): the mini map stays hidden.
  let touched = false;
  const mark_touched = () => {
    touched = true;
  };
  const touch_events = ['pointerdown', 'wheel', 'keydown'];
  touch_events.forEach((type) =>
    root.addEventListener(type, mark_touched, { capture: true, passive: true })
  );

  // A view's field of view, in the camera's coordinates.
  const bounds_of = (view) => {
    if (!view) return null;
    const deck = get_deck?.();
    const size = view_size(
      viz_state,
      view.width || deck?.width || root.clientWidth,
      view.height || deck?.height || root.clientHeight
    );
    return view_bounds(view, size.width, size.height);
  };
  const current_bounds = () => bounds_of(viz_state.current_view_state);

  let key = null;
  /** Compute the outlines again if what they come from changed. */
  const refresh = () => {
    const next = regions_key(viz_state);
    if (same_key(key, next)) return false;
    key = next;
    const kind = view_kind(viz_state);
    let regions = [];
    if (kind === 'spatial') regions = tissue_regions(viz_state);
    else if (kind === 'umap') regions = umap_regions(viz_state);
    all_regions = regions
      .filter((region) => region?.rings?.length > 0)
      .map((region) => ({
        ...region,
        bounds: rings_bounds(region.rings),
      }));
    mini_map?.set_regions(all_regions);
    scope = null;
    show_scope(current_bounds());
    if (kind === 'spatial') {
      // Closed: each ends where it starts (see tissue_border_layer.js).
      border.paths = border.enabled
        ? regions.flatMap((region) =>
            region.rings.map((ring) => [...ring, ring[0]])
          )
        : [];
      border.cluster_paths = cluster_paths(viz_state);
      border.token += 1;
    }
    return true;
  };
  // The border is drawn from the start; the mini map's outline alone waits
  // until the mini map first shows.
  const needed = () =>
    border.enabled ||
    viz_state.given_cluster_outlines.length > 0 ||
    Boolean(mini_map && (mini_map.is_shown() || mini_map.is_pinned()));

  const place_view = (view) => {
    if (!mini_map || !view) return;
    const bounds = bounds_of(view);
    // Zoomed in on one dataset of a group, the mini map is that dataset's.
    show_scope(bounds);
    mini_map.set_view(bounds);
  };

  if (mini_map) {
    viz_state.mini_map = {
      ...mini_map,
      /**
       * The camera moved. `user`: by the scientist's pan or zoom, which shows
       * the mini map for a while; a move of ours only moves the rectangle.
       */
      view_changed: (view, { user = false } = {}) => {
        if (!view || viz_state.disposed) return;
        if (user && touched) {
          refresh();
          mini_map.touch();
        }
        place_view(view);
      },
      toggle_pinned: () => {
        refresh();
        place_view(viz_state.current_view_state);
        return mini_map.toggle_pinned();
      },
    };
    viz_state.scale_bar?.set_on_click?.(
      () => viz_state.mini_map.toggle_pinned(),
      'Click to keep the mini map shown, or to let it go'
    );
  }

  viz_state.outlines = {
    /**
     * What the outlines come from may have changed (cells loaded, another
     * dataset in focus, the layout moved). Returns whether they did.
     */
    refresh: () => {
      if (viz_state.disposed || !needed()) return false;
      const changed = refresh();
      if (changed) place_view(viz_state.current_view_state);
      return changed;
    },
    /** As `refresh`, then draw the layers again if the border changed. */
    refresh_and_redraw: () => {
      if (viz_state.outlines.refresh()) redraw();
    },
    /** Spatial, UMAP or XY: the mini map follows, the border is the tissue's. */
    view_kind_changed: () => {
      mini_map?.set_available(view_kind(viz_state) !== 'xy');
      viz_state.outlines.refresh();
      place_view(viz_state.current_view_state);
    },
    destroy: () => {
      touch_events.forEach((type) =>
        root.removeEventListener(type, mark_touched, { capture: true })
      );
      mini_map?.destroy();
    },
  };
  viz_state.outlines.refresh_and_redraw();
  return viz_state.outlines;
};
