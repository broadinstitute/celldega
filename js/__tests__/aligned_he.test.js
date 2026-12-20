/* global require */

const fs = require('fs');
const path = require('path');

const strip = (file) =>
  fs
    .readFileSync(path.join(__dirname, file), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');

class TileLayer {
  constructor(props) {
    this.props = props;
    this.id = props.id;
  }
  clone(props) {
    return new TileLayer({ ...this.props, ...props });
  }
}
const makeAPI = () => {
  const code = [
    strip('../global_variables/image_info.js'),
    strip('../deck-gl/layers/image_layers.js'),
    strip('../ui/control_style.js'),
    strip('../ui/image_source.js'),
    strip('../deck-gl/layers/tissue_border_layer.js'),
    strip('../deck-gl/utils/layers_ist.js'),
    `return { make_image_layers, make_yearbook_image_layers,
      toggle_visibility_image_layers, toggle_visibility_single_image_layer,
      update_opacity_single_image_layer, make_image_source_control, set_image_info, get_layers_list,
      get_aligned_he, get_image_sources, is_active_image_source, is_rgb_image };`,
  ].join('\n');
  return new Function(
    'TileLayer',
    'options',
    'getModelMatrixProps',
    'create_get_tile_data',
    'create_render_tile_sublayers',
    'create_simple_render_tile_sublayers',
    'refresh_layer',
    code
  )(
    TileLayer,
    {},
    () => ({}),
    (...args) => ({ type: 'files', args }),
    () => 'fluorescence',
    () => 'rgb',
    jest.fn()
  );
};
const state = (he = true) => ({
  img: {
    image_info: [{ name: 'dapi', button_name: 'DAPI', color: [0, 0, 255] }],
    image_format: '.jpeg',
    landscape_parameters: {
      max_pyramid_zoom: 12,
      tile_size: 250,
      ...(he
        ? {
            aligned_he: {
              name: 'h_and_e',
              button_name: 'H&E',
              image_format: '.webp',
            },
          }
        : {}),
    },
  },
  dimensions: { width: 3000, height: 2000, tileSize: 512 },
  global_base_url: '/data',
  obs_store: { viz_image_layers: { get: () => true } },
  containers: {},
});
const control = (api, viz, layers) => {
  const view_modes = document.createElement('div');
  const channels = document.createElement('div');
  return {
    view_modes,
    channels,
    select: api.make_image_source_control(viz, layers, view_modes, channels),
  };
};
const change = (select, value) => {
  select.value = value;
  select.dispatchEvent(new Event('change'));
};

test('legacy datasets retain fluorescence and have no visible source control', async () => {
  const api = makeAPI();
  const viz = state(false);
  const layers = { image_layers: await api.make_image_layers(viz) };
  expect(layers.image_layers).toHaveLength(1);
  expect(layers.image_layers[0].props.renderSubLayers).toBe('fluorescence');
  expect(control(api, viz, layers).select.hidden).toBe(true);
});

test('Landscape switches only backgrounds; RGB, format, IMG visibility and overlays survive', async () => {
  const api = makeAPI();
  const viz = state();
  const cells = {};
  const transcripts = {};
  const layers = {
    image_layers: await api.make_image_layers(viz),
    cell_layer: cells,
    trx_layer: transcripts,
  };
  const { select, channels, view_modes } = control(api, viz, layers);
  // The selector sits in the view-mode row, not in the channel panel.
  expect(select.parentElement).toBe(view_modes);
  expect(viz.containers.image_source).toBe(select);
  expect([...select.options].map((o) => o.textContent)).toEqual(['FLR', 'H&E']);
  expect(layers.image_layers.map((l) => l.props.visible)).toEqual([
    true,
    false,
  ]);
  change(select, 'he');
  expect(layers.image_layers.map((l) => l.props.visible)).toEqual([
    false,
    true,
  ]);
  expect(channels.style.display).toBe('none');
  const he = layers.image_layers[1];
  expect(he.props.renderSubLayers).toBe('rgb');
  expect(he.props.getTileData.args.slice(0, 4)).toEqual([
    '/data',
    'h_and_e',
    '.webp',
    12,
  ]);
  api.toggle_visibility_image_layers(layers, false);
  expect(layers.image_layers.every((l) => !l.props.visible)).toBe(true);
  api.toggle_visibility_image_layers(layers, true);
  expect(layers.image_layers.map((l) => l.props.visible)).toEqual([
    false,
    true,
  ]);
  change(select, 'primary');
  expect(channels.style.display).toBe('');
  expect(layers.image_layers.map((l) => l.props.visible)).toEqual([
    true,
    false,
  ]);
  expect(layers.cell_layer).toBe(cells);
  expect(layers.trx_layer).toBe(transcripts);
});

test('Yearbook keeps H&E selected on paging and gives each portrait a fresh, distinct ID on opacity updates', async () => {
  const api = makeAPI();
  const viz = state();
  const portraits = [
    { x: 500, y: 500 },
    { x: 1500, y: 1000 },
  ];
  const layers = {
    image_layers: await api.make_yearbook_image_layers(
      viz,
      portraits,
      100,
      'page0'
    ),
  };
  const { select } = control(api, viz, layers);
  change(select, 'he');
  layers.image_layers = await api.make_yearbook_image_layers(
    viz,
    portraits,
    100,
    'page1'
  );
  api.toggle_visibility_image_layers(layers, true);
  expect(layers.image_layers.map((l) => l.props.visible)).toEqual([
    false,
    true,
    false,
    true,
  ]);
  expect(layers.image_layers[1].props.renderSubLayers).toBe('rgb');
  const ids = layers.image_layers.map((l) => l.id);
  api.update_opacity_single_image_layer(viz, layers, 'DAPI', 2, {
    DAPI: [0, 0, 255],
  });
  const updated = layers.image_layers.map((l) => l.id);
  // Only fluorescence layers get new IDs (forcing deck.gl to re-render cached
  // tiles); they stay portrait-specific, so none collide.
  expect(updated[0]).toBe(`${ids[0]}-op2`);
  expect(updated[1]).toBe(ids[1]);
  expect(new Set(updated).size).toBe(updated.length);
  api.update_opacity_single_image_layer(viz, layers, 'DAPI', 3, {
    DAPI: [0, 0, 255],
  });
  expect(layers.image_layers[0].id).toBe(`${ids[0]}-op3`);
  change(select, 'primary');
  api.toggle_visibility_single_image_layer(layers, 'DAPI', false);
  expect(layers.image_layers.every((l) => !l.props.visible)).toBe(true);
});

test('RGB sources use the existing Parquet reader in both views', async () => {
  const api = makeAPI();
  const viz = state();
  viz.use_row_groups = true;
  const reader = { readTile: jest.fn(async () => null) };
  viz.row_group_readers = { images: { h_and_e: reader } };
  const landscape = await api.make_image_layers(viz);
  const yearbook = await api.make_yearbook_image_layers(
    viz,
    [{ x: 100, y: 100 }],
    100,
    'page0'
  );
  for (const layers of [landscape, yearbook]) {
    expect(layers[1].props.renderSubLayers).toBe('rgb');
    // eslint-disable-next-line no-await-in-loop
    await layers[1].props.getTileData({ index: { x: 2, y: 3, z: -1 } });
    expect(reader.readTile).toHaveBeenLastCalledWith(11, 2, 3);
  }
});

test('switching to a dataset without H&E resets the source and hides the control', async () => {
  const api = makeAPI();
  const viz = state();
  const layers = { image_layers: await api.make_image_layers(viz) };
  const { select, channels } = control(api, viz, layers);
  change(select, 'he');
  delete viz.img.landscape_parameters.aligned_he;
  api.set_image_info(viz.img, viz.img.image_info);
  layers.image_layers = await api.make_image_layers(viz);
  viz.update_image_source_control();
  expect(select.hidden).toBe(true);
  expect(channels.style.display).toBe('');
  expect(layers.image_source).toBe('primary');
  expect(layers.image_layers[0].props.visible).toBe(true);
});

test('inactive H&E tiles are not submitted to deck.gl for loading', async () => {
  const api = makeAPI();
  const viz = state();
  const layers = { image_layers: await api.make_image_layers(viz) };
  expect(api.get_layers_list(layers, true, viz)).toEqual([
    layers.image_layers[0],
  ]);
  layers.image_source = 'he';
  expect(api.get_layers_list(layers, true, viz)).toEqual([
    layers.image_layers[1],
  ]);
});

test('fluorescence channel selection survives switching backgrounds', async () => {
  const api = makeAPI();
  const viz = state();
  const layers = { image_layers: await api.make_image_layers(viz) };
  const { select } = control(api, viz, layers);
  api.toggle_visibility_single_image_layer(layers, 'DAPI', false);
  change(select, 'he');
  expect(layers.image_layers.map((l) => l.props.visible)).toEqual([
    false,
    true,
  ]);
  change(select, 'primary');
  expect(layers.image_layers.every((l) => !l.props.visible)).toBe(true);
});

test.each([
  [2, 0.4],
  [5, 1],
  [10, 1],
])(
  'RGB opacity slider value %s fades the layer to %s and stays RGB',
  async (slider, expected) => {
    const api = makeAPI();
    const viz = state(false);
    viz.img.image_info = [{ name: 'h_and_e', button_name: 'H&E' }];
    const layers = { image_layers: await api.make_image_layers(viz) };
    api.update_opacity_single_image_layer(viz, layers, 'H&E', slider, {});
    expect(layers.image_layers[0].props.renderSubLayers).toBe('rgb');
    expect(layers.image_layers[0].props.opacity).toBeCloseTo(expected);
  }
);

test('fluorescence opacity updates only the matching channel and re-renders via a new ID', async () => {
  const api = makeAPI();
  const viz = state();
  viz.img.image_info.push({
    name: 'dna',
    button_name: 'DNA',
    color: [0, 255, 0],
  });
  const layers = { image_layers: await api.make_image_layers(viz) };
  const [dapi, dna, he] = layers.image_layers;
  api.update_opacity_single_image_layer(viz, layers, 'DAPI', 2, {
    DAPI: [0, 0, 255],
  });
  expect(layers.image_layers[0]).not.toBe(dapi);
  expect(layers.image_layers[0].id).toBe(`${dapi.id}-op2`);
  expect(layers.image_layers[0].props.renderSubLayers).toBe('fluorescence');
  expect(layers.image_layers[1]).toBe(dna);
  expect(layers.image_layers[2]).toBe(he);
});

describe('image source helpers', () => {
  test.each([
    [undefined, undefined, true],
    [undefined, 'primary', true],
    ['primary', undefined, true],
    ['he', 'he', true],
    ['he', undefined, false],
    ['primary', 'he', false],
  ])('is_active_image_source(%s, %s) -> %s', (layer, active, expected) => {
    expect(makeAPI().is_active_image_source(layer, active)).toBe(expected);
  });

  test.each([
    [undefined, null],
    [{}, null],
    [{ name: '' }, null],
    [{ name: 42 }, null],
    [{ name: 'h_and_e' }, { name: 'h_and_e' }],
  ])('get_aligned_he(%j)', (aligned_he, expected) => {
    const img = { landscape_parameters: { aligned_he } };
    expect(makeAPI().get_aligned_he(img)).toEqual(expected);
  });

  test('get_image_sources tags sources without mutating image_info', () => {
    const api = makeAPI();
    const { img } = state();
    const sources = api.get_image_sources(img);
    expect(sources.map((s) => [s.name, s.image_source])).toEqual([
      ['dapi', 'primary'],
      ['h_and_e', 'he'],
    ]);
    expect(img.image_info[0].image_source).toBeUndefined();
  });

  test('is_rgb_image recognises the aligned source and legacy names', () => {
    const api = makeAPI();
    expect(api.is_rgb_image({ image_source: 'he', name: 'x' })).toBe(true);
    expect(api.is_rgb_image({ name: 'h_and_e' })).toBe(true);
    expect(api.is_rgb_image({ name: 'h&e' })).toBe(true);
    expect(api.is_rgb_image({ name: 'dapi', image_source: 'primary' })).toBe(
      false
    );
  });
});

describe('one image dropdown: IMG / FLR / H&E / NONE', () => {
  // The IMG button: a click toggles it (blue = on), as text_buttons.js does.
  const with_img_button = (api, viz, layers) => {
    const view_modes = document.createElement('div');
    const channels = document.createElement('div');
    const img = document.createElement('div');
    img.style.color = 'blue';
    const clicks = [];
    img.addEventListener('click', () => {
      const show = img.style.color !== 'blue';
      img.style.color = show ? 'blue' : 'gray';
      viz.img_layer_visible = show;
      clicks.push(show);
    });
    view_modes.appendChild(img);
    viz.buttons = { buttons: { img: { node: () => img } } };
    const select = api.make_image_source_control(
      viz,
      layers,
      view_modes,
      channels
    );
    return { select, img, clicks, channels };
  };
  const shown = (select) =>
    [...select.options].filter((o) => !o.hidden).map((o) => o.textContent);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  test('without an H&E: IMG or NONE, in place of the IMG button', async () => {
    const api = makeAPI();
    const viz = state(false);
    const layers = { image_layers: await api.make_image_layers(viz) };
    const { select, img, clicks } = with_img_button(api, viz, layers);
    expect(shown(select)).toEqual(['IMG', 'NONE']);
    expect(select.nextSibling).toBe(img);
    expect(img.style.display).toBe('none');
    expect([select.value, select.style.color]).toEqual(['primary', 'blue']);
    change(select, 'none');
    expect(clicks).toEqual([false]);
    expect([select.value, select.style.color]).toEqual(['none', 'gray']);
    change(select, 'primary');
    expect(clicks).toEqual([false, true]);
    expect([select.value, select.style.color]).toEqual(['primary', 'blue']);
  });

  test('with an H&E: FLR, H&E or NONE; picking an image turns it on', async () => {
    const api = makeAPI();
    const viz = state();
    const layers = { image_layers: await api.make_image_layers(viz) };
    const { select, clicks, channels } = with_img_button(api, viz, layers);
    expect(shown(select)).toEqual(['FLR', 'H&E', 'NONE']);
    change(select, 'none');
    change(select, 'he');
    expect(clicks).toEqual([false, true]);
    expect(viz.img.image_source).toBe('he');
    expect(channels.style.display).toBe('none');
    expect(layers.image_layers.map((l) => l.props.visible)).toEqual([
      false,
      true,
    ]);
    expect([select.value, select.style.color]).toEqual(['he', 'blue']);
  });

  test('follows the IMG button: gray while the UMAP hides the image', async () => {
    const api = makeAPI();
    const viz = state(false);
    const layers = { image_layers: await api.make_image_layers(viz) };
    const { select, img, clicks } = with_img_button(api, viz, layers);
    img.style.color = 'gray'; // the view switched to UMAP
    await settle();
    expect([select.value, select.style.color]).toEqual(['primary', 'gray']);
    // NONE there just remembers it (no click, so the view stays on the UMAP).
    change(select, 'none');
    expect(clicks).toEqual([]);
    expect(viz.img_layer_visible).toBe(false);
    expect(select.value).toBe('none');
  });
});
