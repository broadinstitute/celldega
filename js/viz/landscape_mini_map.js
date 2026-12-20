/**
 * A Landscape's mini map (utils/mini_map.js): which tissues it outlines and
 * where the field of view is.
 *
 * One dataset: its tissue outline. A group landscape (several datasets in a
 * grid, viz/landscape_datasets.js): every dataset's outline where the grid
 * puts it, the one in focus marked.
 *
 * An outline is computed from the dataset's cell centroids
 * (utils/tissue_outline.js), once, the first time the mini map shows; a
 * dataset whose cells have not loaded is its image's rectangle until they do.
 */
import { view_size } from '../deck-gl/core/views';
import { is_orbit_technology } from '../global_variables/image_info';
import { create_mini_map, mini_map_mode, view_bounds } from '../utils/mini_map';
import { rotate_point } from '../utils/rotation';
import { outline_from_positions } from '../utils/tissue_outline';

import { dataset_matrix } from './landscape_datasets';

/** The outline's coarseness. */
export const OUTLINE_RESOLUTION_UM = 100;
// Above the scale bar (10px from the bottom, about 33px high), when there is one.
const ABOVE_SCALE_BAR_PX = 48;

/** Whether a Landscape of this kind has a mini map: 2D tissue, one camera. */
export const has_mini_map = (viz_state, mode) => {
  const technology = viz_state.img?.landscape_parameters?.technology;
  return (
    mini_map_mode(mode) !== 'off' &&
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

// A dataset's outline in its own coordinates, kept per positions array.
const local_outline = (viz_state, positions, size, count, dimensions) => {
  const cache = (viz_state.outline_cache ??= new WeakMap());
  if (positions && count > 0) {
    if (!cache.has(positions)) {
      const { microns_per_pixel } = viz_state;
      const { rings } = outline_from_positions(positions, {
        size,
        count,
        bin: microns_per_pixel
          ? OUTLINE_RESOLUTION_UM / microns_per_pixel
          : null,
      });
      cache.set(positions, rings);
    }
    const rings = cache.get(positions);
    if (rings.length > 0) return rings;
  }
  return dimensions?.width > 1 && dimensions?.height > 1
    ? rectangle(dimensions)
    : [];
};

const map_rings = (rings, point) =>
  rings.map((ring) => ring.map(([x, y]) => point(x, y)));

const focused_rings = (viz_state) => {
  const scatter = viz_state.spatial?.cell_scatter_data;
  const position = scatter?.attributes?.getPosition;
  const rings = local_outline(
    viz_state,
    position?.value,
    position?.size || 2,
    scatter?.length || 0,
    viz_state.dimensions
  );
  return viz_state.rotation?.hasRotation
    ? map_rings(rings, (x, y) => rotate_point(x, y, viz_state.rotation))
    : rings;
};

/**
 * The tissues the mini map outlines, in the coordinates the camera is in:
 * `[{rings, focused}]`.
 */
export const mini_map_regions = (viz_state) => {
  const grid = viz_state.dataset_grid;
  if (!grid || grid.stacked) {
    return [{ rings: focused_rings(viz_state), focused: true }];
  }
  const active = viz_state.obs_store?.current_dataset_index?.get?.() ?? 0;
  const angle = viz_state.rotation?.angleRadians ?? 0;
  return grid.entries
    .filter((entry) => entry.dimensions)
    .map((entry) => {
      if (entry.index === active) {
        return { rings: focused_rings(viz_state), focused: true };
      }
      const m = dataset_matrix(grid, entry, angle);
      const rings = local_outline(
        viz_state,
        entry.cells?.positions,
        entry.cells?.size || 2,
        entry.cells?.count || 0,
        entry.dimensions
      );
      return {
        rings: map_rings(rings, (x, y) => [
          m[0] * x + m[4] * y + m[12],
          m[1] * x + m[5] * y + m[13],
        ]),
        focused: false,
      };
    });
};

// What the regions were computed from: computed again when any of it changes.
const regions_key = (viz_state) => {
  const grid = viz_state.dataset_grid;
  return [
    viz_state.spatial?.cell_scatter_data?.attributes?.getPosition?.value,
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
 * Make `viz_state.mini_map` and put it in `root`, above the scale bar. A click
 * on the scale bar pins it (and lets it go).
 *
 * @param {object} viz_state
 * @param {HTMLElement} root
 * @param {() => object|null} get_deck - The deck.gl instance, for the view's
 *   size.
 * @param {string|boolean} mode - `'auto'`, `'on'` or `'off'`.
 */
export const ini_landscape_mini_map = (viz_state, root, get_deck, mode) => {
  if (!has_mini_map(viz_state, mode)) return null;
  const mini_map = create_mini_map({
    mode,
    bottom: viz_state.scale_bar ? ABOVE_SCALE_BAR_PX : 10,
  });
  root.appendChild(mini_map.element);

  let key = null;
  const refresh_regions = () => {
    const next = regions_key(viz_state);
    if (same_key(key, next)) return;
    key = next;
    mini_map.set_regions(mini_map_regions(viz_state));
  };

  const place_view = (view) => {
    const deck = get_deck?.();
    const size = view_size(
      viz_state,
      view?.width || deck?.width || root.clientWidth,
      view?.height || deck?.height || root.clientHeight
    );
    mini_map.set_view(view_bounds(view, size.width, size.height));
  };

  const in_spatial_view = () => !viz_state.obs_store?.umap_state?.get?.();

  const landscape_mini_map = {
    ...mini_map,
    /**
     * The camera moved. `user`: by the scientist's pan or zoom, which shows
     * the mini map for a while; a move of ours only moves the rectangle.
     */
    view_changed: (view, { user = false } = {}) => {
      if (!view || viz_state.disposed) return;
      if (user && in_spatial_view()) {
        refresh_regions();
        mini_map.touch();
      } else if (mini_map.is_shown()) {
        refresh_regions();
      }
      place_view(view);
    },
    /** The outlines may have changed (cells loaded, another dataset in focus). */
    refresh: () => {
      if (mini_map.is_shown() || mini_map.is_pinned()) {
        refresh_regions();
        place_view(viz_state.current_view_state);
      }
    },
    toggle_pinned: () => {
      refresh_regions();
      place_view(viz_state.current_view_state);
      return mini_map.toggle_pinned();
    },
  };

  viz_state.scale_bar?.set_on_click?.(
    () => landscape_mini_map.toggle_pinned(),
    'Click to keep the mini map shown, or to let it go'
  );
  viz_state.mini_map = landscape_mini_map;
  return landscape_mini_map;
};
