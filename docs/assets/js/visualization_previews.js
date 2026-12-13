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

// A control of the visualization in `el`, by the text it shows.
const by_text = (el, text) =>
  [...el.querySelectorAll('.ui_container div')].find(
    (each) =>
      each.children.length === 0 &&
      each.textContent.trim() === text &&
      each.getBoundingClientRect().width > 0
  );

// The Clustergram guide's interactions, in its order: zooming, reordering,
// dendrograms, the number of marker genes, the marks' size, searching, cropping.
const clustergram_demo = async (demo, viz, el) => {
  const [col_cut, , dim] = el.querySelectorAll('.ui_container input.slider');
  const home = demo.settings();
  const shown = () =>
    demo.state({
      rows: 'ranked',
      cols: 'ranked',
      max_rows: 5000,
      max_cols: 5000,
      include_values: false,
    });

  await demo.say(
    'A Clustergram orders a matrix so that\nsimilar rows and columns sit together',
    4000
  );
  await demo.say('This demo shows some of\nwhat you can do with one', 3000);

  let caption = demo.say('Zoom and pan by\nscrolling and dragging', 5800);
  await demo.wait(1500);
  const { target, zoom } = home.view;
  await demo.view({ zoom: [zoom[0], zoom[1] + 2] }, 1200);
  await demo.view({ target: [target[0], target[1] + 60] }, 1000);
  await demo.wait(500);
  await demo.view(home.view, 1000);
  await caption;

  caption = demo.say(
    'Reorder the rows and the columns\nby their sum or variance',
    6500
  );
  await demo.wait(1200);
  await demo.click('select.reorder-dropdown-row');
  await demo.apply({ order: { row: 'rank' } });
  await demo.wait(2000);
  await demo.click('select.reorder-dropdown-col');
  await demo.apply({ order: { col: 'rankvar' } });
  await caption;
  await demo.apply({ order: { row: 'clust', col: 'clust' } });
  await demo.wait(1500);

  caption = demo.say(
    'The sliders cut the dendrograms\ninto more or fewer groups',
    6000
  );
  await demo.wait(1200);
  await demo.click(col_cut);
  await demo.apply({ dendrogram: { col: 85 } });
  await demo.wait(1700);
  await demo.click(col_cut);
  await demo.apply({ dendrogram: { col: 20 } });
  await caption;
  await demo.apply({ dendrogram: { col: home.dendrogram.col } });

  // A group of columns small enough to be listed whole, near the middle.
  const { cols } = shown();
  const groups = (cols.groups?.groups || []).filter(
    (group) => group.size >= 4 && group.size === group.members.length
  );
  const group = groups[Math.floor(groups.length / 2)];
  if (group) {
    caption = demo.say(
      'Click a branch of a dendrogram\nto select its group',
      5000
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
  }

  caption = demo.say(
    'DIM sets how many marker genes\neach cell type shows',
    6500
  );
  await demo.wait(1200);
  await demo.click(dim);
  await demo.apply({ marker_level: 10 });
  await demo.wait(2200);
  await demo.click(dim);
  await demo.apply({ marker_level: 1 });
  await caption;
  await demo.apply({ marker_level: home.marker_level });
  await demo.wait(1200);

  caption = demo.say(
    'UNIT draws every mark at full size,\nPROP by the share of cells expressing',
    5500
  );
  await demo.wait(1200);
  await demo.click(by_text(el, 'UNIT'));
  await demo.apply({ size: 'unit' });
  await demo.wait(2200);
  await demo.click(by_text(el, 'PROP'));
  await demo.apply({ size: 'prop' });
  await caption;

  const { rows } = shown();
  const gene = rows.names[Math.floor(rows.names.length * 0.3)];
  if (gene) {
    caption = demo.say(
      `Search for a gene, here ${gene},\nto zoom to its row`,
      5000
    );
    await demo.wait(1200);
    await demo.click('.search_logo_row input');
    await demo.apply({ focus_gene: gene });
    await caption;
    await demo.apply({ focus_gene: '' });
    await demo.view(home.view, 900);
  }

  caption = demo.say(
    'CROP keeps a part of the matrix,\nand UNDO brings the rest back',
    6500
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
  await demo.wait(2600);
  await demo.click(by_text(el, 'UNDO'));
  await demo.apply({ crop: { row: null, col: null } });
  await caption;

  await demo.say('Hover a label, a mark or a branch\nfor its details', 3500);
  await demo.say('Now try it yourself', 2500);
};

// Demos, by preview: the script, and the margins of the canvas around the view
// (a Clustergram's labels and dendrograms).
const DEMOS = {
  'preview-clustergram': {
    script: clustergram_demo,
    inset: { left: 80, top: 80, right: 24, bottom: 24 },
  },
};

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
        add_demo(el, viz, (api) => demo.script(api, viz, el), {
          inset: demo.inset,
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
