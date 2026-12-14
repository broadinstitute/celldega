import { AwsClient } from 'aws4fetch';

import {
  ini_deck,
  set_get_tooltip,
  set_views_prop,
} from '../deck-gl/core/deck_ist';
import {
  create_yearbook_views,
  get_discontiguous_tiles,
  get_grid_pixel_height,
} from '../deck-gl/core/yearbook_viewports';
import { ini_background_layer } from '../deck-gl/layers/background_layer';
import {
  ini_cell_layer,
  refresh_cell_layer_data,
  refresh_point_cloud_cell_layer_data,
  set_cell_layer_onclick,
} from '../deck-gl/layers/cell_layer';
import {
  make_yearbook_image_layers,
  toggle_visibility_image_layers,
} from '../deck-gl/layers/image_layers';
import {
  ini_path_layer,
  set_path_layer_onclick,
  update_path_layer_data,
} from '../deck-gl/layers/path_layer';
import {
  ini_trx_layer,
  set_trx_layer_onclick,
  update_trx_layer_radius,
  update_trx_layer_data,
} from '../deck-gl/layers/trx_layer';
import { get_layers_list } from '../deck-gl/utils/layers_ist';
import { ini_cache } from '../global_variables/cache';
import { update_cat } from '../global_variables/cat';
import { update_cell_exp_array } from '../global_variables/cell_exp_array';
import { set_options } from '../global_variables/fetch_options';
import { set_global_base_url } from '../global_variables/global_base_url';
import { set_dimensions } from '../global_variables/image_dimensions';
import {
  get_landscape_image_info,
  get_primary_image_name,
  set_image_info,
  set_image_layer_colors,
  set_image_format,
  technology_has_image_layer,
} from '../global_variables/image_info';
import { set_landscape_parameters } from '../global_variables/landscape_parameters';
import { set_cluster_metadata } from '../global_variables/meta_cluster';
import { set_meta_gene } from '../global_variables/meta_gene';
import { select_genes } from '../global_variables/select_genes';
import { force_set_selected_genes } from '../global_variables/selected_genes';
import { create_obs_store } from '../obs_store/obs_store';
import { CBGRowGroupReader } from '../read_parquet/cbg_row_group_reader';
import { ImageRowGroupReader } from '../read_parquet/image_row_group_reader';
import { RowGroupTileReader } from '../read_parquet/row_group_tile_reader';
import { setup_cell_attribute_controls } from '../ui/cell_attribute_controls';
import { show_loading } from '../ui/loading';
import { add_pic_button } from '../ui/pic_button';
import { set_image_layer_sliders } from '../ui/sliders';
import { make_yearbook_selection } from '../ui/yearbook_selection';
import { make_yearbook_ui_container } from '../ui/yearbook_ui';
import { execute_cell_query } from '../utils/cell_query';
import {
  areBarDataEqual,
  createEmptyCellCompact,
  createEmptyTrxCompact,
} from '../utils/compact_data';
import { refresh_layer } from '../utils/refresh_layer';
import { create_scale_bar, PIXEL_SIZE_MICRONS } from '../utils/scale_bar';
import { register_ui_cleanup, run_ui_cleanups } from '../utils/ui_cleanup';
import { tiles_in_extent } from '../vector_tile/visibleTiles';

import { handle_snapshot_message, consume_initial_snapshot } from './snapshot';
import { compute_portrait_centers } from './yearbook_portrait_centers';
import { create_yearbook_snapshot_api } from './yearbook_snapshot';

// Row group reading support

/**
 * Initialize row group readers for Yearbook if the landscape uses row groups
 * @param {Object} viz_state - Visualization state
 * @param {string} base_url - Base URL for the landscape files
 * @returns {Promise<void>}
 */
async function initializeYearbookRowGroupReaders(viz_state, base_url) {
  const landscapeParams = viz_state.img.landscape_parameters;

  if (!landscapeParams.use_row_groups) {
    viz_state.use_row_groups = false;
    return;
  }

  // console.log('[yearbook] Row group mode enabled, initializing readers...');

  const rowGroupFiles = landscapeParams.row_group_files || {};
  const tileGrid = landscapeParams.tile_grid || {};

  if (!tileGrid.num_tiles_x || !tileGrid.num_tiles_y) {
    // console.error(
    //   '[yearbook] Missing tile_grid dimensions in landscape_parameters'
    // );
    viz_state.use_row_groups = false;
    return;
  }

  viz_state.use_row_groups = true;
  viz_state.row_group_readers = {};
  viz_state.tile_grid = tileGrid;

  try {
    // Initialize transcript row group reader
    if (rowGroupFiles.transcripts) {
      // console.log(`[yearbook] Initializing transcript reader`);
      // Support both chunked (object with files array) and legacy (string path) formats
      viz_state.row_group_readers.trx = new RowGroupTileReader(
        base_url,
        tileGrid,
        rowGroupFiles.transcripts
      );
      await viz_state.row_group_readers.trx.initialize();
      // console.log('[yearbook] Transcript reader ready');
    }

    // Initialize cell segmentation row group reader
    if (rowGroupFiles.cell_segmentation) {
      // console.log(`[yearbook] Initializing cell reader`);
      // Support both chunked (object with files array) and legacy (string path) formats
      viz_state.row_group_readers.cell = new RowGroupTileReader(
        base_url,
        tileGrid,
        rowGroupFiles.cell_segmentation
      );
      await viz_state.row_group_readers.cell.initialize();
      // console.log('[yearbook] Cell reader ready');
    }

    // Initialize CBG row group reader
    if (rowGroupFiles.cbg) {
      // console.log(`[yearbook] Initializing CBG reader...`);
      viz_state.row_group_readers.cbg = new CBGRowGroupReader(
        base_url,
        rowGroupFiles.cbg
      );
      await viz_state.row_group_readers.cbg.initialize();
    }

    // Initialize image row group readers for each channel
    if (rowGroupFiles.images) {
      viz_state.row_group_readers.images = {};

      for (const [channelName, imageEntry] of Object.entries(
        rowGroupFiles.images
      )) {
        // console.log(
        //   `[yearbook] Initializing image reader for ${channelName}...`
        // );
        // Pass imageEntry directly - ImageRowGroupReader handles both:
        // - Chunked mode: object with { directory, files, zoom_info, ... }
        // - Legacy mode: string path or object with { path, zoom_info }
        viz_state.row_group_readers.images[channelName] =
          new ImageRowGroupReader(base_url, imageEntry);
        // eslint-disable-next-line no-await-in-loop
        await viz_state.row_group_readers.images[channelName].initialize();
      }
    }
  } catch {
    // Error initializing row group readers - fall back to non-row-group mode
    viz_state.use_row_groups = false;
  }
}

/**
 * Calculate initial zoom level based on portrait size in micrometers
 */
const calc_initial_zoom = (
  portrait_size_um,
  portrait_pixel_size,
  micronsPerPixel
) => {
  // portrait_size_um is the size in micrometers we want to see
  // portrait_pixel_size is the actual pixel size of the portrait on screen
  // micronsPerPixel is the base resolution of the image

  // Calculate how many image pixels correspond to portrait_size_um
  const image_pixels_for_portrait = portrait_size_um / micronsPerPixel;

  // Calculate zoom level to fit this many image pixels into portrait_pixel_size screen pixels
  const zoom = Math.log2(portrait_pixel_size / image_pixels_for_portrait);

  return zoom;
};

export const yearbook = async (
  el,
  ini_model,
  token,
  base_url,
  dataset_name = '',
  cells = [],
  num_rows = 2,
  num_cols = 3,
  portrait_size_um = 50,
  portrait_gap = 4,
  width = 0,
  height = 800,
  meta_cell = {},
  meta_cell_attr = [],
  meta_cluster = {},
  meta_cluster_attr = [],
  segmentation = 'default',
  creds = {},
  scale_bar_microns_per_pixel = null,
  current_page = 0,
  query = {},
  cell_name_prefix = false,
  // One of several datasets, shown one at a time (viz/yearbook_datasets.js):
  // `{datasets, index, pick, cells, keep_empty}`.
  datasets_shown = null
) => {
  if (width === 0) {
    width = '100%';
  }

  const viz_state = {};
  const pending_updates = new Set();
  // The Celldega mark over the portraits while they load (a query, a page, new
  // cells), once the grid exists; only after a moment, so quick updates don't flash.
  let loading_root = null;
  let hide_loading = null;
  const tracked =
    (operation) =>
    async (...args) => {
      if (!pending_updates.size && loading_root && !hide_loading) {
        hide_loading = show_loading(loading_root, {
          overlay: true,
          delay: 200,
        });
      }
      const promise = operation(...args);
      pending_updates.add(promise);
      try {
        return await promise;
      } finally {
        pending_updates.delete(promise);
        if (!pending_updates.size && hide_loading) {
          hide_loading();
          hide_loading = null;
        }
      }
    };

  viz_state.obs_store = create_obs_store();
  viz_state.highlighted_cells = new Set();
  viz_state.selection_token = 0;

  // Store cell_name_prefix for cell name matching
  viz_state.cell_name_prefix = cell_name_prefix;

  // Yearbook-specific state
  viz_state.yearbook = {
    cells,
    num_rows,
    num_cols,
    portrait_size_um,
    portrait_gap,
    current_page,
    zoom_level: 0,
    portrait_centers: [], // Will store the center coordinates for each portrait
    query, // Query object for finding cells from LandscapeFiles
    lastGeneBarData: null,
    lastCellBarData: null,
    geneCountScratch: null,
    activeGeneIds: [],
    cellCountScratch: null,
    activeCellIds: [],
  };

  // The datasets and the one shown, as a Landscape keeps them: for the dataset
  // menu (ui/dataset_dropdown.js).
  if (datasets_shown) {
    viz_state.base_urls = datasets_shown.datasets;
    viz_state.obs_store.current_dataset_index.set(datasets_shown.index);
  }

  viz_state.max_tiles_to_view = 50;
  viz_state.seg = {};
  viz_state.seg.version = segmentation;

  viz_state.root = el;
  viz_state.buttons = {};
  viz_state.buttons.blue = '#8797ff';
  viz_state.buttons.gray = 'gray';
  viz_state.buttons.light_gray = '#EEEEEE';
  viz_state.buttons.buttons = {};

  set_global_base_url(viz_state, base_url);

  viz_state.close_up = true; // Always in close-up mode for yearbook
  viz_state.model = ini_model;

  viz_state.containers = {};
  viz_state.containers.root_dim = {};
  viz_state.containers.root_dim.width = width;
  viz_state.containers.root_dim.height = height;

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
  // Color cells by the requested `cluster_attr` when present; else the first
  // attribute (matches Landscape — see landscape_ist.js).
  const requested_cluster_attr =
    typeof ini_model?.get === 'function' ? ini_model.get('cluster_attr') : null;
  viz_state.cats.inst_cell_attr =
    requested_cluster_attr && meta_cell_attr.includes(requested_cluster_attr)
      ? requested_cluster_attr
      : meta_cell_attr[0] || 'N.A.';

  if (Object.keys(meta_cluster).length === 0) {
    viz_state.cats.has_meta_cluster = false;
  } else {
    viz_state.cats.has_meta_cluster = true;
  }
  viz_state.cats.meta_cluster = meta_cluster;
  viz_state.cats.meta_cluster_attr = meta_cluster_attr;
  viz_state.cats.inst_cluster_attr = meta_cluster_attr[0] || 'N.A.';

  viz_state.genes = {};
  viz_state.genes.color_dict_gene = {};
  viz_state.genes.gene_names = [];
  viz_state.genes.meta_gene = {};
  viz_state.genes.gene_counts = [];
  viz_state.genes.selected_genes = [];
  viz_state.genes.selected_gene_ids = new Set();
  viz_state.genes.trx_ini_radius = 0.25;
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

  // Yearbook doesn't support UMAP view
  viz_state.umap = {};
  viz_state.umap.has_umap = false;
  viz_state.umap.umap = {};

  // Yearbook doesn't support neighborhood editing
  viz_state.nbhd = {};
  viz_state.nbhd.visible = false;
  viz_state.nbhd.edit = false;
  viz_state.nbhd.is_nbhd = false;
  viz_state.nbhd.feature_collection = {
    type: 'FeatureCollection',
    features: [],
  };

  viz_state.spatial = {};

  // Set up AWS credentials if provided
  if ('accessKeyId' in creds) {
    viz_state.aws = new AwsClient({
      accessKeyId: creds.accessKeyId,
      secretAccessKey: creds.secretAccessKey,
      sessionToken: creds.sessionToken,
    });
  } else {
    viz_state.aws = null;
  }

  // Initialize rotation state (no rotation for yearbook)
  viz_state.rotation = { hasRotation: false };

  set_options(token);

  await set_landscape_parameters(viz_state.img, base_url, viz_state.aws);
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

  // Initialize row group readers if enabled
  await initializeYearbookRowGroupReaders(viz_state, base_url);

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

  // Create and append the visualization
  const root = document.createElement('div');
  root.style.position = 'relative';
  root.style.height = `${height}px`;
  root.style.border = '1px solid #d3d3d3';
  loading_root = root;

  // Calculate microns per pixel for scale bar
  const userMicronsPerPixel =
    typeof scale_bar_microns_per_pixel === 'number' &&
    !Number.isNaN(scale_bar_microns_per_pixel) &&
    scale_bar_microns_per_pixel > 0
      ? scale_bar_microns_per_pixel
      : null;

  const defaultMicronsPerPixel = PIXEL_SIZE_MICRONS[tech];
  const micronsPerPixel = defaultMicronsPerPixel ?? userMicronsPerPixel;
  viz_state.yearbook.micronsPerPixel = micronsPerPixel;

  if (micronsPerPixel) {
    viz_state.scale_bar = create_scale_bar(micronsPerPixel, tech);
    root.appendChild(viz_state.scale_bar.container);
  }

  if (has_image_layer) {
    await set_dimensions(viz_state, base_url, image_name_for_dim);
  } else {
    viz_state.dimensions = { width: 1, height: 1, tileSize: 1 };
  }

  await set_meta_gene(
    viz_state.genes,
    base_url,
    viz_state.seg.version,
    viz_state.aws
  );

  await set_cluster_metadata(viz_state);

  // Define process_query function (used after cell layer init and for model changes)
  const process_query = async (query_obj) => {
    if (!query_obj || Object.keys(query_obj).length === 0) {
      return [];
    }

    // Default max_cells based on grid size (10 pages worth)
    const default_max_cells = num_rows * num_cols * 10;

    try {
      const queried_cells = await execute_cell_query(
        query_obj,
        viz_state,
        default_max_cells
      );
      return queried_cells;
    } catch {
      // Silently handle cell query failures
      return [];
    }
  };

  // Initialize cell and trx caches
  viz_state.cache = {};
  viz_state.cache.cell = await ini_cache();
  viz_state.cache.trx = await ini_cache();

  viz_state.combo_data = {};
  viz_state.combo_data.trx = [];
  viz_state.combo_data.trx_compact = createEmptyTrxCompact();
  viz_state.combo_data.cell_compact = createEmptyCellCompact();
  viz_state.tooltip_cat_cell = '';

  // Edit state (not used in yearbook but needed for layer compatibility)
  viz_state.edit = {};
  viz_state.edit.feature_collection = {
    type: 'FeatureCollection',
    features: [],
  };
  viz_state.edit.visible = false;

  // Calculate portrait dimensions FIRST (needed for image layer setup)
  const actual_width =
    typeof width === 'string' ? el.clientWidth || 1000 : width;
  const available_width = actual_width - (num_cols - 1) * portrait_gap;
  const available_height = height - 100 - (num_rows - 1) * portrait_gap; // 100 for control panel
  const portrait_pixel_width = available_width / num_cols;
  const portrait_pixel_height = available_height / num_rows;
  const portrait_pixel_size = Math.min(
    portrait_pixel_width,
    portrait_pixel_height
  );

  viz_state.yearbook.portrait_pixel_size = portrait_pixel_size;

  // The grid uses the smaller of the width-/height-derived portrait sizes, so a
  // width-limited grid (many columns) ends up shorter than the reserved canvas
  // height. Sizing the canvas and root container to the actual grid height keeps
  // the container from extending well below the last portrait row (the dead
  // space); in the height-limited case this equals the previous `height - 100`.
  const grid_pixel_height = get_grid_pixel_height(
    num_rows,
    portrait_pixel_size,
    portrait_gap
  );
  root.style.height = `${grid_pixel_height}px`;

  // Calculate initial zoom based on portrait_size_um
  // Also calculate portrait size in image/data coordinates for tile loading
  if (micronsPerPixel) {
    const initial_zoom = calc_initial_zoom(
      portrait_size_um,
      portrait_pixel_size,
      micronsPerPixel
    );
    viz_state.yearbook.zoom_level = initial_zoom;

    // Portrait size in image pixels (data coordinates)
    // This is how many image pixels the portrait_size_um covers
    viz_state.yearbook.portrait_data_size = portrait_size_um / micronsPerPixel;
  } else {
    // Fallback: assume 0.2 microns per pixel (Xenium default)
    viz_state.yearbook.portrait_data_size = portrait_size_um / 0.2125;
  }

  // Initialize base layers (image layers will be created per-portrait later)
  const background_layer = ini_background_layer(viz_state);
  const image_layers = []; // Will be populated with per-portrait layers
  const cell_layer = await ini_cell_layer(base_url, viz_state);
  const path_layer = await ini_path_layer(viz_state);
  const trx_layer = ini_trx_layer(viz_state);

  // Process initial query or grab random cells if none provided
  // This must happen after ini_cell_layer which populates cell_names_array and dict_cell_cats
  // (`keep_empty`: none of the cells Python named are in this dataset.)
  if (viz_state.yearbook.cells.length === 0 && !datasets_shown?.keep_empty) {
    let initial_cells = [];

    if (Object.keys(query).length > 0) {
      // Query provided - execute it
      initial_cells = await process_query(query);
    } else {
      // No cells and no query - grab random cells as fallback
      const all_cells = viz_state.cats.cell_names_array || [];
      const default_count = num_rows * num_cols * 10; // 10 pages worth

      if (all_cells.length > 0) {
        // Shuffle and take a subset
        const shuffled = [...all_cells].sort(() => Math.random() - 0.5);
        initial_cells = shuffled.slice(
          0,
          Math.min(default_count, all_cells.length)
        );
      }
    }

    viz_state.yearbook.cells = initial_cells;

    // Sync back to model if available
    if (viz_state.model && typeof viz_state.model.set === 'function') {
      viz_state.model.set('cells', initial_cells);
      viz_state.model.save_changes();
    }
  }

  // Create deck instance with multiple views
  const views = create_yearbook_views(
    num_rows,
    num_cols,
    portrait_pixel_size,
    portrait_gap
  );
  viz_state.views = views;

  const deck_yearbook = await ini_deck(
    root,
    actual_width,
    grid_pixel_height,
    tech
  );
  set_views_prop(deck_yearbook, views);
  set_get_tooltip(deck_yearbook, viz_state);

  const review_selection = make_yearbook_selection(root, viz_state);

  // Set up layer filter to render per-portrait image layers only in their target viewport
  // Image layer IDs are like "yb-DAPI-p0-page0" where p0 means portrait 0
  // Viewport IDs are like "portrait-0"
  deck_yearbook.setProps({
    layerFilter: ({ layer, viewport }) => {
      // A place on the page with no cell (the last page, or a dataset with none
      // of the cells named) stays blank.
      const place = /^portrait-(\d+)$/.exec(viewport.id);
      if (
        place &&
        Number(place[1]) >= viz_state.yearbook.portrait_centers.length
      ) {
        return false;
      }
      const layerId = layer.id;
      // Check if this is a per-portrait image layer (contains -pN- pattern)
      const portraitMatch = layerId.match(/-p(\d+)-/);
      if (portraitMatch) {
        const portraitIndex = parseInt(portraitMatch[1], 10);
        const targetViewportId = `portrait-${portraitIndex}`;
        return viewport.id === targetViewportId;
      }
      // All other layers (vector, background) render in all viewports
      return true;
    },
  });

  // Make layers object (nbhd_layer and edit_layer are null for yearbook)
  const layers_obj = {
    background_layer,
    image_layers,
    cell_layer,
    path_layer,
    trx_layer,
    nbhd_layer: null,
    edit_layer: null,
  };

  viz_state.layers_obj = layers_obj;

  // Track view states for each portrait
  const viewStatesRef = {};

  // Update bar graphs based on data in all visible portraits
  const update_bar_graphs = () => {
    const centers = viz_state.yearbook.portrait_centers;
    const { portrait_data_size } = viz_state.yearbook;
    // Use half the portrait data size as the radius for filtering
    const half_view_size = portrait_data_size / 2;

    // Filter transcripts visible in any portrait using compact buffers
    const trxCompact =
      viz_state.combo_data.trx_compact || createEmptyTrxCompact();
    const geneCountLength = viz_state.genes.gene_names.length;

    if (
      !viz_state.yearbook.geneCountScratch ||
      viz_state.yearbook.geneCountScratch.length !== geneCountLength
    ) {
      viz_state.yearbook.geneCountScratch = new Uint32Array(geneCountLength);
      viz_state.yearbook.activeGeneIds = [];
    }

    const { geneCountScratch: geneCounts, activeGeneIds } = viz_state.yearbook;
    activeGeneIds.length = 0;
    const { geneIds, positions: trxPositions, size: trxSize } = trxCompact;

    for (let i = 0; i < geneIds.length; i++) {
      const x = trxPositions[i * trxSize];
      const y = trxPositions[i * trxSize + 1];
      const inPortrait = centers.some((center) => {
        return (
          x >= center.x - half_view_size &&
          x <= center.x + half_view_size &&
          y >= center.y - half_view_size &&
          y <= center.y + half_view_size
        );
      });
      if (!inPortrait) {
        continue;
      }

      const geneId = geneIds[i];
      if (geneId < 0) {
        continue;
      }

      if (geneCounts[geneId] === 0) {
        activeGeneIds.push(geneId);
      }
      geneCounts[geneId] += 1;
    }

    activeGeneIds.sort((a, b) => geneCounts[b] - geneCounts[a]);
    const new_bar_data = activeGeneIds.slice(0, 100).map((geneId) => ({
      name: viz_state.genes.g_nameMapping_inv?.[geneId] ?? String(geneId),
      value: geneCounts[geneId],
    }));

    for (const geneId of activeGeneIds) {
      geneCounts[geneId] = 0;
    }

    if (!areBarDataEqual(viz_state.yearbook.lastGeneBarData, new_bar_data)) {
      viz_state.yearbook.lastGeneBarData = new_bar_data;
      viz_state.obs_store.new_gene_bar_data.set(new_bar_data);
    }

    // Filter cells visible in any portrait
    const cellCompact =
      viz_state.combo_data.cell_compact || createEmptyCellCompact();
    const categoryCountLength = cellCompact.categoryNames.length;

    if (
      !viz_state.yearbook.cellCountScratch ||
      viz_state.yearbook.cellCountScratch.length !== categoryCountLength
    ) {
      viz_state.yearbook.cellCountScratch = new Uint32Array(
        categoryCountLength
      );
      viz_state.yearbook.activeCellIds = [];
    }

    const { cellCountScratch: cellCounts, activeCellIds } = viz_state.yearbook;
    activeCellIds.length = 0;
    const {
      categoryIds,
      positions: cellPositions,
      size: cellSize,
    } = cellCompact;

    for (let i = 0; i < categoryIds.length; i++) {
      const x = cellPositions[i * cellSize];
      const y = cellPositions[i * cellSize + 1];
      const inPortrait = centers.some((center) => {
        return (
          x >= center.x - half_view_size &&
          x <= center.x + half_view_size &&
          y >= center.y - half_view_size &&
          y <= center.y + half_view_size
        );
      });
      if (!inPortrait) {
        continue;
      }

      const categoryId = categoryIds[i];
      if (cellCounts[categoryId] === 0) {
        activeCellIds.push(categoryId);
      }
      cellCounts[categoryId] += 1;
    }

    activeCellIds.sort((a, b) => cellCounts[b] - cellCounts[a]);
    const new_bar_data_cell = activeCellIds.map((categoryId) => ({
      name: cellCompact.categoryNames[categoryId],
      value: cellCounts[categoryId],
    }));

    for (const categoryId of activeCellIds) {
      cellCounts[categoryId] = 0;
    }

    if (
      !areBarDataEqual(viz_state.yearbook.lastCellBarData, new_bar_data_cell)
    ) {
      viz_state.yearbook.lastCellBarData = new_bar_data_cell;
      viz_state.obs_store.new_cell_bar_data.set(new_bar_data_cell);
    }
  };

  // Calculate portrait centers based on cell positions
  const update_portrait_centers = async () => {
    const portraits_per_page = num_rows * num_cols;
    // Use viz_state values which get updated by pagination/model changes
    const inst_current_page = viz_state.yearbook.current_page;
    const inst_cells = viz_state.yearbook.cells;
    const start_index = inst_current_page * portraits_per_page;
    const page_cells = inst_cells.slice(
      start_index,
      start_index + portraits_per_page
    );

    // Resolve each portrait's spatial center from the flat scatter-data buffer.
    // See compute_portrait_centers for why the old cell_scatter_data_objects
    // buffer no longer works.
    const centers = compute_portrait_centers(
      page_cells,
      viz_state.cats.cell_name_to_index_map,
      viz_state.spatial.cell_scatter_data,
      {
        x: viz_state.dimensions.width / 2,
        y: viz_state.dimensions.height / 2,
      }
    );

    viz_state.yearbook.portrait_centers = centers;
    return centers;
  };

  // Update initial view states for all portraits
  const update_all_portraits = tracked(async () => {
    const centers = await update_portrait_centers();
    const { zoom_level, portrait_data_size } = viz_state.yearbook;
    const { tile_size } = viz_state.img.landscape_parameters;

    // Use portrait_data_size (in image pixels) for tile calculation
    // This ensures we only load tiles that cover the actual visible area,
    // inside the dataset: a portrait of a cell near its edge reaches past it.
    // Without a tissue image the dataset's extent is unknown (its dimensions
    // are a stand-in), so every tile is kept.
    const extent = has_image_layer ? viz_state.dimensions : null;
    const all_tiles = tiles_in_extent(
      get_discontiguous_tiles(
        centers,
        0, // zoom=0 since we're using data coordinates directly
        portrait_data_size,
        portrait_data_size,
        tile_size
      ),
      extent?.width,
      extent?.height,
      tile_size
    );

    // Update transcript and path layers with combined tile data
    await update_trx_layer_data(base_url, all_tiles, layers_obj, viz_state);
    await update_path_layer_data(base_url, all_tiles, layers_obj, viz_state);

    // Create image layers that cover all portrait regions
    // Use page number in cache key so layers refresh on pagination
    const page_cache_key = `page${viz_state.yearbook.current_page}`;
    layers_obj.image_layers = await make_yearbook_image_layers(
      viz_state,
      centers,
      portrait_data_size,
      page_cache_key
    );

    // Apply current image visibility state to the new layers
    const current_viz_image_layers = viz_state.obs_store.viz_image_layers.get();
    toggle_visibility_image_layers(layers_obj, current_viz_image_layers);

    viz_state.layers_obj = layers_obj;

    // Create view states for each portrait and update viewStatesRef
    const view_states = {};
    centers.forEach((center, index) => {
      const view_id = `portrait-${index}`;
      view_states[view_id] = {
        target: [center.x, center.y, 0],
        zoom: zoom_level,
      };
      // Also update viewStatesRef for zoom sync
      viewStatesRef[view_id] = view_states[view_id];
    });

    // Force deck to update with new view states and layers
    // Use a unique timestamp to force layer recreation
    const timestamp = Date.now();

    // Clone layers with new IDs to force refresh. Point-cloud layers keep a
    // stable ID so deck.gl only updates the binary attributes.
    const refreshedPointCloud = refresh_point_cloud_cell_layer_data(
      layers_obj,
      viz_state
    );

    if (!refreshedPointCloud) {
      // 2D (scatterplot) yearbook: rebuild the layer data so its color buffer
      // reflects the current cluster/gene selection. get_scatterplot_cell_data
      // recomputes colors via update_cell_color_buffer, so selecting a gene
      // turns centroids red (opacity = expression). Cloning only the id left the
      // stale cluster colors baked in, which is why gene queries never recolored.
      refresh_cell_layer_data(layers_obj, viz_state, {
        id: `cell-layer-page-${viz_state.yearbook.current_page}-${timestamp}`,
      });
    }
    layers_obj.path_layer = layers_obj.path_layer.clone({
      id: `path-layer-page-${viz_state.yearbook.current_page}-${timestamp}`,
    });
    layers_obj.trx_layer = layers_obj.trx_layer.clone({
      id: `trx-layer-page-${viz_state.yearbook.current_page}-${timestamp}`,
    });

    // Get the updated layers list (filter out null layers for yearbook)
    const layers_list = get_layers_list(
      layers_obj,
      viz_state.close_up,
      viz_state
    ).filter((l) => l !== null);

    // Apply all changes at once
    deck_yearbook.setProps({
      initialViewState: view_states,
      layers: layers_list,
    });

    review_selection.render();

    // Update bar graphs based on visible data
    update_bar_graphs();

    // Update scale bar
    if (viz_state.scale_bar) {
      viz_state.scale_bar.update({ zoom: zoom_level });
    }
  });

  // Set up onclick handlers
  set_cell_layer_onclick(deck_yearbook, layers_obj, viz_state);
  set_path_layer_onclick(deck_yearbook, layers_obj, viz_state);
  set_trx_layer_onclick(deck_yearbook, layers_obj, viz_state);

  // Subscribe to deck_ready
  viz_state.obs_store.deck_check.set({
    ...viz_state.obs_store.deck_check.get(),
    background_layer: true,
    cell_layer: true,
    path_layer: true,
    trx_layer: true,
  });

  viz_state.obs_store.deck_ready.subscribe((ready) => {
    if (ready) {
      const list = get_layers_list(
        viz_state.layers_obj,
        viz_state.close_up,
        viz_state
      ).filter((l) => l !== null);
      deck_yearbook.setProps({ layers: list });
    }
  });

  // Subscribe to selection changes
  viz_state.obs_store.selected_cats.subscribe((selected_cats) => {
    const selected_cats_name = selected_cats.join('-');

    const refreshedPointCloud = refresh_point_cloud_cell_layer_data(
      layers_obj,
      viz_state,
      {
        id: `cell-layer-${selected_cats_name}-sel-${viz_state.selection_token}`,
      }
    );

    if (!refreshedPointCloud) {
      // Rebuild the 2D scatterplot data (recomputes the color buffer) so gene-
      // bar clicks and cluster selections actually recolor the centroids instead
      // of keeping the stale colors from the previous selection.
      refresh_cell_layer_data(layers_obj, viz_state, {
        id: `cell-layer-${selected_cats_name}-sel-${viz_state.selection_token}`,
      });
    }

    layers_obj.path_layer = layers_obj.path_layer.clone({
      updateTriggers: { getColor: [selected_cats, viz_state.cats.cat] },
    });

    viz_state.obs_store.deck_check.set({
      ...viz_state.obs_store.deck_check.get(),
      cell_layer: true,
      path_layer: true,
    });
  });

  viz_state.obs_store.selected_genes.subscribe((selected_genes) => {
    const selected_genes_name = selected_genes.join('-');
    layers_obj.trx_layer = layers_obj.trx_layer.clone({
      id: `trx-layer-${selected_genes_name}`,
    });

    viz_state.obs_store.deck_check.set({
      ...viz_state.obs_store.deck_check.get(),
      trx_layer: true,
    });
  });

  update_trx_layer_radius(layers_obj, 0.25);

  // Initialize view states
  const initViewStates = () => {
    const centers = viz_state.yearbook.portrait_centers;
    const zoom = viz_state.yearbook.zoom_level;
    centers.forEach((center, index) => {
      viewStatesRef[`portrait-${index}`] = {
        target: [center.x, center.y, 0],
        zoom,
      };
    });
  };

  // Initialize portraits
  await update_all_portraits();
  initViewStates();

  // Handle page changes with debounce to prevent rapid clicks causing issues
  let isPageChanging = false;
  const handle_page_change = async (new_page) => {
    // Skip if already processing a page change
    if (isPageChanging) {
      return;
    }

    isPageChanging = true;
    try {
      viz_state.yearbook.current_page = new_page;
      await update_all_portraits();
      initViewStates();

      // Update pagination UI
      if (viz_state.yearbook.update_pagination_ui) {
        viz_state.yearbook.update_pagination_ui();
      }

      if (viz_state.model && typeof viz_state.model.set === 'function') {
        viz_state.model.set('current_page', new_page);
        viz_state.model.save_changes();
      }
    } finally {
      // Reset flag after a short delay to prevent rapid clicks
      setTimeout(() => {
        isPageChanging = false;
      }, 300);
    }
  };

  // Debounce flag to prevent recursive updates
  let isUpdatingZoom = false;

  // Sync zoom across all portraits
  const syncZoomToAllPortraits = (new_zoom) => {
    if (isUpdatingZoom) return;
    isUpdatingZoom = true;

    viz_state.yearbook.zoom_level = new_zoom;

    // Update all view states with the new zoom (keeping their individual centers)
    const centers = viz_state.yearbook.portrait_centers;
    centers.forEach((center, index) => {
      viewStatesRef[`portrait-${index}`] = {
        target: [center.x, center.y, 0],
        zoom: new_zoom,
      };
    });

    // Update scale bar
    if (viz_state.scale_bar) {
      viz_state.scale_bar.update({ zoom: new_zoom });
    }

    // Apply synced view states to deck
    deck_yearbook.setProps({
      initialViewState: { ...viewStatesRef },
    });

    // Sync to model
    if (viz_state.model && typeof viz_state.model.set === 'function') {
      viz_state.model.set('zoom_level', new_zoom);
      viz_state.model.save_changes();
    }

    // Reset flag after a short delay
    setTimeout(() => {
      isUpdatingZoom = false;
    }, 100);
  };

  // Set up view state change handler for synced zoom
  deck_yearbook.setProps({
    onViewStateChange: ({ viewState }) => {
      const new_zoom = viewState.zoom;
      const old_zoom = viz_state.yearbook.zoom_level;

      // If zoom changed significantly, sync across all portraits
      if (Math.abs(new_zoom - old_zoom) > 0.01 && !isUpdatingZoom) {
        // Schedule sync on next frame to avoid blocking
        requestAnimationFrame(() => {
          syncZoomToAllPortraits(new_zoom);
        });
      }

      // Always return the viewState for the current view
      return viewState;
    },
  });

  // Handle query changes from UI
  const same_query = (a, b) =>
    JSON.stringify(a || {}) === JSON.stringify(b || {});
  const same_cells = (a = [], b = []) =>
    a.length === b.length &&
    a.every((cell, i) => String(cell) === String(b[i]));

  // A query from the query box, the API or Python (front_end_query). The cells
  // are found and the gene's expression loaded together, then the coloring and
  // the portraits change at once (not the old portraits recolored first). A
  // newer query supersedes one still loading.
  let query_id = 0;
  const run_query = async (new_query) => {
    const id = (query_id += 1);
    // Queries name clusters: leave another per-cell attribute for them.
    viz_state.show_clusters_attribute?.();
    viz_state.yearbook.query = new_query;
    const { query_ui } = viz_state.yearbook;
    if (query_ui) {
      query_ui.cluster_input.value = new_query.cluster?.value || '';
      query_ui.gene_input.value = new_query.gene || '';
      query_ui.update_status('Searching...');
      query_ui.mark_run?.();
    }
    const inst_gene = new_query.gene;
    const [queried_cells, applied] = await Promise.all([
      process_query(new_query),
      inst_gene
        ? update_cell_exp_array(
            viz_state.cats,
            viz_state.genes,
            viz_state.global_base_url,
            inst_gene,
            viz_state.seg.version,
            viz_state.vector_name_integer,
            viz_state.aws,
            viz_state.row_group_readers?.cbg
          )
        : false,
    ]);
    if (id !== query_id) return; // a newer query replaced this one

    if (!inst_gene) {
      // Cluster colors; clears genes.selected_gene_ids so the trx layer stops
      // focusing / dimming transcripts.
      update_cat(viz_state.cats, 'cluster');
      force_set_selected_genes(viz_state.genes, [], viz_state.obs_store);
      viz_state.cats.selected_cats = [];
      viz_state.obs_store.selected_cats.set([]);
    } else if (applied) {
      // Colored by the gene, unless a newer gene selection replaced its
      // expression while it loaded (the query's cells still update). Forced
      // (no toggling); genes.selected_gene_ids focuses its transcripts.
      update_cat(viz_state.cats, inst_gene);
      force_set_selected_genes(
        viz_state.genes,
        [inst_gene],
        viz_state.obs_store
      );
      viz_state.cats.selected_cats = [inst_gene];
      viz_state.obs_store.selected_cats.set([inst_gene]);
    }
    refresh_layer(viz_state, layers_obj, 'cell_layer');
    refresh_layer(viz_state, layers_obj, 'trx_layer');

    // The cells, from the first page; set here first, so the model listeners
    // below see them as already shown.
    viz_state.yearbook.cells = queried_cells;
    viz_state.yearbook.current_page = 0;
    // A gene whose expression could not be loaded does not color the cells.
    const uncolored =
      inst_gene && !applied && viz_state.cats.exp_error
        ? `; could not load ${inst_gene} to color them by`
        : '';
    query_ui?.update_status(`Found ${queried_cells.length} cells${uncolored}`);
    if (viz_state.model && typeof viz_state.model.set === 'function') {
      viz_state.model.set('cells', queried_cells);
      viz_state.model.set('front_end_query', new_query);
      viz_state.model.set('current_page', 0);
      viz_state.model.save_changes();
    }
    await update_all_portraits();
    initViewStates();
    viz_state.yearbook.update_pagination_ui?.();
  };

  const handle_query_change = tracked(async (new_query) => {
    try {
      await run_query(new_query);
    } catch {
      viz_state.yearbook.query_ui?.update_status('Query failed');
      viz_state.yearbook.query_ui?.mark_run?.(false);
    }
  });

  // Create UI container
  const ui_container = make_yearbook_ui_container(
    dataset_name,
    deck_yearbook,
    layers_obj,
    viz_state,
    handle_page_change,
    handle_query_change,
    datasets_shown?.pick
  );
  // None of the cells Python named are in this dataset (of several).
  if (datasets_shown?.keep_empty) {
    viz_state.yearbook.query_ui?.update_status('No selected cells here');
  }
  // The query the Yearbook opened with, in its query box.
  const opening_query = viz_state.yearbook.query || {};
  if (viz_state.yearbook.query_ui && Object.keys(opening_query).length) {
    const { query_ui } = viz_state.yearbook;
    query_ui.cluster_input.value = opening_query.cluster?.value || '';
    query_ui.gene_input.value = opening_query.gene || '';
    query_ui.update_status(`Found ${viz_state.yearbook.cells.length} cells`);
    query_ui.mark_run?.();
  }

  // The attribute menu under CELL: show cells by their clusters, another
  // per-cell attribute or a label set, as in the Landscape
  // (ui/cell_attribute_controls.js).
  if (viz_state.buttons?.buttons?.cell) {
    const attribute_cleanups = [];
    setup_cell_attribute_controls(
      viz_state,
      {
        cell_button:
          viz_state.buttons.buttons.cell.node?.() ??
          viz_state.buttons.buttons.cell,
        // Repaint as a selection change does (below).
        refresh_colors: () => {
          const id = `cell-layer-${viz_state.cats.selected_cats.join('-')}-sel-${viz_state.selection_token}`;
          if (
            !refresh_point_cloud_cell_layer_data(layers_obj, viz_state, { id })
          )
            refresh_cell_layer_data(layers_obj, viz_state, { id });
          layers_obj.path_layer = layers_obj.path_layer.clone({
            updateTriggers: {
              getColor: [
                viz_state.cats.selected_cats,
                viz_state.cats.cat,
                viz_state.selection_token,
              ],
            },
          });
          refresh_layer(viz_state, layers_obj, 'cell_layer');
          refresh_layer(viz_state, layers_obj, 'path_layer');
        },
        // The cells in the portraits, by the new categories.
        recount_bars: () => {
          viz_state.yearbook.lastCellBarData = null;
          update_bar_graphs();
        },
        redraw_bars: () => viz_state.redraw_cell_bars?.(),
      },
      attribute_cleanups
    );
    attribute_cleanups.forEach((cleanup) =>
      register_ui_cleanup(viz_state, cleanup)
    );
  }

  // Listen for model changes, until the Yearbook is finalized: it may be drawn
  // again for the same model (on another dataset, viz/yearbook_datasets.js).
  const model_cleanups = [];
  const listen = (event, handler) => {
    viz_state.model.on(event, handler);
    model_cleanups.push(() => viz_state.model.off?.(event, handler));
  };
  if (Object.keys(viz_state.model).length > 0) {
    listen('change:current_page', () => {
      if (viz_state.yearbook.restoring) return;
      const new_page = viz_state.model.get('current_page');
      if (new_page !== viz_state.yearbook.current_page) {
        handle_page_change(new_page);
      }
    });

    // Tracked so a snapshot taken right after new cells arrive (e.g. Clerk's
    // selection) waits for their portraits.
    listen(
      'change:cells',
      tracked(async () => {
        if (viz_state.yearbook.restoring) return;
        const model_cells = viz_state.model.get('cells') || [];
        // Written back by a query just run here: already shown.
        if (same_cells(model_cells, viz_state.yearbook.cells)) return;
        // Of several datasets, the cells of the one shown.
        viz_state.yearbook.cells = datasets_shown
          ? datasets_shown.cells(model_cells)
          : model_cells;
        await update_all_portraits();
        initViewStates();
      })
    );

    listen('change:zoom_level', () => {
      if (viz_state.yearbook.restoring) return;
      const new_zoom = viz_state.model.get('zoom_level');
      if (Math.abs(new_zoom - viz_state.yearbook.zoom_level) > 0.01) {
        syncZoomToAllPortraits(new_zoom);
      }
    });

    listen(
      'change:front_end_query',
      tracked(async () => {
        if (viz_state.yearbook.restoring) return;
        const new_query = viz_state.model.get('front_end_query') || {};
        // Written back by a query just run here: already shown (running it
        // again drew a second random sample of a cluster's cells).
        if (same_query(new_query, viz_state.yearbook.query)) return;
        if (!Object.keys(new_query).length) {
          viz_state.yearbook.query = new_query;
          const { query_ui } = viz_state.yearbook;
          if (query_ui) {
            query_ui.cluster_input.value = '';
            query_ui.gene_input.value = '';
            query_ui.mark_run?.();
          }
          return;
        }
        try {
          await run_query(new_query);
        } catch {
          viz_state.yearbook.query_ui?.update_status('Query failed');
          viz_state.yearbook.query_ui?.mark_run?.(false);
        }
      })
    );
  }

  // UI and Viz Container
  el.appendChild(ui_container);
  el.appendChild(root);

  const snapshot_cleanups = [];
  const yearbook_api = {
    update_page: handle_page_change,
    /**
     * Zoom every portrait to `zoom`, each about its own cell: what scrolling
     * over one does, so a docs demo can move it a frame at a time.
     * @param {number} zoom - The portraits' zoom level.
     */
    update_zoom: (zoom) => {
      if (!Number.isFinite(zoom)) return;
      viz_state.yearbook.zoom_level = zoom;
      viz_state.yearbook.portrait_centers.forEach((center, index) => {
        viewStatesRef[`portrait-${index}`] = {
          target: [center.x, center.y, 0],
          zoom,
        };
      });
      viz_state.scale_bar?.update({ zoom });
      deck_yearbook.setProps({ initialViewState: { ...viewStatesRef } });
    },
    get_selected_cells: review_selection.get_selected_cells,
    set_selected_cells: review_selection.set_selected_cells,
    refresh: async () => {
      await update_all_portraits();
      initViewStates();
    },
    /**
     * Update the yearbook query and refresh the display.
     * @param {Object} new_query - Query object with optional cluster and gene
     * @param {Object} [new_query.cluster] - Cluster filter { attr: 'leiden', value: '1' }
     * @param {string} [new_query.gene] - Gene to rank cells by expression
     * @param {number} [new_query.max_cells] - Maximum cells to return
     */
    update_query: async (new_query) => {
      await handle_query_change(new_query);
    },
    /**
     * Update query to show cells from a specific cluster.
     * @param {string} cluster_value - Cluster identifier (e.g., '1', '5')
     * @param {string} [cluster_attr='leiden'] - Cluster attribute name
     */
    update_cluster: async (cluster_value, cluster_attr = 'leiden') => {
      const current_query = viz_state.yearbook.query || {};
      const new_query = {
        ...current_query,
        cluster: { attr: cluster_attr, value: String(cluster_value) },
      };
      await handle_query_change(new_query);
    },
    /**
     * Update query to rank cells by gene expression.
     * @param {string} gene_name - Gene name to rank by
     */
    update_gene: async (gene_name) => {
      const current_query = viz_state.yearbook.query || {};
      const new_query = {
        ...current_query,
        gene: gene_name,
      };
      await handle_query_change(new_query);
    },
    /**
     * Get the current query state.
     * @returns {Object} Current query object
     */
    get_query: () => {
      return viz_state.yearbook.query || {};
    },
    finalize: () => {
      viz_state.disposed = true;
      model_cleanups.splice(0).forEach((cleanup) => cleanup());
      snapshot_cleanups.splice(0).forEach((cleanup) => cleanup());
      review_selection.dispose();
      run_ui_cleanups(viz_state);
      viz_state.cache?.cell?.clear?.();
      viz_state.cache?.trx?.clear?.();

      const readers = viz_state.row_group_readers || {};
      [readers.cell, readers.trx, readers.cbg].forEach((reader) =>
        reader?.dispose?.()
      );
      Object.values(readers.images || {}).forEach((reader) =>
        reader?.dispose?.()
      );

      deck_yearbook.finalize();
      ui_container.remove();
      root.remove();
    },
  };

  Object.assign(
    yearbook_api,
    create_yearbook_snapshot_api({
      state: viz_state,
      deck: deck_yearbook,
      root,
      layers: layers_obj,
      refresh: yearbook_api.refresh,
      selection: review_selection,
      ready: async () => {
        while (pending_updates.size) {
          // Follow query/portrait loads before pairing their state with the image.
          // eslint-disable-next-line no-await-in-loop
          await Promise.all([...pending_updates]);
        }
      },
    })
  );
  const pic = add_pic_button(ui_container, {
    model: viz_state.model,
    // In the image controls' IMG row, as in the Landscape.
    container: viz_state.containers.image_row || null,
    capture: async () => ({
      snapshot: await yearbook_api.snapshot({ max_size: 2048, thumb_size: 64 }),
    }),
  });
  const snapshot_message = async (msg) => {
    if (pic.on_message(msg)) return;
    if (msg?.event === 'capture_raster') {
      try {
        const saved = await yearbook_api.snapshot({
          max_size: msg.max_size,
          thumb_size: msg.thumb_size,
        });
        viz_state.model.send({ event: 'raster', id: msg.id, ...saved.image });
      } catch (error) {
        viz_state.model.send({
          event: 'raster_error',
          id: msg.id,
          error: error.message,
        });
      }
    } else await handle_snapshot_message(viz_state.model, yearbook_api, msg);
  };
  viz_state.model?.on?.('msg:custom', snapshot_message);
  snapshot_cleanups.push(() => {
    pic.dispose();
    viz_state.model?.off?.('msg:custom', snapshot_message);
  });
  // Genes to highlight, from Python's `genes=[...]`: their transcripts are
  // shown, each in its own color, as if typed into the gene search box. Applied
  // before an initial snapshot, which restores its own view over it.
  const model_genes = () =>
    (typeof viz_state.model?.get === 'function'
      ? viz_state.model.get('genes')
      : null) || [];
  const show_model_genes = tracked(async () => {
    const genes = model_genes().map(String);
    const current = viz_state.genes.selected_genes ?? [];
    const same =
      genes.length === current.length &&
      genes.every((gene, index) => gene === current[index]);
    if (!same) await select_genes(viz_state, genes);
  });
  if (model_genes().length) await show_model_genes();
  viz_state.model?.on?.('change:genes', show_model_genes);
  snapshot_cleanups.push(() =>
    viz_state.model?.off?.('change:genes', show_model_genes)
  );

  await consume_initial_snapshot(viz_state.model, yearbook_api, el);
  return yearbook_api;
};
