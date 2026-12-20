/**
 * Context for a filtered view.
 *
 * The tissue border: a thin outline of the tissue (of each tissue of a group
 * landscape), drawn over the cells when clusters are selected or cells are
 * colored by a gene's expression, so that what is shown is seen against where
 * the tissue ends.
 *
 * The cluster neighborhood: the outline of a cluster in its color, drawn only
 * while a gene's expression is shown within that one cluster (never for
 * several clusters at once). The cells no longer
 * carry the cluster's color then, and the neighborhood says where the cluster
 * is. With clusters alone selected, their cells already show it.
 *
 * The outlines are kept in `viz_state.tissue_border` (viz/landscape_outlines.js).
 */
import { PathLayer } from 'deck.gl';

import { getVizCellColorContext, is_cluster_color_mode } from './cell_color';

// Half transparent: context, behind what the cells show.
const BORDER_ALPHA = 128;
// A cluster's neighborhood is fainter still: half the tissue border's.
const CLUSTER_ALPHA = 64;
const ON_DARK = [255, 255, 255, BORDER_ALPHA];
const ON_LIGHT = [40, 40, 40, BORDER_ALPHA];
const BORDER_WIDTH_PX = 1.25;
const CLUSTER_WIDTH_PX = 1.75;

/** White over the black image background, dark otherwise. */
export const tissue_border_color = (viz_state) =>
  viz_state?.obs_store?.viz_background_layer?.get?.() ? ON_DARK : ON_LIGHT;

/**
 * What of the view is filtered: `gene` (cells colored by expression),
 * `clusters` (the selected clusters' names) and `cells` (cells picked by
 * name). `filtered` when any is.
 */
export const view_filter = (viz_state) => {
  const context = getVizCellColorContext(viz_state);
  const gene = !is_cluster_color_mode(viz_state.cats || {});
  const clusters = (context.clusterFilter || []).map(String);
  const cells = Boolean(context.hasHighlights);
  return {
    gene,
    clusters,
    cells,
    filtered: gene || cells || clusters.length > 0,
    colors: context.colorDict || {},
  };
};

const in_tissue_view = (viz_state) => !viz_state.obs_store?.umap_state?.get?.();

/**
 * The tissue border, or null with none to draw. Made again for each layer
 * list (its data is the same array until the outline changes, so deck.gl
 * keeps its buffers). Shown in a filtered view of the tissue (not in a UMAP).
 * Each path ends where it starts, which is how deck.gl knows a path is closed.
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
    visible: in_tissue_view(viz_state) && view_filter(viz_state).filtered,
    updateTriggers: { getPath: border.token },
  });
};

/**
 * The neighborhood of the one cluster a gene's expression is shown within, in
 * the cluster's color, or null when none were given (`cluster_nbhd`). Nothing
 * is drawn for clusters selected without a gene (a click on a cluster, a
 * branch of the dendrogram), nor for a gene shown within several clusters.
 */
export const make_cluster_nbhd_layer = (viz_state) => {
  const border = viz_state?.tissue_border;
  if (!border?.cluster_paths?.size) return null;
  const { gene, clusters, colors } = view_filter(viz_state);
  // One cluster only: several neighborhoods at once are disorienting.
  const shown =
    gene && clusters.length === 1
      ? clusters.filter((cat) => border.cluster_paths.has(cat))
      : [];
  const key = [
    border.token,
    ...shown.map((cat) => `${cat}:${colors[cat] || ''}`),
  ].join('|');
  // The same array until the selection or the outlines change.
  if (border.cluster_key !== key) {
    border.cluster_key = key;
    border.cluster_data = shown.flatMap((cat) => {
      const [r = 0, g = 0, b = 0] = colors[cat] || [];
      return border.cluster_paths
        .get(cat)
        .map((path) => ({ path, color: [r, g, b, CLUSTER_ALPHA] }));
    });
  }
  return new PathLayer({
    id: 'cluster-nbhd-layer',
    data: border.cluster_data,
    getPath: (d) => d.path,
    getColor: (d) => d.color,
    getWidth: CLUSTER_WIDTH_PX,
    widthUnits: 'pixels',
    jointRounded: true,
    pickable: false,
    visible: in_tissue_view(viz_state) && shown.length > 0,
    updateTriggers: { getPath: key, getColor: key },
  });
};
