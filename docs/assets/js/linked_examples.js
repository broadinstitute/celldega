import celldega from './celldega.js';

// Live linked visualizations in the "Linked visualizations" guides: a page holds
// one <div class="linked-example" data-linked-example="<name>"> with a panel for
// each view (data-linked-view="landscape" | "clustergram" | "enrich"). The links
// made here are the ones dega.viz.spatial_clustergram makes in a notebook.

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
      ini_zoom: -7.05,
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

async function initialize_linked_example() {
  const root = document.querySelector('[data-linked-example]');
  if (!root || root.dataset.initialized) return;
  const example = EXAMPLES[root.dataset.linkedExample];
  if (!example) return;
  root.dataset.initialized = 'true';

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
      // 550 px of tissue under its controls: as tall as the Clustergram.
      celldega.landscape(el, { height: 550, ...example.landscape })
    ),
    load('clustergram', (el) =>
      celldega.clustergram(el, {
        width: 450,
        height: 450,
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
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initialize_linked_example);
} else {
  initialize_linked_example();
}
