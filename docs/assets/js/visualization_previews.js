import celldega from './celldega.js';
import { add_demo } from './viz_demo.js';

// Small interactive previews at the top of the visualization guides. Each runs
// only on the page that contains its element. A preview with a demo (DEMOS)
// gets a play button that walks through what the guide describes.

const ATERA_KIDNEY =
  'https://raw.githubusercontent.com/broadinstitute/' +
  'Celldega_Atera_v1_WTA_Kidney_non_diseased_FFPE/' +
  '3a46ab4db67821eef3b8ff8d1c3704fb7b3bb48f';

const TABULA_SAPIENS =
  'https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/' +
  'resolve/main/Tabula_Sapiens';

const THICK_MERFISH =
  'https://raw.githubusercontent.com/broadinstitute/' +
  'scverse-owkin_thick_merfish/main/landscape_files';

const PREVIEWS = {
  // The whole kidney section; zoom in for glomeruli, tubules, and transcripts.
  'preview-landscape': (el) =>
    celldega.landscape(el, {
      base_url: ATERA_KIDNEY,
      ini_x: 28322,
      ini_y: 16570,
      ini_zoom: -6.5,
      height: 450,
    }),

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

  // Top marker genes of Tabula Sapiens cell types, as a dot plot.
  'preview-clustergram': (el) =>
    celldega.clustergram(el, {
      url: `${TABULA_SAPIENS}/tabula_sapiens_cell_type_markers.zarr`,
      width: 520,
      height: 450,
      viz_mode: 'dotplot',
      rank_dim: 3,
    }),
};

// A step of a demo, and its topic (the progress bar's tooltip names it).
const step = (topic, run) => ({ topic, run });

// A control of the visualization in `el`, by the text it shows.
const by_text = (el, text) =>
  [...el.querySelectorAll('.ui_container div, .ui_container button')].find(
    (each) =>
      each.children.length === 0 &&
      each.textContent.trim() === text &&
      each.getBoundingClientRect().width > 0
  );

// A bar of a control panel's bar chart, by its name, scrolled into its box
// (only a chart that shows: the panel holds hidden ones too).
const bar = (el, name) => {
  const panel = el.querySelector('.ui_container')?.getBoundingClientRect();
  const found = [...el.querySelectorAll('.ui_container svg g')].find((each) => {
    if (each.querySelector('text')?.textContent !== String(name)) return false;
    const box = each.closest('svg')?.parentElement?.getBoundingClientRect();
    return (
      box?.width > 0 &&
      panel &&
      box.top >= panel.top &&
      box.bottom <= panel.bottom + 1
    );
  });
  const box = found?.closest('svg')?.parentElement;
  if (box) {
    const offset =
      found.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (offset < 0 || offset > box.clientHeight - 16) box.scrollTop += offset;
  }
  return found;
};

// Types `text` into an input a letter at a time, as a person would.
const type_into = async (demo, input, text) => {
  if (!input) return;
  await demo.click(input);
  input.value = '';
  for (const letter of text) {
    input.value += letter;
    await demo.wait(140);
  }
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

// The Landscape guide's interactions on the kidney section: zooming in from
// the whole section to a glomerulus, its podocytes (cluster 16) and their
// marker NPHS2, the layers and the sliders.
const KIDNEY_CENTER = [28322, 16570];
const GLOMERULUS = [27813, 15919];
// Where the steps after the zoom take place: each starts by going there (if
// not already there), so it plays the same when the progress bar jumps to it.
const at_glomerulus = (demo) =>
  demo.view({ target: GLOMERULUS, zoom: -1.2 }, 1800);
const landscape_demo = (el) => [
  step('Introduction', async (demo) => {
    await demo.say(
      'A Landscape shows a whole tissue section,\ncell by cell, over its image',
      4000
    );
  }),
  step('Zoom and pan', async (demo) => {
    const caption = demo.say('Scroll to zoom in,\ndrag to pan', 7000);
    await demo.wait(1000);
    await demo.view({ target: KIDNEY_CENTER, zoom: -4.2 }, 1800);
    await demo.view(
      { target: [KIDNEY_CENTER[0] + 900, KIDNEY_CENTER[1]] },
      1400
    );
    await demo.view({ target: KIDNEY_CENTER, zoom: -2.5 }, 1600);
    await caption;
  }),
  step('Cells and transcripts', async (demo) => {
    const caption = demo.say(
      'Zoomed in, cells show their boundaries\nand transcripts their genes',
      6000
    );
    await demo.wait(800);
    await at_glomerulus(demo);
    await caption;
  }),
  step('Show a cluster', async (demo) => {
    await at_glomerulus(demo);
    const caption = demo.say(
      "Click a cluster's bar to show\njust its cells, here podocytes",
      6500
    );
    await demo.wait(1200);
    await demo.click(bar(el, '16'));
    await demo.apply({ clusters: ['16'] });
    await caption;
    await demo.apply({ clusters: [] });
  }),
  step('Color by a gene', async (demo) => {
    await at_glomerulus(demo);
    const caption = demo.say(
      'Search for a gene to color cells\nby its expression, here NPHS2',
      6500
    );
    await demo.wait(1000);
    const input = el.querySelector('.ui_container input[type="text"]');
    await type_into(demo, input, 'NPHS2');
    await demo.apply({ genes: ['NPHS2'] });
    await caption;
    if (input) input.value = '';
    await demo.apply({ genes: [] });
  }),
  step('Layers', async (demo) => {
    await at_glomerulus(demo);
    const caption = demo.say(
      'IMG, CELL and TRX turn\nthe layers off and on',
      7000
    );
    await demo.wait(1200);
    // IMG is a menu here (the image, or none).
    await demo.click('select.image_source_select');
    await demo.apply({ layers: { image: false } });
    await demo.wait(1600);
    await demo.click(by_text(el, 'TRX'));
    await demo.apply({ layers: { transcripts: false } });
    await demo.wait(1600);
    await demo.click('select.image_source_select');
    await demo.apply({ layers: { image: true } });
    await demo.click(by_text(el, 'TRX'));
    await demo.apply({ layers: { transcripts: true } });
    await caption;
  }),
  step('Sliders', async (demo) => {
    await at_glomerulus(demo);
    const start = demo.initial().sliders?.cell ?? 25;
    const caption = demo.say(
      'Sliders size the cells\nand the transcripts',
      3000
    );
    await demo.wait(600);
    // CELL's slider, in its row.
    await demo.drag(
      by_text(el, 'CELL')?.parentElement?.querySelector('input[type="range"]'),
      [80, start],
      {
        ms: 1400,
        hold: 1200,
      }
    );
    await caption;
  }),
  step('Try it yourself', async (demo) => {
    await demo.say('Now try it yourself', 2500);
  }),
];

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
      // The panel's own buttons: each turns its layer off, then on again.
      for (const name of ['TRX', 'CELL']) {
        for (const pause_ms of [1600, 900]) {
          const button = by_text(el, name);
          await demo.click(button);
          button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
          await demo.wait(pause_ms);
        }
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

// Demos, by preview: the steps (given the element and the visualization), the
// margins of the canvas around the view (a Clustergram's labels and
// dendrograms), and the pace (1.1 plays the scripts' timings 10% slower).
const DEMOS = {
  'preview-clustergram': {
    steps: clustergram_demo,
    inset: { left: 80, top: 80, right: 24, bottom: 24 },
  },
  'preview-landscape': { steps: landscape_demo },
  'preview-cell-cloud': { steps: cell_cloud_demo },
  'preview-yearbook': { steps: yearbook_demo },
};
const PACE = 1.1;

document.addEventListener('DOMContentLoaded', async () => {
  for (const [id, render] of Object.entries(PREVIEWS)) {
    const el = document.getElementById(id);
    if (!el) continue;
    const status = el.parentElement.querySelector('.viz-preview-status');
    try {
      const viz = await render(el);
      if (status) status.hidden = true;
      const demo = DEMOS[id];
      if (demo) {
        add_demo(el, viz, demo.steps(el, viz), {
          inset: demo.inset,
          pace: PACE,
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
  }
});
