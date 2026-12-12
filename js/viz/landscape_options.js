// The Python Landscape widget's synced defaults, so `landscape(el, options)`
// in a plain web page behaves like `Landscape(...)` in a notebook.
export const LANDSCAPE_DEFAULTS = {
  alignment: '',
  grid_cell_attr: [],
  grid_shape: [],
  base_url: '',
  base_urls: [],
  cell_attr: ['leiden'],
  cell_clusters: {},
  cell_name_prefix: false,
  centroids_url: '',
  cluster_attr: 'leiden',
  creds: {},
  dataset_name: '',
  focused_gene: '',
  gates: { type: 'FeatureCollection', features: [] },
  gene_signature_url: '',
  height: 600,
  ini_x: 0,
  ini_y: 0,
  ini_z: 0,
  ini_zoom: 0,
  intermediate_zoom_limit: 9,
  landscape_state: 'spatial',
  max_tiles_to_view: 50,
  max_zoom: null,
  meta_cluster: {},
  min_zoom: null,
  nbhd_edit: false,
  nbhd_geojson: {},
  region: {},
  rotate: 0,
  rotation_orbit: 0,
  rotation_x: 0,
  scale_bar_microns_per_pixel: null,
  segmentation: 'default',
  selected_cells: [],
  token: '',
  update_trigger: {},
  use_adata_3d_centroids: true,
  view_space: {},
  width: 0,
  xy_genes: [],
  xy_scale: 'log1p',
  zarr_layer: '',
  zarr_url: '',
};

/**
 * `grid_cell_attr` and `grid_shape` for Python's `grid` option: `true` or
 * `[rows, cols]` (0 or null in a dimension: as many as needed). One dataset tiles
 * `cell_attr` as given; several datasets tile the datasets.
 */
const grid_values = ({ grid, base_urls }, cell_attr) => {
  if (!grid) return {};
  const datasets = Array.isArray(base_urls) ? base_urls.length : 0;
  const tiles = datasets > 1 ? [] : [...new Set(cell_attr.map(String))];
  const count = datasets > 1 ? datasets : tiles.length;
  const size = (n) => (Number(n) > 0 ? Math.round(Number(n)) : 0);
  const [rows_in, cols_in] = Array.isArray(grid) ? grid : [];
  let rows = size(rows_in);
  let cols = size(cols_in);
  if (!rows && !cols) cols = Math.ceil(Math.sqrt(count));
  if (!rows) rows = Math.ceil(count / cols);
  if (!cols) cols = Math.ceil(count / rows);
  if (rows * cols < count) {
    throw new Error(
      `[landscape] grid=[${rows}, ${cols}] has room for ${rows * cols} tiles, but there are ${count}.`
    );
  }
  return { grid_cell_attr: tiles, grid_shape: [rows, cols] };
};

/**
 * Model values for `landscape(el, options)`, following the Python widget:
 * a `zarr_url` defaults to the Chromium technology and excludes `base_url`,
 * `cluster_attr` is always one of the cell attributes, and `grid` sets the
 * tiles (`grid_cell_attr`, `grid_shape`).
 *
 * @param {object} options - Python Landscape arguments, e.g. `zarr_url`,
 *   `base_url`, `cluster_attr`, `cell_attr`, `ini_zoom`, `height`.
 * @returns {object} Values for a widget model.
 */
export const landscape_model_values = (options = {}) => {
  const { zarr_url, base_url, base_urls } = options;
  if (zarr_url && (base_url || base_urls?.length)) {
    throw new Error(
      '[landscape] Pass either base_url (DegaFiles) or zarr_url (AnnData Zarr), not both.'
    );
  }
  const technology = options.technology ?? (zarr_url ? 'Chromium' : 'Xenium');
  if (zarr_url && !['Chromium', 'point-cloud'].includes(technology)) {
    throw new Error(
      "[landscape] zarr_url supports technology='Chromium' or 'point-cloud' only."
    );
  }
  const cluster_attr = options.cluster_attr ?? LANDSCAPE_DEFAULTS.cluster_attr;
  const cell_attr = options.cell_attr ?? LANDSCAPE_DEFAULTS.cell_attr;
  return {
    ...LANDSCAPE_DEFAULTS,
    ...options,
    ...grid_values(options, cell_attr),
    technology,
    cluster_attr,
    cell_attr: [...new Set([...cell_attr, cluster_attr])],
    // Pins (points of interest from Snapshots): `pins` or the model's `pin_data`.
    pin_data: options.pin_data ?? options.pins ?? [],
    show_pins: Boolean(options.show_pins),
  };
};
