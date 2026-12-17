// The Atera kidney Landscape and its guided demo: the Landscape guide's
// preview and the landing page show the same dataset and play the same demo.

import celldega from './celldega.js';
import { bar, bar_charts, by_text, step } from './demo_helpers.js';

export const ATERA_KIDNEY =
  'https://raw.githubusercontent.com/broadinstitute/' +
  'Celldega_Atera_v1_WTA_Kidney_non_diseased_FFPE/' +
  '3a46ab4db67821eef3b8ff8d1c3704fb7b3bb48f';

// The section, in image pixels (0.2125 µm each): the middle of its cells, and
// their extent with a margin.
const SECTION = { center: [28965, 16350], width: 59700, height: 34700 };

/** The zoom at which the whole section fits a view `width` x `height` px. */
export const overview_zoom = (width, height) => {
  const fit = Math.log2(
    Math.min(width / SECTION.width, height / SECTION.height)
  );
  // A tenth of a zoom level at a time.
  return Math.floor(fit * 10) / 10;
};

/**
 * The Atera kidney Landscape in `el`, opened on the whole section.
 *
 * @param {HTMLElement} el
 * @param {object} [options] - Landscape options (`height`, ...) that replace
 *   the ones here.
 */
export const atera_kidney_landscape = (el, { height = 450, ...options } = {}) =>
  celldega.landscape(el, {
    base_url: ATERA_KIDNEY,
    ini_x: SECTION.center[0],
    ini_y: SECTION.center[1],
    ini_zoom: overview_zoom(el.clientWidth || 700, height),
    height,
    ...options,
  });

// --- the demo ------------------------------------------------------------
// Where it goes, in image pixels. Each place was chosen from the data (the
// cells' clusters and their counts of the genes named) and checked by eye.
//
// Two views 0.4 mm apart whose cells and transcripts differ: tubules, then
// two glomeruli (other cell clusters lead the bar chart, and other genes).
const TUBULES = [17350, 16125];
const GLOMERULI = [19150, 16125];
// The genes clicked in the bar chart there: among the most abundant
// transcripts of that view, and in dense spots across the section.
const BAR_GENES = ['PODXL', 'CLIC5'];
// The genes searched for (two T cell marker genes: the search looks for T
// cells), and the 0.3 mm view whose cells hold the most of their transcripts
// together (most of its cells are of two cell clusters).
const SEARCH_GENES = ['TRAC', 'CD8A'];
const SEARCH_REGION = [6563, 17082];
// Structures within 0.6 mm of it, each named for its shape in the image and
// for the transcripts found there: a glomerulus (round, with NPHS2
// transcripts, in its capsule), an artery (a thick wall of cells with MYH11
// and TAGLN transcripts around an open lumen), and a tubule cut along its
// length. Most of the tubule's cells are full of AQP2 transcripts; between
// them, cells with next to no AQP2 hold its CA12 transcripts (its intercalated
// cells), so the two genes together show both.
const GLOMERULUS = { at: [7825, 15675], genes: ['NPHS2'] };
const VESSEL = { at: [5026, 16354], genes: ['MYH11', 'TAGLN'] };
const TUBULE = { at: [4225, 17025], genes: ['AQP2', 'CA12'] };

// Zooms at which single transcripts and cell boundaries are drawn: a view of
// tubules or of a whole glomerulus, and closer, where a few cells fill it.
const CLOSE = -1;
const CLOSER = -0.2;
// Closer still: a dozen cells across, each holding a cloud of transcripts, and
// one cell or two, where each transcript is a dot apart from the next.
const CLOUD = 0.3;
const SINGLE = 2;
// Transcript sizes, as the TRX slider counts them: a Landscape starts small,
// selecting a gene slides to 200, and the slider goes to 600. For the cloud of
// every gene's transcripts, for single transcripts, and for a few genes'
// transcripts made to stand out in a view of many cells (twice what selecting
// a gene sets).
const CLOUD_SIZE = 50;
const SINGLE_SIZE = 100;
const GENE_SIZE = 400;
// Places in the view (fractions of it) near which a transcript is pointed at:
// clear of the captions above and of the bar below, with room for its tooltip.
const POINTED_AT = [
  [0.3, 0.58],
  [0.56, 0.7],
];
// A transcript's tooltip waits for its gene's description, this long at most.
const TOOLTIP_MS = 6500;
// On screen, how far a place may be to pan there; farther, the camera zooms
// out, crosses and zooms in again.
const PAN_PX = 1400;
// The view's bar charts are worked out a moment after the camera rests.
const REST_MS = 350;

// What a view zoomed in holds (see `viewport.close_up` in the Landscape's
// state): nothing zoomed out, and zeros while its tiles load.
const close_up = (demo) => demo.state({ max_bars: 0 }).viewport?.close_up;
const detail_drawn = (demo) => {
  const held = close_up(demo);
  return Boolean(held && held.transcripts > 0 && held.cell_boundaries > 0);
};
// Until the transcripts and cell boundaries of the view are drawn.
const drawn = async (demo) => {
  await demo.wait(REST_MS);
  await demo.until(() => detail_drawn(demo), 15000);
};
// The names of the view's leading bars: cell clusters, and genes.
const leading = (demo, count = 3) => {
  const { clusters = [], genes = [] } =
    demo.state({ max_bars: count }).viewport || {};
  return {
    clusters: clusters.map((each) => each.name),
    genes: genes.map((each) => each.name),
  };
};

// To a place at high zoom (nothing to do when already there), then until its
// transcripts and cell boundaries are drawn.
const go = async (demo, target, zoom = CLOSE, ms = 2000) => {
  const from = demo.settings().view;
  const far = Math.hypot(
    target[0] - from.target[0],
    target[1] - from.target[1]
  );
  const on_screen = far * 2 ** Math.min(zoom, from.zoom);
  if (on_screen > PAN_PX && from.zoom > zoom - 2.5) {
    // Out far enough that the way there is a few hundred pixels, and across
    // half of it; then in.
    const out = Math.min(zoom, from.zoom) - Math.log2(on_screen / 500);
    await demo.view(
      {
        target: [
          (from.target[0] + target[0]) / 2,
          (from.target[1] + target[1]) / 2,
        ],
        zoom: out,
      },
      ms * 0.45
    );
    await demo.view({ target, zoom }, ms * 0.55);
  } else {
    await demo.view({ target, zoom }, ms);
  }
  await drawn(demo);
};

// The whole section, as the view first showed it.
const overview = (demo) => {
  const { target, zoom } = demo.initial().view;
  return { target: [target[0], target[1]], zoom };
};

// Transcripts at this size (unless they are), or at the size the Landscape
// started with.
const size_transcripts = async (demo, size) => {
  const wanted = size ?? demo.initial().sliders?.trx?.size;
  if (wanted != null && demo.settings().sliders?.trx?.size !== wanted)
    await demo.apply({ sliders: { trx: { size: wanted } } });
};

// The transcript drawn nearest a place in the view ([x, y], fractions of it):
// where its dot is, in pixels from the view's top left.
const transcript_near = (el, viz, [x, y]) => {
  const [view] = [...el.querySelectorAll('canvas')]
    .map((canvas) => canvas.getBoundingClientRect())
    .sort((a, b) => b.width * b.height - a.width * a.height);
  if (!view || typeof viz?.pick !== 'function') return null;
  try {
    return viz.pick({
      x: x * view.width,
      y: y * view.height,
      radius: 60,
      layers: ['transcripts'],
    });
  } catch {
    return null;
  }
};
// Whether the Landscape's tooltip shows.
const tooltip_shown = (el) => {
  const tip = el.querySelector('.deck-tooltip');
  return Boolean(
    tip?.textContent.trim() &&
      tip.style.display !== 'none' &&
      tip.style.visibility !== 'hidden'
  );
};

const same = (a, b) =>
  a.length === b.length && a.every((name, index) => name === b[index]);
// Shows these genes (their transcripts, and cells by their expression), unless
// it does.
const show_genes = async (demo, genes) => {
  if (!same(demo.settings().genes || [], genes)) await demo.apply({ genes });
};

/**
 * The demo's steps: from the whole section to transcripts and cell
 * boundaries, the cloud of transcripts and a transcript's tooltip, the bar
 * charts of the current viewport, selecting cell clusters and genes, the
 * transcript size, expression across the tissue, a search for several genes,
 * three kidney structures, an image channel, and what else Celldega has (its
 * linked visualizations, and its methods for neighborhoods and cohorts). Each
 * step goes where it takes place first, and sets the transcript size it shows,
 * so it plays the same when the progress bar jumps to it.
 */
export const atera_kidney_demo = (el) => {
  const search = () =>
    el.querySelector('.ui_container input[placeholder="Gene search"]');
  // The TRX button shows and hides the transcripts of a close view: clicked,
  // unless they are as asked.
  const trx_button = () => by_text(el, 'TRX');
  const show_transcripts = async (demo, shown) => {
    if ((demo.settings().layers?.transcripts !== false) === shown) return;
    await demo.click(trx_button());
    await demo.apply({ layers: { transcripts: shown } });
  };
  // The TRX slider: the one slider in the part of the control panel that
  // holds the TRX button (and no other part's, if it is not there).
  const trx_slider = () => {
    const panel = el.querySelector('.ui_container');
    for (
      let box = trx_button()?.parentElement;
      box && box !== panel;
      box = box.parentElement
    ) {
      const sliders = box.querySelectorAll('input[type="range"]');
      if (sliders.length) return sliders.length === 1 ? sliders[0] : null;
    }
    return null;
  };

  // One cell cluster from its bar, more with Shift-clicks, then none.
  const select_clusters = async (demo, first, more) => {
    let caption = demo.say(
      "Click a cell cluster's bar to show\n" +
        `only its cells, here cluster ${first}`,
      3000
    );
    await demo.click(bar(el, first));
    await demo.apply({ clusters: [first] });
    await caption;
    caption = demo.say('Shift-click more bars\nto add cell clusters', 3600);
    const shown = [first];
    for (const name of more) {
      await demo.click(bar(el, name));
      shown.push(name);
      await demo.apply({ clusters: [...shown] });
      await demo.wait(300);
    }
    await caption;
    // The first click leaves that cluster alone; the second, none.
    caption = demo.say('Click a bar twice\nto clear the selection', 2400);
    await demo.click(bar(el, shown[shown.length - 1]), { double: true });
    await demo.apply({ clusters: [] });
    await caption;
  };

  // A structure of the tour: its genes shown, their transcripts large enough
  // to see among many cells, there, then named.
  const visit = async (demo, { at, genes }, text, zoom = -1.2, ms = 3100) => {
    await show_genes(demo, genes);
    await size_transcripts(demo, GENE_SIZE);
    await go(demo, at, zoom, 1700);
    await demo.say(text, ms);
  };

  return [
    step(
      'Introduction',
      async (demo) => {
        await demo.say(
          // (Lines short enough for a phone's width.)
          "Celldega's Landscape visualization lets\n" +
            'users visualize large (>1B transcript)\n' +
            'datasets across vast distance scales,\n' +
            'from whole tissue to sub-cellular',
          5600
        );
        await demo.say("Here we're exploring\nan Atera kidney dataset", 2300);
      },
      9500
    ),
    step(
      'Zoom in to transcripts',
      async (demo) => {
        const caption = demo.say(
          'Scroll to zoom in,\nfrom the whole tissue',
          3200
        );
        await demo.wait(500);
        await size_transcripts(demo, CLOUD_SIZE);
        await go(demo, TUBULES, CLOUD, 3000);
        await caption;
        // Said once they are drawn, with how many there are.
        const loaded = close_up(demo)?.transcripts;
        await demo.say(
          'At high zoom, Celldega loads all\n' +
            'the transcripts in view' +
            (loaded ? `: ${loaded.toLocaleString('en-US')} here` : ''),
          4000
        );
        await demo.say(
          'Transcripts are colored by gene,\n' +
            'cell boundaries by cell cluster',
          3400
        );
      },
      15000
    ),
    step(
      'The transcript cloud',
      async (demo, viz) => {
        await size_transcripts(demo, SINGLE_SIZE);
        let caption = demo.say(
          'Zoom in further to see the transcript cloud\n' +
            'and explore the local distribution of transcripts',
          4600
        );
        await demo.wait(400);
        await go(demo, TUBULES, SINGLE, 2200);
        await caption;
        // A transcript, and then another of a different gene where there is
        // one: each named by its tooltip.
        const found = POINTED_AT.map((place) => transcript_near(el, viz, place))
          .filter(Boolean)
          .filter(
            (each, index, all) =>
              all.findIndex((other) => other.name === each.name) === index
          );
        if (!found.length) return;
        for (const [index, transcript] of found.entries()) {
          const leave = await demo.hover({ px: [transcript.x, transcript.y] });
          await demo.until(() => tooltip_shown(el), TOOLTIP_MS);
          // Said once the first tooltip shows.
          if (index) await demo.wait(2200);
          else await demo.say('Hover over a transcript\nto see its gene', 3000);
          leave();
        }
      },
      17000
    ),
    step(
      'Bar charts of the viewport',
      async (demo) => {
        await size_transcripts(demo);
        await go(demo, TUBULES);
        const [cluster_chart, gene_chart] = bar_charts(el);
        // Each chart is outlined while it is explained, and both while they
        // change.
        let outlined = demo.outline(cluster_chart);
        await demo.say(
          'The cell cluster bars count the cells\n' +
            'of each cluster in the current viewport',
          3200
        );
        outlined();
        outlined = demo.outline(gene_chart);
        await demo.say('The gene bars count\nthe transcripts in view', 2700);
        outlined();
        outlined = demo.outline(cluster_chart, gene_chart);
        const before = JSON.stringify(leading(demo, 5));
        const caption = demo.say(
          'Drag to pan: both charts update\nfor the new local region',
          3800
        );
        await demo.view({ target: GLOMERULI, zoom: CLOSE }, 2200);
        await demo.wait(REST_MS);
        await demo.until(
          () =>
            detail_drawn(demo) && JSON.stringify(leading(demo, 5)) !== before,
          15000
        );
        await caption;
        const { clusters, genes } = leading(demo, 1);
        if (clusters.length && genes.length)
          await demo.say(
            `Here cell cluster ${clusters[0]} is the most abundant,\n` +
              `and ${genes[0]} the most abundant transcript`,
            3200
          );
        outlined();
      },
      17000
    ),
    step(
      'Select cell clusters',
      async (demo) => {
        await size_transcripts(demo);
        await go(demo, GLOMERULI);
        // Without the transcripts drawn over them, the cells show.
        let caption = demo.say(
          'Click TRX to hide the transcripts,\n' +
            'for a clearer view of the cells',
          2800
        );
        await show_transcripts(demo, false);
        await caption;
        const [first, ...more] = leading(demo, 3).clusters;
        if (first) await select_clusters(demo, first, more);
        caption = demo.say('Click TRX again to\nshow the transcripts', 2200);
        await show_transcripts(demo, true);
        await caption;
      },
      17000
    ),
    step(
      'Select genes',
      async (demo) => {
        await show_transcripts(demo, true);
        await go(demo, GLOMERULI);
        const [gene, added] = BAR_GENES;
        let caption = demo.say(
          "Click a gene's bar to show its transcripts\n" +
            `and color cells by its expression, here ${gene}`,
          3400
        );
        await demo.click(bar(el, gene));
        await demo.apply({ genes: [gene] });
        await caption;
        caption = demo.say(
          `Shift-click to add a gene, here ${added}:\n` +
            'cells show the summed expression',
          3400
        );
        await demo.click(bar(el, added));
        await demo.apply({ genes: [gene, added] });
        await caption;
        // Selecting a gene slid the TRX slider to a larger size; it goes on
        // from there.
        caption = demo.say(
          'Drag the TRX slider to make\nthe transcripts even larger',
          3200
        );
        const slider = trx_slider();
        if (slider)
          await demo.drag(slider, [GENE_SIZE], { ms: 900, hold: 500 });
        await size_transcripts(demo, GENE_SIZE);
        await caption;
      },
      12000
    ),
    step(
      'Expression across the tissue',
      async (demo) => {
        await show_genes(demo, BAR_GENES);
        const caption = demo.say(
          'Zoomed out, cells colored by expression\n' +
            'reveal patterns across the whole tissue',
          4600
        );
        await demo.wait(400);
        await demo.view(overview(demo), 2400);
        // The cells take their colors once the camera rests.
        await demo.wait(1200);
        await caption;
      },
      6500
    ),
    step(
      'Search for several genes',
      async (demo) => {
        await demo.view(overview(demo), 1200);
        let caption = demo.say(
          'To look for T cells, search for two\n' +
            'T cell marker genes, separated by commas',
          4200
        );
        await demo.type(search(), SEARCH_GENES.join(', '));
        await demo.apply({ genes: SEARCH_GENES });
        await caption;
        await demo.say(
          'Cells turn red by their summed expression:\n' +
            'this colors cells by what they express',
          4400
        );
        // Where they are strongest; what shows there is said once it has.
        caption = demo.say('Zoom in where it is strongest', 2400);
        await size_transcripts(demo, GENE_SIZE);
        await go(demo, SEARCH_REGION, CLOSER, 2800);
        await caption;
        await demo.say(
          "There the genes' transcripts show\nwithin the cell boundaries",
          3600
        );
      },
      17500
    ),
    step(
      'Kidney structures',
      async (demo) => {
        await visit(
          demo,
          GLOMERULUS,
          'A round glomerulus\nwith NPHS2 transcripts'
        );
        await visit(
          demo,
          VESSEL,
          'A blood vessel: cells with MYH11 and TAGLN\n' +
            'transcripts ring an open lumen'
        );
        await visit(
          demo,
          TUBULE,
          'A kidney tubule: AQP2 transcripts fill\n' +
            'most cells, and CA12 highlights\n' +
            'the intercalated cells between them',
          CLOSE,
          4800
        );
      },
      22000
    ),
    step(
      'Image channels',
      async (demo) => {
        await show_genes(demo, TUBULE.genes);
        await size_transcripts(demo, GENE_SIZE);
        await go(demo, TUBULE.at, CLOSE);
        const slider = el.querySelector('.ui_container input[name="DAPI"]');
        const start = Number(slider?.value ?? 50);
        const caption = demo.say(
          'Sliders set the intensity of\neach image channel, here DAPI',
          3000
        );
        await demo.wait(500);
        await demo.drag(slider, [100, 10, start], { ms: 800, hold: 350 });
        await caption;
      },
      6500
    ),
    step(
      'Beyond the Landscape',
      async (demo) => {
        // Said over the whole tissue, as the view pulls back to it.
        await demo.apply({ genes: [] });
        const caption = demo.say(
          'Celldega also has linkable data and\n' +
            'information visualizations, such as a\n' +
            'Clustergram for exploring high-dimensional\n' +
            'gene expression or neighborhood data',
          6200
        );
        await demo.view(overview(demo), 2200);
        await caption;
        await demo.say(
          'Supporting analysis methods and data\n' +
            'structures enable neighborhood- and\n' +
            'cohort-level spatial multi-omic analysis',
          5200
        );
        await demo.say('Explore these in the documentation', 2800);
      },
      16500
    ),
    step(
      'Try it yourself',
      async (demo) => {
        await demo.apply({ genes: [] });
        const caption = demo.say('Now try it yourself', 2600);
        await demo.view(overview(demo), 2200);
        await caption;
      },
      4500
    ),
  ];
};
