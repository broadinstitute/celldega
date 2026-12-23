import {
  ATERA_KIDNEY,
  atera_kidney_demo,
  atera_kidney_landscape,
} from './atera_kidney_landscape.js';
import celldega from './celldega.js';
import {
  DEMO_PACE,
  bar,
  by_text,
  gate_wheel,
  step,
  type_into,
  when_near,
} from './demo_helpers.js';

// The guided demo's engine is Celldega's own (js/ui/viz_demo.js).
const { add_demo } = celldega;

// Small interactive previews at the top of the visualization guides and on the
// Visualizations page. Each runs only on a page that contains its element, and
// loads once the visitor is near it. A preview with a demo (DEMOS) gets a play
// button that walks through what the guide describes.

const TABULA_SAPIENS =
  'https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/' +
  'resolve/main/Tabula_Sapiens';

const THICK_MERFISH =
  'https://raw.githubusercontent.com/broadinstitute/' +
  'scverse-owkin_thick_merfish/main/landscape_files';

// Established genes of kidney podocytes (their slit diaphragm, cytoskeleton,
// basement membrane and transcription factors), the cells around each
// glomerulus of the kidney section the Landscape and Yearbook previews show.
const PODOCYTE_GENES = [
  'NPHS1',
  'NPHS2',
  'PODXL',
  'WT1',
  'SYNPO',
  'PTPRO',
  'CLIC5',
  'PLA2R1',
  'MAFB',
  'CD2AP',
  'TCF21',
  'NES',
  'VEGFA',
  'KIRREL1',
  'PLCE1',
  'TRPC6',
  'ACTN4',
  'INF2',
  'LMX1B',
  'MYO1E',
  'COL4A3',
  'COL4A4',
  'MAGI2',
  'DDN',
  'THSD7A',
];

// Enrich as a demo needs a visualization: its settings (the library, and the
// term and the gene selected) read and put back. Enrich has no settings API of
// its own, so a term or a gene is set as a person sets it, by a click on it.
const enrich_view = (el, panel) => {
  const { model } = panel;
  const root = () => el.querySelector('.celldega-enrich');
  // Each term shown: the group that holds its bar and its name.
  const term_bars = () =>
    [...(root()?.querySelectorAll('svg g') ?? [])].filter(
      (group) =>
        group.querySelector(':scope > rect') &&
        group.querySelector(':scope > text')
    );
  const term_of = (bar) => bar.querySelector('text').textContent;
  const gene_spans = () => [
    ...el.querySelectorAll('.celldega-enrich__paragraph span'),
  ];
  const gene_of = (span) => span.textContent.replace(', ', '');
  const click = (target) =>
    target?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const selected_term = () => {
    const term = model.get('selected_term');
    return term && term !== 'Select Term' ? term : '';
  };
  const focused_gene = () => model.get('focused_gene') || '';
  const failed = () => /Error loading/.test(root()?.textContent ?? '');
  // Enrichr has answered: the terms are drawn, or a message is in their place.
  const settled = async (ms = 15000) => {
    const start = performance.now();
    while (performance.now() - start < ms) {
      if (term_bars().length || failed()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  return {
    ...panel,
    settled,
    term_bar: (term) => term_bars().find((bar) => term_of(bar) === term),
    gene_span: (gene) => gene_spans().find((span) => gene_of(span) === gene),
    library_menu: () => root()?.querySelector('select'),
    get_replay_state: () => ({
      library: model.get('inst_lib'),
      term: selected_term(),
      gene: focused_gene(),
    }),
    apply_state: async ({ library, term, gene } = {}) => {
      if (library !== undefined && library !== model.get('inst_lib')) {
        model.set('inst_lib', library);
        await settled();
      }
      // A click on a term or a gene selects it; on the one selected, clears it.
      if (term !== undefined && term !== selected_term()) {
        const name = term || selected_term();
        click(term_bars().find((bar) => term_of(bar) === name));
      }
      if (gene !== undefined && gene !== focused_gene()) {
        const name = gene || focused_gene();
        click(gene_spans().find((span) => gene_of(span) === name));
      }
    },
    get_state: () => ({
      library: model.get('inst_lib'),
      terms: term_bars().map(term_of),
      genes: gene_spans().map(gene_of),
      term: selected_term(),
      gene: focused_gene(),
      failed: failed(),
    }),
  };
};

const PREVIEWS = {
  // The whole kidney section; zoom in for glomeruli, tubules, and transcripts
  // (the landing page shows the same Landscape, with the same demo).
  'preview-landscape': (el) => atera_kidney_landscape(el, { height: 450 }),

  // Kidney cells with the highest expression of the podocyte marker NPHS2.
  'preview-yearbook': (el) =>
    celldega.yearbook(
      el,
      {},
      '',
      ATERA_KIDNEY,
      'Atera kidney',
      [],
      2, // rows
      4, // columns
      50, // portrait width in microns
      4, // gap between portraits
      0, // full width
      450,
      {},
      [],
      {},
      [],
      'default',
      {},
      null,
      0,
      { gene: 'NPHS2', max_cells: 64 }
    ),

  // Thick-tissue MERFISH, tilted to show its depth.
  'preview-cell-cloud': (el) =>
    celldega.landscape(el, {
      technology: 'point-cloud',
      manifest_name: 'landscape_parameters.json',
      base_url: THICK_MERFISH,
      cell_size: 10,
      ini_x: 1461,
      ini_y: 1196,
      ini_z: 50,
      ini_zoom: -2.3,
      rotation_x: 45,
      rotation_orbit: -30,
      height: 450,
    }),

  // Podocyte genes, looked up in Enrichr's cell-type library when the preview
  // loads (the visitor's browser asks Enrichr). It fills its box, which the
  // pages keep narrow (.viz-preview-narrow).
  'preview-enrich': async (el) => {
    const view = enrich_view(
      el,
      await celldega.enrich(el, {
        gene_list: PODOCYTE_GENES,
        width: 0,
        height: 500,
      })
    );
    view.model.set('source_label', 'Kidney podocyte genes');
    await view.settled();
    return view;
  },

  // Top marker genes of Tabula Sapiens cell types, as a dot plot: as wide as
  // its box (the canvas is 100px wider than the matrix, for labels and
  // dendrograms), and no narrower than 520px.
  'preview-clustergram': (el) =>
    celldega.clustergram(el, {
      url: `${TABULA_SAPIENS}/tabula_sapiens_cell_type_markers.zarr`,
      width: Math.max(520, el.clientWidth - 100),
      height: 450,
      viz_mode: 'dotplot',
      rank_dim: 3,
    }),
};

// The Clustergram guide's interactions, in its order: zooming, reordering,
// dendrograms, the number of marker genes, the marks' size, searching, cropping.
const clustergram_demo = (el) => {
  const shown = (demo) =>
    demo.state({
      rows: 'ranked',
      cols: 'ranked',
      max_rows: 5000,
      max_cols: 5000,
      include_values: false,
    });
  const sliders = () => el.querySelectorAll('.ui_container input.slider');

  return [
    step('Introduction', async (demo) => {
      await demo.say(
        'A Clustergram orders a matrix so that\nsimilar rows and columns sit together',
        4000
      );
      await demo.say('This demo shows some of\nwhat you can do with one', 3000);
    }),
    step('Zoom and pan', async (demo) => {
      const home = demo.initial();
      const caption = demo.say('Zoom and pan by\nscrolling and dragging', 6500);
      await demo.wait(1200);
      const { target, zoom } = home.view;
      await demo.view({ zoom: [zoom[0], zoom[1] + 2] }, 1400);
      await demo.view({ target: [target[0], target[1] + 60] }, 1300);
      await demo.wait(500);
      await demo.view(home.view, 1300);
      await caption;
    }),
    step('Reorder rows and columns', async (demo) => {
      const caption = demo.say(
        'Reorder the rows and the columns\nby their sum or variance',
        7000
      );
      await demo.wait(1200);
      await demo.click('select.reorder-dropdown-row');
      await demo.apply({ order: { row: 'rank' } });
      await demo.wait(2200);
      await demo.click('select.reorder-dropdown-col');
      await demo.apply({ order: { col: 'rankvar' } });
      await caption;
      await demo.apply({ order: { row: 'clust', col: 'clust' } });
      await demo.wait(1200);
    }),
    step('Cut the dendrograms', async (demo) => {
      const home = demo.initial();
      const caption = demo.say(
        'Drag a slider to cut its dendrogram\ninto more or fewer groups',
        3000
      );
      await demo.wait(800);
      // Dragged, so the tree shows as it does under a person's hand.
      await demo.drag(sliders()[0], [85, 25, home.dendrogram.col], {
        ms: 1600,
        hold: 1300,
      });
      await caption;
    }),
    step('Select a group', async (demo) => {
      const home = demo.initial();
      // A group of columns small enough to be listed whole, near the middle.
      const { cols } = shown(demo);
      const groups = (cols.groups?.groups || []).filter(
        (group) => group.size >= 4 && group.size === group.members.length
      );
      const group = groups[Math.floor(groups.length / 2)];
      if (!group) return;
      const caption = demo.say(
        'Click a branch of a dendrogram\nto select its group',
        5500
      );
      await demo.wait(1200);
      const places = group.members.map((name) => cols.names.indexOf(name));
      const middle = (Math.min(...places) + Math.max(...places) + 1) / 2;
      await demo.click([middle / cols.names.length, 1.03]);
      await demo.apply({
        selection: { dendrogram: { axis: 'col', members: group.members } },
      });
      await caption;
      await demo.apply({ selection: home.selection });
    }),
    step('Marker genes per cell type (DIM)', async (demo) => {
      const home = demo.initial();
      const dim = sliders()[2];
      const caption = demo.say(
        'DIM sets how many marker genes\neach cell type shows',
        7000
      );
      await demo.wait(1200);
      await demo.click(dim);
      await demo.apply({ marker_level: 10 });
      await demo.wait(2400);
      await demo.click(dim);
      await demo.apply({ marker_level: 1 });
      await caption;
      await demo.apply({ marker_level: home.marker_level });
      await demo.wait(1200);
    }),
    step('Mark size (UNIT, PROP)', async (demo) => {
      const caption = demo.say(
        'UNIT draws every mark at full size,\nPROP by the share of cells expressing',
        6000
      );
      await demo.wait(1200);
      await demo.click(by_text(el, 'UNIT'));
      await demo.apply({ size: 'unit' });
      await demo.wait(2400);
      await demo.click(by_text(el, 'PROP'));
      await demo.apply({ size: 'prop' });
      await caption;
    }),
    step('Search for a gene', async (demo) => {
      const home = demo.initial();
      const { rows } = shown(demo);
      const gene = rows.names[Math.floor(rows.names.length * 0.3)];
      if (!gene) return;
      const caption = demo.say(
        `Search for a gene, here ${gene},\nto zoom to its row`,
        5500
      );
      await demo.wait(1000);
      const input = el.querySelector('.search_logo_row input');
      await type_into(demo, input, gene);
      await demo.apply({ focus_gene: gene });
      await caption;
      if (input) input.value = '';
      await demo.apply({ focus_gene: '' });
      await demo.view(home.view, 1000);
    }),
    step('Crop and undo', async (demo) => {
      const { rows, cols } = shown(demo);
      const caption = demo.say(
        'CROP keeps a part of the matrix,\nand UNDO brings the rest back',
        7000
      );
      await demo.wait(1200);
      await demo.click(by_text(el, 'CROP'));
      const third = (names) =>
        names.slice(
          Math.floor(names.length / 3),
          Math.floor((names.length * 2) / 3)
        );
      await demo.apply({
        crop: { row: third(rows.names), col: third(cols.names) },
      });
      await demo.wait(2800);
      await demo.click(by_text(el, 'UNDO'));
      await demo.apply({ crop: { row: null, col: null } });
      await caption;
    }),
    step('Details on hover', async (demo) => {
      await demo.say(
        'Hover a label, a mark or a branch\nfor its details',
        3500
      );
      await demo.say('Now try it yourself', 2500);
    }),
  ];
};

// The CellCloud guide's interactions on thick-tissue MERFISH: orbiting,
// tilting and zooming the 3D view, then a cluster and a gene.
const cell_cloud_demo = (el) => [
  step('Introduction', async (demo) => {
    await demo.say(
      'CellCloud shows the cells of\nthick tissue in three dimensions',
      4000
    );
  }),
  step('Orbit', async (demo) => {
    const { rotationOrbit = -30 } = demo.initial().view;
    const caption = demo.say('Drag sideways to orbit\naround the tissue', 5500);
    await demo.wait(800);
    await demo.view({ rotationOrbit: rotationOrbit + 90 }, 2600);
    await demo.view({ rotationOrbit }, 2000);
    await caption;
  }),
  step('Tilt', async (demo) => {
    const { rotationX = 45 } = demo.initial().view;
    const caption = demo.say(
      'Drag up and down to tilt it,\nfrom above to edge on',
      5500
    );
    await demo.wait(800);
    await demo.view({ rotationX: 5 }, 1800);
    await demo.view({ rotationX: 80 }, 2200);
    await demo.view({ rotationX }, 1400);
    await caption;
  }),
  step('Zoom', async (demo) => {
    const { zoom } = demo.initial().view;
    const caption = demo.say('Scroll to zoom in', 4000);
    await demo.wait(600);
    await demo.view({ zoom: zoom + 1.2 }, 1800);
    await caption;
    await demo.view({ zoom }, 1200);
  }),
  step('Show a cluster', async (demo) => {
    const names = demo.state({ available: true }).available?.clusters?.names;
    const name = names?.[Math.min(2, names.length - 1)];
    if (!name) return;
    const caption = demo.say(
      "Click a cluster's bar to\nshow just its cells",
      5500
    );
    await demo.wait(1000);
    await demo.click(bar(el, name));
    await demo.apply({ clusters: [name] });
    await caption;
    await demo.apply({ clusters: [] });
  }),
  step('Color by a gene', async (demo) => {
    const gene = demo.state().viewport?.genes?.[0]?.name;
    if (!gene) return;
    const caption = demo.say(
      `Click a gene, here ${gene}, to color\nthe cells by its expression`,
      5500
    );
    await demo.wait(1000);
    await demo.click(bar(el, gene));
    await demo.apply({ genes: [gene] });
    await caption;
    await demo.apply({ genes: [] });
  }),
  step('Try it yourself', async (demo) => {
    await demo.say('Now try it yourself', 2500);
  }),
];

// The Yearbook guide's interactions: paging through portraits, zooming them
// together, the layers, and querying other cells.
const yearbook_demo = (el, viz) => {
  const query = () => el.querySelector('.query_container');
  const input = (index) => query()?.querySelectorAll('input')[index];
  return [
    step('Introduction', async (demo) => {
      await demo.say(
        'A Yearbook gives each cell a portrait,\nhere the kidney cells highest in NPHS2',
        4500
      );
    }),
    step('Pages', async (demo) => {
      const caption = demo.say('Page through the cells\nwith the arrows', 7000);
      await demo.wait(1000);
      await demo.click('.pagination_container button[aria-label="Next page"]');
      await viz.update_page(1);
      await demo.wait(1600);
      await demo.click(by_text(el, 'END'));
      await viz.update_page(viz.get_replay_state().cells.length / 8 - 1);
      await demo.wait(1600);
      await demo.click(by_text(el, 'START'));
      await viz.update_page(0);
      await caption;
    }),
    step('Zoom', async (demo) => {
      const { zoom } = demo.initial();
      const caption = demo.say('Scroll to zoom\nevery portrait at once', 5500);
      await demo.wait(800);
      await demo.view({ zoom: zoom + 1.3 }, 1800);
      await demo.wait(1200);
      await demo.view({ zoom }, 1400);
      await caption;
    }),
    step('Layers', async (demo) => {
      const caption = demo.say(
        'TRX and CELL show the transcripts\nand boundaries of each cell',
        6000
      );
      await demo.wait(1200);
      // The panel's own buttons: each turns its layer off, then on again (also
      // when the demo is stopped while the layer is off).
      for (const name of ['TRX', 'CELL']) {
        const button = by_text(el, name);
        const press = () =>
          button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await demo.click(button);
        press();
        try {
          await demo.wait(1600);
          await demo.click(button);
        } finally {
          press();
        }
        await demo.wait(900);
      }
      await caption;
    }),
    step('Query cells', async (demo) => {
      const caption = demo.say(
        'Query other cells by gene,\nby cluster, or both',
        7000
      );
      await demo.wait(1000);
      await type_into(demo, input(1), 'EMCN');
      await demo.click(by_text(el, 'QUERY'));
      await viz.update_query({ gene: 'EMCN', max_cells: 64 });
      await caption;
      await demo.wait(1500);
    }),
    step('Try it yourself', async (demo) => {
      await demo.say('Now try it yourself', 2500);
    }),
  ];
};

// A menu's options, drawn open under it for a demo: a script cannot open the
// browser's own menu, and the visitor should see where the choice is made.
const open_menu = (el, select) => {
  const box = el.getBoundingClientRect();
  const at = select.getBoundingClientRect();
  const list = document.createElement('div');
  list.className = 'viz-demo-menu';
  list.setAttribute('aria-hidden', 'true');
  Object.assign(list.style, {
    position: 'absolute',
    left: `${at.left - box.left}px`,
    top: `${at.bottom - box.top + 2}px`,
    minWidth: `${Math.min(at.width, 300)}px`,
    padding: '4px 0',
    background: 'white',
    border: '1px solid #999',
    borderRadius: '4px',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)',
    font: getComputedStyle(select).font,
    // Over the visualization, under the demo's dot and captions.
    zIndex: '10',
    pointerEvents: 'none',
  });
  const rows = new Map(
    [...select.options].map((option) => {
      const row = document.createElement('div');
      row.textContent = option.textContent;
      Object.assign(row.style, {
        padding: '2px 12px',
        whiteSpace: 'nowrap',
        fontWeight: option.selected ? '700' : '400',
      });
      list.append(row);
      return [option.value, row];
    })
  );
  el.append(list);
  return {
    option: (value) => rows.get(value),
    // As the pointer over an option marks it.
    point_at: (value) => {
      const row = rows.get(value);
      if (!row) return;
      row.style.background = '#1a73e8';
      row.style.color = 'white';
    },
    close: () => list.remove(),
  };
};

// The Enrich guide's interactions: reading the terms, selecting one, choosing
// a library, and looking up a gene. Terms are named from what Enrichr returned,
// whose libraries change from year to year.
const enrich_demo = (el, viz) => {
  const terms = (demo) => demo.state().terms;
  // A step that needs Enrichr's results is passed over without them.
  const with_terms = (run) => async (demo) => {
    if (terms(demo).length) await run(demo);
  };
  const GENE = 'NPHS2';
  const LIBRARY = 'GO_Biological_Process_2025';

  return [
    step('Introduction', async (demo) => {
      await demo.say(
        'Enrich looks up a list of genes\nin public gene-set libraries',
        4000
      );
      if (await demo.until(() => terms(demo).length > 0, 6000)) {
        await demo.say(
          `Here, ${PODOCYTE_GENES.length} genes of kidney podocytes`,
          3000
        );
      } else {
        await demo.say(
          'Enrichr did not answer:\nreload the page to try again',
          4500
        );
      }
    }),
    step(
      'Read the terms',
      with_terms(async (demo) => {
        const caption = demo.say(
          'Each bar is a gene set, or term,\nranked by how well it matches the genes',
          6000
        );
        await demo.wait(800);
        const clear = demo.outline(
          ...terms(demo).slice(0, 5).map(viz.term_bar)
        );
        await caption;
        clear();
      })
    ),
    step(
      'Select a term',
      with_terms(async (demo) => {
        const [top] = terms(demo);
        const caption = demo.say(
          'Click a term, here the top one,\nto highlight its genes in the list',
          6500
        );
        await demo.wait(1000);
        await demo.click(viz.term_bar(top));
        await demo.apply({ term: top });
        await caption;
        await demo.click(viz.term_bar(top));
        await demo.apply({ term: '' });
        await demo.wait(600);
      })
    ),
    step(
      'Choose a library',
      with_terms(async (demo) => {
        const caption = demo.say(
          'Choose another library,\nhere biological processes',
          6500
        );
        await demo.wait(1000);
        const menu = viz.library_menu();
        await demo.click(menu);
        // The menu opens, and the dot goes to the library in it.
        const list = open_menu(el, menu);
        try {
          await demo.wait(900);
          list.point_at(LIBRARY);
          await demo.click(list.option(LIBRARY));
        } finally {
          // (Also when the demo is stopped while the menu is open.)
          list.close();
        }
        await demo.apply({ library: LIBRARY });
        await caption;
      })
    ),
    step(
      'Look up a gene',
      with_terms(async (demo) => {
        const caption = demo.say(
          `Click a gene, here ${GENE},\nfor its name and description`,
          6500
        );
        await demo.wait(1000);
        await demo.click(viz.gene_span(GENE));
        await demo.apply({ gene: GENE });
        await caption;
        // The description, under where the caption was.
        await demo.wait(3000);
      })
    ),
    step('Try it yourself', async (demo) => {
      await demo.say('Now try it yourself', 2500);
    }),
  ];
};

// Demos, by preview: the steps (given the element and the visualization), the
// margins of the canvas around the view (a Clustergram's labels and
// dendrograms), and other margins for the captions alone (`caption_inset`: a
// function of the element).
const DEMOS = {
  'preview-clustergram': {
    steps: clustergram_demo,
    inset: { left: 80, top: 80, right: 24, bottom: 24 },
  },
  'preview-landscape': { steps: atera_kidney_demo },
  'preview-cell-cloud': { steps: cell_cloud_demo },
  'preview-yearbook': { steps: yearbook_demo },
  // Captions over the gene information box, which is empty until the demo's
  // last step, so that they hide neither the terms nor the genes.
  'preview-enrich': {
    steps: enrich_demo,
    caption_inset: (el) => {
      const box = el.querySelector('.celldega-enrich__gene-info');
      if (!box) return {};
      const top =
        box.getBoundingClientRect().top - el.getBoundingClientRect().top;
      return { top: Math.max(0, Math.round(top) - 6) };
    },
  },
};

const load_preview = async (id, render, el) => {
  const status = el.parentElement.querySelector('.viz-preview-status');
  try {
    const viz = await render(el);
    if (status) status.hidden = true;
    // For the browser console, and for checks of the page.
    el.viz = viz;
    const demo = DEMOS[id];
    if (demo) {
      el.demo = add_demo(el, viz, demo.steps(el, viz), {
        inset: demo.inset,
        ...(demo.caption_inset
          ? { caption_inset: demo.caption_inset(el) }
          : {}),
        pace: DEMO_PACE,
      });
    }
  } catch (error) {
    if (status) {
      status.hidden = false;
      status.textContent =
        'The preview could not load. Please reload to try again.';
    }
    console.error(`Unable to load ${id}`, error);
  }
};

document.addEventListener('DOMContentLoaded', () => {
  for (const [id, render] of Object.entries(PREVIEWS)) {
    const el = document.getElementById(id);
    if (!el) continue;
    // The preview's box: its border, and what the page asks of it.
    const box = el.parentElement;
    if (box.hasAttribute('data-wheel-gate')) gate_wheel(box);
    when_near(box, () => load_preview(id, render, el));
  }
});
