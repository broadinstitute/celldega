import {
  is_active_image_source,
  is_orbit_technology,
} from '../../global_variables/image_info';
import { dataset_grid_layers } from '../../viz/landscape_datasets';
import {
  panel_cell_layers,
  panel_path_layers,
} from '../../viz/yearbook_panels';
import {
  make_cluster_nbhd_layer,
  make_tissue_border_layer,
} from '../layers/tissue_border_layer';

export const get_layers_list = (layers_obj, close_up, viz_state) => {
  // Omit the inactive source so TileLayer does not fetch its hidden tiles.
  const image_layers = (layers_obj.image_layers || []).filter(
    (layer) =>
      !layer.props.imageSource ||
      is_active_image_source(layer.props.imageSource, layers_obj.image_source)
  );
  const isPointCloud = is_orbit_technology(
    viz_state?.img?.landscape_parameters?.technology
  );

  // Hide, rather than omit, close-up layers when zoomed out. deck.gl finalizes
  // layers that leave the list and cannot initialize that instance again, so
  // re-adding it on zoom-in fails an assertion and can draw freed GPU buffers.
  const close_up_layer = (layer) => {
    if (isPointCloud || !layer) return null;
    return close_up ? layer : layer.clone({ visible: false });
  };

  // Portraits by attribute (a Yearbook's panels): a copy of the cells and
  // their boundaries per panel, colored by its attribute (viz/yearbook_panels.js).
  const panels = Boolean(viz_state?.panels);
  const path_layers = panels
    ? panel_path_layers(layers_obj.path_layer, viz_state)
    : [layers_obj.path_layer];
  const cell_layers = panels
    ? panel_cell_layers(layers_obj.cell_layer, viz_state)
    : [layers_obj.cell_layer];

  // Datasets side by side (grid): the other datasets' images and cells
  // (viz/landscape_datasets.js).
  const datasets = viz_state?.dataset_grid
    ? dataset_grid_layers(viz_state, layers_obj)
    : { backgrounds: [], images: [], cells: [], labels: null };

  return [
    layers_obj.background_layer,
    ...datasets.backgrounds,
    ...image_layers,
    ...datasets.images,
    ...path_layers.map(close_up_layer),
    ...datasets.cells,
    ...cell_layers,
    close_up_layer(layers_obj.trx_layer),
    // Context for a filtered view, over the cells: the selected clusters'
    // outlines and the tissue's (viz/landscape_outlines.js).
    make_cluster_nbhd_layer(viz_state),
    make_tissue_border_layer(viz_state),
    layers_obj.nbhd_layer,
    layers_obj.nbhd_cloud_shapes_layer,
    layers_obj.nbhd_cloud_cell_layer,
    layers_obj.edit_layer,
    datasets.labels,
    // Pins (points of interest from Snapshots) stay on top.
    layers_obj.pin_layer,
  ].filter(Boolean);
};
