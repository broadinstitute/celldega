/* global require */

// The mini map (utils/mini_map.js) and the tissue outline it draws
// (utils/tissue_outline.js). Loaded from source like the other tests in this
// folder (no Babel transform): strip `import`/`export` and evaluate.

const fs = require('fs');
const path = require('path');

const load = (rel_path, names) => {
  const source = fs
    .readFileSync(path.join(__dirname, rel_path), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');
  const module = { exports: {} };
  new Function(
    'module',
    `${source}\nmodule.exports = { ${names.join(', ')} };`
  )(module);
  return module.exports;
};

const { outline_from_positions, ring_area, rings_bounds, trace_rings } = load(
  '../utils/tissue_outline.js',
  ['outline_from_positions', 'ring_area', 'rings_bounds', 'trace_rings']
);

const {
  create_mini_map,
  fit_mini_map,
  mini_map_mode,
  rings_path,
  view_bounds,
  view_rect,
} = load('../utils/mini_map.js', [
  'create_mini_map',
  'fit_mini_map',
  'mini_map_mode',
  'rings_path',
  'view_bounds',
  'view_rect',
]);

// Cells on a regular lattice, `step` apart, wherever `inside(x, y)`.
const lattice = (x0, y0, x1, y1, step, inside = () => true) => {
  const out = [];
  for (let x = x0; x <= x1; x += step) {
    for (let y = y0; y <= y1; y += step) {
      if (inside(x, y)) out.push(x, y);
    }
  }
  return new Float32Array(out);
};

describe('trace_rings', () => {
  test('one closed ring around a block of the grid', () => {
    const width = 6;
    const height = 6;
    const values = new Float32Array(width * height);
    for (let y = 2; y <= 3; y++) {
      for (let x = 2; x <= 3; x++) values[y * width + x] = 1;
    }
    const rings = trace_rings(values, width, height, 0.5);
    expect(rings).toHaveLength(1);
    // Crossings are halfway to the empty neighbors: a 2 x 2 square with its
    // corners cut.
    expect(Math.abs(ring_area(rings[0]))).toBeCloseTo(3.5, 5);
    expect(rings_bounds(rings)).toEqual([1.5, 1.5, 3.5, 3.5]);
  });
});

describe('outline_from_positions', () => {
  test('wraps a square of cells', () => {
    const positions = lattice(1000, 2000, 2000, 3000, 20);
    const { rings, bin, bounds } = outline_from_positions(positions, {
      bin: 50,
    });
    expect(bin).toBe(50);
    expect(rings).toHaveLength(1);
    // The outline is the tissue's, to within two bins (the cells at x = 2000
    // are in the bin that starts there).
    expect(bounds[0]).toBeGreaterThan(1000 - 100);
    expect(bounds[0]).toBeLessThan(1000 + 10);
    expect(bounds[2]).toBeGreaterThan(2000 - 10);
    expect(bounds[2]).toBeLessThan(2000 + 100);
    const area = Math.abs(ring_area(rings[0]));
    expect(area).toBeGreaterThan(1000 * 1000 * 0.95);
    expect(area).toBeLessThan(1150 * 1150);
  });

  test('keeps a large hole and separate pieces as rings', () => {
    const positions = lattice(0, 0, 3000, 1000, 20, (x, y) => {
      // Two pieces, the first with a hole.
      if (x > 1200 && x < 2000) return false;
      const in_hole = x > 300 && x < 900 && y > 300 && y < 700;
      return !in_hole;
    });
    const { rings } = outline_from_positions(positions, { bin: 50 });
    expect(rings).toHaveLength(3);
    const signs = rings.map((ring) => Math.sign(ring_area(ring)));
    // The hole winds the other way.
    expect(signs.filter((sign) => sign === signs[0]).length).not.toBe(3);
  });

  test('drops stray cells and reads x, y of 3D positions', () => {
    const tissue = lattice(0, 0, 1000, 1000, 20);
    const positions = new Float32Array((tissue.length / 2 + 1) * 3);
    for (let i = 0; i < tissue.length / 2; i++) {
      positions[i * 3] = tissue[i * 2];
      positions[i * 3 + 1] = tissue[i * 2 + 1];
      positions[i * 3 + 2] = 7;
    }
    // One cell far from the tissue.
    positions[(tissue.length / 2) * 3] = 5000;
    positions[(tissue.length / 2) * 3 + 1] = 5000;
    const { rings } = outline_from_positions(positions, { size: 3, bin: 50 });
    expect(rings).toHaveLength(1);
  });

  test('widens the bin to keep the grid small, and outlines a subset', () => {
    const positions = lattice(0, 0, 10000, 10000, 100);
    const all = outline_from_positions(positions, { bin: 1, max_bins: 64 });
    expect(all.bin).toBeCloseTo(10000 / 64, 5);
    expect(all.rings).toHaveLength(1);

    const left = outline_from_positions(positions, {
      bin: 200,
      include: (index) => positions[index * 2] < 5000,
    });
    expect(left.bounds[2]).toBeLessThan(5300);
  });

  test('no cells: no rings', () => {
    expect(outline_from_positions(new Float32Array(0)).rings).toEqual([]);
    expect(outline_from_positions(null).rings).toEqual([]);
  });

  test('a million cells take well under a second', () => {
    const count = 1000000;
    const positions = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      positions[i * 2] = (i % 1000) * 30;
      positions[i * 2 + 1] = Math.floor(i / 1000) * 30;
    }
    const start = Date.now();
    const { rings } = outline_from_positions(positions, { bin: 470 });
    expect(rings.length).toBeGreaterThan(0);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe('mini map geometry', () => {
  test('mini_map_mode', () => {
    expect(mini_map_mode(undefined)).toBe('auto');
    expect(mini_map_mode('ON')).toBe('on');
    expect(mini_map_mode(false)).toBe('off');
    expect(mini_map_mode('nonsense')).toBe('auto');
  });

  test('fit_mini_map keeps the aspect ratio and centers the tissue', () => {
    const fit = fit_mini_map([0, 0, 2000, 1000], 110, 110, 5);
    expect(fit.scale).toBeCloseTo(0.05, 6);
    expect(fit.height).toBe(60);
    expect(0 * fit.scale + fit.dx).toBeCloseTo(5, 6);
    expect(2000 * fit.scale + fit.dx).toBeCloseTo(105, 6);

    const tall = fit_mini_map([0, 0, 1000, 4000], 110, 110, 5);
    expect(tall.height).toBe(110);
    expect(500 * tall.scale + tall.dx).toBeCloseTo(55, 6);
  });

  test('view_bounds of an orthographic view', () => {
    expect(view_bounds({ target: [100, 200, 0], zoom: -1 }, 400, 200)).toEqual([
      -300, 0, 500, 400,
    ]);
    expect(view_bounds({ target: [0, 0], zoom: 0 }, 0, 10)).toBeNull();
    expect(view_bounds(null, 10, 10)).toBeNull();
  });

  test('view_rect has a least size and stays in the mini map', () => {
    const fit = fit_mini_map([0, 0, 2000, 1000], 110, 110, 5);
    const tiny = view_rect([1000, 500, 1001, 501], fit);
    expect(tiny.width).toBeCloseTo(4, 6);
    expect(tiny.height).toBeCloseTo(4, 6);
    const huge = view_rect([-1e6, -1e6, 1e6, 1e6], fit);
    expect(huge).toEqual({ x: 0.5, y: 0.5, width: 109, height: 59 });
  });

  test('rings_path', () => {
    const fit = { scale: 1, dx: 0, dy: 0 };
    expect(
      rings_path(
        [
          [
            [0, 0],
            [10, 0],
            [10, 10],
          ],
        ],
        fit
      )
    ).toBe('M0.0,0.0L10.0,0.0L10.0,10.0Z');
  });
});

describe('create_mini_map', () => {
  const square = [
    [
      [0, 0],
      [1000, 0],
      [1000, 1000],
      [0, 1000],
    ],
  ];

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('shows while the view moves, then fades', () => {
    const mini_map = create_mini_map({ linger_ms: 500 });
    mini_map.set_regions([{ rings: square, focused: true }]);
    expect(mini_map.is_shown()).toBe(false);
    expect(mini_map.element.style.opacity).toBe('0');

    mini_map.touch();
    expect(mini_map.is_shown()).toBe(true);
    expect(mini_map.element.style.visibility).toBe('visible');
    jest.advanceTimersByTime(400);
    mini_map.touch();
    jest.advanceTimersByTime(400);
    expect(mini_map.is_shown()).toBe(true);
    jest.advanceTimersByTime(200);
    expect(mini_map.is_shown()).toBe(false);
  });

  test('pinned, it stays; unpinned, it goes', () => {
    const mini_map = create_mini_map({ linger_ms: 500 });
    mini_map.set_regions([{ rings: square, focused: true }]);
    expect(mini_map.toggle_pinned()).toBe(true);
    expect(mini_map.is_shown()).toBe(true);
    mini_map.touch();
    jest.advanceTimersByTime(5000);
    expect(mini_map.is_shown()).toBe(true);
    expect(mini_map.toggle_pinned()).toBe(false);
    expect(mini_map.is_shown()).toBe(false);
  });

  test("mode 'on' shows once there is an outline; 'off' never shows", () => {
    const on = create_mini_map({ mode: 'on' });
    expect(on.is_shown()).toBe(false);
    on.set_regions([{ rings: square, focused: true }]);
    expect(on.is_shown()).toBe(true);

    const off = create_mini_map({ mode: 'off' });
    off.set_regions([{ rings: square, focused: true }]);
    off.touch();
    expect(off.toggle_pinned()).toBe(false);
    expect(off.is_shown()).toBe(false);
  });

  test('hidden where it does not apply (a UMAP), back when it does', () => {
    const mini_map = create_mini_map();
    mini_map.set_regions([{ rings: square, focused: true }]);
    mini_map.toggle_pinned();
    mini_map.set_available(false);
    expect(mini_map.is_shown()).toBe(false);
    mini_map.touch();
    expect(mini_map.is_shown()).toBe(false);
    mini_map.set_available(true);
    expect(mini_map.is_shown()).toBe(true);
  });

  test('told again that it applies, a mini map that lingers stays', () => {
    const mini_map = create_mini_map({ linger_ms: 500 });
    mini_map.set_regions([{ rings: square, focused: true }]);
    mini_map.touch();
    mini_map.set_available(true);
    expect(mini_map.is_shown()).toBe(true);
  });

  test('pinned, the field of view is dragged; unpinned, the pointer goes through', () => {
    const moves = [];
    const mini_map = create_mini_map({
      on_move: (target, done) => moves.push([target.map(Math.round), done]),
    });
    mini_map.set_regions([{ rings: square, focused: true }]);
    mini_map.set_view([400, 400, 600, 600]);
    mini_map.touch();
    expect(mini_map.element.style.pointerEvents).toBe('none');

    mini_map.toggle_pinned();
    expect(mini_map.element.style.pointerEvents).toBe('auto');
    // jsdom lays nothing out: the SVG's box is at the origin. The tissue is
    // 1000 wide in 100px (5px margins): 0.1 px a unit, offset 5.
    const fire = (type, x, y) => {
      const event = new MouseEvent(type, {
        clientX: x,
        clientY: y,
        button: 0,
        bubbles: true,
        cancelable: true,
      });
      event.pointerId = 1;
      mini_map.element.dispatchEvent(event);
    };
    // Grabbed 20 units right of its center, it keeps that offset.
    fire('pointerdown', 5 + 52, 5 + 50);
    fire('pointermove', 5 + 72, 5 + 60);
    fire('pointerup', 5 + 82, 5 + 60);
    expect(moves).toEqual([
      [[500, 500], false],
      [[700, 600], false],
      [[800, 600], true],
    ]);
    // A press outside the field of view centers it there.
    mini_map.set_view([700, 500, 900, 700]);
    fire('pointerdown', 5 + 10, 5 + 10);
    fire('pointerup', 5 + 10, 5 + 10);
    expect(moves.slice(3)).toEqual([
      [[100, 100], false],
      [[100, 100], true],
    ]);

    mini_map.toggle_pinned();
    expect(mini_map.element.style.pointerEvents).toBe('none');
  });

  test('draws an outline per region and the field of view', () => {
    const mini_map = create_mini_map();
    const shifted = square.map((ring) => ring.map(([x, y]) => [x + 1500, y]));
    mini_map.set_regions([
      { rings: square, focused: true },
      { rings: shifted, focused: false },
      { rings: [], focused: false },
    ]);
    expect(mini_map.element.querySelectorAll('path')).toHaveLength(2);
    const rect = mini_map.element.querySelector('rect');
    expect(rect.style.display).toBe('none');
    mini_map.set_view([0, 0, 1250, 500]);
    expect(rect.style.display).toBe('');
    expect(Number(rect.getAttribute('width'))).toBeCloseTo(50, 0);
    expect(mini_map.size()).toEqual({ width: 110, height: 50 });
  });
});

describe('tissue border layer', () => {
  class PathLayer {
    constructor(props) {
      this.props = props;
      this.id = props.id;
    }
  }
  const source = fs
    .readFileSync(
      path.join(__dirname, '../deck-gl/layers/tissue_border_layer.js'),
      'utf8'
    )
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');
  const { make_tissue_border_layer } = new Function(
    'PathLayer',
    `${source}\nreturn { make_tissue_border_layer };`
  )(PathLayer);
  const obs = (background, umap) => ({
    viz_background_layer: { get: () => background },
    umap_state: { get: () => umap },
  });
  const paths = [
    [
      [0, 0],
      [1, 0],
      [1, 1],
    ],
  ];

  test('no border without an outline, or when turned off', () => {
    expect(make_tissue_border_layer({})).toBeNull();
    expect(
      make_tissue_border_layer({
        tissue_border: { enabled: true, paths: [], token: 0 },
      })
    ).toBeNull();
    expect(
      make_tissue_border_layer({
        tissue_border: { enabled: false, paths, token: 1 },
      })
    ).toBeNull();
  });

  test('white over the image background, dark otherwise; hidden in a UMAP', () => {
    const tissue_border = { enabled: true, paths, token: 3 };
    const dark = make_tissue_border_layer({
      tissue_border,
      obs_store: obs(true, false),
    });
    expect(dark.props.getColor.slice(0, 3)).toEqual([255, 255, 255]);
    expect(dark.props.visible).toBe(true);
    expect(dark.props.data).toBe(paths);
    expect(dark.props.updateTriggers.getPath).toBe(3);

    const light = make_tissue_border_layer({
      tissue_border,
      obs_store: obs(false, true),
    });
    expect(light.props.getColor[0]).toBeLessThan(100);
    expect(light.props.visible).toBe(false);
  });
});
