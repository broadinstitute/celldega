import celldega from './celldega.js';
import { DEMO_PACE, gate_wheel, when_near } from './demo_helpers.js';

// The guided demo's engine is Celldega's own (js/ui/viz_demo.js).
const { add_demo } = celldega;

// Live linked visualizations in the "Linked visualizations" guides: a page holds
// one <div class="linked-example" data-linked-example="<name>"> with a panel for
// each view (data-linked-view="landscape" | "clustergram" | "enrich"). The links
// made here are the ones dega.viz.spatial_clustergram makes in a notebook. A
// Landscape and Clustergram get a play button whose demo shows the messages
// they send each other.

const SUPPORTING_DATA =
  'https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/resolve/main';

const EXAMPLES = {
  // Tissue: an Atera whole-transcriptome brain hippocampus section (DegaFiles on
  // GitHub) and its default clusters' marker genes (a Matrix Zarr store).
  spatial: {
    landscape: {
      base_url:
        'https://raw.githubusercontent.com/broadinstitute/' +
        'celldega_atera-wta-ff-human-nd-brain/main',
      technology: 'Xenium',
      dataset_name: 'Atera brain hippocampus (non-diseased, FF)',
      ini_x: 30684,
      ini_y: 21274,
      // The whole section, in a panel narrower than the gallery's.
      ini_zoom: -7.4,
      loading_label: 'Loading the tissue… The first load may take a moment.',
    },
    clustergram: {
      url:
        `${SUPPORTING_DATA}/Atera/` +
        'Atera_v1_WTA_S4A_Brain_Hippocampus_ND_FF/cgm/default_clusters.zarr',
      loading_label: 'Loading the cluster signatures…',
    },
  },
};

// Copy a value both ways, like ipywidgets' jslink.
const link_both = (a, a_key, b, b_key) => {
  celldega.link_models(a, a_key, b, b_key);
  celldega.link_models(b, b_key, a, a_key);
};

const link_views = ({ landscape, clustergram, enrich }) => {
  if (landscape && clustergram) {
    // A clicked gene colors the cells; a clicked cluster selects its cells.
    celldega.link_models(
      clustergram.model,
      'click_info',
      landscape.model,
      'update_trigger'
    );
    // Clusters selected in the Landscape show as blue column labels.
    celldega.link_models(
      landscape.model,
      'selected_clusters',
      clustergram.model,
      'highlighted_cols'
    );
  }
  if (clustergram && enrich) {
    // Selected gene groups (row dendrogram branches, a cluster's markers) are
    // looked up; a clicked term's genes turn blue; a clicked gene is zoomed to.
    clustergram.model.set('row_enrich_enabled', true);
    link_both(clustergram.model, 'enrichment_genes', enrich.model, 'gene_list');
    celldega.link_models(
      clustergram.model,
      'enrichment_source_label',
      enrich.model,
      'source_label'
    );
    link_both(enrich.model, 'focused_gene', clustergram.model, 'focused_gene');
    celldega.link_models(
      enrich.model,
      'term_genes',
      clustergram.model,
      'highlighted_genes'
    );
  }
  if (landscape && enrich) {
    // A gene clicked in Enrich colors the cells by it.
    link_both(enrich.model, 'focused_gene', landscape.model, 'focused_gene');
  }
};

// The Clustergram's size: its matrix, in a canvas 100px larger each way (row
// labels and categories at the left, column labels above, dendrograms).
const MATRIX = { width: 340, height: 380 };

// A link's message, shown going from one view to the other: the trait it is
// sent from and the one it sets (link_models(a.model, from, b.model, to)).
const message = (from, to) => `${from} → ${to}`;

// The demo: a gene and a cluster clicked in the Clustergram, and a cluster
// picked in the Landscape, each with the message the link carries.
const linked_demo = (root, clustergram) => {
  const cgm_el = root.querySelector('[data-linked-view="clustergram"]');
  const ls_el = root.querySelector('[data-linked-view="landscape"]');
  const canvas = (el) => el.querySelector('canvas');
  // A place in the Clustergram's canvas: a row's label, a column's label.
  const shown = () =>
    clustergram.get_state({
      rows: 'ranked',
      cols: 'ranked',
      max_rows: 5000,
      max_cols: 5000,
      include_values: false,
    });
  const in_matrix = (x, y) => {
    const box = canvas(cgm_el)?.getBoundingClientRect();
    if (!box) return null;
    const margin = {
      left: box.width - MATRIX.width,
      top: box.height - MATRIX.height,
    };
    return {
      in: canvas(cgm_el),
      at: [
        (margin.left + x * MATRIX.width) / box.width,
        (margin.top + y * MATRIX.height) / box.height,
      ],
    };
  };
  const row_label = (name) => {
    const { names } = shown().rows;
    return in_matrix(-0.06, (names.indexOf(name) + 0.5) / names.length);
  };
  const col_label = (name) => {
    const { names } = shown().cols;
    return in_matrix((names.indexOf(name) + 0.5) / names.length, -0.05);
  };
  const in_tissue = () => ({ in: canvas(ls_el), at: [0.5, 0.45] });
  // What a click on a label sends (the Clustergram sends null first, so the
  // same click twice is a change).
  const click = (type, name) => {
    clustergram.model.set('click_info', null);
    clustergram.model.set('click_info', { type, value: { name } });
  };
  const bar = (name) =>
    [...ls_el.querySelectorAll('.ui_container svg g')].find(
      (each) =>
        each.querySelector('text')?.textContent === String(name) &&
        each.getBoundingClientRect().width > 0
    );
  const pick = (names, preferred) =>
    preferred.find((name) => names.includes(name)) ||
    names[Math.floor(names.length / 3)];

  return [
    {
      topic: 'Linked views',
      run: async (demo) => {
        await demo.say(
          'These views are linked: what you click\nin one changes the other',
          4000
        );
        await demo.say(
          'Each link copies a value from one\nview to the other, as a message',
          4000
        );
      },
    },
    {
      topic: 'Click a gene',
      run: async (demo) => {
        const gene = pick(shown().rows.names, ['HPCA', 'GAD1', 'GFAP', 'MBP']);
        const caption = demo.say(
          `Click a gene, here ${gene}: the Clustergram\nsends it to the Landscape`,
          7000
        );
        await demo.wait(1000);
        await demo.click(row_label(gene));
        await demo.send(
          row_label(gene),
          in_tissue(),
          message('click_info', 'update_trigger')
        );
        click('row_label', gene);
        await caption;
        await demo.wait(1500);
        const back = demo.say(
          'Click it again to go\nback to the clusters',
          4000
        );
        await demo.click(row_label(gene));
        await demo.send(
          row_label(gene),
          in_tissue(),
          message('click_info', 'update_trigger')
        );
        click('row_label', gene);
        await back;
      },
    },
    {
      topic: 'Click a cluster',
      run: async (demo) => {
        const { names } = shown().cols;
        const cluster = names[Math.floor(names.length / 4)];
        const caption = demo.say(
          `Click a cluster, here ${cluster},\nto show its cells`,
          6500
        );
        await demo.wait(1000);
        await demo.click(col_label(cluster));
        await demo.send(
          col_label(cluster),
          in_tissue(),
          message('click_info', 'update_trigger')
        );
        click('col_label', cluster);
        await caption;
        const answer = demo.say(
          "The Landscape's selection comes back:\nthe cluster's label turns blue",
          5500
        );
        await demo.send(
          in_tissue(),
          col_label(cluster),
          message('selected_clusters', 'highlighted_cols')
        );
        await answer;
        await demo.apply({ landscape: { clusters: [] } });
      },
    },
    {
      topic: 'Pick a cluster in the Landscape',
      run: async (demo) => {
        const names = shown().cols.names;
        const cluster = names[Math.floor((names.length * 2) / 3)];
        const caption = demo.say(
          `Click a cluster's bar in the Landscape,\nhere ${cluster}: its label turns blue`,
          6500
        );
        await demo.wait(1000);
        await demo.click(bar(cluster));
        await demo.apply({ landscape: { clusters: [cluster] } });
        await demo.send(
          bar(cluster) || in_tissue(),
          col_label(cluster),
          message('selected_clusters', 'highlighted_cols')
        );
        await caption;
        await demo.apply({ landscape: { clusters: [] } });
      },
    },
    {
      topic: 'Make your own',
      run: async (demo) => {
        await demo.say(
          'In a notebook, spatial_clustergram\nmakes these links; link_models any other',
          4500
        );
        await demo.say('Now try it yourself', 2500);
      },
    },
  ];
};

async function load_linked_example(root, example) {
  const panel = (name) => root.querySelector(`[data-linked-view="${name}"]`);
  // Keep each view usable if another fails to load.
  const load = async (name, render) => {
    const el = panel(name);
    if (!el) return null;
    try {
      return await render(el);
    } catch (error) {
      el.textContent = `The ${name} could not load. Reload this page to try again.`;
      console.error(`Unable to load the linked example's ${name}`, error);
      return null;
    }
  };
  const [landscape, clustergram, enrich] = await Promise.all([
    load('landscape', (el) =>
      // Tissue as tall as the Clustergram's canvas, under its controls.
      celldega.landscape(el, {
        height: MATRIX.height + 100,
        ...example.landscape,
      })
    ),
    load('clustergram', (el) =>
      celldega.clustergram(el, {
        ...MATRIX,
        viz_mode: 'dotplot',
        rank_dim: 3,
        ...example.clustergram,
      })
    ),
    load('enrich', (el) => celldega.enrich(el, { width: 0, height: 650 })),
  ]);
  link_views({ landscape, clustergram, enrich });
  // For the browser console, and for scripted demos of the linked views.
  root.linked_views = { landscape, clustergram, enrich };

  if (landscape && clustergram) {
    // Both views' settings, so the demo starts from them and gives them back.
    const views = {
      get_replay_state: () => ({
        landscape: landscape.get_replay_state(),
        clustergram: clustergram.get_replay_state(),
      }),
      apply_state: async (settings) => {
        if (settings.clustergram)
          await clustergram.apply_state(settings.clustergram);
        if (settings.landscape) await landscape.apply_state(settings.landscape);
      },
      get_state: () => ({}),
    };
    // (Kept on the element, as the views' settings are, for the browser
    // console and for checks of the page.) While it plays, every one of the
    // linked views is locked.
    root.viz = views;
    root.demo = add_demo(root, views, linked_demo(root, clustergram), {
      frame: root,
      // Captions and the button over the views, below their control panels.
      inset: { top: 110 },
      pace: DEMO_PACE,
    });
  }
}

// The example loads once the visitor is near it.
function initialize_linked_example() {
  const root = document.querySelector('[data-linked-example]');
  if (!root || root.dataset.initialized) return;
  const example = EXAMPLES[root.dataset.linkedExample];
  if (!example) return;
  root.dataset.initialized = 'true';
  if (root.hasAttribute('data-wheel-gate')) gate_wheel(root);
  when_near(root, () => load_linked_example(root, example));
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initialize_linked_example);
} else {
  initialize_linked_example();
}
