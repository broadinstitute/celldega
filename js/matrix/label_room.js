/**
 * The room a Clustergram row label has, shared by the label layers (which fit
 * labels into it) and the label sizing in crop_filter.js (which keeps a cropped
 * matrix's labels small enough to fit).
 */

// Row labels end (right-aligned) at this x, in the rows view's coordinates.
export const ROW_LABEL_X = 50;
// Gap kept between a fitted label and the left edge of the label area.
export const LABEL_EDGE_PAD = 3;

/**
 * Room a row label has, in pixels: from where it ends (next to the heatmap) to
 * the left edge of the label area. The rows view keeps its x zoom and target
 * fixed, so this only changes with the layout.
 */
export const row_label_room_px = (viz_state) => {
  const { row_region, label_row_x, rows_target_x } = viz_state.viz || {};
  // Without a layout yet, nothing is shortened (NaN fails fit_label's check).
  if (row_region === undefined) return Number.NaN;
  const target_x = rows_target_x ?? label_row_x;
  return (
    row_region / 2 +
    (ROW_LABEL_X - target_x) * 2 ** (viz_state.zoom?.ini_zoom_x ?? 0) -
    LABEL_EDGE_PAD
  );
};
