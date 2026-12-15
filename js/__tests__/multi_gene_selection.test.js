/* global require */

// Multi-gene selection: the 20-gene cap (keeping the highest-expressed genes),
// summed expression for cell opacity, comma-separated search with
// autocomplete after the last comma, and shift-click on gene bars.

const fs = require('fs');
const path = require('path');

const read_stripped = (rel_path) =>
  fs
    .readFileSync(path.join(__dirname, rel_path), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export (const |function )/gm, '$1');

const load = (rel_path, shims, names, extra_args = {}) => {
  const code = `${shims}\n${read_stripped(rel_path)}\nmodule.exports = { ${names.join(', ')} };`;
  const module = { exports: {} };
  new Function('module', 'exports', ...Object.keys(extra_args), code)(
    module,
    module.exports,
    ...Object.values(extra_args)
  );
  return module.exports;
};

const make_observable = (initial) => {
  let value = initial;
  const subscribers = new Set();
  return {
    get: () => value,
    set: (next) => {
      if (value !== next) {
        value = next;
        subscribers.forEach((fn) => fn(value));
      }
    },
    subscribe: (fn) => {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
  };
};

describe('select_genes', () => {
  let mod;
  const expression_calls = [];
  const control = { applied: true, pending: null };

  beforeAll(() => {
    const shims = `
      const update_cat = (cats, cat) => { cats.cat = cat; };
      const force_set_selected_cats = (cats, selected) => { cats.selected_cats = selected; };
      const force_set_selected_genes = (genes, selected, obs_store) => {
        genes.selected_genes = selected;
        obs_store.selected_genes.set(selected);
      };
      const update_cell_exp_array = async (cats, genes, base_url, gene_list) => {
        expression_calls.push(gene_list);
        if (control.pending) await control.pending;
        return control.applied;
      };
      ${read_stripped('../global_variables/gene_comparison.js')}
    `;
    mod = load(
      '../global_variables/select_genes.js',
      shims,
      [
        'MAX_SELECTED_GENES',
        'limit_gene_selection',
        'is_current_gene_load',
        'select_genes',
      ],
      { expression_calls, control }
    );
  });

  beforeEach(() => {
    expression_calls.length = 0;
    control.applied = true;
    control.pending = null;
  });

  const gene_names = Array.from({ length: 30 }, (_, i) => `G${i}`);
  // G29 has the highest mean, G0 the lowest.
  const meta_gene = Object.fromEntries(
    gene_names.map((gene, i) => [gene, { mean: i, max: 10 }])
  );

  it('drops unknown and duplicate genes', () => {
    expect(
      mod.limit_gene_selection(['G1', 'nope', 'G1', 'G2'], {
        gene_names,
        meta_gene,
      })
    ).toEqual({ selected: ['G1', 'G2'], total: 2 });
  });

  it('keeps the highest-expressed genes over the cap, in their order', () => {
    const { selected, total } = mod.limit_gene_selection(gene_names, {
      gene_names,
      meta_gene,
    });
    expect(total).toBe(30);
    expect(selected).toHaveLength(mod.MAX_SELECTED_GENES);
    expect(selected[0]).toBe('G10');
    expect(selected.at(-1)).toBe('G29');
  });

  const make_viz_state = () => ({
    cats: { selected_cats: [] },
    genes: { gene_names, meta_gene, selected_genes: [] },
    obs_store: {
      deck_check: make_observable({}),
      selected_genes: make_observable([]),
    },
    seg: { version: 'default' },
  });

  it('loads the summed expression before setting the cell categories', async () => {
    const viz_state = make_viz_state();
    await mod.select_genes(viz_state, ['G3', 'G4']);
    expect(expression_calls).toEqual([['G3', 'G4']]);
    expect(viz_state.genes.selected_genes).toEqual(['G3', 'G4']);
    expect(viz_state.cats.selected_cats).toEqual(['G3', 'G4']);
    expect(viz_state.cats.cat).toBe('G3 + G4');
  });

  it('records the requested count only for a capped selection', async () => {
    const viz_state = make_viz_state();
    await mod.select_genes(viz_state, gene_names);
    const subset = viz_state.genes.gene_subset;
    expect(subset.total).toBe(30);
    expect(subset.genes).toBe(viz_state.genes.selected_genes);
  });

  it('returns to cluster coloring without loading expression', async () => {
    const viz_state = make_viz_state();
    await mod.select_genes(viz_state, []);
    expect(expression_calls).toHaveLength(0);
    expect(viz_state.cats.cat).toBe('cluster');
    expect(viz_state.cats.selected_cats).toEqual([]);
  });

  it('leaves the categories to a newer selection that replaced it', async () => {
    const viz_state = make_viz_state();
    control.applied = false;
    viz_state.cats.selected_cats = ['previous'];
    await mod.select_genes(viz_state, ['G1']);
    expect(viz_state.cats.selected_cats).toEqual(['previous']);
  });

  const hold_expression = () => {
    let release;
    control.pending = new Promise((resolve) => {
      release = resolve;
    });
    return () => release();
  };

  it('leaves a cluster clicked while the expression loads selected', async () => {
    const viz_state = make_viz_state();
    const release = hold_expression();
    const loading = mod.select_genes(viz_state, ['G1']);

    // A cluster bar click (update_cat + update_selected_cats).
    viz_state.cats.cat = 'cluster';
    viz_state.cats.selected_cats = ['3'];
    release();
    await loading;
    expect(viz_state.cats.cat).toBe('cluster');
    expect(viz_state.cats.selected_cats).toEqual(['3']);
  });

  it('compares two or more genes: distinct colors, set before subscribers run', async () => {
    const viz_state = make_viz_state();
    viz_state.genes.g_nameMapping = { G1: 1, G2: 2 };
    const seen = [];
    viz_state.obs_store.selected_genes.subscribe(() =>
      seen.push(viz_state.genes.comparison)
    );
    await mod.select_genes(viz_state, ['G1', 'G2']);
    const { comparison, comparison_colors } = viz_state.genes;
    expect(comparison.genes).toEqual(['G1', 'G2']);
    expect(comparison.filter).toBe(true);
    expect(comparison.colors.G1).not.toEqual(comparison.colors.G2);
    expect(comparison_colors[1]).toBe(comparison.colors.G1);
    expect(seen).toEqual([comparison]);

    await mod.select_genes(viz_state, ['G1', 'G2'], { filter_bars: false });
    expect(viz_state.genes.comparison.filter).toBe(false);
    // One gene keeps its own color.
    await mod.select_genes(viz_state, ['G1']);
    expect(viz_state.genes.comparison).toBeNull();
    expect(viz_state.genes.comparison_colors).toBeNull();
  });

  it('treats a load as current only while nothing replaced it', () => {
    expect(mod.is_current_gene_load({ cat: 'G1' }, true, 'G1')).toBe(true);
    // A newer load replaced it.
    expect(mod.is_current_gene_load({ cat: 'G1' }, false, 'G1')).toBe(false);
    // A cluster click or cleared selection changed cats.cat.
    expect(mod.is_current_gene_load({ cat: 'cluster' }, true, 'G1')).toBe(
      false
    );
  });

  it('stays cleared when cleared while the expression loads', async () => {
    const viz_state = make_viz_state();
    const release = hold_expression();
    const loading = mod.select_genes(viz_state, ['G1']);

    await mod.select_genes(viz_state, []);
    release();
    await loading;
    expect(viz_state.cats.cat).toBe('cluster');
    expect(viz_state.cats.selected_cats).toEqual([]);
    expect(viz_state.genes.selected_genes).toEqual([]);
  });
});

describe('update_cell_exp_array with several genes', () => {
  const expression = {
    A: { cell_names: ['a', 'b'], cell_exp: [4, 1] },
    B: { cell_names: ['b', 'c'], cell_exp: [1, 2] },
  };
  const gate = { pending: null };
  const fetched = [];
  let update_cell_exp_array;
  let rescale_cell_exp_array;
  let cell_exp_display_max;
  let expression_bytes;
  let expression_key;
  let raw_expression_max;

  beforeAll(() => {
    const shims = `
      const options = { fetch: {} };
      const fetch_arrow_table = async (url) => {
        fetched.push(url);
        if (gate.pending) await gate.pending;
        return url;
      };
      const getGeneExpressionColumns = (table, gene) => expression[gene];
    `;
    ({
      update_cell_exp_array,
      rescale_cell_exp_array,
      cell_exp_display_max,
      expression_bytes,
      expression_key,
      raw_expression_max,
    } = load(
      '../global_variables/cell_exp_array.js',
      shims,
      [
        'update_cell_exp_array',
        'rescale_cell_exp_array',
        'cell_exp_display_max',
        'expression_bytes',
        'expression_key',
        'raw_expression_max',
      ],
      { expression, gate, fetched }
    ));
  });

  const make_cats = () => ({
    cell_names_array: ['a', 'b', 'c'],
    cell_name_to_index_map: new Map([
      ['a', 0],
      ['b', 1],
      ['c', 2],
    ]),
    meta_cell_id_set: null,
  });
  const genes = { meta_gene: { A: { max: 4 }, B: { max: 2 } } };
  const byte = (value, max) =>
    Math.round((Math.log1p(value) / Math.log1p(max)) * 255);

  it('sums raw expression and scales by the largest sum', async () => {
    const cats = make_cats();
    const applied = await update_cell_exp_array(
      cats,
      genes,
      '/data',
      ['A', 'B'],
      'default',
      false
    );
    expect(applied).toBe(true);
    // Sums: a = 4, b = 1 + 1 = 2, c = 2; largest sum = 4.
    expect(Array.from(cats.cell_exp_array)).toEqual([
      255,
      byte(2, 4),
      byte(2, 4),
    ]);
  });

  it('rescales from kept raw values when the opacity scale changes', async () => {
    const cats = make_cats();
    await update_cell_exp_array(
      cats,
      genes,
      '/data',
      ['A', 'B'],
      'default',
      false
    );
    // Full opacity at half the max sum (4 * 0.5 = 2): b and c saturate.
    cats.cell_exp_scale = 0.5;
    rescale_cell_exp_array(cats);
    expect(Array.from(cats.cell_exp_array)).toEqual([255, 255, 255]);
    cats.cell_exp_scale = 1;
    rescale_cell_exp_array(cats);
    expect(Array.from(cats.cell_exp_array)).toEqual([
      255,
      byte(2, 4),
      byte(2, 4),
    ]);
  });

  it('keeps a single gene scaled by its meta_gene max', async () => {
    const cats = make_cats();
    await update_cell_exp_array(cats, genes, '/data', 'B', 'default', false);
    expect(Array.from(cats.cell_exp_array)).toEqual([0, byte(1, 2), 255]);
  });

  it('scales by the max datasets drawn together share, when there is one', async () => {
    const cats = make_cats();
    await update_cell_exp_array(cats, genes, '/data', 'B', 'default', false);
    // Alone: its own max, as stored for the gene.
    expect(cell_exp_display_max(cats)).toBe(2);

    // Beside a dataset reaching 20 (viz/landscape_datasets.js).
    let shared = 20;
    cats.shared_cell_exp_max = () => shared;
    rescale_cell_exp_array(cats);
    expect(cell_exp_display_max(cats)).toBe(20);
    expect(Array.from(cats.cell_exp_array)).toEqual([
      0,
      byte(1, 20),
      byte(2, 20),
    ]);
    // The TRX slider scales the shared max, as it does a dataset's own.
    cats.cell_exp_scale = 0.5;
    rescale_cell_exp_array(cats);
    expect(Array.from(cats.cell_exp_array)).toEqual([
      0,
      byte(1, 10),
      byte(2, 10),
    ]);

    // No dataset's expression known yet: its own max again.
    shared = null;
    expect(cell_exp_display_max(cats)).toBe(1);
    // No expression in any dataset: nothing is drawn.
    shared = 0;
    rescale_cell_exp_array(cats);
    expect(Array.from(cats.cell_exp_array)).toEqual([0, 0, 0]);
  });

  it('records the dataset its expression is of', async () => {
    const cats = make_cats();
    await update_cell_exp_array(cats, genes, '/data', ['A'], 'default', false);
    expect(cats.cell_exp_url).toBe('/data');
    expect(cats.cell_exp_genes).toEqual(['A']);
    await update_cell_exp_array(cats, genes, '/other', ['A'], 'default', false);
    expect(cats.cell_exp_url).toBe('/other');
  });

  it('makes opacity bytes from raw values, for the cells included', () => {
    const raw = new Float64Array([0, 10, 100, 1000]);
    expect(Array.from(expression_bytes(raw, [1, 1, 1, 1], 100))).toEqual([
      0,
      byte(10, 100),
      255,
      255,
    ]);
    expect(Array.from(expression_bytes(raw, [1, 0, 1, 0], 100))).toEqual([
      0, 0, 255, 0,
    ]);
    // No max to scale by: no opacity, and no NaN.
    expect(Array.from(expression_bytes(raw, [1, 1, 1, 1], 0))).toEqual([
      0, 0, 0, 0,
    ]);
    expect(raw_expression_max(raw)).toBe(1000);
    expect(raw_expression_max(new Float64Array(3))).toBe(0);
    expect(raw_expression_max(null)).toBe(0);
  });

  it('keys an expression array by the genes it sums, in order', () => {
    expect(expression_key(['A', 'B'])).not.toBe(expression_key(['AB']));
    expect(expression_key(['A', 'B'])).not.toBe(expression_key(['B', 'A']));
    expect(expression_key(['A'])).toBe(expression_key(['A']));
    expect(expression_key([])).toBe('');
    expect(expression_key(undefined)).toBe('');
  });

  it('keeps one expression cache per widget', async () => {
    fetched.length = 0;
    const cats = make_cats();
    await update_cell_exp_array(cats, genes, '/data', ['A'], 'default', false);
    // Adding a gene fetches only the new one.
    await update_cell_exp_array(
      cats,
      genes,
      '/data',
      ['A', 'B'],
      'default',
      false
    );
    expect(fetched).toEqual(['/data/cbg/A.parquet', '/data/cbg/B.parquet']);

    // Another widget (e.g. after the files were rewritten) reads them afresh.
    await update_cell_exp_array(
      make_cats(),
      genes,
      '/data',
      ['A'],
      'default',
      false
    );
    expect(fetched).toHaveLength(3);
  });

  it('ignores a load that a newer request replaced', async () => {
    const cats = make_cats();
    let release;
    gate.pending = new Promise((resolve) => {
      release = resolve;
    });
    // Different base URL, so this load isn't served from the cache.
    const older = update_cell_exp_array(
      cats,
      genes,
      '/other',
      ['A'],
      'default',
      false
    );
    gate.pending = null;
    await update_cell_exp_array(cats, genes, '/data', ['B'], 'default', false);
    release();
    expect(await older).toBe(false);
    expect(Array.from(cats.cell_exp_array)).toEqual([0, byte(1, 2), 255]);
  });
});

describe('comma-separated gene search', () => {
  let search;

  beforeAll(() => {
    const shims = `
      const select_nbhd_cloud_gene = async () => {};
      const get_uniprot_info = () => undefined;
      const request_uniprot_info = async () => undefined;
      const update_cat = () => {};
      const select_genes = async () => {};
      const update_selected_genes = () => {};
      const sync_nbhd_cloud_opacity_sliders = () => {};
      const refresh_layer = () => {};
      const contain_scroll = () => {};
      const escape_html = (value) => String(value);
      const is_gene_axis = () => true;
      const set_gene_search_input = () => {};
    `;
    search = load('../ui/gene_search.js', shims, [
      'parse_gene_query',
      'resolve_gene_tokens',
      'genes_for_enter',
      'gene_suggestions',
    ]);
  });

  const gene_names = ['NPHS1', 'NPHS2', 'PODXL', 'ACE', 'ACE2', 'CLU'];
  const lookup = new Map(gene_names.map((gene) => [gene.toLowerCase(), gene]));

  it('splits on commas and ignores blanks', () => {
    expect(search.parse_gene_query(' NPHS1 , nphs2,, ')).toEqual([
      'NPHS1',
      'nphs2',
    ]);
    expect(search.parse_gene_query('')).toEqual([]);
  });

  it('resolves tokens case-insensitively and flags incomplete ones', () => {
    expect(search.resolve_gene_tokens(['nphs1', 'PODXL'], lookup)).toEqual({
      genes: ['NPHS1', 'PODXL'],
      complete: true,
    });
    expect(search.resolve_gene_tokens(['NPHS1', 'POD'], lookup)).toEqual({
      genes: ['NPHS1'],
      complete: false,
    });
  });

  it('applies what resolves on Enter, keeping the selection for a typo', () => {
    expect(search.genes_for_enter(['NPHS1', 'nope'], lookup)).toEqual([
      'NPHS1',
    ]);
    expect(search.genes_for_enter(['NPSH1'], lookup)).toBeNull();
    // A cleared box still clears the selection.
    expect(search.genes_for_enter([], lookup)).toEqual([]);
  });

  it('uses the full gene list until a comma is typed', () => {
    expect(search.gene_suggestions('NPH', gene_names)).toBeNull();
  });

  it('autocompletes the gene after the last comma', () => {
    expect(search.gene_suggestions('NPHS1, ac', gene_names)).toEqual([
      'NPHS1, ACE',
      'NPHS1, ACE2',
    ]);
    // Genes already listed aren't suggested again; prefix matches come
    // before substring matches.
    expect(search.gene_suggestions('NPHS1,nphs', gene_names)).toEqual([
      'NPHS1,NPHS2',
    ]);
    expect(search.gene_suggestions('CLU, s', gene_names)).toEqual([
      'CLU, NPHS1',
      'CLU, NPHS2',
    ]);
  });
});

describe('gene panel', () => {
  let show_gene_selection;

  beforeAll(() => {
    const shims = `
      const select_nbhd_cloud_gene = async () => {};
      const get_uniprot_info = () => ({
        name: '<b>Nephrin</b>',
        description: 'Binds <img src=x onerror=alert(1)>',
      });
      const request_uniprot_info = async () => undefined;
      const update_cat = () => {};
      const select_genes = async () => {};
      const update_selected_genes = () => {};
      const sync_nbhd_cloud_opacity_sliders = () => {};
      const refresh_layer = () => {};
      const contain_scroll = () => {};
      const escape_html = (value) =>
        String(value ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
      const is_gene_axis = () => true;
      const set_gene_search_input = () => {};
      const update_expression_note = () => {};
    `;
    ({ show_gene_selection } = load('../ui/gene_search.js', shims, [
      'show_gene_selection',
    ]));
  });

  it('shows UniProt text as text, not markup', async () => {
    const box = document.createElement('div');
    box.scrollTo = () => {};
    const viz_state = {
      genes: {
        gene_search_input: document.createElement('input'),
        gene_text_box: box,
        gene_names: ['NPHS1'],
      },
    };
    await show_gene_selection(viz_state, ['NPHS1']);

    expect(box.querySelector('b, img')).toBeNull();
    expect(box.textContent).toContain('<b>Nephrin</b>');
    expect(box.textContent).toContain('Binds <img src=x onerror=alert(1)>');
  });
});

describe('shift-click on gene bars', () => {
  let bar_callback_gene;
  const selections = [];

  beforeAll(() => {
    const shims = `
      const select_genes = async (viz_state, genes, options) => {
        selections.push({ genes, options });
        viz_state.genes.selected_genes = genes;
      };
      const toggle_slider = () => {};
      const toggle_trx_layer_visibility = () => {};
      const sync_trx_button = () => {};
      const new_toggle_cell_layer_visibility = () => {};
      const refresh_layer = () => {};
      const register_ui_cleanup = () => {};
      const make_gene_hover_tooltip = () => ({});
      const escape_html = (value) => String(value);
    `;
    ({ bar_callback_gene } = load(
      '../ui/bar_plot.js',
      shims,
      ['bar_callback_gene'],
      { selections }
    ));
  });

  beforeEach(() => {
    selections.length = 0;
  });

  const bars = { selectAll: () => ({ style: () => {} }) };
  const make_viz_state = () => ({
    cats: { svg_bar_cluster: bars },
    genes: { svg_bar_gene: bars, selected_genes: [] },
    sliders: {},
    nbhd: {},
  });
  const click = (viz_state, name, shiftKey = false) =>
    bar_callback_gene({ shiftKey }, { name }, null, {}, viz_state);

  it('adds and removes genes with shift-click', async () => {
    const viz_state = make_viz_state();
    await click(viz_state, 'NPHS1');
    await click(viz_state, 'NPHS2', true);
    await click(viz_state, 'PODXL', true);
    expect(viz_state.genes.selected_genes).toEqual(['NPHS1', 'NPHS2', 'PODXL']);
    await click(viz_state, 'NPHS2', true);
    expect(viz_state.genes.selected_genes).toEqual(['NPHS1', 'PODXL']);
  });

  it('narrows to one gene on a plain click, then clears it', async () => {
    const viz_state = make_viz_state();
    viz_state.genes.selected_genes = ['NPHS1', 'PODXL'];
    await click(viz_state, 'PODXL');
    expect(viz_state.genes.selected_genes).toEqual(['PODXL']);
    await click(viz_state, 'PODXL');
    expect(viz_state.genes.selected_genes).toEqual([]);
  });

  it('keeps every bar unless they are already a filtered key', async () => {
    const viz_state = make_viz_state();
    await click(viz_state, 'NPHS2', true);
    expect(selections.at(-1).options).toEqual({ filter_bars: false });
    // Removing a gene from a typed comparison, on its key, keeps the key.
    viz_state.genes.selected_genes = ['NPHS1', 'NPHS2', 'PODXL'];
    viz_state.genes.comparison = {
      genes: ['NPHS1', 'NPHS2', 'PODXL'],
      filter: true,
    };
    await click(viz_state, 'NPHS2', true);
    expect(selections.at(-1)).toEqual({
      genes: ['NPHS1', 'PODXL'],
      options: { filter_bars: true },
    });
  });
});

describe('gene comparison', () => {
  let mod;

  beforeAll(() => {
    mod = load('../global_variables/gene_comparison.js', '', [
      'COMPARISON_COLORS',
      'set_gene_comparison',
      'gene_color',
      'comparison_bar_data',
      'comparison_key',
    ]);
  });

  const make_genes = () => ({
    g_nameMapping: { A: 0, B: 1, C: 2 },
    color_dict_gene: { A: [1, 1, 1], B: [2, 2, 2], C: [3, 3, 3] },
  });

  it('has a distinct color for each gene up to the selection cap', () => {
    const keys = new Set(mod.COMPARISON_COLORS.map((rgb) => rgb.join(',')));
    expect(keys.size).toBe(20);
  });

  it('keeps the first ten colors apart, in normal and red-green-deficient vision', () => {
    // OKLab distance (x 100) between every pair, as seen and as simulated for
    // protanopia and deuteranopia (Machado, Oliveira and Fernandes, 2009).
    const linear = (rgb) =>
      rgb.map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
    const oklab = ([r, g, b]) => {
      const l = Math.cbrt(
        0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
      );
      const m = Math.cbrt(
        0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
      );
      const s = Math.cbrt(
        0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b
      );
      return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
      ];
    };
    const seen_as = (matrix) => (rgb) =>
      matrix.map((row) =>
        Math.min(
          1,
          Math.max(
            0,
            row.reduce((sum, k, i) => sum + k * rgb[i], 0)
          )
        )
      );
    const views = {
      normal: (rgb) => rgb,
      protan: seen_as([
        [0.152286, 1.052583, -0.204868],
        [0.114503, 0.786281, 0.099216],
        [-0.003882, -0.048116, 1.051998],
      ]),
      deutan: seen_as([
        [0.367322, 0.860646, -0.227968],
        [0.280085, 0.672501, 0.047413],
        [-0.01182, 0.04294, 0.968881],
      ]),
    };
    const closest = (view) => {
      const labs = mod.COMPARISON_COLORS.slice(0, 10).map((rgb) =>
        oklab(view(linear(rgb)))
      );
      let least = Infinity;
      labs.forEach((a, i) =>
        labs.slice(i + 1).forEach((b) => {
          least = Math.min(
            least,
            100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
          );
        })
      );
      return least;
    };
    expect(closest(views.normal)).toBeGreaterThanOrEqual(15);
    expect(closest(views.protan)).toBeGreaterThanOrEqual(8);
    expect(closest(views.deutan)).toBeGreaterThanOrEqual(8);
  });

  it('colors compared genes in selection order, others in their own color', () => {
    const genes = make_genes();
    mod.set_gene_comparison(genes, ['B', 'A']);
    expect(mod.gene_color(genes, 'B')).toEqual(mod.COMPARISON_COLORS[0]);
    expect(mod.gene_color(genes, 'A')).toEqual(mod.COMPARISON_COLORS[1]);
    expect(mod.gene_color(genes, 'C')).toEqual([3, 3, 3]);
    expect(genes.comparison_colors[1]).toEqual(mod.COMPARISON_COLORS[0]);
    expect(mod.comparison_key(genes)).toBe('filter:B,A');
    mod.set_gene_comparison(genes, ['A']);
    expect(mod.gene_color(genes, 'A')).toEqual([1, 1, 1]);
    expect(mod.comparison_key(genes)).toBe('');
  });

  it('filters the bars to the compared genes, as their key', () => {
    const genes = make_genes();
    const bars = [
      { name: 'C', value: 9 },
      { name: 'A', value: 4 },
    ];
    expect(mod.comparison_bar_data(genes, bars)).toBe(bars);
    mod.set_gene_comparison(genes, ['A', 'B']);
    // In selection order; a gene with nothing in view stays in the key.
    expect(mod.comparison_bar_data(genes, bars)).toEqual([
      { name: 'A', value: 4 },
      { name: 'B', value: 0 },
    ]);
    mod.set_gene_comparison(genes, ['A', 'B'], { filter: false });
    expect(mod.comparison_bar_data(genes, bars)).toBe(bars);
    expect(mod.comparison_key(genes)).toBe('colors:A,B');
  });
});
