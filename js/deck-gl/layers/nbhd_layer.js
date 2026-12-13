import { GeoJsonLayer } from 'deck.gl';

import { hexToRgb } from '../../utils/hexToRgb';
import { refresh_layer } from '../../utils/refresh_layer';
import { getModelMatrixProps } from '../../utils/rotation';

const get_nbhd_identity = (feature) =>
  feature?.properties?.name ?? feature?.properties?.cat;

const selected_nbhds_include = (selected_nbhds, feature) => {
  const name = feature?.properties?.name;
  const cat = feature?.properties?.cat;
  return selected_nbhds.includes(name) || selected_nbhds.includes(cat);
};

const get_nbhd_color = (d, viz_state) => {
  const inst_color = hexToRgb(d.properties.color);
  const selected_nbhds = viz_state.obs_store.selected_nbhds.get();

  let inst_opacity;

  // if viz_state.obs_store.selected_nbhds is not empty
  // then check if the neighborhood identity is in the selected_nbhds
  if (selected_nbhds.length > 0) {
    inst_opacity = selected_nbhds_include(selected_nbhds, d) ? 255 : 0;
  } else {
    // if selected_nbhds is empty, set the opacity to 255
    inst_opacity = 255;
  }

  // add the opacity to the color
  inst_color.push(inst_opacity);

  return inst_color;
};

export const ini_nbhd_layer = (viz_state, visible) => {
  const nbhd_layer = new GeoJsonLayer({
    id: 'nbhd-layer',
    data: viz_state.nbhd.feature_collection,
    pickable: true,
    stroked: false,
    filled: true,
    getLineWidth: 1,
    getFillColor: (d) => get_nbhd_color(d, viz_state),
    opacity: 0.5,
    visible,
    ...getModelMatrixProps(viz_state.rotation),
  });

  return nbhd_layer;
};

export const filter_cat_nbhd_feature_collection = (viz_state) => {
  let filt_features;

  if (viz_state.cats.selected_cats.length === 0) {
    filt_features = viz_state.nbhd.ini_feature_collection.features;
  } else {
    filt_features = viz_state.nbhd.ini_feature_collection.features.filter((d) =>
      viz_state.cats.selected_cats.includes(d.properties.cat)
    );
  }
  viz_state.nbhd.feature_collection = {
    type: 'FeatureCollection',
    features: filt_features,
  };
};

export const update_nbhd_layer_data = (viz_state, layers_obj) => {
  layers_obj.nbhd_layer = layers_obj.nbhd_layer.clone({
    data: viz_state.nbhd.feature_collection,
  });
};

export const update_nbhd_layer_opacity = (layers_obj, opacity) => {
  layers_obj.nbhd_layer = layers_obj.nbhd_layer.clone({
    opacity,
  });
};

const nbhd_layer_onclick = async (
  info,
  _event,
  deck_ist,
  layers_obj,
  viz_state
) => {
  const inst_nbhd = get_nbhd_identity(info.object);

  // update selected_nbhds observable with the clicked nbhd unless
  // the clicked nbhd is already equal to selected_nbhds
  const prev_selected_nbhds = viz_state.obs_store.selected_nbhds.get();
  if (
    prev_selected_nbhds[0] === inst_nbhd &&
    prev_selected_nbhds.length === 1
  ) {
    viz_state.obs_store.selected_nbhds.set([]);
  } else {
    viz_state.obs_store.selected_nbhds.set([inst_nbhd]);
  }

  // refresh the nbhd layer
  refresh_layer(viz_state, layers_obj, 'nbhd_layer');

  // highlight the nbhd in the bar plot
  if (viz_state.obs_store.selected_nbhds.get().length > 0) {
    viz_state.nbhd.svg_bar_nbhd.selectAll('rect').style('opacity', (d) => {
      if (d.name === inst_nbhd) {
        return 1.0;
      } else {
        return 0.2;
      }
    });
  } else {
    viz_state.nbhd.svg_bar_nbhd.selectAll('rect').style('opacity', 1.0);
  }

  //   // scroll to the nbhd in the bar plot
  // viz_state.nbhd.svg_bar_nbhd.selectAll('rect')
  //   .filter((d) => d.name === inst_nbhd)
  //   .node().scrollIntoView({
  //     behavior: 'smooth',
  //     block: 'center',
  //     inline: 'nearest',
  //   });
};

export const set_nbhd_layer_onclick = (deck_ist, layers_obj, viz_state) => {
  layers_obj.nbhd_layer = layers_obj.nbhd_layer.clone({
    onClick: (info, event) =>
      nbhd_layer_onclick(info, event, deck_ist, layers_obj, viz_state),
  });
};

export const toggle_nbhd_layer_visibility = (layers_obj, visible) => {
  // A Yearbook has no neighborhoods: turning TRX or CELL on hides none.
  if (!layers_obj.nbhd_layer) return;
  layers_obj.nbhd_layer = layers_obj.nbhd_layer.clone({
    visible,
  });
};
