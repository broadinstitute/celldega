/* global require */

// Switching datasets when one AnnData describes them all (cell_name_prefix):
// the dataset switched to must show its own cells' clusters, cluster counts and
// UMAP positions, even though the datasets' DegaFiles reuse cell names
// (switch_dataset.js with global_variables/dataset_cells.js and meta_cluster.js).

const fs = require('fs');
const path = require('path');

const read_stripped = (rel_path) =>
  fs
    .readFileSync(path.join(__dirname, rel_path), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');

const calls = { umap: [], centroids: [], background: [], cell_layer: [] };
const control = { technology: 'Xenium', cells: {} };

// Data loading and rendering are stubbed; the cell bookkeeping is real.
const shims = `
  const ini_background_layer = () => ({});
  const toggle_visibility_image_layers = () => {};
  const toggle_background_layer_visibility = (layers, visible) => {
    calls.background.push(visible);
    layers.background_layer = { visible };
  };
  const refresh_cell_layer_data = (_layers, _viz_state, props) => {
    calls.cell_layer.push(props.id);
  };
  const set_point_cloud_cell_position_buffers = () => {};
  const set_point_cloud_centroid_override = (_viz_state, num_rows) => {
    calls.centroids.push(num_rows);
  };
  const umap_of = (viz_state, names) =>
    calls.umap.push(names.map((name) => viz_state.umap.umap[name] ?? null));
  const set_point_cloud_umap_positions_from_names = umap_of;
  const set_scatterplot_umap_positions_from_names = umap_of;
  const set_spatial_bounds_from_flat_coordinates = (viz_state) => {
    Object.assign(viz_state.spatial, { x_min: 0, x_max: 1, y_min: 0, y_max: 1 });
  };
  const make_image_layers = async () => [];
  const get_layers_list = () => [];
  const set_cell_cats = () => {
    throw new Error('cluster files are not read when AnnData metadata is given');
  };
  const set_dict_cell_cats = () => {};
  const update_cat = (cats, cat) => { cats.cat = cat; };
  const update_selected_cats = (cats, selected) => { cats.selected_cats = selected; };
  const update_selected_genes = (genes, selected) => { genes.selected_genes = selected; };
  const reset_cell_attribute = () => {};
  const update_cell_exp_array = async () => true;
  const set_cell_names_array = (cats, table) => {
    cats.cell_names_array = table.names;
    cats.nameMapping_inv = table.names;
  };
  const set_cell_name_to_index_map = () => {};
  const set_indexed_cell_names_array = () => {};
  const set_color_dict_gene = async () => {};
  const options = { fetch: {} };
  const set_global_base_url = (viz_state, url) => { viz_state.global_base_url = url; };
  const set_dimensions = async () => {};
  const get_landscape_image_info = () => [];
  const get_primary_image_name = () => '';
  const is_orbit_technology = (technology) => technology === 'point-cloud';
  const set_image_info = () => {};
  const set_image_layer_colors = () => {};
  const set_image_format = () => {};
  const technology_has_image_layer = () => false;
  const set_landscape_parameters = async (img) => {
    img.landscape_parameters = { technology: control.technology };
  };
  const set_meta_gene = async () => {};
  const gene_selection_cat = (genes) => genes.join(' + ');
  const is_current_gene_load = () => true;
  const get_arrow_table = async (url) => ({ names: control.cells[url] });
  const get_scatter_data = (table) => ({
    length: table.names.length,
    attributes: {
      getPosition: { value: new Float64Array(table.names.length * 2), size: 2 },
    },
  });
  const buildCellCompactData = () => ({});
  const clearDatasetTileData = () => {};
  const createEmptyCellCompact = () => ({});
  const restore_image_slider_values = () => {};
  const save_image_slider_values = () => {};
  const set_image_layer_sliders = () => {};
  const hexToRgb = (hex) => hex;
  const getRowKeyArray = () => [];
  const getTableColumnArray = () => [];
  // The DegaFiles names here have no prefix, so lookups are direct.
  const get_meta_cell_attrs = (name, meta_cell) => meta_cell[name];
`;
const module_ = { exports: {} };
new Function(
  'module',
  'calls',
  'control',
  `${shims}
${read_stripped('../global_variables/dataset_cells.js')}
${read_stripped('../global_variables/meta_cluster.js')}
${read_stripped('../ui/switch_dataset.js')}
module.exports = { switch_dataset };`
)(module_, calls, control);
const { switch_dataset } = module_.exports;

const observable = (value) => ({
  get: () => value,
  set: (next) => {
    value = next;
  },
});

// Two datasets whose DegaFiles both name their cells cell1..cell3; the AnnData
// gives the same names different clusters in each.
const make_viz_state = () => {
  const meta_cell = [
    { cell1: ['0'], cell2: ['1'], cell3: ['1'] },
    { cell1: ['2'], cell2: ['2'], cell3: ['0'] },
  ];
  const umap = [
    { cell1: [1, 1], cell2: [2, 2], cell3: [3, 3] },
    { cell1: [7, 7], cell2: [8, 8], cell3: [9, 9] },
  ];
  return {
    base_urls: [
      { url: 'https://x/dsA', label: 'dsA', cell_name_prefix: 'dsA' },
      { url: 'https://x/dsB', label: 'dsB', cell_name_prefix: 'dsB' },
    ],
    cell_name_prefix: true,
    cells_by_dataset: { meta_cell, umap, centroids: null },
    img: {},
    seg: { version: 'default' },
    spatial: {},
    combo_data: {},
    genes: { gene_names: [], selected_genes: [], gene_counts: [] },
    umap: { has_umap: true, umap: umap[0] },
    centroids3d: { has_centroids: false, centroids: {}, requested: false },
    cats: {
      has_meta_cell: true,
      meta_cell: meta_cell[0],
      meta_cell_attr: ['leiden'],
      inst_cell_attr: 'leiden',
      has_meta_cluster: true,
      // Python's counts cover both datasets.
      meta_cluster: { 0: ['#0', 2], 1: ['#1', 2], 2: ['#2', 2] },
      meta_cluster_attr: ['color', 'count'],
      selected_cats: [],
      cat: 'cluster',
      cluster_counts: [],
      color_dict_cluster: {},
    },
    obs_store: {
      current_dataset_index: observable(0),
      dataset_switching: observable(false),
      deck_check: observable({}),
      viz_image_layers: observable(true),
      viz_background_layer: observable(true),
      landscape_view: observable('spatial'),
      persistent_state: observable({}),
      new_gene_bar_data: observable([]),
      new_cell_bar_data: observable([]),
    },
  };
};

const layers_obj = () => ({
  trx_layer: { clone: () => ({}) },
  path_layer: { clone: () => ({}) },
});
const deck_ist = { setProps: () => {} };
const counts = (viz_state) =>
  Object.fromEntries(
    viz_state.cats.cluster_counts.map(({ name, value }) => [name, value])
  );

describe('switch_dataset with one AnnData for several datasets', () => {
  beforeEach(() => {
    calls.umap.length = 0;
    calls.centroids.length = 0;
    calls.background.length = 0;
    calls.cell_layer.length = 0;
    control.technology = 'Xenium';
    control.cells = {
      'https://x/dsA/cell_metadata.parquet': ['cell1', 'cell2', 'cell3'],
      'https://x/dsB/cell_metadata.parquet': ['cell1', 'cell2', 'cell3'],
    };
  });

  it("shows each dataset's own clusters, counts and UMAP positions", async () => {
    const viz_state = make_viz_state();

    await switch_dataset(1, viz_state, deck_ist, layers_obj());
    expect(viz_state.obs_store.current_dataset_index.get()).toBe(1);
    expect(viz_state.cats.cell_cats).toEqual(['2', '2', '0']);
    expect(counts(viz_state)).toEqual({ 0: 1, 1: 0, 2: 2 });
    expect(calls.umap.at(-1)).toEqual([
      [7, 7],
      [8, 8],
      [9, 9],
    ]);

    await switch_dataset(0, viz_state, deck_ist, layers_obj());
    expect(viz_state.cats.cell_cats).toEqual(['0', '1', '1']);
    expect(counts(viz_state)).toEqual({ 0: 1, 1: 2, 2: 0 });
    expect(calls.umap.at(-1)).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
  });

  it('rebuilds point-cloud centroids for the dataset switched to', async () => {
    control.technology = 'point-cloud';
    control.cells['https://x/dsB/cell_metadata.parquet'] = ['cell1', 'cell2'];
    const viz_state = make_viz_state();

    await switch_dataset(1, viz_state, deck_ist, layers_obj());
    expect(calls.centroids).toEqual([2]);
    expect(viz_state.cats.cell_cats).toEqual(['2', '2']);
  });

  it('hides the background made for a dataset when it was hidden', async () => {
    // These datasets have no image, so their black background is hidden; the
    // layer a switch makes starts visible.
    const viz_state = make_viz_state();
    viz_state.dimensions = { width: 10, height: 10 };
    const layers = layers_obj();

    await switch_dataset(1, viz_state, deck_ist, layers);
    expect(viz_state.obs_store.viz_background_layer.get()).toBe(false);
    expect(calls.background).toEqual([false]);
    expect(layers.background_layer).toEqual({ visible: false });
  });

  it('gives the cell layer an id no earlier dataset had', async () => {
    // With an id the last dataset's layer had, deck.gl updates that layer in
    // place, and one with position transitions then drew no cells. A selection
    // change names the layer by the token ("cell-layer-...-sel-<token>"), so
    // the token moves on at each switch too.
    const viz_state = make_viz_state();
    const after_selection = () =>
      `cell-layer--sel-${viz_state.selection_token}`;
    const ids = [];

    const switch_to = async (index) => {
      await switch_dataset(index, viz_state, deck_ist, layers_obj());
      ids.push(calls.cell_layer.at(-1), after_selection());
    };
    await switch_to(1);
    await switch_to(0);
    await switch_to(1);
    expect(calls.cell_layer).toHaveLength(3);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
