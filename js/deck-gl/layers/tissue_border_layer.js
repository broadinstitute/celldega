/**
 * The tissue border: a thin outline of the tissue (of each tissue of a group
 * landscape) drawn over the cells, so that a gene's expression or a cluster's
 * cells are seen against where the tissue ends. The outline is the mini map's
 * (viz/landscape_outlines.js), kept in `viz_state.tissue_border`.
 */
import { PathLayer } from 'deck.gl';

const ON_DARK = [255, 255, 255, 220];
const ON_LIGHT = [40, 40, 40, 200];
const BORDER_WIDTH_PX = 1.25;

/** White over the black image background, dark otherwise. */
export const tissue_border_color = (viz_state) =>
  viz_state?.obs_store?.viz_background_layer?.get?.() ? ON_DARK : ON_LIGHT;

/**
 * The layer, or null with no border to draw. Made again for each layer list
 * (its data is the same array until the outline changes, so deck.gl keeps its
 * buffers). Hidden in a UMAP, where the tissue has no place. Each path ends
 * where it starts, which is how deck.gl knows a path is closed.
 */
export const make_tissue_border_layer = (viz_state) => {
  const border = viz_state?.tissue_border;
  if (!border?.enabled || !border.paths?.length) return null;
  return new PathLayer({
    id: 'tissue-border-layer',
    data: border.paths,
    getPath: (path) => path,
    getColor: tissue_border_color(viz_state),
    getWidth: BORDER_WIDTH_PX,
    widthUnits: 'pixels',
    jointRounded: true,
    pickable: false,
    visible: !viz_state.obs_store?.umap_state?.get?.(),
    updateTriggers: { getPath: border.token },
  });
};
