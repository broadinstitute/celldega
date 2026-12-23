// The Python Landscape widget's synced defaults, so `landscape(el, options)`
// in a plain web page behaves like `Landscape(...)` in a notebook.
export const LANDSCAPE_DEFAULTS = {
  alignment: '',
  grid_shape: [],
  base_url: '',
  base_urls: [],
  cell_attr: ['leiden'],
  cell_clusters: {},
  cell_name_prefix: false,
  cluster_nbhd_rings: [],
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
  mini_map: 'auto',
  nbhd_edit: false,
  nbhd_geojson: {},
  region: {},
  rotate: 0,
  rotation_orbit: 0,
  rotation_x: 0,
  scale_bar_microns_per_pixel: null,
  segmentation: 'default',
  selected_cells: [],
  tissue_border: true,
  tissue_border_rings: [],
  token: '',
  tour_data: {},
  tour_edit: false,
  tour_unsaved: false,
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
 * `grid_shape` for Python's `grid` option, laying several datasets out side by
 * side: `true` or `[rows, cols]` (0 or null in a dimension: as many as
 * needed). Several attributes of one dataset are a Yearbook's portraits.
 */
const grid_values = ({ grid, base_urls }) => {
  if (!grid) return {};
  const count = Array.isArray(base_urls) ? base_urls.length : 0;
  if (count < 2) {
    throw new Error(
      '[landscape] grid lays out several datasets (base_urls) side by side; ' +
        'compare the attributes of one dataset in a Yearbook (color: [...]).'
    );
  }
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
  return { grid_shape: [rows, cols] };
};

/**
 * Model values for `landscape(el, options)`, following the Python widget:
 * a `zarr_url` defaults to the Chromium technology and excludes `base_url`,
 * `cluster_attr` is always one of the cell attributes, and `grid` lays the
 * datasets out (`grid_shape`).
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
    ...grid_values(options),
    technology,
    cluster_attr,
    cell_attr: [...new Set([...cell_attr, cluster_attr])],
    // Pins (points of interest from Snapshots): `pins` or the model's `pin_data`.
    pin_data: options.pin_data ?? options.pins ?? [],
    show_pins: Boolean(options.show_pins),
    // A tour (stops over the Landscape): `tour`, a tour record, or the
    // model's `tour_data`; `tour_edit` makes it in place of giving it.
    tour_data:
      options.tour_data ??
      (options.tour && typeof options.tour === 'object' ? options.tour : {}),
    tour_edit: Boolean(options.tour_edit),
  };
};

/**
 * A Yearbook of datasets' model as the Landscape's renderer reads it: the
 * Landscape settings a Yearbook has no trait for (its initial camera, zoom
 * limits, neighborhoods, ...) take the Landscape's defaults. Everything else is
 * the model's own, so its listeners and messages reach the Yearbook.
 *
 * @param {object} model - The Yearbook's widget model.
 * @returns {object} The model, reading `LANDSCAPE_DEFAULTS` for missing values.
 */
export const yearbook_landscape_model = (model) => {
  // A widget model reads a missing value as undefined, a web page's as null.
  const get = (name) => {
    const value = model.get(name);
    return value == null && name in LANDSCAPE_DEFAULTS
      ? LANDSCAPE_DEFAULTS[name]
      : value;
  };
  return new Proxy(model, {
    get(target, prop) {
      if (prop === 'get') return get;
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
};
