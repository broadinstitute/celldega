/* global require */

// Showing a Landscape's cells by another attribute: per-cell cell_attr columns
// (their own categories) or label sets naming clusters (display only, selections
// stay clusters), with the bar graph and the ▾ menu beside CELL.

const fs = require('fs');
const path = require('path');

const strip = (file) =>
  fs
    .readFileSync(path.join(__dirname, file), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');

// Just what cell_attributes.js uses of d3 and hexToRgb.
const SHIMS = `
  const d3 = {
    rgb: (color) => {
      const [r, g, b] = String(color).match(/\\d+/g).map(Number);
      return { r, g, b };
    },
    interpolateRainbow: (t) => \`rgb(\${Math.round(t * 200)}, 10, 20)\`,
  };
  const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.substr(i, 2), 16));
  const CONTROL_FONT_SIZE = '9px';
  const BAR_BOX_HEIGHT = 72;
  const BAR_BOX_HEIGHT_VARIABLE = '--celldega-bar-box-height';
`;

const api = new Function(
  `${SHIMS}
   ${strip('../global_variables/dataset_cells.js')}
  ${strip('../global_variables/cell_attributes.js')}
   ${strip('../ui/text_menu.js')}
   ${strip('../ui/cell_attribute_menu.js')}
   return { set_cell_attribute, cell_attribute_options, group_bar_data,
     clusters_of_bar, selected_bar_names, bar_name_of, reset_cell_attribute,
     make_cell_attribute_menu };`
)();

const RED = [255, 0, 0];
const GREEN = [0, 255, 0];
const BLUE = [0, 0, 255];

const make_viz_state = ({ label_sets = {}, meta_cell = false } = {}) => {
  const model_state = {
    label_sets,
    cell_attr_colors: { cell_type: { B: '#0000ff' } },
  };
  const cats = {
    inst_cell_attr: 'leiden',
    cell_names_array: ['a', 'b', 'c', 'd'],
    cell_cats: ['4', '4', '7', '9'],
    color_dict_cluster: { 4: RED, 7: GREEN, 9: BLUE },
    cluster_counts: [
      { name: '4', value: 2 },
      { name: '7', value: 1 },
      { name: '9', value: 1 },
    ],
    has_meta_cell: meta_cell,
    meta_cell_attr: meta_cell ? ['leiden', 'cell_type', 'color'] : [],
    meta_cell: meta_cell
      ? {
          a: ['4', 'B', '#f00'],
          b: ['4', 'T', '#f00'],
          c: ['7', 'B', '#0f0'],
          d: ['9', 'nan', '#00f'],
        }
      : {},
  };
  return {
    cats,
    model: {
      get: (key) => model_state[key],
      set: (key, value) => {
        model_state[key] = value;
      },
    },
  };
};

const CELL_TYPES = {
  cell_type: {
    labels: { 4: 'Goblet', 7: 'Goblet', 9: '' },
    colors: { Goblet: '#00ff00' },
  },
  clerk_cell_type: { labels: { 4: 'Enterocyte' } },
};

describe('label sets: clusters shown by their labels', () => {
  test('the menu offers the clusters, per-cell attributes and label sets', () => {
    const viz_state = make_viz_state({
      label_sets: CELL_TYPES,
      meta_cell: true,
    });
    expect(
      api.cell_attribute_options(viz_state).map((o) => [o.value, o.kind])
    ).toEqual([
      ['', null],
      ['cell_type', 'cell'], // a per-cell column wins over a set of that name
      ['clerk_cell_type', 'labels'],
    ]);
    // Without cell metadata the clusters are just "cluster".
    expect(api.cell_attribute_options(make_viz_state())[0].label).toBe(
      'cluster'
    );
  });

  test("a multiverse Yearbook's titles name its attributes in the menu", () => {
    const viz_state = make_viz_state({ meta_cell: true });
    viz_state.panels = {
      attrs: ['leiden', 'cell_type'],
      labels: ['Leiden 1', 'Cell types'],
    };
    expect(
      api.cell_attribute_options(viz_state).map((o) => [o.value, o.label])
    ).toEqual([
      ['', 'Leiden 1'],
      ['cell_type', 'Cell types'],
    ]);
    // Portraits of datasets have no attribute titles: the names as they are.
    viz_state.panels = { attrs: [], labels: ['P1', 'P2'] };
    expect(api.cell_attribute_options(viz_state).map((o) => o.label)).toEqual([
      'leiden',
      'cell_type',
    ]);
  });

  test('labeled clusters take their label color; bars group by label', () => {
    const viz_state = make_viz_state({ label_sets: CELL_TYPES });
    const colors = viz_state.cats.color_dict_cluster;
    const result = api.set_cell_attribute(viz_state, 'cell_type');
    expect(result).toEqual({ changed_categories: false });
    // In place: the bar graph and layers hold this object.
    expect(viz_state.cats.color_dict_cluster).toBe(colors);
    expect(colors[4]).toEqual([0, 255, 0]);
    expect(colors[7]).toEqual([0, 255, 0]);
    expect(colors[9]).toEqual(BLUE); // unlabeled ('') keeps its own color
    expect(colors.Goblet).toEqual([0, 255, 0]);
    // The cells keep their clusters.
    expect(viz_state.cats.cell_cats).toEqual(['4', '4', '7', '9']);
    expect(
      api.group_bar_data(viz_state, viz_state.cats.cluster_counts)
    ).toEqual([
      { name: 'Goblet', value: 3 },
      { name: '9', value: 1 },
    ]);
    expect(api.clusters_of_bar(viz_state, 'Goblet')).toEqual(['4', '7']);
    expect(api.selected_bar_names(viz_state, ['7', '9'])).toEqual([
      'Goblet',
      '9',
    ]);
  });

  test("a label without a color takes its first cluster's", () => {
    const viz_state = make_viz_state({ label_sets: CELL_TYPES });
    api.set_cell_attribute(viz_state, 'clerk_cell_type');
    expect(viz_state.cats.color_dict_cluster.Enterocyte).toEqual(RED);
    // Switching sets and back to the clusters restores their colors exactly.
    api.set_cell_attribute(viz_state, 'cell_type');
    api.set_cell_attribute(viz_state, '');
    expect(viz_state.cats.color_dict_cluster).toEqual({
      4: RED,
      7: GREEN,
      9: BLUE,
    });
    expect(api.group_bar_data(viz_state, [{ name: '4', value: 2 }])).toEqual([
      { name: '4', value: 2 },
    ]);
  });

  test('unknown attributes are refused', () => {
    expect(() => api.set_cell_attribute(make_viz_state(), 'nope')).toThrow(
      'unknown cell attribute: nope'
    );
  });
});

describe('per-cell attributes (cell_attr columns)', () => {
  test('replace the categories, counts and colors; the clusters come back', () => {
    const viz_state = make_viz_state({ meta_cell: true });
    const { cats } = viz_state;
    expect(api.set_cell_attribute(viz_state, 'cell_type')).toEqual({
      changed_categories: true,
    });
    expect(cats.cell_cats).toEqual(['B', 'T', 'B', 'N.A.']);
    expect(cats.inst_cell_attr).toBe('cell_type');
    expect(cats.cluster_counts[0]).toEqual({ name: 'B', value: 2 });
    expect(cats.color_dict_cluster.B).toEqual(BLUE); // from cell_attr_colors
    expect(cats.color_dict_cluster.T).toHaveLength(3); // a palette color
    expect(cats.color_dict_cluster[4]).toBeUndefined();
    // The clusters' name returns to them.
    expect(api.set_cell_attribute(viz_state, 'leiden')).toEqual({
      changed_categories: true,
    });
    expect(cats.cell_cats).toEqual(['4', '4', '7', '9']);
    expect(cats.inst_cell_attr).toBe('leiden');
    expect(cats.color_dict_cluster[4]).toEqual(RED);
  });

  test('reset (new data) forgets the kept clusters', () => {
    const viz_state = make_viz_state({ meta_cell: true });
    api.set_cell_attribute(viz_state, 'cell_type');
    api.reset_cell_attribute(viz_state.cats);
    expect(viz_state.cats.base).toBeNull();
    expect(viz_state.cats.attribute).toBe('');
    expect(viz_state.cats.inst_cell_attr).toBe('leiden');
  });
});

// One AnnData describing several datasets shown together (a group landscape,
// or a Yearbook's portraits of datasets): their rows come grouped by dataset
// (global_variables/dataset_cells.js), and the Landscape's own are the focused
// dataset's.
describe('a per-cell attribute over several datasets', () => {
  // The first dataset has B and T cells, the second NK and Mono: no category
  // in common. Cell x of the first has no row.
  const GROUPS = [
    { a: ['4', 'B'], b: ['4', 'T'], c: ['7', 'B'] },
    { a: ['1', 'NK'], b: ['1', 'NK'], c: ['2', 'Mono'], d: ['2', 'NK'] },
  ];
  const NAMES = [
    ['a', 'b', 'c', 'x'],
    ['a', 'b', 'c', 'd'],
  ];
  // Colors given for one category of each dataset.
  const GIVEN = { cell_type: { B: '#0000ff', Mono: '#00ff00' } };

  // The Landscape with dataset `focus` in focus, as switch_dataset leaves it.
  const make_grouped = (focus, { groups = GROUPS, given = GIVEN } = {}) => {
    const model_state = { label_sets: {}, cell_attr_colors: given };
    const viz_state = {
      cells_by_dataset: { meta_cell: groups },
      cats: {
        inst_cell_attr: 'leiden',
        color_dict_cluster: { 1: RED, 2: GREEN, 4: BLUE, 7: RED },
        has_meta_cell: true,
        meta_cell_attr: ['leiden', 'cell_type'],
      },
      model: { get: (key) => model_state[key] },
    };
    const show = (index) => {
      api.reset_cell_attribute(viz_state.cats);
      Object.assign(viz_state.cats, {
        cell_names_array: NAMES[index],
        meta_cell: groups[index],
        cell_cats: NAMES[index].map(
          (name) => groups[index][name]?.[0] ?? 'N.A.'
        ),
        cluster_counts: [],
      });
    };
    show(focus);
    return { viz_state, show };
  };

  test("colors cover every dataset's categories, given or not", () => {
    const { viz_state } = make_grouped(0);
    api.set_cell_attribute(viz_state, 'cell_type');
    const colors = viz_state.cats.color_dict_cluster;

    // Given colors, for a category of this dataset and one only the other has.
    expect(colors.B).toEqual(BLUE);
    expect(colors.Mono).toEqual(GREEN);
    // The others by their rank over all the datasets (NK 3, B 2, Mono 1, T 1),
    // of four categories: evenly spaced hues.
    expect(colors.NK).toEqual([0, 10, 20]);
    expect(colors.T).toEqual([150, 10, 20]);
    // Cells without a row are gray, not ranked.
    expect(colors['N.A.']).toEqual([128, 128, 128]);
    expect(Object.keys(colors).sort()).toEqual([
      'B',
      'Mono',
      'N.A.',
      'NK',
      'T',
    ]);
  });

  test('counts stay those of the dataset in focus', () => {
    const { viz_state, show } = make_grouped(0);
    api.set_cell_attribute(viz_state, 'cell_type');
    expect(viz_state.cats.cell_cats).toEqual(['B', 'T', 'B', 'N.A.']);
    expect(viz_state.cats.cluster_counts).toEqual([
      { name: 'B', value: 2 },
      { name: 'T', value: 1 },
      { name: 'N.A.', value: 1 },
    ]);

    show(1);
    api.set_cell_attribute(viz_state, 'cell_type');
    expect(viz_state.cats.cluster_counts).toEqual([
      { name: 'NK', value: 3 },
      { name: 'Mono', value: 1 },
    ]);
  });

  test('a category keeps its color whichever dataset is in focus', () => {
    const { viz_state, show } = make_grouped(0);
    api.set_cell_attribute(viz_state, 'cell_type');
    const first = { ...viz_state.cats.color_dict_cluster };

    // The focus moves on (the clusters are shown again), then the attribute.
    show(1);
    expect(viz_state.cats.attribute).toBe('');
    api.set_cell_attribute(viz_state, 'cell_type');
    expect(viz_state.cats.color_dict_cluster).toEqual(first);

    // The same in a Landscape that opened on the other dataset.
    const other = make_grouped(1).viz_state;
    api.set_cell_attribute(other, 'cell_type');
    expect(other.cats.color_dict_cluster).toEqual(first);
    // And back to the clusters, and to the attribute again.
    api.set_cell_attribute(other, '');
    api.set_cell_attribute(other, 'cell_type');
    expect(other.cats.color_dict_cluster).toEqual(first);
  });

  test('without given colors every category still has one, in a fixed order', () => {
    const { viz_state } = make_grouped(1, { given: {} });
    api.set_cell_attribute(viz_state, 'cell_type');
    // NK 3, B 2, then Mono before T (as many cells each: by name).
    expect(viz_state.cats.color_dict_cluster).toEqual({
      NK: [0, 10, 20],
      B: [50, 10, 20],
      Mono: [100, 10, 20],
      T: [150, 10, 20],
      'N.A.': [128, 128, 128],
    });
  });

  test('values missing from rows are a category of their own', () => {
    const groups = [{ a: ['4', 'B'] }, { a: ['1', 'nan'], b: ['1', null] }];
    const { viz_state } = make_grouped(0, {
      groups,
      given: { cell_type: { 'N.A.': '#ff0000' } },
    });
    api.set_cell_attribute(viz_state, 'cell_type');
    // Its given color, as any category's.
    expect(viz_state.cats.color_dict_cluster['N.A.']).toEqual(RED);
    expect(Object.keys(viz_state.cats.color_dict_cluster).sort()).toEqual([
      'B',
      'N.A.',
    ]);
  });

  test("one dataset's rows rank its own categories, as before", () => {
    const viz_state = make_viz_state({ meta_cell: true });
    api.set_cell_attribute(viz_state, 'cell_type');
    // B 2, T 1, N.A. 1 (a cell without a value), in the cells' order.
    expect(viz_state.cats.color_dict_cluster).toEqual({
      B: BLUE,
      T: [67, 10, 20],
      'N.A.': [133, 10, 20],
    });
  });
});

describe('the attribute menu under CELL', () => {
  // A column: the row of the CELL button and slider, then the cell bars.
  const make_menu = (viz_state) => {
    const column = document.createElement('div');
    const row = document.createElement('div');
    const cell = document.createElement('div');
    cell.textContent = 'CELL';
    row.appendChild(cell);
    const bars = document.createElement('div');
    column.append(row, bars);
    const picks = [];
    const menu = api.make_cell_attribute_menu(viz_state, cell, (name) =>
      picks.push(name)
    );
    return {
      column,
      row,
      bars,
      menu,
      picks,
      label: menu.element.querySelector('.cell_attribute_label'),
      select: menu.element.querySelector('select'),
    };
  };

  test('hidden with only the clusters; names the one shown once there are more', () => {
    const viz_state = make_viz_state();
    const { row, bars, menu, label, select } = make_menu(viz_state);
    // Under the CELL row, above the bars.
    expect(row.nextSibling).toBe(menu.element);
    expect(menu.element.nextSibling).toBe(bars);
    expect(menu.element.style.display).toBe('none');
    viz_state.model.set('label_sets', CELL_TYPES);
    menu.update();
    expect(menu.element.style.display).toBe('flex');
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'cluster',
      'cell_type',
      'clerk_cell_type',
    ]);
    expect(label.textContent).toBe('cluster');
    expect(label.nextSibling.textContent).toBe('▾');
    api.set_cell_attribute(viz_state, 'cell_type');
    menu.update();
    expect(label.textContent).toBe('cell_type');
  });

  test('the cell bars give up its height while it shows', () => {
    const viz_state = make_viz_state();
    const { column, menu } = make_menu(viz_state);
    const height = () =>
      column.style.getPropertyValue('--celldega-bar-box-height');
    expect(height()).toBe(''); // only the clusters: the bars' own height
    viz_state.model.set('label_sets', CELL_TYPES);
    menu.update();
    expect(height()).toBe('60px');
    viz_state.model.set('label_sets', {});
    menu.update();
    expect(height()).toBe('');
  });

  test('after the CELL button while its row is not yet in a column', () => {
    const viz_state = make_viz_state();
    const row = document.createElement('div');
    const cell = document.createElement('div');
    row.appendChild(cell);
    const menu = api.make_cell_attribute_menu(viz_state, cell, () => {});
    expect(cell.nextSibling).toBe(menu.element);
  });

  test('picking calls back and keeps showing the current choice', () => {
    const viz_state = make_viz_state({ label_sets: CELL_TYPES });
    const { select, picks } = make_menu(viz_state);
    select.value = 'cell_type';
    select.dispatchEvent(new Event('change'));
    expect(picks).toEqual(['cell_type']);
    expect(select.value).toBe(''); // until the switch lands
    api.set_cell_attribute(viz_state, 'cell_type');
    select.dispatchEvent(new Event('change'));
    expect(select.title).toContain('cell_type');
  });
});

describe('clicking a label bar selects its clusters', () => {
  const bar_plot = new Function(
    `${SHIMS}
     const update_cat = (cats, cat) => { cats.cat = cat; };
     const update_selected_cats = (cats, next, obs_store) => {
       cats.reset_cat =
         next.length === cats.selected_cats.length &&
         next.every((value, index) => value === cats.selected_cats[index]);
       cats.selected_cats = cats.reset_cat ? [] : next;
       obs_store.selected_cats.set(cats.selected_cats);
     };
     const noop = () => {};
     const update_selected_genes = noop;
     const new_toggle_cell_layer_visibility = noop;
     const refresh_nbhd_cloud_cluster_cells = noop;
     const refresh_nbhd_cloud_gene_cells = noop;
     const apply_nbhd_cloud_slice_filter = noop;
     const select_nbhd_cloud_gene = noop;
     const toggle_nbhd_cloud_cluster_selection = noop;
     const toggle_trx_layer_visibility = noop;
     const toggle_slider = noop;
     const refresh_layer = noop;
     const register_ui_cleanup = noop;
     const make_gene_hover_tooltip = () => ({});
     const escape_html = (value) => String(value ?? '');
     ${strip('../global_variables/dataset_cells.js')}
  ${strip('../global_variables/cell_attributes.js')}
     ${strip('../ui/bar_plot.js')}
     return { bar_callback_cat, cluster_bar_tooltip_html, set_cell_attribute };`
  )();

  test('one click: all of them; again: none; shift-click adds the group', () => {
    const viz_state = make_viz_state({ label_sets: CELL_TYPES });
    const bars = { selectAll: () => ({ style: () => {} }) };
    Object.assign(viz_state, {
      genes: { svg_bar_gene: bars },
      sliders: {},
      nbhd: {},
      obs_store: {
        deck_check: { get: () => ({}), set: () => {} },
        selected_cats: { set: () => {} },
      },
    });
    Object.assign(viz_state.cats, {
      cat: 'cluster',
      selected_cats: [],
      svg_bar_cluster: bars,
    });
    bar_plot.set_cell_attribute(viz_state, 'cell_type');
    const click = (name, shiftKey = false) =>
      bar_plot.bar_callback_cat({ shiftKey }, { name }, null, {}, viz_state);
    click('Goblet');
    expect(viz_state.cats.selected_cats).toEqual(['4', '7']);
    click('Goblet');
    expect(viz_state.cats.selected_cats).toEqual([]);
    click('9');
    click('Goblet', true);
    expect(viz_state.cats.selected_cats).toEqual(['9', '4', '7']);
    click('Goblet', true);
    expect(viz_state.cats.selected_cats).toEqual(['9']);
    // Its tooltip names the clusters.
    expect(
      bar_plot.cluster_bar_tooltip_html(
        { name: 'Goblet', value: 3 },
        { clusters: ['4', '7'] }
      )
    ).toContain('clusters: 4, 7');
  });
});

describe('the cell tooltip names the attribute shown', () => {
  const { make_tooltip, set_cell_attribute } = new Function(
    `${SHIMS}
     const escape_html = (value) => String(value ?? '').replace(/</g, '&lt;');
     const gene_info_tooltip_html = () => '';
     const refresh_gene_tooltip_async = () => {};
     const has_uniprot_info = () => false;
     const get_point_cloud_source_index = (viz_state, index) => index;
     const is_cluster_color_mode = (cats) => !cats.cat || cats.cat === 'cluster';
     // No Yearbook portraits by attribute here.
     const attribute_panels = () => null;
     ${strip('../global_variables/dataset_cells.js')}
  ${strip('../global_variables/cell_attributes.js')}
     ${strip('../deck-gl/utils/tooltips.js')}
     return { make_tooltip, set_cell_attribute };`
  )();
  const hover = (viz_state, index) => {
    viz_state.root ??= document.createElement('div');
    return make_tooltip(viz_state, { index, layer: { id: 'cell-layer-x' } })
      ?.html;
  };

  test('clusters: just the cluster', () => {
    const html = hover(make_viz_state({ label_sets: CELL_TYPES }), 0);
    expect(html).toContain('cell: a');
    expect(html).toContain('cluster: 4');
    expect(html).not.toContain('cell_type');
  });

  test('a label set: its label (or unlabeled), then the cluster', () => {
    const viz_state = make_viz_state({ label_sets: CELL_TYPES });
    set_cell_attribute(viz_state, 'cell_type');
    expect(hover(viz_state, 2)).toContain(
      '<div>cell_type: Goblet</div><div>cluster: 7</div>'
    );
    expect(hover(viz_state, 3)).toContain('cell_type: <i>unlabeled</i>');
  });

  test("a per-cell attribute: its value, then the cell's cluster", () => {
    const viz_state = make_viz_state({ meta_cell: true });
    set_cell_attribute(viz_state, 'cell_type');
    expect(hover(viz_state, 1)).toContain(
      '<div>cell_type: T</div><div>cluster: 4</div>'
    );
  });
});
