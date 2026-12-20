/* global require */

// A Yearbook of datasets: a portrait (panel) per color of one dataset, or per
// dataset, every panel under one camera (viz/yearbook_panels.js,
// deck-gl/core/views.js).

const fs = require('fs');
const path = require('path');

const read = (file) =>
  fs
    .readFileSync(path.join(__dirname, '..', file), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');

const api = new Function(`
  class OrthographicView { constructor(props) { this.props = props; } }
  class OrbitView extends OrthographicView {}
  const d3 = {
    rgb: () => ({ r: 1, g: 2, b: 3 }),
    interpolateRainbow: () => 'rgb(1, 2, 3)',
  };
  const hexToRgb = (hex) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  // A boundary the selection shows, in the shown attribute's color.
  const get_path_color = (cats, _i, d) =>
    cats.hidden?.has(d.index) ? [0, 0, 0, 0] : [9, 9, 9, 255];
  ${read('global_variables/image_info.js')}
  ${read('deck-gl/core/views.js')}
  ${read('deck-gl/layers/cell_color.js')}
  ${read('global_variables/set_names.js')}
  ${read('global_variables/dataset_cells.js')}
  ${read('global_variables/cell_attributes.js')}
  ${read('viz/yearbook_panels.js')}
  ${read('widget_interactions/update_ist_landscape_from_cgm.js')}
  return {
    ini_panels, panel_grid, panel_info, panel_cell_layers, panel_path_layers,
    panel_tile_limit,
    make_panel_layer_filter, make_panel_frames, panel_of_categories,
    panel_selections, attribute_panels, update_panel_titles,
    is_panel_attribute, panel_tooltip_html, set_views, view_size,
    link_panel_views, panel_index, show_panel_attribute, show_clicked_attribute,
    split_set_name, attribute_of_source, selected_bar_names,
  };
`)();

const {
  ini_panels,
  panel_grid,
  panel_tile_limit,
  panel_info,
  panel_cell_layers,
  panel_path_layers,
  make_panel_layer_filter,
  make_panel_frames,
  panel_of_categories,
  panel_selections,
  attribute_panels,
  update_panel_titles,
  is_panel_attribute,
  panel_tooltip_html,
  set_views,
  view_size,
  link_panel_views,
  panel_index,
  show_panel_attribute,
  show_clicked_attribute,
  split_set_name,
  attribute_of_source,
  selected_bar_names,
} = api;

const RED = [255, 0, 0];
const GREEN = [0, 255, 0];

// Four cells clustered at two resolutions: L1 (the clusters) and L2.
const make_viz_state = ({ attrs = ['L1', 'L2'], shape = [] } = {}) => ({
  cats: {
    cat: 'cluster',
    attribute: '',
    attribute_kind: null,
    has_meta_cell: true,
    inst_cell_attr: 'L1',
    meta_cell_attr: ['L1', 'L2'],
    meta_cell: {
      a: ['L1-0', 'L2-0'],
      b: ['L1-0', 'L2-1'],
      c: ['L1-1', 'L2-1'],
      d: ['L1-1', 'L2-2'],
    },
    cell_names_array: ['a', 'b', 'c', 'd'],
    cell_cats: ['L1-0', 'L1-0', 'L1-1', 'L1-1'],
    color_dict_cluster: { 'L1-0': RED, 'L1-1': GREEN },
    cluster_counts: [
      { name: 'L1-0', value: 2 },
      { name: 'L1-1', value: 2 },
    ],
    selected_cats: [],
    polygon_cell_names: ['a', 'b', 'c', 'd'],
    cell_name_to_index_map: new Map([
      ['a', 0],
      ['b', 1],
      ['c', 2],
      ['d', 3],
    ]),
  },
  model: {
    get: (name) =>
      name === 'cell_attr_colors'
        ? { L2: { 'L2-0': '#0000ff', 'L2-1': '#ffff00', 'L2-2': '#00ffff' } }
        : undefined,
  },
  obs_store: { umap_state: { get: () => false } },
  highlighted_cells: new Set(),
  panels: ini_panels({ entity: 'dataset', color: attrs, shape }, 'Xenium'),
});

// Portraits of datasets: `labels` of `base_urls`, `focused` the one in focus.
const make_dataset_state = ({
  focused = 0,
  labels = ['P1', 'P2', 'P3'],
} = {}) => ({
  obs_store: { current_dataset_index: { get: () => focused } },
  panels: ini_panels(
    {
      entity: 'dataset',
      color: ['leiden'],
      base_urls: labels.map((label) => ({ label })),
    },
    'Xenium'
  ),
});

const make_cell_layer = (length = 4) => {
  const layer = {
    id: 'cell-layer',
    props: {
      data: {
        length,
        attributes: {
          getPosition: { value: new Float32Array(length * 2), size: 2 },
          getFillColor: {
            value: new Uint8Array(length * 4),
            size: 4,
            normalized: true,
          },
        },
      },
    },
  };
  layer.clone = (props) => ({
    ...layer,
    ...props,
    props: { ...layer.props, ...props },
  });
  return layer;
};

// The RGBA of each cell in a cell layer copy.
const fill_colors = (layer) => {
  const { value } = layer.props.data.attributes.getFillColor;
  return Array.from({ length: value.length / 4 }, (_, i) =>
    Array.from(value.slice(i * 4, i * 4 + 4))
  );
};

describe('panel grid', () => {
  it.each([
    [4, [], { rows: 2, cols: 2 }],
    [5, [], { rows: 2, cols: 3 }],
    [3, [], { rows: 2, cols: 2 }],
    [1, [], { rows: 1, cols: 1 }],
    [4, [1, 4], { rows: 1, cols: 4 }],
    [4, [4, 1], { rows: 4, cols: 1 }],
    [5, [0, 3], { rows: 2, cols: 3 }],
    [5, [2, 0], { rows: 2, cols: 3 }],
    [3, [3, 3], { rows: 3, cols: 3 }],
    // Too small for the panels: as square as fits.
    [5, [2, 2], { rows: 2, cols: 3 }],
  ])('%i panels in shape %j', (count, shape, grid) => {
    expect(panel_grid(count, shape)).toEqual(grid);
  });

  it("are a Yearbook of datasets' portraits, in 2D", () => {
    expect(ini_panels({}, 'Xenium')).toBeNull();
    expect(
      ini_panels({ entity: 'cell', color: ['L1', 'L2'] }, 'Xenium')
    ).toBeNull();
    expect(
      ini_panels({ entity: 'dataset', color: ['L1', 'L2'] }, 'point-cloud')
    ).toBeNull();
    const panels = ini_panels(
      { entity: 'dataset', color: ['L1', 'L2', 'L3', 'L4'], shape: [1, 4] },
      'Xenium'
    );
    expect(panels).toMatchObject({
      kind: 'attrs',
      attrs: ['L1', 'L2', 'L3', 'L4'],
      labels: ['L1', 'L2', 'L3', 'L4'],
      count: 4,
      grid: { rows: 1, cols: 4 },
    });
  });

  it('show each dataset in one color, or one dataset in one color', () => {
    const panels = ini_panels(
      {
        entity: 'dataset',
        color: ['leiden'],
        base_urls: [{ label: 'P1' }, { label: 'P2' }, { short_label: 'DS-3' }],
        shape: [1, 3],
      },
      'Xenium'
    );
    expect(panels).toMatchObject({
      kind: 'datasets',
      attrs: [],
      labels: ['P1', 'P2', 'DS-3'],
      count: 3,
      grid: { rows: 1, cols: 3 },
    });
    expect(attribute_panels({ panels })).toBeNull();
    const one = ini_panels(
      { entity: 'dataset', color: ['leiden'], base_urls: [{ label: 'P1' }] },
      'Xenium'
    );
    expect(one).toMatchObject({ kind: 'datasets', labels: ['P1'], count: 1 });
  });

  const multiverse = (count) =>
    ini_panels(
      {
        entity: 'dataset',
        color: Array.from({ length: count }, (_, i) => `L${i}`),
      },
      'Xenium'
    );

  // Every portrait of a multiverse Yearbook draws the transcripts and
  // boundaries in view, so the portraits share half a Landscape's tiles.
  it.each([
    [2, 13],
    [3, 8],
    [4, 6],
    [5, 5],
    // A view over a tile corner has four tiles in view however far in.
    [6, 5],
    [30, 5],
  ])('%i multiverse portraits load under %i tiles each', (count, limit) => {
    expect(panel_tile_limit(50, multiverse(count))).toBe(limit);
  });

  it('keep the tile limit where one portrait draws the tiles', () => {
    const datasets = ini_panels(
      {
        entity: 'dataset',
        color: ['leiden'],
        base_urls: [{ label: 'P1' }, { label: 'P2' }, { label: 'P5' }],
      },
      'Xenium'
    );
    expect(panel_tile_limit(50, datasets)).toBe(50);
    expect(panel_tile_limit(50, null)).toBe(50);
    // A limit already under the fewest a portrait is left is not raised.
    expect(panel_tile_limit(3, multiverse(4))).toBe(3);
    expect(panel_tile_limit(40, multiverse(2))).toBe(10);
  });
});

describe('panel views', () => {
  it('lays out a view per panel, all reading the 2D camera', () => {
    const panels = ini_panels(
      { entity: 'dataset', color: ['L1', 'L2', 'L3'], shape: [2, 2] },
      'Xenium'
    );
    const views = set_views('Xenium', { minZoom: -5, maxZoom: 3 }, panels);
    expect(views.map((view) => view.props.id)).toEqual([
      'panel-0',
      'panel-1',
      'panel-2',
    ]);
    expect(views[1].props).toMatchObject({
      x: '50%',
      y: '0%',
      width: '50%',
      height: '50%',
    });
    expect(views[2].props).toMatchObject({ x: '0%', y: '50%' });
    expect(views[0].props.viewState).toEqual({
      id: 'ortho',
      minZoom: -5,
      maxZoom: 3,
    });
    // A point cloud keeps its one orbiting camera.
    expect(set_views('point-cloud', null, panels)[0].props.id).toBe('orbit');
  });

  it('frames one panel and names panels by view id', () => {
    const panels = ini_panels(
      { entity: 'dataset', color: ['L1', 'L2', 'L3'], shape: [2, 2] },
      'Xenium'
    );
    expect(view_size({ panels }, 800, 600)).toEqual({
      width: 400,
      height: 300,
    });
    expect(view_size({}, 800, 600)).toEqual({ width: 800, height: 600 });
    expect(panel_index('panel-2')).toBe(2);
    expect(panel_index('ortho')).toBe(-1);
    expect(panel_index(undefined)).toBe(-1);
  });

  it('moves every panel with the one moved, keeping each panel size', () => {
    const deck = { setProps: jest.fn() };
    link_panel_views(deck, {
      viewId: 'panel-2',
      viewState: { target: [1, 2, 0], zoom: 3, width: 100, height: 80 },
    });
    expect(deck.setProps).toHaveBeenCalledWith({
      initialViewState: { target: [1, 2, 0], zoom: 3 },
    });
    deck.setProps.mockClear();
    link_panel_views(deck, { viewId: 'ortho', viewState: { zoom: 1 } });
    expect(deck.setProps).not.toHaveBeenCalled();
  });

  it('draws each panel copy of a layer in its own panel only', () => {
    const filter = make_panel_layer_filter(make_viz_state());
    const draws = (layer_id, view_id) =>
      filter({ layer: { id: layer_id }, viewport: { id: view_id } });
    expect(draws('cell-layer::panel-1', 'panel-1')).toBe(true);
    expect(draws('cell-layer::panel-1', 'panel-0')).toBe(false);
    expect(draws('path-layer-3::panel-0', 'panel-0')).toBe(true);
    // Other layers (images, transcripts) draw in every panel.
    expect(draws('image-layer-0', 'panel-3')).toBe(true);
  });
});

describe('portraits of datasets', () => {
  it("draws each dataset in its own panel, the focused one's layers in its", () => {
    const viz_state = make_dataset_state({ focused: 1 });
    const filter = make_panel_layer_filter(viz_state);
    const draws = (layer_id, view_id) =>
      filter({ layer: { id: layer_id }, viewport: { id: view_id } });

    // The other datasets' layers (viz/landscape_datasets.js), by index.
    expect(draws('dataset-image-0-DAPI-3-op5', 'panel-0')).toBe(true);
    expect(draws('dataset-image-0-DAPI-3-op5', 'panel-2')).toBe(false);
    expect(draws('dataset-background-2-4', 'panel-2')).toBe(true);
    expect(draws('dataset-cells-2', 'panel-2')).toBe(true);
    expect(draws('dataset-cells-2', 'panel-1')).toBe(false);
    // The focused dataset's own layers: its panel only.
    expect(draws('cell-layer', 'panel-1')).toBe(true);
    expect(draws('trx-layer', 'panel-1')).toBe(true);
    expect(draws('cell-layer', 'panel-0')).toBe(false);
    // The panels are titled instead of labeled on the map.
    expect(draws('dataset-labels', 'panel-1')).toBe(false);
    // Not a panel (e.g. a capture's own view): everything.
    expect(draws('cell-layer', 'ortho')).toBe(true);
  });

  it('titles each panel with its dataset, the focused one in bold', () => {
    let focused = 0;
    const viz_state = make_dataset_state();
    viz_state.obs_store.current_dataset_index.get = () => focused;
    const root = document.createElement('div');
    make_panel_frames(root, viz_state);
    const titles = [...root.querySelectorAll('.celldega-panel-title')];
    const weights = () => titles.map((title) => title.style.fontWeight);

    expect(titles.map((title) => title.textContent)).toEqual([
      'P1',
      'P2',
      'P3',
    ]);
    expect(weights()).toEqual(['600', '400', '400']);
    focused = 2;
    update_panel_titles(viz_state);
    expect(weights()).toEqual(['400', '400', '600']);
  });

  it('colors cells as the dataset is shown, with no copies or panel lines', () => {
    const viz_state = { ...make_viz_state(), ...make_dataset_state() };
    const cell_layer = make_cell_layer();
    const path_layer = { id: 'path-layer', props: {} };

    expect(panel_cell_layers(cell_layer, viz_state)).toEqual([cell_layer]);
    expect(panel_path_layers(path_layer, viz_state)).toEqual([path_layer]);
    expect(panel_info(viz_state)).toEqual([]);
    expect(panel_selections(viz_state)).toBeNull();
    expect(panel_of_categories(viz_state, ['L1-0'])).toBe(-1);
    expect(is_panel_attribute(viz_state, 'L1')).toBe(false);
    expect(panel_tooltip_html(viz_state, 0, 'panel-0', String)).toBe('');
  });
});

describe('panel colors', () => {
  it('colors each panel by its column', () => {
    const viz_state = make_viz_state();
    const infos = panel_info(viz_state);
    expect(infos.map(({ attr, count }) => [attr, count])).toEqual([
      ['L1', 2],
      ['L2', 3],
    ]);
    expect(infos[1].cell_cats).toEqual(['L2-0', 'L2-1', 'L2-1', 'L2-2']);

    const layers = panel_cell_layers(make_cell_layer(), viz_state);
    expect(layers.map((layer) => layer.id)).toEqual([
      'cell-layer::panel-0',
      'cell-layer::panel-1',
    ]);
    expect(fill_colors(layers[0])).toEqual([
      [...RED, 255],
      [...RED, 255],
      [...GREEN, 255],
      [...GREEN, 255],
    ]);
    expect(fill_colors(layers[1])).toEqual([
      [0, 0, 255, 255],
      [255, 255, 0, 255],
      [255, 255, 0, 255],
      [0, 255, 255, 255],
    ]);
  });

  it('shows the selected cells in every panel, each in its colors', () => {
    const viz_state = make_viz_state();
    viz_state.cats.selected_cats = ['L1-1'];
    const [l1, l2] = panel_cell_layers(make_cell_layer(), viz_state);
    const hidden = [0, 0, 0, 0];
    expect(fill_colors(l1)).toEqual([
      hidden,
      hidden,
      [...GREEN, 255],
      [...GREEN, 255],
    ]);
    expect(fill_colors(l2)).toEqual([
      hidden,
      hidden,
      [255, 255, 0, 255],
      [0, 255, 255, 255],
    ]);

    // A UMAP keeps the cells left out as a faint backdrop.
    viz_state.obs_store.umap_state.get = () => true;
    const [umap] = panel_cell_layers(make_cell_layer(), viz_state);
    expect(fill_colors(umap)[0]).toEqual([128, 128, 128, 16]);
  });

  it('shares the gene colors, and keeps copies for the same cells', () => {
    const viz_state = make_viz_state();
    const cell_layer = make_cell_layer();
    const first = panel_cell_layers(cell_layer, viz_state);
    // Redrawn (e.g. a zoom) with the same cell data: the same copies.
    const again = panel_cell_layers(cell_layer, viz_state);
    expect(again[1].props.data).toBe(first[1].props.data);

    viz_state.cats.cat = 'GENE1';
    const genes = panel_cell_layers(make_cell_layer(), viz_state);
    genes.forEach((layer, index) => {
      expect(layer.id).toBe(`cell-layer::panel-${index}`);
    });
    expect(genes[0].props.data).toBe(genes[1].props.data);
  });

  it('colors boundaries by each panel column, hidden as the selection hides them', () => {
    const viz_state = make_viz_state();
    viz_state.cats.hidden = new Set([0]);
    const path_layer = {
      id: 'path-layer-1',
      props: { updateTriggers: { getColor: ['shown'] } },
      clone: (props) => ({ id: props.id, props }),
    };
    const [l1, l2] = panel_path_layers(path_layer, viz_state);
    expect(l1.id).toBe('path-layer-1::panel-0');
    expect(l2.props.getColor(null, { index: 3 })).toEqual([0, 255, 255, 255]);
    expect(l1.props.getColor(null, { index: 3 })).toEqual([...GREEN, 255]);
    expect(l2.props.getColor(null, { index: 0 })).toEqual([0, 0, 0, 0]);
    expect(l2.props.updateTriggers.getColor[0]).toEqual(['shown']);
  });

  it('titles each panel with its column and category count', () => {
    const viz_state = make_viz_state();
    const root = document.createElement('div');
    make_panel_frames(root, viz_state);
    const titles = [...root.querySelectorAll('.celldega-panel-title')];
    expect(titles.map((title) => title.textContent)).toEqual(['L1', 'L2']);
    panel_cell_layers(make_cell_layer(), viz_state);
    expect(titles.map((title) => title.textContent)).toEqual([
      'L1 (2)',
      'L2 (3)',
    ]);
  });
});

describe('panel selections', () => {
  it('finds the panel whose column has the clicked categories', () => {
    const viz_state = make_viz_state();
    expect(panel_of_categories(viz_state, ['L2-1'])).toBe(1);
    expect(panel_of_categories(viz_state, ['L1-0'])).toBe(0);
    // Most of the names: a dendrogram cut across resolutions.
    expect(panel_of_categories(viz_state, ['L1-0', 'L2-0', 'L2-1'])).toBe(1);
    // A gene and a cluster (a matrix cell).
    expect(panel_of_categories(viz_state, ['GENE1', 'L2-2'])).toBe(1);
    expect(panel_of_categories(viz_state, ['GENE1'])).toBe(-1);
    expect(panel_of_categories({ ...viz_state, panels: null }, ['L2-1'])).toBe(
      -1
    );
    expect(is_panel_attribute(viz_state, 'L2')).toBe(true);
    expect(is_panel_attribute(viz_state, 'leiden')).toBe(false);
  });

  it('keeps the column shown when columns share category names', () => {
    const viz_state = make_viz_state({ attrs: ['A', 'B'] });
    viz_state.cats.inst_cell_attr = 'leiden';
    viz_state.cats.meta_cell_attr = ['A', 'B'];
    viz_state.cats.meta_cell = {
      a: ['0', '0'],
      b: ['0', '1'],
      c: ['1', '1'],
      d: ['1', '1'],
    };
    expect(panel_of_categories(viz_state, ['0'])).toBe(0);
    viz_state.cats.attribute = 'B';
    expect(panel_of_categories(viz_state, ['0'])).toBe(1);
  });

  it('shows the clicked panel column before a selection there', () => {
    const viz_state = make_viz_state();
    viz_state.show_cell_attribute = jest.fn();
    expect(show_panel_attribute(viz_state, 1)).toBe(true);
    expect(viz_state.show_cell_attribute).toHaveBeenCalledWith('L2');
    viz_state.show_cell_attribute.mockClear();
    // The clusters' column is already shown.
    expect(show_panel_attribute(viz_state, 0)).toBe(false);
    expect(show_panel_attribute(viz_state, -1)).toBe(false);
    expect(viz_state.show_cell_attribute).not.toHaveBeenCalled();
  });

  it('shows the panel a Clustergram click names, else the clusters', () => {
    const viz_state = make_viz_state();
    viz_state.show_cell_attribute = jest.fn();
    viz_state.show_clusters_attribute = jest.fn();
    expect(
      show_clicked_attribute(viz_state, 'col_label', { name: 'L2-1' })
    ).toBe(1);
    expect(viz_state.show_cell_attribute).toHaveBeenCalledWith('L2');
    expect(
      show_clicked_attribute(viz_state, 'col_dendro', {
        selected_names: ['L2-0', 'L2-2'],
      })
    ).toBe(1);
    expect(
      show_clicked_attribute(viz_state, 'mat_value', {
        row: { name: 'GENE1' },
        col: { name: 'L2-2' },
      })
    ).toBe(1);
    expect(viz_state.show_clusters_attribute).not.toHaveBeenCalled();

    // A gene names no panel's category.
    expect(
      show_clicked_attribute(viz_state, 'row_label', { name: 'GENE1' })
    ).toBe(-1);
    expect(viz_state.show_clusters_attribute).toHaveBeenCalledTimes(1);
    // Without panels, a click shows the clusters as before.
    expect(
      show_clicked_attribute({ ...viz_state, panels: null }, 'col_label', {
        name: 'L2-1',
      })
    ).toBe(-1);
    expect(viz_state.show_clusters_attribute).toHaveBeenCalledTimes(2);
  });

  it('lists every panel category of a hovered cell, the hovered panel in bold', () => {
    const viz_state = make_viz_state();
    const escape = (text) => String(text);
    expect(panel_tooltip_html(viz_state, 2, 'panel-1', escape)).toBe(
      '<div>L1: L1-1</div><div><b>L2: L2-1</b></div>'
    );
    expect(panel_tooltip_html(viz_state, -1, 'panel-1', escape)).toBe('');
  });

  it("titles a multiverse Yearbook's portraits as named, in the tooltip too", () => {
    const viz_state = make_viz_state();
    viz_state.panels = ini_panels(
      {
        entity: 'dataset',
        color: ['L1', 'L2'],
        color_labels: { L2: 'Leiden 2' },
      },
      'Xenium'
    );
    expect(viz_state.panels.labels).toEqual(['L1', 'Leiden 2']);
    // The attributes themselves still drive the coloring.
    expect(viz_state.panels.attrs).toEqual(['L1', 'L2']);
    viz_state.panels.titles = [{}, {}];
    update_panel_titles(viz_state);
    expect(viz_state.panels.titles.map((title) => title.textContent)).toEqual([
      'L1 (2)',
      'Leiden 2 (3)',
    ]);
    expect(panel_tooltip_html(viz_state, 2, 'panel-1', String)).toBe(
      '<div>L1: L1-1</div><div><b>Leiden 2: L2-1</b></div>'
    );
  });
});

describe('selections across panels', () => {
  const hidden = [0, 0, 0, 0];

  it('shows each panel its own categories of a consensus domain', () => {
    const viz_state = make_viz_state();
    // A dendrogram cut of a domain-by-domain overlap Clustergram.
    viz_state.cats.selected_cats = ['L1-0', 'L2-2'];
    expect(panel_selections(viz_state)).toEqual([
      new Set(['L1-0']),
      new Set(['L2-2']),
    ]);
    const [l1, l2] = panel_cell_layers(make_cell_layer(), viz_state);
    expect(fill_colors(l1)).toEqual([
      [...RED, 255],
      [...RED, 255],
      hidden,
      hidden,
    ]);
    expect(fill_colors(l2)).toEqual([
      hidden,
      hidden,
      hidden,
      [0, 255, 255, 255],
    ]);

    // A UMAP keeps each panel's other cells as a faint backdrop.
    viz_state.obs_store.umap_state.get = () => true;
    const [, umap] = panel_cell_layers(make_cell_layer(), viz_state);
    expect(fill_colors(umap)[0]).toEqual([128, 128, 128, 16]);
    expect(fill_colors(umap)[3]).toEqual([0, 255, 255, 255]);
  });

  it('keeps a selection within one attribute in every panel', () => {
    const viz_state = make_viz_state();
    viz_state.cats.selected_cats = ['L2-0', 'L2-1'];
    expect(panel_selections(viz_state)).toBeNull();

    // Names several attributes share (Leiden's '0', '1', ...) are one
    // attribute's selection; names no panel has all of span attributes.
    const infos = [
      { counts: [{ name: '0' }, { name: '1' }] },
      { counts: [{ name: '0' }, { name: '2' }] },
    ];
    viz_state.cats.selected_cats = ['0'];
    expect(panel_selections(viz_state, infos)).toBeNull();
    viz_state.cats.selected_cats = ['0', '1'];
    expect(panel_selections(viz_state, infos)).toBeNull();
    viz_state.cats.selected_cats = ['1', '2'];
    expect(panel_selections(viz_state, infos)).toEqual([
      new Set(['1']),
      new Set(['2']),
    ]);
  });

  it("leaves genes, highlighted cells and one panel's names alone", () => {
    const viz_state = make_viz_state();
    viz_state.cats.selected_cats = ['L2-2', 'GENE1'];
    expect(panel_selections(viz_state)).toBeNull();

    viz_state.cats.selected_cats = ['L1-0', 'L2-2'];
    viz_state.highlighted_cells = new Set(['a']);
    expect(panel_selections(viz_state)).toBeNull();
    viz_state.highlighted_cells = new Set();
    viz_state.cats.cat = 'GENE1';
    expect(panel_selections(viz_state)).toBeNull();
  });

  it('shows each panel the boundaries of its own categories', () => {
    const viz_state = make_viz_state();
    viz_state.cats.selected_cats = ['L1-0', 'L2-2'];
    const path_layer = {
      id: 'path-layer-1',
      props: { updateTriggers: { getColor: ['shown'] } },
      clone: (props) => ({ id: props.id, props }),
    };
    const [l1, l2] = panel_path_layers(path_layer, viz_state);
    expect(l1.props.getColor(null, { index: 0 })).toEqual([...RED, 255]);
    expect(l1.props.getColor(null, { index: 3 })).toEqual(hidden);
    expect(l2.props.getColor(null, { index: 0 })).toEqual(hidden);
    expect(l2.props.getColor(null, { index: 3 })).toEqual([0, 255, 255, 255]);
    expect(l2.props.updateTriggers.getColor[3]).toBe('L2-2');
  });
});

// Domains of two methods that reuse ids ('0', '1', ...), as spatial-domain
// algorithms do: L1 (the clusters) and L2 per cell.
const make_reused_ids_state = () => {
  const viz_state = make_viz_state();
  Object.assign(viz_state.cats, {
    meta_cell: {
      a: ['0', '0'],
      b: ['0', '1'],
      c: ['1', '1'],
      d: ['1', '2'],
    },
    cell_cats: ['0', '0', '1', '1'],
    color_dict_cluster: { 0: RED, 1: GREEN },
    cluster_counts: [
      { name: '0', value: 2 },
      { name: '1', value: 2 },
    ],
  });
  viz_state.model = {
    get: (name) =>
      name === 'cell_attr_colors'
        ? { L2: { 0: '#0000ff', 1: '#ffff00', 2: '#00ffff' } }
        : undefined,
  };
  return viz_state;
};

describe('sets from several sources (celldega.set.concat_sets)', () => {
  const hidden = [0, 0, 0, 0];

  it('splits a set name into its source and set', () => {
    expect(split_set_name('graphst::3')).toEqual({
      source: 'graphst',
      category: '3',
    });
    expect(split_set_name('a::b::c')).toEqual({
      source: 'a',
      category: 'b::c',
    });
    ['3', '::3', 'graphst::', '', null].forEach((name) =>
      expect(split_set_name(name)).toBeNull()
    );
  });

  it('finds the column a source names, exactly first', () => {
    const attrs = ['domain_leiden', 'domain_graphst', 'consensus', 'leiden'];
    expect(attribute_of_source(attrs, 'consensus')).toBe(2);
    expect(attribute_of_source(attrs, 'leiden')).toBe(3);
    expect(attribute_of_source(attrs, 'graphst')).toBe(1);
    expect(attribute_of_source(attrs, 'GraphST')).toBe(1);
    expect(attribute_of_source(attrs, 'Consensus')).toBe(2);
    expect(attribute_of_source(attrs, 'spagcn')).toBe(-1);
  });

  it("shows each source's sets in its own panel, though ids repeat", () => {
    const viz_state = make_reused_ids_state();
    viz_state.cats.selected_cats = ['L1::0', 'L2::2'];
    expect(panel_selections(viz_state)).toEqual([
      new Set(['0']),
      new Set(['2']),
    ]);
    const [l1, l2] = panel_cell_layers(make_cell_layer(), viz_state);
    expect(fill_colors(l1)).toEqual([
      [...RED, 255],
      [...RED, 255],
      hidden,
      hidden,
    ]);
    expect(fill_colors(l2)).toEqual([
      hidden,
      hidden,
      hidden,
      [0, 255, 255, 255],
    ]);
  });

  it("shows one source's set in its panel only", () => {
    const viz_state = make_reused_ids_state();
    viz_state.cats.inst_cell_attr = 'L0'; // neither panel shows the clusters
    viz_state.cats.selected_cats = ['L2::1'];
    expect(panel_selections(viz_state)).toEqual([new Set(), new Set(['1'])]);
    const [l1, l2] = panel_cell_layers(make_cell_layer(), viz_state);
    expect(fill_colors(l1)).toEqual([hidden, hidden, hidden, hidden]);
    expect(fill_colors(l2)).toEqual([
      hidden,
      [255, 255, 0, 255],
      [255, 255, 0, 255],
      hidden,
    ]);
    // The panel of a single source's sets is the one a click shows.
    expect(panel_of_categories(viz_state, ['L2::1'])).toBe(1);
    expect(panel_of_categories(viz_state, ['L1::0', 'L2::2'])).toBe(0);
  });

  it("keeps the clusters' panel whole when the sets are all elsewhere", () => {
    // The clusters (L1), e.g. consensus sets made from L2's and left out of
    // the Clustergram, stay the reference while L2's sets are selected.
    const viz_state = make_reused_ids_state();
    viz_state.cats.selected_cats = ['L2::1'];
    expect(panel_selections(viz_state)).toEqual([
      new Set(['0', '1']),
      new Set(['1']),
    ]);
    const [l1] = panel_cell_layers(make_cell_layer(), viz_state);
    expect(fill_colors(l1)).toEqual([
      [...RED, 255],
      [...RED, 255],
      [...GREEN, 255],
      [...GREEN, 255],
    ]);
    // A set of its own selects in it as in any panel.
    viz_state.cats.selected_cats = ['L1::1', 'L2::1'];
    expect(panel_selections(viz_state)).toEqual([
      new Set(['1']),
      new Set(['1']),
    ]);
  });

  it('matches sources to columns by name, case or `_<source>` ending', () => {
    const viz_state = make_reused_ids_state();
    viz_state.cats.selected_cats = ['l1::1', 'other::1', 'x_L2::0'];
    const infos = [
      { attr: 'domain_l1', counts: [{ name: '0' }, { name: '1' }] },
      { attr: 'domain_x_L2', counts: [{ name: '0' }] },
    ];
    // 'other::1' names no column, and no panel has it as a category.
    expect(panel_selections(viz_state, infos)).toEqual([
      new Set(['1']),
      new Set(['0']),
    ]);
  });

  it('shows the consensus sets a Clustergram track has for the selected sets', () => {
    const viz_state = make_reused_ids_state();
    const infos = [
      { attr: 'domain_a', counts: [{ name: '0' }, { name: '1' }] },
      { attr: 'domain_b', counts: [{ name: '1' }, { name: '2' }] },
      {
        attr: 'neighborhood',
        counts: [{ name: 'nbhd_1' }, { name: 'nbhd_2' }, { name: 'mixed' }],
      },
    ];
    // A dendrogram group of domains of two methods, paired with two
    // neighborhoods (and one with none, "Unknown" in the track).
    const names = ['a::0', 'b::1', 'b::2'];
    viz_state.cats.selected_cats = names;
    viz_state.cats.clicked_selection = {
      names,
      categories: {
        method: ['b', 'a'],
        neighborhood: ['nbhd_1', 'Unknown', 'nbhd_2'],
      },
    };
    // Each method its own domains, the neighborhoods' panel all of theirs.
    expect(panel_selections(viz_state, infos)).toEqual([
      new Set(['0']),
      new Set(['1', '2']),
      new Set(['nbhd_1', 'nbhd_2']),
    ]);

    // The clusters' panel too, which keeps all its cells without a track.
    viz_state.cats.inst_cell_attr = 'neighborhood';
    expect(panel_selections(viz_state, infos)[2]).toEqual(
      new Set(['nbhd_1', 'nbhd_2'])
    );
    viz_state.cats.clicked_selection = null;
    expect(panel_selections(viz_state, infos)[2]).toEqual(
      new Set(['nbhd_1', 'nbhd_2', 'mixed'])
    );

    // A track describes the selection it came with only.
    viz_state.cats.inst_cell_attr = 'L1';
    viz_state.cats.clicked_selection = {
      names,
      categories: { neighborhood: ['nbhd_1'] },
    };
    viz_state.cats.selected_cats = ['a::0'];
    expect(panel_selections(viz_state, infos)[2]).toEqual(new Set());
  });

  it('keeps whole only the panels of attributes the Clustergram does not compare', () => {
    // Clusterings at several resolutions, all in the Clustergram: a group of
    // sets from two of them leaves the others' panels empty, the clusters'
    // panel (the first resolution) too.
    const viz_state = make_reused_ids_state();
    viz_state.cats.inst_cell_attr = 'r1';
    const infos = [
      { attr: 'r1', counts: [{ name: '0' }, { name: '1' }] },
      { attr: 'r2', counts: [{ name: '0' }, { name: '1' }] },
      { attr: 'r3', counts: [{ name: '0' }, { name: '1' }, { name: '2' }] },
      { attr: 'cell_type', counts: [{ name: 'B' }, { name: 'T' }] },
    ];
    const names = ['r2::1', 'r3::2'];
    viz_state.cats.selected_cats = names;
    viz_state.cats.clicked_selection = {
      names,
      categories: {},
      sources: ['r1', 'r2', 'r3'],
    };
    expect(panel_selections(viz_state, infos)).toEqual([
      new Set(),
      new Set(['1']),
      new Set(['2']),
      new Set(['B', 'T']), // not compared: the reference
    ]);
    // A click that does not say keeps the clusters' panel whole, as before.
    viz_state.cats.clicked_selection.sources = null;
    expect(panel_selections(viz_state, infos)).toEqual([
      new Set(['0', '1']),
      new Set(['1']),
      new Set(['2']),
      new Set(),
    ]);
  });

  it("highlights the shown attribute's bars for its sets only", () => {
    const viz_state = make_reused_ids_state();
    const selected = ['L1::0', 'L2::2', 'L2::1'];
    expect(selected_bar_names(viz_state, selected)).toEqual(['0']);
    viz_state.cats.attribute = 'L2';
    expect(selected_bar_names(viz_state, selected)).toEqual(['2', '1']);
    // Without a grid, set names are cluster names like any other.
    viz_state.panels = null;
    expect(selected_bar_names(viz_state, selected)).toEqual(selected);
  });
});
