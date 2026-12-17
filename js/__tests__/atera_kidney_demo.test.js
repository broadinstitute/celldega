/* global require */

// The Atera kidney Landscape's guided demo (docs/assets/js/
// atera_kidney_landscape.js), shared by the landing page and the Landscape
// guide: what it does to the Landscape, in order, and what its captions say.
// Played against a stand-in for the demo controller that records each action.

const fs = require('fs');
const path = require('path');

const DOCS_JS = path.join(__dirname, '..', '..', 'docs', 'assets', 'js');
const text_of = (file) => fs.readFileSync(path.join(DOCS_JS, file), 'utf8');
const read = (file) =>
  text_of(file)
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export (const|function) /gm, '$1 ');

const rendered = [];
const celldega = {
  landscape: jest.fn(async (el, options) => {
    rendered.push(options);
    return {};
  }),
};
const {
  ATERA_KIDNEY,
  atera_kidney_demo,
  atera_kidney_landscape,
  overview_zoom,
} = new Function(
  'celldega',
  `${read('demo_helpers.js')}
  ${read('atera_kidney_landscape.js')}
  return { ATERA_KIDNEY, atera_kidney_demo, atera_kidney_landscape, overview_zoom };`
)(celldega);

// Where a Landscape of this dataset loads transcripts on its own: with tiles
// of 250 px and at most 50 in view, a 700 x 450 px view does from about this
// zoom.
const TRANSCRIPT_ZOOM = -1.6;
const OVERVIEW = { target: [28965, 16350, 0], zoom: -6.5 };

// The size a Landscape draws transcripts at to begin with, as its TRX slider
// counts it; what selecting a gene slides it to; and the slider's top.
const DEFAULT_SIZE = 25;
const FULL_SIZE = 200;
const LARGEST_SIZE = 400;

// A control panel with the Landscape's sliders, bar charts and search box, and
// its view (684 by 450) with the tooltip it draws over it.
const make_page = () => {
  const el = document.createElement('div');
  el.innerHTML = `
    <div class="ui_container">
      <input name="DAPI" type="range" min="0" max="100" value="50">
      <div class="trx"><div><div class="label">TRX</div></div>
        <div><input class="trx_size" type="range" min="0" max="400" value="25"></div>
      </div>
      <div class="bar_container clusters"><svg>
        ${['5', '20', '16', '27'].map((name) => `<g><text>${name}</text></g>`).join('')}
      </svg></div>
      <div class="bar_container genes"><svg>
        ${['EPAS1', 'PODXL', 'CLIC5'].map((name) => `<g><text>${name}</text></g>`).join('')}
      </svg></div>
      <input type="text" placeholder="X gene">
      <input type="text" placeholder="Gene search">
    </div>
    <canvas></canvas>
    <div class="deck-tooltip" style="display: none"></div>`;
  document.body.replaceChildren(el);
  // Laid out: jsdom gives no element a size.
  const box = (top, bottom) => () => ({
    left: 0,
    top,
    right: 100,
    bottom,
    width: 100,
    height: bottom - top,
  });
  el.querySelector('.ui_container').getBoundingClientRect = box(0, 100);
  el.querySelectorAll('.bar_container').forEach((chart) => {
    chart.getBoundingClientRect = box(20, 90);
  });
  el.querySelector('.label').getBoundingClientRect = box(0, 20);
  el.querySelector('canvas').getBoundingClientRect = () => ({
    left: 0,
    top: 100,
    width: 684,
    height: 450,
  });
  return el;
};

// The Landscape's part: `pick` finds a transcript 5 px right of and below
// where it looks, of another gene at each place.
const make_viz = () => {
  const viz = {
    picked: [],
    pick: (asked) => {
      viz.picked.push(asked);
      return {
        layer: 'transcripts',
        name: `T${Math.round(asked.x)}`,
        x: asked.x + 5,
        y: asked.y + 5,
      };
    },
  };
  return viz;
};

// The demo controller's part: every action is recorded, and the Landscape
// answers as one that has loaded what the view needs.
const play = async (el, viz = make_viz()) => {
  const log = [];
  const sized = (size) => ({ trx: { size, opacity: 100 } });
  const settings = {
    view: { ...OVERVIEW },
    clusters: [],
    sliders: sized(DEFAULT_SIZE),
  };
  const tooltip = el.querySelector('.deck-tooltip');
  const name_of = (target) =>
    (target?.classList?.contains('bar_container') ? target.className : null) ??
    target?.querySelector?.('text')?.textContent ??
    target?.getAttribute?.('placeholder') ??
    target?.getAttribute?.('name') ??
    target?.className;
  const demo = {
    say: async (text) => log.push(['say', text]),
    wait: async () => {},
    until: async (test) => {
      log.push(['until', Boolean(test())]);
      return true;
    },
    click: async (target, options) =>
      log.push(['click', name_of(target), ...(options ? [options] : [])]),
    type: async (target, text) => log.push(['type', name_of(target), text]),
    drag: async (target, stops) => {
      log.push(['drag', name_of(target), stops]);
      // The TRX slider sets the transcript size.
      if (target?.className === 'trx_size')
        settings.sliders = sized(stops[stops.length - 1]);
    },
    // The Landscape shows its tooltip for what is pointed at, until it is not.
    hover: async (target) => {
      log.push(['hover', target]);
      tooltip.textContent = 'transcript: G';
      tooltip.style.display = 'block';
      return () => {
        log.push(['hover left']);
        tooltip.style.display = 'none';
      };
    },
    outline: (...targets) => {
      const names = targets.map(name_of);
      log.push(['outline', ...names]);
      return () => log.push(['outline removed', ...names]);
    },
    apply: async (changes) => {
      log.push(['apply', changes]);
      if (changes.genes?.length) delete settings.clusters;
      else if (changes.genes) settings.clusters = [];
      // A gene selection slides the transcripts to full size, and clearing it
      // puts them back.
      if (changes.genes?.length && !settings.genes?.length)
        settings.sliders = sized(FULL_SIZE);
      else if (changes.genes && !changes.genes.length && settings.genes?.length)
        settings.sliders = sized(DEFAULT_SIZE);
      Object.assign(settings, JSON.parse(JSON.stringify(changes)));
      if (changes.sliders?.trx)
        settings.sliders = sized(changes.sliders.trx.size);
      if (!settings.genes?.length) delete settings.genes;
    },
    view: async (to) => {
      const same =
        to.zoom === settings.view.zoom &&
        to.target.every((value, i) => value === settings.view.target[i]);
      if (same) return;
      log.push(['view', to.target, to.zoom]);
      settings.view = { target: [...to.target, 0].slice(0, 3), zoom: to.zoom };
    },
    settings: () => JSON.parse(JSON.stringify(settings)),
    initial: () => ({
      view: { ...OVERVIEW },
      clusters: [],
      sliders: sized(DEFAULT_SIZE),
    }),
    state: ({ max_bars = 3 } = {}) => {
      const close = settings.view.zoom > TRANSCRIPT_ZOOM;
      // Other bars lead each view.
      const here = Math.round(settings.view.target[0]);
      return {
        viewport: {
          clusters: ['5', '20', '16', '27']
            .map((name) => ({ name, value: 9 }))
            .slice(0, max_bars),
          genes: [`G${here}`, 'PODXL', 'CLIC5']
            .map((name) => ({ name, value: 9 }))
            .slice(0, max_bars),
          ...(close
            ? { close_up: { transcripts: 468888, cell_boundaries: 100 } }
            : {}),
        },
      };
    },
  };
  const steps = atera_kidney_demo(el);
  const marks = [];
  for (const step of steps) {
    marks.push([step.topic, log.length]);
    // eslint-disable-next-line no-await-in-loop -- the steps play in order
    await step.run(demo, viz);
  }
  return { log, steps, marks, settings, viz };
};

const part = (played, topic) => {
  const index = played.marks.findIndex(([name]) => name === topic);
  const [, start] = played.marks[index];
  const end = played.marks[index + 1]?.[1] ?? played.log.length;
  return played.log.slice(start, end);
};
const said = (entries) =>
  entries.filter(([kind]) => kind === 'say').map(([, text]) => text);
const one_line = (text) => text.replace(/\s+/g, ' ');

describe('the Atera kidney Landscape, where the docs show it', () => {
  test('opens on the whole section of the pinned dataset', async () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'clientWidth', { value: 684 });
    await atera_kidney_landscape(el, { height: 450 });
    expect(rendered[0]).toEqual({
      base_url: ATERA_KIDNEY,
      ini_x: 28965,
      ini_y: 16350,
      ini_zoom: -6.5,
      height: 450,
    });
    expect(ATERA_KIDNEY).toMatch(
      /Celldega_Atera_v1_WTA_Kidney_non_diseased_FFPE\/[0-9a-f]{40}$/
    );
  });

  test('the whole section fits a narrow view too', () => {
    // 59,700 x 34,700 image pixels with a margin.
    for (const [width, height] of [
      [684, 450],
      [1000, 500],
      [340, 450],
      [300, 500],
    ]) {
      const scale = 2 ** overview_zoom(width, height);
      expect(59700 * scale).toBeLessThanOrEqual(width);
      expect(34700 * scale).toBeLessThanOrEqual(height);
      // Not smaller than a tenth of a zoom level asks.
      expect(
        Math.max((59700 * scale) / width, (34700 * scale) / height)
      ).toBeGreaterThan(2 ** -0.11);
    }
    expect(overview_zoom(340, 450)).toBeLessThan(overview_zoom(684, 450));
  });

  test('the landing page and the Landscape guide share it, and its demo', () => {
    for (const page of ['index.js', 'visualization_previews.js']) {
      const source = text_of(page);
      expect(source).toMatch(
        /import \{[^}]*atera_kidney_demo[^}]*atera_kidney_landscape[^}]*\} from '\.\/atera_kidney_landscape\.js';/
      );
      expect(source).toContain('atera_kidney_landscape(el, {');
      expect(source).toContain('DEMO_PACE');
      // Neither names a dataset of its own for the Landscape.
      expect(source).not.toMatch(/Xenium_Prime_Human_Skin/);
    }
    expect(text_of('index.js')).toContain('atera_kidney_demo(el, viz)');
    expect(text_of('visualization_previews.js')).toContain(
      "'preview-landscape': { steps: atera_kidney_demo }"
    );
  });
});

describe('the demo of the Atera kidney Landscape', () => {
  let played;
  beforeAll(async () => {
    played = await play(make_page());
  });

  test('its parts, in order', () => {
    expect(played.steps.map((step) => step.topic)).toEqual([
      'Introduction',
      'Zoom in to transcripts',
      'The transcript cloud',
      'Bar charts of the viewport',
      'Select cell clusters',
      'Select genes',
      'Expression across the tissue',
      'Search for several genes',
      'Kidney structures',
      'Image channels',
      'Beyond the Landscape',
      'Try it yourself',
    ]);
    // Each says how long it takes, for its segment of the progress bar.
    played.steps.forEach((step) => expect(step.ms).toBeGreaterThan(3000));
  });

  test('introduces the Landscape and the dataset', () => {
    const intro = said(part(played, 'Introduction')).map(one_line);
    expect(intro).toEqual([
      "Celldega's Landscape visualization lets users visualize large (>1B " +
        'transcript) datasets across vast distance scales, from whole tissue ' +
        'to sub-cellular',
      "Here we're exploring an Atera kidney dataset",
    ]);
    // Nothing moves before it has been said.
    expect(part(played, 'Introduction').map(([kind]) => kind)).toEqual([
      'say',
      'say',
    ]);
  });

  test('the first zoom goes to where cells hold a cloud of transcripts, and waits for them', () => {
    const zoom = part(played, 'Zoom in to transcripts');
    const moves = zoom.filter(([kind]) => kind === 'view');
    expect(moves).toEqual([['view', [17350, 16125], 0.3]]);
    expect(moves[0][2]).toBeGreaterThan(TRANSCRIPT_ZOOM);
    // Larger than a Landscape starts with, so that the cloud shows.
    expect(zoom.filter(([kind]) => kind === 'apply')).toEqual([
      ['apply', { sliders: { trx: { size: 50 } } }],
    ]);
    // They are described only once the view holds them: that every one in
    // view is loaded, with how many that is.
    const kinds = zoom.map(([kind]) => kind);
    const described = zoom.findIndex(
      ([kind, text]) => kind === 'say' && /transcripts/.test(text)
    );
    expect(kinds.indexOf('view')).toBeLessThan(kinds.indexOf('until'));
    expect(kinds.indexOf('until')).toBeLessThan(described);
    expect(zoom[kinds.indexOf('until')]).toEqual(['until', true]);
    expect(said(zoom).map(one_line)).toEqual([
      'Scroll to zoom in, from the whole tissue',
      'At high zoom, Celldega loads all the transcripts in view: 468,888 here',
      'Transcripts are colored by gene, cell boundaries by cell cluster',
    ]);
  });

  test('then closer, to single transcripts, and points at two for their tooltips', () => {
    const cloud = part(played, 'The transcript cloud');
    // Before the bar charts, and with nothing selected.
    expect(
      played.steps.map((step) => step.topic).indexOf('The transcript cloud')
    ).toBe(2);
    expect(cloud.filter(([kind]) => kind === 'view')).toEqual([
      ['view', [17350, 16125], 2],
    ]);
    expect(cloud.filter(([kind]) => kind === 'apply')).toEqual([
      ['apply', { sliders: { trx: { size: 100 } } }],
    ]);
    expect(said(cloud).map(one_line)).toEqual([
      'Zoom in further to see the transcript cloud and explore the local ' +
        'distribution of transcripts',
      'Hover over a transcript to see its gene',
    ]);
    // Transcripts alone are looked for, near two places in the lower part of
    // the view, once the view holds them.
    expect(played.viz.picked).toEqual([
      { x: 0.3 * 684, y: 0.58 * 450, radius: 60, layers: ['transcripts'] },
      { x: 0.56 * 684, y: 0.7 * 450, radius: 60, layers: ['transcripts'] },
    ]);
    const kinds = cloud.map(([kind]) => kind);
    expect(kinds.indexOf('until')).toBeLessThan(kinds.indexOf('hover'));
    // Each is pointed at where the Landscape draws it, until its tooltip has
    // shown; then the pointer leaves it.
    expect(cloud.filter(([kind]) => kind.startsWith('hover'))).toEqual([
      ['hover', { px: [0.3 * 684 + 5, 0.58 * 450 + 5] }],
      ['hover left'],
      ['hover', { px: [0.56 * 684 + 5, 0.7 * 450 + 5] }],
      ['hover left'],
    ]);
    // The caption comes once the first tooltip shows.
    expect(kinds.slice(kinds.indexOf('hover'))).toEqual([
      'hover',
      'until',
      'say',
      'hover left',
      'hover',
      'until',
      'hover left',
    ]);
    const shown = cloud.filter(([kind]) => kind === 'until').slice(-2);
    expect(shown).toEqual([
      ['until', true],
      ['until', true],
    ]);
  });

  test('a Landscape that finds no transcript there, or cannot look, is not pointed at', async () => {
    for (const viz of [{ pick: () => null }, {}]) {
      // eslint-disable-next-line no-await-in-loop -- one play after another
      const without = await play(make_page(), viz);
      const cloud = part(without, 'The transcript cloud');
      expect(cloud.filter(([kind]) => kind.startsWith('hover'))).toEqual([]);
      expect(said(cloud)).toHaveLength(1);
      // The demo goes on to the bar charts all the same.
      expect(said(part(without, 'Bar charts of the viewport'))).toHaveLength(4);
    }
  });

  test('two transcripts of one gene: one tooltip says it', async () => {
    const viz = {
      pick: ({ x, y }) => ({ layer: 'transcripts', name: 'FTL', x, y }),
    };
    const same = await play(make_page(), viz);
    expect(
      part(same, 'The transcript cloud').filter(([kind]) => kind === 'hover')
    ).toHaveLength(1);
  });

  test('pans at high zoom with the bar charts outlined, then removes the outlines', () => {
    const bars = part(played, 'Bar charts of the viewport');
    const kinds = bars.map(([kind]) => kind);
    // Back out to a view of many cells, at the size the Landscape started with.
    expect(bars.slice(0, 2)).toEqual([
      ['apply', { sliders: { trx: { size: DEFAULT_SIZE } } }],
      ['view', [17350, 16125], -1],
    ]);
    // Each chart while it is explained, then both while the view moves.
    expect(bars.filter(([kind]) => kind.startsWith('outline'))).toEqual([
      ['outline', 'bar_container clusters'],
      ['outline removed', 'bar_container clusters'],
      ['outline', 'bar_container genes'],
      ['outline removed', 'bar_container genes'],
      ['outline', 'bar_container clusters', 'bar_container genes'],
      ['outline removed', 'bar_container clusters', 'bar_container genes'],
    ]);
    const pan = bars.filter(([kind]) => kind === 'view')[1];
    // A pan: the zoom stays where transcripts show.
    expect(pan).toEqual(['view', [19150, 16125], -1]);
    expect(bars.indexOf(pan)).toBeGreaterThan(
      bars.findIndex(
        ([kind, ...names]) => kind === 'outline' && names.length === 2
      )
    );
    // The charts are waited for, then what leads them is named, before the
    // outlines go.
    expect(kinds.lastIndexOf('until')).toBeGreaterThan(bars.indexOf(pan));
    const last_said = bars.map(([kind]) => kind).lastIndexOf('say');
    expect(last_said).toBeLessThan(kinds.lastIndexOf('outline removed'));
    expect(one_line(bars[last_said][1])).toBe(
      'Here cell cluster 5 is the most abundant, and G19150 the most ' +
        'abundant transcript'
    );
    expect(said(bars).map(one_line)).toEqual(
      expect.arrayContaining([
        'The cell cluster bars count the cells of each cluster in the ' +
          'current viewport',
        'The gene bars count the transcripts in view',
        'Drag to pan: both charts update for the new local region',
      ])
    );
  });

  test('hides the transcripts, selects a cell cluster, adds two with Shift-clicks, clears them, and shows the transcripts again', () => {
    const clusters = part(played, 'Select cell clusters');
    // The TRX button is clicked before the cell clusters are shown, and again
    // after them.
    expect(
      clusters.filter(([kind]) => kind === 'click' || kind === 'apply')
    ).toEqual([
      ['click', 'label'],
      ['apply', { layers: { transcripts: false } }],
      ['click', '5'],
      ['apply', { clusters: ['5'] }],
      ['click', '20'],
      ['apply', { clusters: ['5', '20'] }],
      ['click', '16'],
      ['apply', { clusters: ['5', '20', '16'] }],
      ['click', '16', { double: true }],
      ['apply', { clusters: [] }],
      ['click', 'label'],
      ['apply', { layers: { transcripts: true } }],
    ]);
    expect(said(clusters).map(one_line)).toEqual([
      'Click TRX to hide the transcripts, for a clearer view of the cells',
      "Click a cell cluster's bar to show only its cells, here cluster 5",
      'Shift-click more bars to add cell clusters',
      'Click a bar twice to clear the selection',
      'Click TRX again to show the transcripts',
    ]);
    // The genes that follow show their transcripts.
    const genes = part(played, 'Select genes');
    expect(
      genes.some(([kind, name]) => kind === 'click' && name === 'label')
    ).toBe(false);
  });

  test('selects a gene from its bar, adds another, and drags the TRX slider to make them larger', () => {
    const genes = part(played, 'Select genes');
    // Selecting a gene made its transcripts larger already. The slider is
    // dragged to its top, twice that: nothing more is asked of the Landscape
    // for it.
    expect(
      genes.filter(([kind]) => ['click', 'apply', 'drag'].includes(kind))
    ).toEqual([
      ['click', 'PODXL'],
      ['apply', { genes: ['PODXL'] }],
      ['click', 'CLIC5'],
      ['apply', { genes: ['PODXL', 'CLIC5'] }],
      ['drag', 'trx_size', [LARGEST_SIZE]],
    ]);
    expect(one_line(said(genes)[2])).toBe(
      'Drag the TRX slider to make the transcripts even larger'
    );
  });

  test('without its TRX slider, the transcripts are made larger all the same', async () => {
    const el = make_page();
    el.querySelector('.trx_size').remove();
    const without = await play(el);
    expect(
      part(without, 'Select genes').filter(([kind]) =>
        ['apply', 'drag'].includes(kind)
      )
    ).toEqual([
      ['apply', { genes: ['PODXL'] }],
      ['apply', { genes: ['PODXL', 'CLIC5'] }],
      ['apply', { sliders: { trx: { size: LARGEST_SIZE } } }],
    ]);
  });

  test('transcripts left hidden are shown before a gene is selected', async () => {
    // (The progress bar may jump here from the cell clusters.)
    const el = make_page();
    const steps = atera_kidney_demo(el);
    const log = [];
    const settings = {
      view: { target: [19150, 16125, 0], zoom: -1 },
      layers: { transcripts: false },
      sliders: { trx: { size: DEFAULT_SIZE } },
    };
    const nothing = async () => {};
    const demo = {
      say: nothing,
      wait: nothing,
      until: async () => true,
      drag: nothing,
      view: nothing,
      click: async (target) =>
        log.push([
          'click',
          target?.querySelector?.('text')?.textContent ?? target?.className,
        ]),
      apply: async (changes) => {
        log.push(['apply', changes]);
        Object.assign(settings, JSON.parse(JSON.stringify(changes)));
      },
      settings: () => JSON.parse(JSON.stringify(settings)),
      initial: () => ({ sliders: { trx: { size: DEFAULT_SIZE } } }),
      state: () => ({
        viewport: { close_up: { transcripts: 1, cell_boundaries: 1 } },
      }),
    };
    await steps.find((step) => step.topic === 'Select genes').run(demo);
    expect(log.slice(0, 3)).toEqual([
      ['click', 'label'],
      ['apply', { layers: { transcripts: true } }],
      ['click', 'PODXL'],
    ]);
    expect(log[3]).toEqual(['apply', { genes: ['PODXL'] }]);
  });

  test('zooms out to the whole tissue with the genes shown', () => {
    const out = part(played, 'Expression across the tissue');
    expect(out.filter(([kind]) => kind !== 'say')).toEqual([
      ['view', [28965, 16350], -6.5],
    ]);
    expect(played.log.indexOf(out[0])).toBeGreaterThan(
      played.log.findIndex(
        ([kind, changes]) => kind === 'apply' && changes.genes?.length === 2
      )
    );
    expect(one_line(said(out)[0])).toBe(
      'Zoomed out, cells colored by expression reveal patterns across the ' +
        'whole tissue'
    );
  });

  test('searches for TRAC, CD8A in the gene search box, then zooms in to their transcripts', () => {
    const search = part(played, 'Search for several genes');
    expect(search.filter(([kind]) => kind !== 'say')).toEqual([
      ['type', 'Gene search', 'TRAC, CD8A'],
      ['apply', { genes: ['TRAC', 'CD8A'] }],
      ['view', [6563, 17082], -0.2],
      ['until', true],
    ]);
    // (The transcripts are as large as the slider left them.)
    const captions = said(search).map(one_line);
    // What the search is for, and why these two genes.
    expect(captions[0]).toBe(
      'To look for T cells, search for two T cell marker genes, separated ' +
        'by commas'
    );
    // What the cells then show is their expression: no cell is called one.
    expect(captions[1]).toBe(
      'Cells turn red by their summed expression: this colors cells by ' +
        'what they express'
    );
    // The view goes in under one caption; what shows there is said once drawn.
    expect(captions.slice(2)).toEqual([
      'Zoom in where it is strongest',
      "There the genes' transcripts show within the cell boundaries",
    ]);
    expect(search.map(([kind]) => kind).slice(-4)).toEqual([
      'say',
      'view',
      'until',
      'say',
    ]);
  });

  test('tours a glomerulus, a blood vessel and a tubule, each by its genes', () => {
    const tour = part(played, 'Kidney structures');
    expect(tour.filter(([kind]) => kind !== 'say')).toEqual([
      ['apply', { genes: ['NPHS2'] }],
      ['view', [7825, 15675], -1.2],
      ['until', true],
      ['apply', { genes: ['MYH11', 'TAGLN'] }],
      ['view', [5026, 16354], -1.2],
      ['until', true],
      // Two genes that tell the tubule's cells apart.
      ['apply', { genes: ['AQP2', 'CA12'] }],
      ['view', [4225, 17025], -1],
      ['until', true],
    ]);
    // Named once there, with its transcripts drawn.
    expect(tour.map(([kind]) => kind)).toEqual(
      Array(3).fill(['apply', 'view', 'until', 'say']).flat()
    );
    expect(said(tour).map(one_line)).toEqual([
      'A round glomerulus with NPHS2 transcripts',
      'A blood vessel: cells with MYH11 and TAGLN transcripts ring an open lumen',
      'A kidney tubule: AQP2 transcripts fill most cells, and CA12 ' +
        'highlights the intercalated cells between them',
    ]);
    // The transcripts are as large as the slider was left: its top.
    expect(played.settings.sliders.trx.size).toBe(DEFAULT_SIZE);
  });

  test('adjusts the DAPI slider briefly and puts it back', () => {
    const image = part(played, 'Image channels');
    expect(image.filter(([kind]) => kind === 'drag')).toEqual([
      ['drag', 'DAPI', [100, 10, 50]],
    ]);
  });

  test('says what else Celldega has, over the whole tissue', () => {
    const more = part(played, 'Beyond the Landscape');
    expect(more.filter(([kind]) => kind !== 'say')).toEqual([
      ['apply', { genes: [] }],
      ['view', [28965, 16350], -6.5],
    ]);
    expect(said(more).map(one_line)).toEqual([
      'Celldega also has linkable data and information visualizations, ' +
        'such as a Clustergram for exploring high-dimensional gene ' +
        'expression or neighborhood data',
      'Supporting analysis methods and data structures enable ' +
        'neighborhood- and cohort-level spatial multi-omic analysis',
      'Explore these in the documentation',
    ]);
    // Short enough lines for a phone's width, as the other captions'.
    said(more).forEach((caption) =>
      caption
        .split('\n')
        .forEach((line) => expect(line.length).toBeLessThanOrEqual(42))
    );
  });

  test('ends on the whole tissue, with nothing selected', () => {
    // Already there: the part before pulled back to it.
    const end = part(played, 'Try it yourself');
    expect(end.filter(([kind]) => kind !== 'say')).toEqual([
      ['apply', { genes: [] }],
    ]);
    expect(played.settings.view).toEqual(OVERVIEW);
    expect(played.settings.genes).toBeUndefined();
    expect(said(end)).toEqual(['Now try it yourself']);
  });

  test('its wording: cell clusters, the local region, abundance', () => {
    const captions = said(played.log).map(one_line);
    const all = captions.join(' | ');
    expect(all).not.toMatch(/cell types?\b/i);
    // What surrounds the view is the local region. A neighborhood is
    // Celldega's own entity, named only where the tour says what else it has.
    const [, more] = played.marks.find(
      ([name]) => name === 'Beyond the Landscape'
    );
    const tour = said(played.log.slice(0, more)).map(one_line);
    expect(tour.join(' | ')).not.toMatch(/neighbou?rhood/i);
    expect(all).not.toMatch(/up-?regulated|down-?regulated|enriched/i);
    // T cells are what the search looks for, by two of their marker genes:
    // said once, there. No cell is said to be one.
    expect(captions.filter((caption) => /\bT cells?\b/.test(caption))).toEqual([
      'To look for T cells, search for two T cell marker genes, separated ' +
        'by commas',
    ]);
    expect(all).not.toMatch(/lymphocyte|immune/i);
    // Clusters are always cell clusters.
    captions
      .filter((caption) => /\bclusters?\b/i.test(caption))
      .forEach((caption) => expect(caption).toMatch(/cell cluster/));
    expect(all).toMatch(/current viewport/);
    expect(all).toMatch(/local region/);
    expect(all).toMatch(/most abundant/);
  });

  test('a part plays from wherever the progress bar jumps to it', async () => {
    // Each goes to its place and shows its genes first.
    const el = make_page();
    const steps = atera_kidney_demo(el);
    const from_overview = async (topic) => {
      const log = [];
      const sliders = { trx: { size: DEFAULT_SIZE, opacity: 100 } };
      const settings = { view: { ...OVERVIEW }, clusters: [], sliders };
      const demo = {
        say: async () => {},
        wait: async () => {},
        until: async () => true,
        click: async () => {},
        type: async () => {},
        drag: async () => {},
        hover: async () => () => {},
        outline: () => () => {},
        apply: async (changes) => {
          log.push(['apply', changes]);
          Object.assign(settings, JSON.parse(JSON.stringify(changes)));
        },
        view: async (to) => {
          log.push(['view', to.target, to.zoom]);
          settings.view = { target: [...to.target, 0], zoom: to.zoom };
        },
        settings: () => JSON.parse(JSON.stringify(settings)),
        initial: () => ({ view: { ...OVERVIEW }, sliders }),
        state: () => ({
          viewport: {
            clusters: [{ name: '5' }, { name: '20' }, { name: '16' }],
            genes: [{ name: 'EPAS1' }],
            close_up: { transcripts: 1, cell_boundaries: 1 },
          },
        }),
      };
      await steps.find((step) => step.topic === topic).run(demo, make_viz());
      return log;
    };
    // The transcript size it shows comes with it.
    const larger = ['apply', { sliders: { trx: { size: LARGEST_SIZE } } }];
    expect((await from_overview('The transcript cloud')).slice(0, 2)).toEqual([
      ['apply', { sliders: { trx: { size: 100 } } }],
      ['view', [17350, 16125], 2],
    ]);
    expect((await from_overview('Bar charts of the viewport'))[0]).toEqual([
      'view',
      [17350, 16125],
      -1,
    ]);
    expect((await from_overview('Select cell clusters'))[0]).toEqual([
      'view',
      [19150, 16125],
      -1,
    ]);
    expect((await from_overview('Select genes'))[0]).toEqual([
      'view',
      [19150, 16125],
      -1,
    ]);
    expect((await from_overview('Expression across the tissue'))[0]).toEqual([
      'apply',
      { genes: ['PODXL', 'CLIC5'] },
    ]);
    expect((await from_overview('Kidney structures')).slice(0, 3)).toEqual([
      ['apply', { genes: ['NPHS2'] }],
      larger,
      ['view', [7825, 15675], -1.2],
    ]);
    expect((await from_overview('Image channels')).slice(0, 3)).toEqual([
      ['apply', { genes: ['AQP2', 'CA12'] }],
      larger,
      ['view', [4225, 17025], -1],
    ]);
    // The last two go to the whole tissue, with no gene selected.
    for (const topic of ['Beyond the Landscape', 'Try it yourself']) {
      // eslint-disable-next-line no-await-in-loop -- one part at a time
      expect(await from_overview(topic)).toEqual([
        ['apply', { genes: [] }],
        ['view', [28965, 16350], -6.5],
      ]);
    }
    // A search from the whole tissue: larger before the view goes in.
    const searched = await from_overview('Search for several genes');
    expect(searched.slice(-3)).toEqual([
      ['apply', { genes: ['TRAC', 'CD8A'] }],
      larger,
      ['view', [6563, 17082], -0.2],
    ]);
  });
});
