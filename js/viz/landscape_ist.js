import { ViewMode } from '@deck.gl-community/editable-layers';
import { AwsClient } from 'aws4fetch';
import * as d3 from 'd3';

import {
  calc_viewport,
  end_hidden_trx_force,
  set_trx_zone_for_view,
} from '../deck-gl/core/calc_viewport';
import {
  ini_deck,
  set_deck_on_view_state_change,
  set_initial_view_state,
  set_get_tooltip,
  set_views_prop,
} from '../deck-gl/core/deck_ist';
import { set_views } from '../deck-gl/core/views';
import {
  landscape_zoom_limits,
  zoom_extent,
  zoom_to_fit,
} from '../deck-gl/core/zoom_limits';
import { ini_background_layer } from '../deck-gl/layers/background_layer';
import {
  get_point_cloud_cell_radius,
  ini_cell_layer,
  new_toggle_cell_layer_visibility,
  prime_cell_layer_transitions,
  refresh_cell_layer_data,
  reveal_cell_layer_after_prime,
  set_cell_layer_onclick,
  toggle_spatial_umap,
  update_cell_layer_radius,
  update_cell_pickable_state,
} from '../deck-gl/layers/cell_layer';
import {
  ini_edit_layer,
  set_edit_layer_on_click,
  set_edit_layer_on_edit,
  update_edit_visitility,
  update_edit_layer_mode,
} from '../deck-gl/layers/edit_layer';
import { make_image_layers } from '../deck-gl/layers/image_layers';
import { ini_nbhd_cloud_cell_layer } from '../deck-gl/layers/nbhd_cloud_cell_layer';
import {
  build_nbhd_cloud_slice_z_order,
  fetch_available_gene_scatter,
  fetch_available_gene_shapes,
  get_nbhd_cloud_camera_side,
  ini_nbhd_cloud_shapes_layer,
  reorder_nbhd_cloud_features_for_camera,
  set_nbhd_cloud_shapes_layer_onclick,
} from '../deck-gl/layers/nbhd_cloud_shapes_layer';
import {
  ini_nbhd_layer,
  set_nbhd_layer_onclick,
  toggle_nbhd_layer_visibility,
} from '../deck-gl/layers/nbhd_layer';
import {
  ini_path_layer,
  set_path_layer_onclick,
  toggle_path_layer_visibility,
  update_path_pickable_state,
} from '../deck-gl/layers/path_layer';
import {
  ini_trx_layer,
  set_trx_layer_onclick,
  update_trx_layer_radius,
  toggle_trx_layer_visibility,
  update_trx_pickable_state,
} from '../deck-gl/layers/trx_layer';
import { get_layers_list } from '../deck-gl/utils/layers_ist';
import { ini_cache } from '../global_variables/cache';
import { update_cat, update_selected_cats } from '../global_variables/cat';
import { update_cell_exp_array } from '../global_variables/cell_exp_array';
import { options, set_options } from '../global_variables/fetch_options';
import { set_global_base_url } from '../global_variables/global_base_url';
import { set_dimensions } from '../global_variables/image_dimensions';
import {
  get_landscape_image_info,
  get_primary_image_name,
  is_neighborhood_cloud_technology,
  is_orbit_technology,
  set_image_info,
  set_image_layer_colors,
  set_image_format,
  technology_has_image_layer,
} from '../global_variables/image_info';
import { set_landscape_parameters } from '../global_variables/landscape_parameters';
import { set_cluster_metadata } from '../global_variables/meta_cluster';
import { apply_meta_gene, set_meta_gene } from '../global_variables/meta_gene';
import { update_selected_genes } from '../global_variables/selected_genes';
import { colorToRgba } from '../matrix/cat_data';
import { create_obs_store } from '../obs_store/obs_store';
import { CBGRowGroupReader } from '../read_parquet/cbg_row_group_reader';
import { get_arrow_table } from '../read_parquet/get_arrow_table';
import { ImageRowGroupReader } from '../read_parquet/image_row_group_reader';
import {
  parse_meta_neighborhood_table,
  parse_meta_slice_table,
  parse_shapes_table_to_features,
} from '../read_parquet/nbhd_cloud_tables';
// import {
//   testRowGroupReading,
//   getVersion as getParquetWasmVersion,
// } from '../read_parquet/row_group_poc';
import { RowGroupTileReader } from '../read_parquet/row_group_tile_reader';
import { SpatialDataAdapter } from '../spatialdata/adapter';
import { SpatialDataImageSource } from '../spatialdata/image_source';
import { spatialDataOptionsFromManifest } from '../spatialdata/manifest_options';
import {
  SPATIAL_INDEX_KEY,
  initializeSpatialIndexReaders,
  splitStoreOptions,
} from '../spatialdata/rfc/landscape';
import { SpatialDataStore } from '../spatialdata/spatialdata_store';
import { setup_cell_attribute_controls } from '../ui/cell_attribute_controls';
import { show_loading } from '../ui/loading';
import { initialize_nbhd_editor } from '../ui/nbhd_editor';
import { add_pic_button } from '../ui/pic_button';
import { add_pins_control } from '../ui/pins';
import { toggle_slider, set_image_layer_sliders } from '../ui/sliders';
import { get_img_layer_visible } from '../ui/text_buttons';
import { sync_trx_button } from '../ui/trx_handle';
import { make_ist_ui_container } from '../ui/ui_containers';
import { collapse_view_modes } from '../ui/view_mode_menu';
import { initialize_expression_scatter } from '../umap/expression_scatter';
import { umap_world_size } from '../umap/scale_umap_data';
import { initialize_viewport_summary } from '../umap/viewport_summary';
import { announceBuild } from '../utils/build_info';
import { capture_deck } from '../utils/canvas_capture';
import {
  createEmptyCellCompact,
  createEmptyTrxCompact,
} from '../utils/compact_data';
import { refresh_layer } from '../utils/refresh_layer';
import { build_rotation_state } from '../utils/rotation';
import { create_scale_bar, PIXEL_SIZE_MICRONS } from '../utils/scale_bar';
import { run_ui_cleanups } from '../utils/ui_cleanup';
import { update_cell_clusters } from '../widget_interactions/update_cell_clusters';
import {
  sync_focused_gene_to_landscape,
  update_ist_landscape_from_cgm,
} from '../widget_interactions/update_ist_landscape_from_cgm';

import {
  apply_landscape_state,
  get_landscape_state,
  get_landscape_replay_state,
  wait_for_expression,
} from './landscape_state';
import {
  wait_for_canvas,
  wait_for_operation,
  wait_until_ready,
  create_snapshot_api,
  landscape_identity,
  landscape_source,
} from './snapshot';
import { announce_view, listen_for_view_requests } from './view_requests';

// Row group reading support

// Log parquet-wasm version on module load
// console.log(`[landscape_ist] parquet-wasm version: ${getParquetWasmVersion()}`);

// Expose test function globally for browser console testing
// Usage: window.testRowGroupReading("https://example.com/row_grouped.parquet")
// if (typeof window !== 'undefined') {
//   window.testRowGroupReading = testRowGroupReading;
// }

/**
 * Initialize row group readers for tile data if the landscape uses row groups
 *
 * Uses formula-based row group indexing:
 *   row_group_index = tile_x * num_tiles_y + tile_y
 *
 * Only requires grid dimensions (num_tiles_x, num_tiles_y) from landscape_parameters.json
 *
 * @param {Object} viz_state - Visualization state
 * @param {string} base_url - Base URL for the landscape files
 * @returns {Promise<void>}
 */
/**
 * Wire up native SpatialData reading for the components the manifest opts in to.
 *
 * Each component is independent: a store can serve its metadata natively while still using
 * the WebP pyramid, or vice versa. Anything not opted in keeps reading the derived files.
 *
 * @param {Object} viz_state
 * @param {string} base_url - the profile directory, which the store URL resolves against
 * @param {Object} landscapeParams - parsed landscape_parameters.json
 */
async function initializeSpatialDataNative(
  viz_state,
  base_url,
  landscapeParams
) {
  const options_ = spatialDataOptionsFromManifest(landscapeParams, base_url);
  if (!options_) {
    announceBuild('reading DegaFiles / profile Parquets');
    return;
  }

  announceBuild(
    `reading [${[...options_.native].join(', ')}] natively from ${options_.storeUrl}`
  );

  viz_state.spatialdata = { options: options_ };

  if (options_.native.has('metadata') || options_.native.has('cbg')) {
    const adapter = new SpatialDataAdapter(options_.storeUrl, {
      table: options_.table,
      clusterColumn: options_.clusterColumn,
      centroidKey: options_.centroidKey,
      featureCatalog: options_.featureCatalog,
      // Centroids live in the element's own units (microns for Xenium) while everything
      // else is in display pixels; without this cells land at 1/4.7 scale.
      transformElement: options_.transformElement,
      coordinateSystem: options_.coordinateSystem,
    });
    viz_state.spatialdata.adapter = adapter;

    // The adapter duck-types CBGRowGroupReader.readGene, so the expression path is
    // unchanged. Overwrites the Parquet reader deliberately when both are available.
    if (options_.native.has('cbg')) {
      viz_state.row_group_readers.cbg = adapter;
    }
  }

  if (options_.native.has('images')) {
    // The manifest need not name the image element: SpatialData's consolidated metadata
    // lists the store's nodes, so the reader can find it. Naming one in the manifest
    // still wins, for a store with several.
    const element =
      options_.imageElement ??
      (await viz_state.spatialdata.adapter?.store.imageElements())?.[0] ??
      (await new SpatialDataStore(options_.storeUrl).imageElements())[0];

    if (!element) return;

    const source = await SpatialDataImageSource.open(
      options_.storeUrl,
      element
    );
    viz_state.spatialdata.images = source;
    viz_state.spatialdata_images = source;

    // A store whose images are read natively has no WebP pyramid, so the manifest carries
    // no image_info, image_dimensions or max_pyramid_zoom. Everything they held is in the
    // OME-Zarr, so it is derived here rather than duplicated into the manifest by the
    // writer. This has to happen before get_landscape_image_info and set_dimensions run.
    const params = viz_state.img?.landscape_parameters;
    if (params) {
      const channels = source.channels();
      const indexByName = new Map(channels.map((c) => [c.name, c.index]));

      // A manifest that does list channels keeps its names and colours; only the channel
      // index comes from the store.
      params.image_info =
        Array.isArray(params.image_info) && params.image_info.length > 0
          ? params.image_info.map((info, position) => ({
              ...info,
              index: indexByName.get(info.name) ?? position,
            }))
          : channels.map(({ name, button_name, color, index }) => ({
              name,
              button_name,
              color,
              index,
            }));

      const { width, height } = source.dimensions;
      params.image_dimensions ??= {
        width,
        height,
        tile_size: source.tileSize,
      };
      params.max_pyramid_zoom ??= source.maxPyramidZoom;
    }
  }
}

async function initializeRowGroupReaders(viz_state, base_url) {
  const landscapeParams = viz_state.img.landscape_parameters;

  // A SpatialData store with a spatial index (RFC 3 points, RFC 4 shapes): transcripts and
  // boundaries are read through the index, everything else from the store's table and
  // images.
  if (landscapeParams[SPATIAL_INDEX_KEY]) {
    viz_state.use_row_groups = true;
    viz_state.row_group_readers = {};
    // The index, the table and the image open independently, each a round trip or more
    // over a remote store, so they open together.
    const [index] = await Promise.all([
      initializeSpatialIndexReaders(viz_state, base_url, landscapeParams),
      initializeSpatialDataNative(viz_state, base_url, landscapeParams),
    ]);
    const adapter = viz_state.spatialdata?.adapter;
    if (adapter) {
      // Cells are named by the table's instance key, which is what the shapes carry.
      adapter.cellIdColumn = index.instanceKey;
      // Point features outside `var` (controls) still need a row in the gene table.
      adapter.featureCatalog = {
        extra_features: index.points?.featureNames ?? [],
      };
      adapter.prefetch();
    }
    announceBuild(
      `reading ${index.points?.name ?? 'no points'} (${index.points?.index.storage ?? '-'}) ` +
        `and ${index.shapes?.name ?? 'no shapes'} through the SpatialData spatial index`
    );
    return;
  }

  if (!landscapeParams.use_row_groups) {
    viz_state.use_row_groups = false;
    return;
  }

  // console.log('[landscape_ist] Row group mode enabled');

  const rowGroupFiles = landscapeParams.row_group_files || {};
  const tileGrid = landscapeParams.tile_grid || {};

  if (!tileGrid.num_tiles_x || !tileGrid.num_tiles_y) {
    // console.error(
    //   '[landscape_ist] Missing tile_grid dimensions in landscape_parameters'
    // );
    viz_state.use_row_groups = false;
    return;
  }

  viz_state.use_row_groups = true;
  viz_state.row_group_readers = {};
  viz_state.tile_grid = tileGrid;

  // Column names are declared per dataset. DegaFiles omit them and keep their existing
  // defaults (geometry / name); a SpatialData profile names its render columns instead.
  // Leaving these undefined is what preserves DegaFiles behaviour.
  viz_state.trx_position_column = rowGroupFiles.transcripts?.position_column;
  viz_state.trx_position_columns = rowGroupFiles.transcripts?.position_columns;
  viz_state.trx_position_encoding =
    rowGroupFiles.transcripts?.position_encoding;
  viz_state.trx_feature_column = rowGroupFiles.transcripts?.feature_column;
  viz_state.trx_feature_encoding = rowGroupFiles.transcripts?.feature_encoding;
  viz_state.trx_display_transform =
    rowGroupFiles.transcripts?.display_transform;
  viz_state.cell_geometry_column =
    rowGroupFiles.cell_segmentation?.geometry_column;
  viz_state.cell_geometry_encoding =
    rowGroupFiles.cell_segmentation?.geometry_encoding;
  viz_state.cell_id_column = rowGroupFiles.cell_segmentation?.cell_id_column;
  viz_state.cell_display_transform =
    rowGroupFiles.cell_segmentation?.display_transform;

  // Ask for only the columns each layer actually renders. parquet-wasm projection was
  // broken before 0.8.0 (kylebarron/parquet-wasm#810); the reader falls back to full reads
  // if it misbehaves, so declaring columns is safe even if the fix regresses.
  const declaredColumns = (entry, names) => {
    const columns = names.filter(Boolean);
    return columns.length ? { ...entry, columns } : entry;
  };

  // Initialize transcript row group reader with grid dimensions
  if (rowGroupFiles.transcripts) {
    // Support both chunked (object with files array) and legacy (string path) formats
    viz_state.row_group_readers.trx = new RowGroupTileReader(
      base_url,
      tileGrid,
      declaredColumns(rowGroupFiles.transcripts, [
        viz_state.trx_position_column,
        ...(viz_state.trx_position_columns || []),
        viz_state.trx_feature_column,
      ])
    );
    await viz_state.row_group_readers.trx.initialize();
  }

  // Initialize cell segmentation row group reader with grid dimensions
  if (rowGroupFiles.cell_segmentation) {
    // Support both chunked (object with files array) and legacy (string path) formats
    viz_state.row_group_readers.cell = new RowGroupTileReader(
      base_url,
      tileGrid,
      declaredColumns(rowGroupFiles.cell_segmentation, [
        viz_state.cell_geometry_column,
        viz_state.cell_id_column,
      ])
    );
    await viz_state.row_group_readers.cell.initialize();
  }

  // Initialize CBG row group reader
  if (rowGroupFiles.cbg) {
    viz_state.row_group_readers.cbg = new CBGRowGroupReader(
      base_url,
      rowGroupFiles.cbg
    );
    await viz_state.row_group_readers.cbg.initialize();
  }

  // Read what the store already holds, instead of the derived files, for whichever
  // components the manifest opts in to. A manifest with no `spatialdata` block gets
  // nothing here and behaves exactly as before, which is what keeps DegaFiles working.
  await initializeSpatialDataNative(viz_state, base_url, landscapeParams);

  // Initialize image row group readers for each channel
  if (rowGroupFiles.images) {
    viz_state.row_group_readers.images = {};

    for (const [channelName, imageEntry] of Object.entries(
      rowGroupFiles.images
    )) {
      // Pass imageEntry directly - ImageRowGroupReader handles both:
      // - Chunked mode: object with { directory, files, zoom_info, ... }
      // - Legacy mode: string path or object with { path, zoom_info }
      viz_state.row_group_readers.images[channelName] = new ImageRowGroupReader(
        base_url,
        imageEntry
      );
      // eslint-disable-next-line no-await-in-loop
      await viz_state.row_group_readers.images[channelName].initialize();
    }
  }
}

export const landscape_ist = async (
  el,
  ini_model,
  token,
  ini_x,
  ini_y,
  ini_z,
  ini_zoom,
  base_url,
  dataset_name = '',
  trx_radius = 0.25,
  width = 0,
  height = 800,
  meta_cell = {},
  meta_cell_attr = [],
  meta_cluster = {},
  meta_cluster_attr = [],
  umap = {},
  nbhd = {},
  nbhd_edit = false,
  landscape_state = 'spatial',
  segmentation = 'default',
  creds = {},
  view_change_custom_callback = null,
  rotation_orbit = 0,
  rotation_x = 0,
  rotate = 0,
  max_tiles_to_view = 50,
  scale_bar_microns_per_pixel = null,
  base_urls = [],
  cell_name_prefix = false,
  centroids = {},
  use_adata_3d_centroids = false,
  cell_size = 10,
  // An AnnData Zarr source (read_zarr/anndata_zarr.js) replaces the DegaFiles
  // manifest, gene metadata, cell list, and per-gene expression.
  single_cell_source = null
) => {
  if (width === 0) {
    width = '100%';
  }

  const viz_state = {};
  const cleanup_callbacks = [];
  const pending_timeouts = new Set();
  const pending_animation_frames = new Set();
  let finalized = false;
  const landscape = {};

  const subscribe = (observable, callback, subscribe_options) => {
    const unsubscribe = observable.subscribe(callback, subscribe_options);
    cleanup_callbacks.push(unsubscribe);
    return unsubscribe;
  };

  const schedule_timeout = (callback, delay) => {
    const timeout_id = setTimeout(() => {
      pending_timeouts.delete(timeout_id);
      if (!finalized) callback();
    }, delay);
    pending_timeouts.add(timeout_id);
    return timeout_id;
  };

  const schedule_animation_frame = (callback) => {
    const frame_id = requestAnimationFrame(() => {
      pending_animation_frames.delete(frame_id);
      if (!finalized) callback();
    });
    pending_animation_frames.add(frame_id);
    return frame_id;
  };

  // DegaFiles manifest to fetch. Defaults to landscape_parameters.json (every
  // 2D technology); CellCloud/NeighborhoodCloud set it to their own filename.
  // set_landscape_parameters falls back to landscape_parameters.json when the
  // requested file is absent, so pre-rename datasets still render.
  const model_option = (name) =>
    typeof ini_model?.get === 'function' ? ini_model.get(name) : undefined;

  const manifest_name =
    model_option('manifest_name') || 'landscape_parameters.json';

  viz_state.obs_store = create_obs_store();

  viz_state.highlighted_cells = new Set();
  viz_state.selection_token = 0;

  const initial_selected_cells =
    typeof ini_model?.get === 'function'
      ? ini_model.get('selected_cells') || []
      : [];

  if (Array.isArray(initial_selected_cells)) {
    viz_state.highlighted_cells = new Set(initial_selected_cells);
    viz_state.obs_store.selected_cells.set(initial_selected_cells);
  }

  viz_state.max_tiles_to_view = max_tiles_to_view;
  // How far past close-up TRX can load transcripts (see trx_handle.js).
  viz_state.intermediate_zoom_limit = model_option('intermediate_zoom_limit');

  // Set up centralized image visibility management via obs_store
  // This handles the logic for showing/hiding images based on gene/cluster selection and zoom level
  viz_state.update_viz_image_layers =
    viz_state.obs_store.setup_image_visibility_manager(() =>
      get_img_layer_visible(viz_state)
    );

  viz_state.seg = {};
  viz_state.seg.version = segmentation;

  // Named alignment variant (point-cloud only): selects the cell_metadata
  // positions file independently of the segmentation-driven clusters/genes.
  viz_state.alignment =
    (typeof ini_model?.get === 'function' ? ini_model.get('alignment') : '') ||
    '';

  viz_state.root = el;
  viz_state.buttons = {};
  viz_state.buttons.blue = '#8797ff';
  viz_state.buttons.gray = 'gray';
  viz_state.buttons.light_gray = '#EEEEEE';
  viz_state.buttons.buttons = {};

  // A SpatialData store URL may carry viewer options in its fragment
  // (`store.zarr#points=transcripts_zarr`); no request may see them.
  const split_url = splitStoreOptions(base_url);
  base_url = split_url.url;
  viz_state.store_options = split_url.options;

  set_global_base_url(viz_state, base_url);

  // Store multi-dataset configuration
  viz_state.base_urls = base_urls;
  viz_state.cell_name_prefix = cell_name_prefix;

  viz_state.close_up = false;
  viz_state.model = ini_model;

  viz_state.nbhd = {};
  viz_state.nbhd.visible = false;
  viz_state.nbhd.edit = nbhd_edit;

  viz_state.spatial = {};
  viz_state.spatial.cell_size = cell_size;

  viz_state.single_cell_source = single_cell_source;

  // later we will parse the region from the s3 url

  if ('accessKeyId' in creds) {
    viz_state.aws = new AwsClient({
      accessKeyId: creds.accessKeyId,
      secretAccessKey: creds.secretAccessKey,
      sessionToken: creds.sessionToken,
      region: 'us-east-1',
      service: 's3',
    });

    // fetch after initialization of aws client is apparently required?
    let response = await viz_state.aws.fetch(`${base_url}/${manifest_name}`);
    if (!response.ok && manifest_name !== 'landscape_parameters.json') {
      response = await viz_state.aws.fetch(
        `${base_url}/landscape_parameters.json`
      );
    }

    if (!response.ok) {
      throw new Error(`Fetch failed: ${response.statusText}`);
    }

    // const json = await response.json();
    // el.textContent = "Fetch succeeded! Here's the object: " + JSON.stringify(json, null, 2).slice(0,50);
  } else {
    viz_state.aws = null;
  }

  // Set up neighborhood state - this block needs to run regardless of model type
  // to ensure is_nbhd is set correctly for the UI to create NBHD/SKTCH buttons
  if (Object.keys(nbhd).length === 0) {
    viz_state.nbhd.is_nbhd = nbhd_edit;

    viz_state.nbhd.ini_feature_collection = {
      type: 'FeatureCollection',
      features: [],
      inst_alpha: null,
    };

    viz_state.nbhd.feature_collection = viz_state.nbhd.ini_feature_collection;
    viz_state.nbhd.bar_data = [];
    viz_state.nbhd.color_dict = {};
  } else {
    viz_state.nbhd.is_nbhd = true;

    viz_state.nbhd.ini_feature_collection = nbhd;

    // find all unique categories in the nbhd features
    const unique_cats = new Set(
      nbhd.features.map((feature) => feature.properties.cat)
    );

    // calculate the area of all unique categories
    viz_state.nbhd.bar_data = Array.from(unique_cats)
      .map((cat) => {
        const features = nbhd.features.filter(
          (feature) => feature.properties.cat === cat
        );
        const area = features.reduce(
          (acc, feature) => acc + feature.properties.area,
          0
        );

        return {
          name: cat,
          value: area,
        };
      })
      .sort((a, b) => b.value - a.value);

    // parse colors from features and make a dictionary with cat name and
    // color as rgb array that is converted from hex
    viz_state.nbhd.color_dict = {};
    nbhd.features.forEach((feature) => {
      const color = colorToRgba(feature.properties.color);
      viz_state.nbhd.color_dict[feature.properties.cat] = color;
    });

    viz_state.nbhd.feature_collection = {
      type: 'FeatureCollection',
      features: nbhd.features,
    };
  }

  viz_state.containers = {};
  viz_state.containers.root_dim = {};
  viz_state.containers.root_dim.width = width;
  viz_state.containers.root_dim.height = height;

  viz_state.custom_callbacks = {};
  viz_state.custom_callbacks.view_change = view_change_custom_callback;

  viz_state.cats = {};
  viz_state.cats.cat = null;
  viz_state.cats.reset_cat = false;
  viz_state.cats.selected_cats = [];
  viz_state.cats.cell_cats = [];
  viz_state.cats.dict_cell_cats = {};
  viz_state.cats.has_dict_cell_cats = false;
  viz_state.cats.color_dict_cluster = {};
  viz_state.cats.cluster_counts = [];
  viz_state.cats.polygon_cell_names = [];

  viz_state.cats.has_meta_cell =
    Boolean(meta_cell) &&
    typeof meta_cell === 'object' &&
    meta_cell_attr.length > 0;
  viz_state.cats.meta_cell = meta_cell;
  viz_state.cats.meta_cell_attr = meta_cell_attr;
  viz_state.cats.meta_cell_id_set = null;
  // Color cells by the requested `cluster_attr` when that column is present in
  // the cell metadata; else fall back to the first attribute. Without this, a
  // non-'leiden' cluster_attr would be ignored whenever 'leiden' also happened
  // to be the first cell attribute.
  const requested_cluster_attr =
    typeof ini_model?.get === 'function' ? ini_model.get('cluster_attr') : null;
  viz_state.cats.inst_cell_attr =
    single_cell_source?.cell_category_attr ||
    (requested_cluster_attr && meta_cell_attr.includes(requested_cluster_attr)
      ? requested_cluster_attr
      : meta_cell_attr[0] || requested_cluster_attr || 'N.A.');

  if (Object.keys(meta_cluster).length === 0) {
    viz_state.cats.has_meta_cluster = false;
  } else {
    viz_state.cats.has_meta_cluster = true;
  }
  viz_state.cats.meta_cluster = meta_cluster;
  viz_state.cats.meta_cluster_attr = meta_cluster_attr;
  viz_state.cats.inst_cluster_attr = meta_cluster_attr[0] || 'N.A.';

  viz_state.umap = {};
  if (Object.keys(umap).length === 0) {
    viz_state.umap.has_umap = false;
  } else {
    viz_state.umap.has_umap = true;
  }
  viz_state.umap.umap = umap;

  viz_state.centroids3d = {
    has_centroids: Object.keys(centroids).length > 0,
    centroids,
    requested: use_adata_3d_centroids,
  };

  const isUmapInit = ['umap', 'xy'].includes(landscape_state);
  viz_state.obs_store.umap_state.set(isUmapInit);
  // 'nbhd' is not a spatial/umap view; keep landscape_view valid and remember to
  // reveal the neighborhood layer once the UI (buttons/sliders/bars) is built.
  viz_state.nbhd.show_on_init = landscape_state === 'nbhd';
  const base_landscape_view =
    landscape_state === 'nbhd' ? 'spatial' : landscape_state;
  viz_state.obs_store.landscape_view.set(base_landscape_view);

  viz_state.genes = {};
  viz_state.genes.color_dict_gene = {};
  viz_state.genes.gene_names = [];
  viz_state.genes.meta_gene = {};
  viz_state.genes.gene_counts = [];
  viz_state.genes.selected_genes = [];
  viz_state.genes.selected_gene_ids = new Set();
  viz_state.genes.trx_ini_radius = trx_radius;
  viz_state.genes.trx_gene_ids = new Int32Array();
  viz_state.genes.trx_data = [];
  viz_state.genes.gene_text_box = '';
  viz_state.genes.trx_slider = document.createElement('input');
  viz_state.genes.gene_search = document.createElement('div');

  viz_state.cats.cell_exp_array = [];
  viz_state.cats.cell_names_array = [];
  viz_state.cats.cell_name_to_index_map = new Map();

  viz_state.img = {};
  viz_state.img.image_layer_colors = {};
  viz_state.img.image_layer_sliders = {};

  set_options(token);

  if (single_cell_source) {
    viz_state.img.landscape_parameters =
      single_cell_source.landscape_parameters;
  } else {
    await set_landscape_parameters(
      viz_state.img,
      base_url,
      viz_state.aws,
      manifest_name,
      viz_state.store_options
    );
  }
  const { landscape_parameters } = viz_state.img;
  const {
    technology: tech,
    use_int_index,
    image_format,
  } = landscape_parameters;
  const has_image_layer = technology_has_image_layer(tech);

  if (!has_image_layer) {
    viz_state.obs_store.viz_image_layers.set(false);
    viz_state.obs_store.viz_background_layer.set(false);
  }

  // Initialize row group readers if using row group storage mode
  await initializeRowGroupReaders(viz_state, base_url);
  if (single_cell_source) {
    viz_state.row_group_readers = { cbg: single_cell_source.cbg_reader };
  }

  const tmp_image_info = get_landscape_image_info(landscape_parameters);
  const image_name_for_dim = get_primary_image_name(landscape_parameters);

  viz_state.vector_name_integer = use_int_index;

  set_image_format(viz_state.img, image_format);
  set_image_info(viz_state.img, tmp_image_info);
  set_image_layer_sliders(viz_state.img);
  set_image_layer_colors(
    viz_state.img.image_layer_colors,
    viz_state.img.image_info
  );

  // Create and append the visualization.
  const root = document.createElement('div');
  root.style.position = 'relative';
  root.style.height = `${height}px`;
  root.style.border = '1px solid #d3d3d3';

  const userMicronsPerPixel =
    typeof scale_bar_microns_per_pixel === 'number' &&
    !Number.isNaN(scale_bar_microns_per_pixel) &&
    scale_bar_microns_per_pixel > 0
      ? scale_bar_microns_per_pixel
      : null;

  const defaultMicronsPerPixel = PIXEL_SIZE_MICRONS[tech];
  const micronsPerPixel = defaultMicronsPerPixel ?? userMicronsPerPixel;

  if (micronsPerPixel) {
    viz_state.scale_bar = create_scale_bar(micronsPerPixel, tech);
    root.appendChild(viz_state.scale_bar.container);
  }

  if (viz_state.scale_bar) {
    subscribe(
      viz_state.obs_store.scale_bar_view_state,
      (viewState) => {
        if (viewState && viz_state.scale_bar?.update) {
          viz_state.scale_bar.update(viewState);
        }
      },
      { immediate: false }
    );
  }

  if (!has_image_layer) {
    viz_state.dimensions = { width: 1, height: 1, tileSize: 1 };
  } else {
    await set_dimensions(viz_state, base_url, image_name_for_dim);
  }

  const centerX = viz_state.dimensions?.width
    ? viz_state.dimensions.width / 2
    : 0;
  const centerY = viz_state.dimensions?.height
    ? viz_state.dimensions.height / 2
    : 0;
  viz_state.rotation = build_rotation_state(rotate, [centerX, centerY]);

  if (single_cell_source) {
    apply_meta_gene(viz_state.genes, single_cell_source.gene_names, {
      mean: single_cell_source.gene_mean,
      max: single_cell_source.gene_max,
    });
  } else {
    await set_meta_gene(
      viz_state.genes,
      base_url,
      viz_state.seg.version,
      viz_state.aws,
      viz_state.spatialdata?.adapter ?? null
    );
  }

  await set_cluster_metadata(viz_state);

  viz_state.nbhd_cloud = {
    is_nbhd_cloud: is_neighborhood_cloud_technology(tech),
  };

  if (viz_state.nbhd_cloud.is_nbhd_cloud) {
    const [metaSliceTable, metaNeighborhoodTable] = await Promise.all([
      get_arrow_table(
        `${base_url}/nbhd_cloud/meta_slice.parquet`,
        options.fetch,
        viz_state.aws
      ),
      get_arrow_table(
        `${base_url}/nbhd_cloud/meta_neighborhood.parquet`,
        options.fetch,
        viz_state.aws
      ),
    ]);

    viz_state.nbhd_cloud.meta_slice = parse_meta_slice_table(metaSliceTable);
    viz_state.nbhd_cloud.meta_neighborhood = parse_meta_neighborhood_table(
      metaNeighborhoodTable
    );

    // Shapes load in full up front (neighborhood counts are small — dozens
    // to hundreds, unlike cells), one parquet file per slice.
    const shapeTables = await Promise.all(
      viz_state.nbhd_cloud.meta_slice.map((s) =>
        get_arrow_table(
          `${base_url}/nbhd_cloud/shapes/by_slice/slice_${s.slice_id}.parquet`,
          options.fetch,
          viz_state.aws
        )
      )
    );
    viz_state.nbhd_cloud.shapes_features = shapeTables.flatMap((table) =>
      parse_shapes_table_to_features(table)
    );

    if (
      viz_state.nbhd_cloud.shapes_features.length === 0 &&
      shapeTables.some((table) => (table?.numRows || 0) > 0)
    ) {
      // eslint-disable-next-line no-console -- silent-empty-render invariant
      console.warn(
        '[neighborhood-cloud] shapes/*.parquet had rows but parsed to zero features -- check schema/column names against parse_shapes_table_to_features (js/read_parquet/nbhd_cloud_tables.js).'
      );
    }

    // Default to 75%, not 100% -- fully opaque shapes make it harder to see
    // cell centroids and overlapping slices underneath.
    viz_state.nbhd_cloud.manual_fill_opacity = 0.75;
    viz_state.nbhd_cloud.gene_fill_opacity = 0.75;
    viz_state.nbhd_cloud.selected_gene = null;
    viz_state.nbhd_cloud.gene_shapes_mode = false;
    viz_state.nbhd_cloud.gene_scatter_mode = false;
    viz_state.nbhd_cloud.camera_side = get_nbhd_cloud_camera_side(rotation_x);

    // Apply the same draw-order fix the camera-side flip uses right away,
    // so "smaller neighborhoods draw on top within a slice" holds from the
    // very first frame -- not just after the user rotates past the horizon
    // for the first time. See reorder_nbhd_cloud_features_for_camera for
    // the full rationale.
    viz_state.nbhd_cloud.slice_z_order = build_nbhd_cloud_slice_z_order(
      viz_state.nbhd_cloud.meta_slice
    );
    viz_state.nbhd_cloud.shapes_features =
      reorder_nbhd_cloud_features_for_camera(
        viz_state.nbhd_cloud.shapes_features,
        viz_state.nbhd_cloud.slice_z_order,
        viz_state.nbhd_cloud.camera_side
      );

    viz_state.nbhd_cloud.available_gene_shapes =
      await fetch_available_gene_shapes(base_url, viz_state.aws);
    viz_state.nbhd_cloud.available_gene_scatter =
      await fetch_available_gene_scatter(base_url, viz_state.aws);
  }

  viz_state.views = set_views(tech);

  const deck_ist = await ini_deck(root, width, height, tech);
  // set_initial_view_state(deck_ist, ini_x, ini_y, ini_z, ini_zoom)
  set_views_prop(deck_ist, viz_state.views);

  // initialize cell and trx caches
  viz_state.cache = {};
  viz_state.cache.cell = await ini_cache();
  // we will try to reuse cell functions to make trx cache
  viz_state.cache.trx = await ini_cache();

  viz_state.combo_data = {};
  viz_state.combo_data.trx = [];
  viz_state.combo_data.trx_compact = createEmptyTrxCompact();
  viz_state.combo_data.cell_compact = createEmptyCellCompact();
  viz_state.viewport_cache = {
    visibleTileKey: null,
    lastGeneBarData: null,
    lastCellBarData: null,
    geneCountScratch: null,
    activeGeneIds: [],
    cellCountScratch: null,
    activeCellIds: [],
  };

  viz_state.tooltip_cat_cell = '';

  set_get_tooltip(deck_ist, viz_state);

  viz_state.edit = {};
  viz_state.edit.svg_bar_rgn = d3.create('svg');
  viz_state.edit.rgn_areas = [];
  viz_state.edit.color_dict_rgn = {};
  // default opacity for editable neighborhoods
  viz_state.edit.rgn_opacity = 0.3;
  viz_state.edit.visible = false;
  viz_state.edit.modify_index = null;

  if (viz_state.model?.get) {
    if (Object.keys(viz_state.model.get('region')).length === 0) {
      viz_state.edit.feature_collection = {
        type: 'FeatureCollection',
        features: [],
      };
    } else {
      viz_state.edit.feature_collection = viz_state.model.get('region');
    }
  } else {
    viz_state.edit.feature_collection = {
      type: 'FeatureCollection',
      features: [],
    };
  }

  // When nbhd_edit is true and nbhd data is provided, initialize the edit layer
  // with the existing neighborhood features to allow editing pre-loaded neighborhoods
  if (nbhd_edit && Object.keys(nbhd).length > 0 && nbhd.features?.length > 0) {
    // Deep copy the nbhd features to the edit layer's feature collection
    // Colors are kept in hex format for consistency - the edit layer converts to RGB for rendering
    viz_state.edit.feature_collection = {
      type: 'FeatureCollection',
      features: nbhd.features.map((feature, index) => ({
        ...feature,
        properties: {
          ...feature.properties,
          // Keep color in hex format (the edit layer converts to RGB for rendering)
          color: feature.properties.color || '#808080',
          // Use existing name/cat or assign numeric index
          name: feature.properties.name || (index + 1).toString(),
          cat: feature.properties.cat || (index + 1).toString(),
        },
      })),
    };

    // Also update nbhd.bar_data and nbhd.color_dict for the bar graph
    // when editing pre-loaded neighborhoods
    const unique_cats = new Set(
      viz_state.edit.feature_collection.features.map((f) => f.properties.cat)
    );
    viz_state.nbhd.bar_data = Array.from(unique_cats)
      .map((cat) => {
        const features = viz_state.edit.feature_collection.features.filter(
          (f) => f.properties.cat === cat
        );
        const area = features.reduce(
          (acc, f) => acc + (f.properties.area || 0),
          0
        );
        return { name: cat, value: area };
      })
      .sort((a, b) => b.value - a.value);

    viz_state.nbhd.color_dict = {};
    viz_state.edit.feature_collection.features.forEach((feature) => {
      const { color } = feature.properties;
      // Convert hex to RGBA for the color dict used in bar graphs
      viz_state.nbhd.color_dict[feature.properties.cat] = colorToRgba(color);
    });
  }

  const background_layer = ini_background_layer(viz_state);
  const image_layers = await make_image_layers(viz_state);
  const cell_layer = await ini_cell_layer(base_url, viz_state);
  const path_layer = await ini_path_layer(viz_state);
  const trx_layer = ini_trx_layer(viz_state);
  const edit_layer = ini_edit_layer(viz_state);
  const nbhd_layer = ini_nbhd_layer(viz_state, true);
  const nbhd_cloud_shapes_layer = viz_state.nbhd_cloud.is_nbhd_cloud
    ? ini_nbhd_cloud_shapes_layer(
        viz_state,
        viz_state.nbhd_cloud.shapes_features
      )
    : null;
  const nbhd_cloud_cell_layer = viz_state.nbhd_cloud.is_nbhd_cloud
    ? ini_nbhd_cloud_cell_layer(viz_state)
    : null;

  // make layers object
  const layers_obj = {
    background_layer,
    image_layers,
    cell_layer,
    path_layer,
    trx_layer,
    nbhd_layer,
    nbhd_cloud_shapes_layer,
    nbhd_cloud_cell_layer,
    edit_layer,
  };

  const refresh_cell_layer = () => {
    const selected_cats_name = viz_state.cats.selected_cats.join('-');

    refresh_cell_layer_data(layers_obj, viz_state, {
      id: `cell-layer-${selected_cats_name}-sel-${viz_state.selection_token}`,
    });

    // Toggle cell layer readiness so deck.gl re-renders when selections arrive
    // from the Python backend.
    viz_state.obs_store.deck_check.set({
      ...viz_state.obs_store.deck_check.get(),
      cell_layer: false,
    });

    viz_state.obs_store.deck_check.set({
      ...viz_state.obs_store.deck_check.get(),
      cell_layer: true,
    });
  };

  viz_state.layers_obj = layers_obj;

  viz_state.obs_store.deck_check.set({
    ...viz_state.obs_store.deck_check.get(),
    nbhd_layer: true,
    edit_layer: true,
  });

  subscribe(
    viz_state.obs_store.selected_nbhds,
    (selected_nbhds) => {
      const selected_nbhds_name = selected_nbhds.join('-');

      layers_obj.nbhd_layer = layers_obj.nbhd_layer.clone({
        id: `nbhd-layer-${selected_nbhds_name}`,
      });
    },
    { immediate: false }
  );

  subscribe(
    viz_state.obs_store.viz_nbhd_layer,
    (visible) => {
      if (visible) {
        // set cell layer to not visible
        new_toggle_cell_layer_visibility(viz_state.layers_obj, false);

        // set gene/cat bars to disabled color (gene-less datasets, such as some
        // point clouds, have no gene bars)
        viz_state.genes.svg_bar_gene?.selectAll('rect').style('opacity', 0.2);
        viz_state.cats.svg_bar_cluster?.selectAll('rect').style('opacity', 0.2);
        viz_state.nbhd.svg_bar_nbhd?.selectAll('rect').style('opacity', 1.0);

        viz_state.buttons.buttons.cell?.style('color', 'gray');
        viz_state.buttons.buttons.trx?.style('color', 'gray');
        viz_state.buttons.buttons.nbhd?.style('color', 'blue');

        toggle_slider(viz_state.sliders.cell, false);
        toggle_slider(viz_state.sliders.trx, false);
        if (viz_state.nbhd.is_nbhd) {
          toggle_slider(viz_state.sliders.nbhd, true);
        }
      } else {
        new_toggle_cell_layer_visibility(viz_state.layers_obj, true);

        viz_state.genes.svg_bar_gene?.selectAll('rect').style('opacity', 1.0);
        viz_state.cats.svg_bar_cluster?.selectAll('rect').style('opacity', 1.0);
        viz_state.nbhd.svg_bar_nbhd?.selectAll('rect').style('opacity', 0.2);

        viz_state.buttons.buttons.cell?.style('color', 'blue');
        viz_state.buttons.buttons.trx?.style('color', 'blue');
        viz_state.buttons.buttons.nbhd?.style('color', 'gray');

        toggle_slider(viz_state.sliders.cell, true);
        toggle_slider(viz_state.sliders.trx, true);
        if (viz_state.nbhd.is_nbhd) {
          toggle_slider(viz_state.sliders.nbhd, false);
        }
      }
      sync_trx_button(viz_state, layers_obj);
      if (visible) {
        viz_state.obs_store.viz_edit_layer.set(false);
      }
    },
    { immediate: false }
  );

  // set onclicks after all layers are made
  set_cell_layer_onclick(deck_ist, layers_obj, viz_state);
  set_path_layer_onclick(deck_ist, layers_obj, viz_state);
  set_trx_layer_onclick(deck_ist, layers_obj, viz_state);
  set_edit_layer_on_edit(deck_ist, layers_obj, viz_state);
  set_edit_layer_on_click(deck_ist, layers_obj, viz_state);
  set_nbhd_layer_onclick(deck_ist, layers_obj, viz_state);
  if (viz_state.nbhd_cloud.is_nbhd_cloud) {
    set_nbhd_cloud_shapes_layer_onclick(layers_obj, viz_state);
  }

  subscribe(viz_state.obs_store.deck_ready, (ready) => {
    if (ready) {
      const list = get_layers_list(
        viz_state.layers_obj,
        viz_state.close_up,
        viz_state
      );
      deck_ist.setProps({ layers: list });
    }
  });

  subscribe(
    viz_state.obs_store.viz_edit_layer,
    (visible) => {
      update_edit_visitility(layers_obj, visible);
      if (visible) {
        new_toggle_cell_layer_visibility(layers_obj, true);
        viz_state.buttons.buttons.cell.style('color', 'blue');
        viz_state.obs_store.viz_nbhd_layer.set(false);
        toggle_nbhd_layer_visibility(layers_obj, false);
        toggle_trx_layer_visibility(layers_obj, false);
        end_hidden_trx_force(deck_ist, layers_obj, viz_state);
        viz_state.buttons.buttons.trx.style('color', 'gray');
        sync_trx_button(viz_state, layers_obj);
        d3.select(viz_state.edit.buttons.nbhd).style('color', 'blue');
        d3.select(viz_state.edit.buttons.sktch)
          .style('display', 'inline-flex')
          .style('color', 'gray')
          .classed('active', false);
        viz_state.edit.mode = 'view';
        if (viz_state.nbhd.edit && viz_state.containers.nbhd_opacity_slider) {
          d3.select(viz_state.containers.nbhd_opacity_slider).style(
            'display',
            'inline-flex'
          );
          toggle_slider(viz_state.sliders.nbhd_opacity, true);
        }
      } else {
        toggle_trx_layer_visibility(layers_obj, true);
        viz_state.buttons.buttons.trx.style('color', 'blue');
        sync_trx_button(viz_state, layers_obj);
        d3.select(viz_state.edit.buttons.nbhd)
          .style('color', 'gray')
          .classed('active', false);
        d3.select(viz_state.edit.buttons.sktch)
          .style('display', 'none')
          .style('color', 'gray')
          .classed('active', false);
        update_edit_layer_mode(layers_obj, ViewMode);
        update_cell_pickable_state(layers_obj, true);
        update_path_pickable_state(layers_obj, true);
        update_trx_pickable_state(layers_obj, true);
        viz_state.edit.mode = 'view';
        if (viz_state.nbhd.edit && viz_state.containers.nbhd_opacity_slider) {
          d3.select(viz_state.containers.nbhd_opacity_slider).style(
            'display',
            'none'
          );
          toggle_slider(viz_state.sliders.nbhd_opacity, false);
        }
      }
      refresh_layer(viz_state, layers_obj, 'edit_layer');
    },
    { immediate: false }
  );

  subscribe(viz_state.obs_store.selected_cats, (selected_cats) => {
    refresh_cell_layer();

    layers_obj.path_layer = layers_obj.path_layer.clone({
      updateTriggers: { getColor: [selected_cats, viz_state.cats.cat] },
    });
    viz_state.obs_store.deck_check.set({
      ...viz_state.obs_store.deck_check.get(),
      path_layer: true,
    });
  });

  subscribe(viz_state.obs_store.selected_cells, (selected_cells) => {
    viz_state.highlighted_cells = new Set(selected_cells ?? []);
    viz_state.selection_token += 1;
    refresh_cell_layer();
  });

  subscribe(viz_state.obs_store.selected_genes, (selected_genes) => {
    const selected_genes_name = selected_genes.join('-');
    layers_obj.trx_layer = layers_obj.trx_layer.clone({
      id: `trx-layer-${selected_genes_name}`,
    });

    viz_state.obs_store.deck_check.set({
      ...viz_state.obs_store.deck_check.get(),
      trx_layer: true,
    });
  });

  update_trx_layer_radius(layers_obj, trx_radius);

  if (viz_state.obs_store.umap_state.get() === true) {
    viz_state.obs_store.viz_background_layer.set(false);
    viz_state.obs_store.viz_image_layers.set(false);

    toggle_trx_layer_visibility(layers_obj, false);
    toggle_path_layer_visibility(layers_obj, false);
  }

  set_initial_view_state(
    deck_ist,
    ini_x,
    ini_y,
    ini_z,
    ini_zoom,
    viz_state,
    rotation_orbit,
    rotation_x
  );

  // Zoom limits follow the tissue (or, in UMAP and XY, the embedding) and the
  // map's size: set now, and again when the map is resized, the view switches,
  // or the dataset changes (switch_dataset). Until the map is laid out, the
  // widget's width stands in for its own.
  viz_state.update_zoom_limits = ({
    canvas_width = deck_ist.width ||
      root.clientWidth ||
      viz_state.root?.clientWidth,
    canvas_height = deck_ist.height || root.clientHeight || height,
  } = {}) => {
    const { technology } = viz_state.img.landscape_parameters;
    if (is_orbit_technology(technology)) return;

    const { data_width, data_height } = zoom_extent(
      viz_state.obs_store.landscape_view.get(),
      viz_state.spatial,
      umap_world_size(viz_state)
    );
    const limits = landscape_zoom_limits({
      fit_zoom: zoom_to_fit(
        canvas_width,
        canvas_height,
        data_width,
        data_height
      ),
      // The current view stays reachable.
      initial_zoom:
        viz_state.last_viewport_params?.zoom ??
        viz_state.initial_view_state?.zoom,
      canvas_size: Math.min(canvas_width, canvas_height),
      microns_per_unit: PIXEL_SIZE_MICRONS[technology] ?? userMicronsPerPixel,
      min_zoom: model_option('min_zoom'),
      max_zoom: model_option('max_zoom'),
    });
    const current = viz_state.zoom_limits;
    if (
      current?.minZoom === limits.minZoom &&
      current?.maxZoom === limits.maxZoom
    ) {
      return;
    }
    viz_state.zoom_limits = limits;
    viz_state.views = set_views(technology, limits);
    set_views_prop(deck_ist, viz_state.views);
  };
  viz_state.update_zoom_limits();

  if (typeof ResizeObserver !== 'undefined') {
    const map_resize_observer = new ResizeObserver(([entry]) => {
      const { width: canvas_width, height: canvas_height } = entry.contentRect;
      if (canvas_width > 0 && canvas_height > 0) {
        viz_state.update_zoom_limits({ canvas_width, canvas_height });
      }
    });
    map_resize_observer.observe(root);
    cleanup_callbacks.push(() => map_resize_observer.disconnect());
  }

  set_deck_on_view_state_change(deck_ist, layers_obj, viz_state);

  // Until the view first changes, set the TRX button for the initial view
  // (usually tissue-wide, so not clickable), once deck.gl has measured its
  // canvas and the button exists.
  const set_initial_trx_zone = (attempt = 0) => {
    if (finalized || viz_state.trx_zone || attempt > 300) return;
    if (!deck_ist.width || !viz_state.buttons?.buttons?.trx) {
      const frame_id = requestAnimationFrame(() => {
        pending_animation_frames.delete(frame_id);
        set_initial_trx_zone(attempt + 1);
      });
      pending_animation_frames.add(frame_id);
      return;
    }
    set_trx_zone_for_view(
      {
        ...viz_state.initial_view_state,
        width: deck_ist.width,
        height: deck_ist.height,
      },
      layers_obj,
      viz_state
    );
  };
  if (!is_orbit_technology(viz_state.img?.landscape_parameters?.technology)) {
    set_initial_trx_zone();
  }

  if (viz_state.model?.on) {
    const on_update_trigger = () =>
      update_ist_landscape_from_cgm(deck_ist, layers_obj, viz_state);
    const on_focused_gene = () =>
      sync_focused_gene_to_landscape(viz_state.model);
    const on_cell_clusters = () =>
      update_cell_clusters(deck_ist, layers_obj, viz_state);
    const on_selected_cells = () => {
      if (viz_state.publishing_selection) return;
      const cells = viz_state.model.get('selected_cells') || [];
      viz_state.obs_store.selected_cells.set(cells);
    };
    const on_cell_size = () => {
      viz_state.spatial.cell_size = viz_state.model.get('cell_size') ?? 10;
      update_cell_layer_radius(
        layers_obj,
        get_point_cloud_cell_radius(viz_state),
        viz_state
      );
      refresh_layer(viz_state, layers_obj, 'cell_layer');
    };

    viz_state.model.on('change:update_trigger', on_update_trigger);
    viz_state.model.on('change:focused_gene', on_focused_gene);
    viz_state.model.on('change:cell_clusters', on_cell_clusters);
    viz_state.model.on('change:selected_cells', on_selected_cells);
    viz_state.model.on('change:cell_size', on_cell_size);
    cleanup_callbacks.push(() => {
      viz_state.model.off?.('change:update_trigger', on_update_trigger);
      viz_state.model.off?.('change:focused_gene', on_focused_gene);
      viz_state.model.off?.('change:cell_clusters', on_cell_clusters);
      viz_state.model.off?.('change:selected_cells', on_selected_cells);
      viz_state.model.off?.('change:cell_size', on_cell_size);
    });
  }

  const ui_container = make_ist_ui_container(
    dataset_name,
    deck_ist,
    layers_obj,
    viz_state
  );

  // UI and Viz Container
  el.appendChild(ui_container);
  el.appendChild(root);

  // The clusters highlighted here (while cells are colored by cluster), for
  // linked widgets: a Clustergram turns their column labels blue.
  const publish_selected_clusters = () => {
    const { model } = viz_state;
    if (typeof model?.set !== 'function') return;
    // Another per-cell attribute's values aren't clusters.
    const clusters =
      viz_state.cats?.cat === 'cluster' &&
      viz_state.cats.attribute_kind !== 'cell'
        ? (viz_state.obs_store.selected_cats.get() || []).map(String)
        : [];
    const now = model.get('selected_clusters') || [];
    if (JSON.stringify(now) === JSON.stringify(clusters)) return;
    model.set('selected_clusters', clusters);
    model.save_changes();
  };
  cleanup_callbacks.push(
    viz_state.obs_store.selected_cats.subscribe(publish_selected_clusters, {
      immediate: false,
    }),
    viz_state.obs_store.selected_genes.subscribe(publish_selected_clusters, {
      immediate: false,
    })
  );

  // PIC: save a screenshot with a description; Python writes the PNG and the
  // state to recreate it (see ui/pic_button.js and Landscape.screenshot).
  // SNAP sits with the view controls (IMG, the image source), not by the logo.
  const pic = add_pic_button(ui_container, {
    model: viz_state.model,
    container: viz_state.containers.view_modes || null,
    capture: async () => ({
      snapshot: await landscape.snapshot({ max_size: 2048, thumb_size: 64 }),
    }),
  });
  const on_pic_message = (msg) => pic.on_message(msg);
  viz_state.model?.on?.('msg:custom', on_pic_message);
  cleanup_callbacks.push(() => {
    viz_state.model.off?.('msg:custom', on_pic_message);
    pic.dispose();
  });

  // Snapshot cards linked to this Landscape open their view here, in the browser,
  // and Clerk's evidence links (genes, clusters, cited views) change it.
  cleanup_callbacks.push(
    listen_for_view_requests(
      viz_state.model,
      (snapshot) => {
        // A move of ours, not the scientist's (see on_view_state_change).
        viz_state.programmatic_view_at = Date.now();
        return landscape.restore_snapshot(snapshot, { allow_resize: true });
      },
      { apply: (changes) => landscape.apply_state(changes) }
    )
  );

  // PINS: Snapshots pinned on the tissue (landscape.pins); a pin opens its view.
  if (viz_state.containers.view_modes) {
    const pins = add_pins_control({
      viz_state,
      layers_obj,
      container: viz_state.containers.view_modes,
      restore: (snapshot) =>
        landscape.restore_snapshot(snapshot, { allow_resize: true }),
    });
    cleanup_callbacks.push(() => pins.dispose());
  }

  // Reveal the neighborhood layer in the initial view when landscape_state='nbhd'.
  // Done after the UI is built so the viz_nbhd_layer subscription can update the
  // buttons, sliders, and category bars.
  if (viz_state.nbhd.show_on_init && viz_state.nbhd.is_nbhd) {
    toggle_nbhd_layer_visibility(layers_obj, true);
    viz_state.obs_store.viz_nbhd_layer.set(true);
  }

  // Initialize neighborhood editor dialog if nbhd_edit mode is enabled
  if (viz_state.nbhd.edit) {
    viz_state.nbhd_editor = initialize_nbhd_editor(
      viz_state,
      deck_ist,
      layers_obj
    );
  }

  const currentTechnology = viz_state.img.landscape_parameters.technology;
  const isChromium =
    currentTechnology === 'Chromium' || is_orbit_technology(currentTechnology);
  subscribe(
    viz_state.obs_store.landscape_view,
    (view) => {
      const isUmap = view === 'umap' || view === 'xy';
      viz_state.obs_store.umap_state.set(isUmap);
      viz_state.update_zoom_limits?.();

      if (viz_state.scale_bar) {
        viz_state.scale_bar.setVisible(!isUmap);
      }

      // XY owns its position animation. Starting a GPU transition here as
      // well would race the expression buffers and can blank the scatter.
      const expression_switch = viz_state.expression_scatter_enabled && isUmap;
      if (!isUmap) viz_state.spatial.embedding_animation_positions = null;
      if (!expression_switch)
        toggle_spatial_umap(deck_ist, layers_obj, viz_state);

      if (isUmap) {
        viz_state.buttons.buttons.umap?.style(
          'color',
          view === 'umap' ? 'blue' : 'gray'
        );
        if (!isChromium) {
          viz_state.buttons.buttons.spatial?.style('color', 'gray');
          viz_state.buttons.buttons.img?.style('color', 'gray');
        }

        viz_state.obs_store.viz_background_layer.set(false);
        viz_state.obs_store.viz_image_layers.set(false);

        toggle_trx_layer_visibility(layers_obj, false);
        toggle_path_layer_visibility(layers_obj, false);

        viz_state.obs_store.deck_check.set({
          ...viz_state.obs_store.deck_check.get(),
          cell_layer: false,
          path_layer: false,
          trx_layer: false,
        });

        viz_state.layers_obj = layers_obj;

        viz_state.obs_store.deck_check.set({
          ...viz_state.obs_store.deck_check.get(),
          cell_layer: true,
          path_layer: true,
          trx_layer: true,
        });
      } else {
        if (!isChromium) {
          viz_state.buttons.buttons.umap?.style('color', 'gray');
          viz_state.buttons.buttons.spatial?.style('color', 'blue');
          viz_state.buttons.buttons.img?.style('color', 'blue');
        }

        toggle_trx_layer_visibility(layers_obj, true);
        toggle_path_layer_visibility(layers_obj, true);

        viz_state.obs_store.deck_check.set({
          ...viz_state.obs_store.deck_check.get(),
          cell_layer: false,
          path_layer: false,
          trx_layer: false,
        });
        viz_state.layers_obj = layers_obj;
        viz_state.obs_store.deck_check.set({
          ...viz_state.obs_store.deck_check.get(),
          cell_layer: true,
          path_layer: true,
          trx_layer: true,
        });

        viz_state.spatial_restore_timeout = schedule_timeout(() => {
          if (viz_state.obs_store.landscape_view.get() !== 'spatial') return;
          viz_state.obs_store.viz_background_layer.set(true);
          viz_state.obs_store.viz_image_layers.set(true);
        }, 3000);
      }
    },
    { immediate: base_landscape_view !== 'spatial' }
  );

  // Prime deck.gl's position-transition baseline while the cell layer is hidden,
  // so the first user spatial<->UMAP toggle animates from the current positions
  // instead of the origin. deck.gl's first getPosition transition is unavoidably
  // from the origin (stale binary-buffer read), so we run it at opacity 0 and
  // near-instant, then reveal once it has settled. Done a frame after init so the
  // position buffer has been uploaded.
  if (viz_state.umap?.has_umap) {
    schedule_animation_frame(() => {
      prime_cell_layer_transitions(layers_obj, viz_state);
      // Re-render through the canonical deck_check path (same as every other
      // layer refresh) rather than a raw setProps, so the image-layer visibility
      // managed on that path is preserved.
      refresh_layer(viz_state, layers_obj, 'cell_layer');
      schedule_timeout(() => {
        reveal_cell_layer_after_prime(layers_obj, viz_state);
        refresh_layer(viz_state, layers_obj, 'cell_layer');
      }, 40);
    });
  }

  if (!is_orbit_technology(currentTechnology)) {
    cleanup_callbacks.push(
      initialize_expression_scatter(
        viz_state,
        layers_obj,
        () => refresh_layer(viz_state, layers_obj, 'cell_layer'),
        deck_ist
      )
    );
    // SPATIAL / UMAP / XY as one small menu, now that XY's button exists.
    cleanup_callbacks.push(
      collapse_view_modes(viz_state, viz_state.containers.view_modes)
    );
    viz_state.refresh_viewport = () =>
      calc_viewport(
        {
          ...viz_state.initial_view_state,
          ...viz_state.last_viewport_params,
          width: deck_ist.width,
          height: deck_ist.height,
        },
        deck_ist,
        layers_obj,
        viz_state
      );
    cleanup_callbacks.push(initialize_viewport_summary(viz_state));
    schedule_timeout(() => viz_state.refresh_viewport(), 0);
  }

  // The ▾ beside CELL: show cells by their clusters, another per-cell attribute
  // or a label set (see ui/cell_attribute_controls.js).
  if (!viz_state.nbhd_cloud?.is_nbhd_cloud && viz_state.buttons.buttons.cell) {
    setup_cell_attribute_controls(
      viz_state,
      {
        cell_button:
          viz_state.buttons.buttons.cell.node?.() ??
          viz_state.buttons.buttons.cell,
        slider: viz_state.sliders?.cell,
        compact: !is_orbit_technology(currentTechnology),
        refresh_colors: () => {
          refresh_cell_layer();
          layers_obj.path_layer = layers_obj.path_layer.clone({
            updateTriggers: {
              getColor: [
                viz_state.cats.selected_cats,
                viz_state.cats.cat,
                viz_state.selection_token,
              ],
            },
          });
          refresh_layer(viz_state, layers_obj, 'path_layer');
          if (viz_state.viewport_cache)
            viz_state.viewport_cache.lastCellBarData = null;
        },
        // The whole dataset's counts, then the view's (in close-up).
        recount_bars: () => {
          viz_state.obs_store.new_cell_bar_data.set(
            viz_state.cats.cluster_counts || []
          );
          viz_state.refresh_viewport?.();
        },
        redraw_bars: () => viz_state.redraw_cell_bars?.(),
      },
      cleanup_callbacks
    );
  }

  // Callback registries for external listeners
  const callbacks = {
    on_gene_select: [],
    on_cluster_select: [],
    on_clusters_select: [],
  };

  Object.assign(landscape, {
    /**
     * Register a callback for gene selection events.
     * @param {function} callback - Function called with (gene_name)
     */
    on_gene_select: (callback) => {
      callbacks.on_gene_select.push(callback);
    },
    /**
     * Register a callback for single cluster selection events.
     * @param {function} callback - Function called with (cluster_id)
     */
    on_cluster_select: (callback) => {
      callbacks.on_cluster_select.push(callback);
    },
    /**
     * Register a callback for multiple cluster selection (via dendrogram).
     * @param {function} callback - Function called with (cluster_ids_array)
     */
    on_clusters_select: (callback) => {
      callbacks.on_clusters_select.push(callback);
    },
    update_matrix_gene: async (inst_gene) => {
      const reset_gene = inst_gene === viz_state.cats.cat;
      const new_cat = reset_gene ? 'cluster' : inst_gene;

      update_cat(viz_state.cats, new_cat);
      update_selected_genes(viz_state.genes, [inst_gene], viz_state.obs_store);
      update_selected_cats(
        viz_state.cats,
        new_cat === 'cluster' ? [] : [inst_gene],
        viz_state.obs_store
      );
      const applied = await update_cell_exp_array(
        viz_state.cats,
        viz_state.genes,
        viz_state.global_base_url,
        inst_gene,
        viz_state.seg.version,
        viz_state.vector_name_integer,
        viz_state.aws,
        viz_state.row_group_readers?.cbg
      );
      if (!applied) return;

      // Selecting a gene can compact the point layer to zero rows before the
      // async expression read finishes. Rebuild its binary data before repaint.
      refresh_cell_layer();

      // deck_ready (the only general repaint signal) fires setProps only on a
      // false→true transition of the all-layers-ready AND, so a true-only
      // deck_check write is a no-op in steady state and the freshly fetched
      // expression colors would never repaint (embedding apps like
      // celldega-app hit this; the widget linkage has its own toggling path
      // in update_ist_landscape_from_cgm). refresh_layer toggles false→true
      // to force the transition, exactly like the widget gene path.
      refresh_layer(viz_state, layers_obj, 'cell_layer');
      refresh_layer(viz_state, layers_obj, 'trx_layer');

      // Notify listeners
      callbacks.on_gene_select.forEach((cb) => cb(inst_gene));
    },
    update_matrix_col: async (inst_col) => {
      update_cat(viz_state.cats, 'cluster');
      update_selected_cats(viz_state.cats, [inst_col], viz_state.obs_store);
      update_selected_genes(viz_state.genes, [], viz_state.obs_store);

      // Repaint: each refresh toggles its layer's readiness false→true. Leaving a
      // layer marked not-ready (as a bare reset here once did) blocks every later
      // repaint, so zooming in would show no transcripts.
      viz_state.layers_obj = layers_obj;
      refresh_layer(viz_state, layers_obj, 'cell_layer');
      refresh_layer(viz_state, layers_obj, 'path_layer');
      refresh_layer(viz_state, layers_obj, 'trx_layer');

      // Notify listeners
      callbacks.on_cluster_select.forEach((cb) => cb(inst_col));
    },
    update_matrix_dendro_col: async (selected_cols) => {
      // const inst_gene = 'cluster'
      const new_cats = selected_cols; // click_info.value.selected_names

      update_cat(viz_state.cats, 'cluster');
      update_selected_cats(viz_state.cats, new_cats, viz_state.obs_store);

      update_selected_genes(viz_state.genes, [], viz_state.obs_store);

      // Repaint: each refresh toggles its layer's readiness false→true. Leaving a
      // layer marked not-ready (as a bare reset here once did) blocks every later
      // repaint, so zooming in would show no transcripts.
      viz_state.layers_obj = layers_obj;
      refresh_layer(viz_state, layers_obj, 'cell_layer');
      refresh_layer(viz_state, layers_obj, 'path_layer');
      refresh_layer(viz_state, layers_obj, 'trx_layer');

      // Notify listeners
      callbacks.on_clusters_select.forEach((cb) => cb(selected_cols));
    },
    update_view_state: async (new_view_state, close_up, _trx_layer) => {
      viz_state.close_up = close_up;

      await calc_viewport(
        new_view_state,
        deck_ist,
        layers_obj,
        viz_state,
        viz_state.obs_store
      );

      // calc_viewport owns layer readiness. Resetting it after the load leaves
      // cell_layer pending indefinitely and blocks transcript redraws on later zooms.
      deck_ist.setProps({
        controller: { doubleClickZoom: false },
        initialViewState: new_view_state,
        views: viz_state.views,
      });
      // The scale bar follows the camera on user gestures (on_view_state_change);
      // a programmatic move (apply_state, a restored Snapshot, a pin) updates it here.
      if (viz_state.scale_bar) {
        viz_state.obs_store.scale_bar_view_state.set(new_view_state);
      }

      viz_state.layers_obj = layers_obj;
    },
    update_layers: () => {},
    /**
     * Capture the current deck.gl view as a downscaled base64 PNG and thumbnail,
     * plus the exact view state (zoom/pan/rotation) for reproducibility.
     * @param {{max_size?: number, thumb_size?: number}} [capture_options]
     * @returns {{png: string, thumb: string, width: number, height: number,
     *   view_state: object|null}|null} capture, or null if there is no canvas.
     */
    capture_raster: (capture_options = {}) => {
      const capture = capture_deck(deck_ist, root, capture_options);
      if (!capture) return null;
      return { ...capture, view_state: viz_state.current_view_state || null };
    },
    /**
     * What the Landscape shows: space, camera, coloring, selection and the
     * cluster / gene counts in the current field of view (see landscape_state.js).
     */
    get_state: (state_options = {}) =>
      get_landscape_state(viz_state, state_options),
    /**
     * Change what the Landscape shows, as its controls would: select clusters,
     * color by genes, move or reset the camera, zoom to clusters or cells.
     * @returns {Promise<string[]>} What changed.
     */
    get_replay_state: () => get_landscape_replay_state(viz_state),
    apply_state: (changes = {}, { timeout_ms = 30000 } = {}) => {
      const canvas = deck_ist.getCanvas?.();
      // The view changes: linked Snapshot cards drop their "shown" mark (a
      // Snapshot or pin being opened marks its own once it is shown).
      announce_view(viz_state.model, '');
      viz_state.programmatic_view_at = Date.now();
      return wait_for_operation(
        () =>
          apply_landscape_state(
            viz_state,
            {
              deck: deck_ist,
              layers_obj,
              update_view_state: landscape.update_view_state,
              size: {
                width: canvas?.clientWidth || width || 800,
                height: canvas?.clientHeight || height || 600,
              },
            },
            changes
          ),
        timeout_ms
      );
    },
    finalize: () => {
      if (finalized) return;
      finalized = true;
      viz_state.disposed = true;

      viz_state.edit?.cleanup_shortcuts?.();

      pending_timeouts.forEach((timeout_id) => clearTimeout(timeout_id));
      pending_timeouts.clear();
      pending_animation_frames.forEach((frame_id) =>
        cancelAnimationFrame(frame_id)
      );
      pending_animation_frames.clear();

      cleanup_callbacks.splice(0).forEach((cleanup) => cleanup?.());
      run_ui_cleanups(viz_state);
      viz_state.update_viz_image_layers?.dispose?.();

      viz_state.cache?.cell?.clear?.();
      viz_state.cache?.trx?.clear?.();

      const readers = viz_state.row_group_readers || {};
      [readers.cell, readers.trx, readers.cbg].forEach((reader) =>
        reader?.dispose?.()
      );
      Object.values(readers.images || {}).forEach((reader) =>
        reader?.dispose?.()
      );

      callbacks.on_gene_select.length = 0;
      callbacks.on_cluster_select.length = 0;
      callbacks.on_clusters_select.length = 0;
      deck_ist.finalize();
      ui_container.remove();
      root.remove();
    },
  });

  Object.assign(
    landscape,
    create_snapshot_api({
      ready: async () => {
        await wait_for_canvas(deck_ist, () => finalized);
        await wait_for_operation(() => wait_for_expression(viz_state));
      },
      // While a saved view (a Snapshot card, a pin, Clerk's evidence) loads: the
      // visualization dims under the Celldega mark until its layers are ready.
      busy: () => show_loading(root, { overlay: true, delay: 150 }),
      settled: () => wait_until_ready(viz_state.obs_store.deck_ready),
      kind: 'landscape',
      get_state: landscape.get_state,
      capture_raster: landscape.capture_raster,
      apply_state: landscape.apply_state,
      get_replay_state: landscape.get_replay_state,
      identity: () => landscape_identity(viz_state),
      source: () => landscape_source(viz_state),
      // CSS pixels: the camera framing depends on them, not on the device pixel ratio.
      viewport: () => ({
        width: deck_ist.getCanvas().clientWidth,
        height: deck_ist.getCanvas().clientHeight,
      }),
    })
  );

  return landscape;
};
