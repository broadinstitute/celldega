/**
 * The arithmetic of SpatialData RFC 3 (tiled points) and RFC 4 (tiled shapes) queries.
 *
 * These pin what the reader must get right without any I/O: the metadata it accepts, the
 * tile ids of a box (C order, last axis fastest), the area-weighted count_in_view, the
 * budget and level, the bands read whole and the band cut at p < b, the exact threshold on
 * the stored priority k (p = k / 2^16), and the RFC 4 tiles selected by their bounds.
 *
 * The readers' network path is covered by scripts/spatialdata_rfc/validate_rfc_reader.mjs,
 * which runs them against a real store and checks the storage variants against each other.
 */

/* global require */

const fs = require('fs');
const path = require('path');

const read = (relativePath) =>
  fs.readFileSync(path.join(__dirname, relativePath), 'utf8');

// The suite has no babel transform, so ESM syntax is rewritten by hand, as the other tests
// in this directory do. Modules are concatenated so imported names resolve.
const strip = (source) =>
  source
    .replace(/^import \* as (\w+) from '[^']+';$/gm, 'const $1 = {};')
    .replace(/^import \{[^}]*\} from '[^']+';$/gm, '')
    .replace(/^import \w+ from '[^']+';$/gm, '')
    .replace(/^export const /gm, 'const ')
    .replace(/^export class /gm, 'class ');

const load = (sources, names, prelude = '') => {
  const code = `${prelude}\n${sources.map((s) => strip(read(s))).join('\n')}\nmodule.exports = { ${names.join(', ')} };`;
  const module = { exports: {} };
  new Function('module', 'exports', code)(module, module.exports);
  return module.exports;
};

const RFC = load(
  ['../spatialdata/rfc/spatial_index.js'],
  [
    'RFC3_SPEC_URL',
    'RFC4_SPEC_URL',
    'P_COLUMN',
    'parseIndexVersion',
    'readPointsIndex',
    'readShapesIndex',
    'tilesInBox',
    'countInView',
    'chooseLevel',
    'bandPrefixFraction',
    'priorityThreshold',
    'lowerBound',
    'prefixLengths',
    'mergeRanges',
    'planTileMajorRead',
    'planShapesRead',
  ]
);

const T = load(
  ['../spatialdata/rfc/transforms.js'],
  [
    'IDENTITY_AFFINE',
    'composeAffine',
    'invertAffine',
    'applyAffine',
    'transformBox',
    'affineFromTransform',
    'elementToSystem',
  ]
);

const pointsAttrs = (levels, extra = {}) => ({
  zarr_conventions: [{ spec_url: RFC.RFC3_SPEC_URL }],
  spatial_index: {
    version: '0.1.0-draft+parquet',
    axes: ['x', 'y'],
    levels,
    ...extra,
  },
});

// Two levels over x in [0, 4): level 0 has four tiles of 1, level 1 two tiles of 2.
// Rows: band 1 first (tiles 0, 1: 2 rows each), then band 0 (tiles 0-3: 6 rows each).
const twoLevels = () =>
  RFC.readPointsIndex(
    pointsAttrs([
      { origin: [0, 0], tile_size: [1, 1], grid_shape: [4, 1], P: 1 },
      { origin: [0, 0], tile_size: [2, 1], grid_shape: [2, 1], P: 0.25 },
    ])
  );
const twoLevelOffsets = () => [
  [4, 10, 16, 22, 28],
  [0, 2, 4],
];

describe('RFC 3 metadata', () => {
  it('parses the version and the storage suffix', () => {
    expect(RFC.parseIndexVersion('0.1.0-draft+parquet')).toEqual({
      major: 0,
      minor: 1,
      patch: 0,
      prerelease: 'draft',
      storage: 'parquet',
    });
    expect(RFC.parseIndexVersion('0.1.3+zarr').storage).toBe('zarr');
    expect(() => RFC.parseIndexVersion('0.1.0')).toThrow(/unrecognised/);
    expect(() => RFC.parseIndexVersion('0.2.0+zarr')).toThrow(/not supported/);
  });

  it('reads the levels and the Parquet sidecar name', () => {
    const index = twoLevels();
    expect(index.storage).toBe('parquet');
    expect(index.levels.map((l) => l.nTiles)).toEqual([4, 2]);
    expect(index.levels.map((l) => l.P)).toEqual([1, 0.25]);
    expect(index.parquetSidecar).toBe('spatial_index.parquet.json');
    expect(RFC.readPointsIndex({})).toBeNull();
  });

  it('refuses P(0) other than 1, rates that do not decrease, and no y axis', () => {
    const level = (P) => ({
      origin: [0, 0],
      tile_size: [1, 1],
      grid_shape: [1, 1],
      P,
    });
    expect(() => RFC.readPointsIndex(pointsAttrs([level(0.5)]))).toThrow(
      /P\(0\) must be 1/
    );
    expect(() =>
      RFC.readPointsIndex(pointsAttrs([level(1), level(1)]))
    ).toThrow(/decrease strictly/);
    expect(() =>
      RFC.readPointsIndex({
        spatial_index: {
          version: '0.1.0+zarr',
          axes: ['x'],
          levels: [level(1)],
        },
      })
    ).toThrow(/x and y/);
  });

  it('reads an RFC 4 index: Parquet only, one level, the annotating table', () => {
    const index = (version, levels) => ({
      spatial_index: { version, axes: ['x', 'y'], levels, table: 'table' },
    });
    const level = { origin: [0, 0], tile_size: [5, 5], grid_shape: [2, 3] };
    expect(RFC.readShapesIndex(index('0.1.0+parquet', [level])).table).toBe(
      'table'
    );
    expect(() => RFC.readShapesIndex(index('0.1.0+zarr', [level]))).toThrow(
      /Parquet/
    );
    expect(() =>
      RFC.readShapesIndex(index('0.1.0+parquet', [level, level]))
    ).toThrow(/exactly one level/);
  });
});

describe('RFC 3 tiles of a box', () => {
  it('numbers tiles in C order over the declared axes, the last fastest', () => {
    const level = {
      origin: [0, 0, 0],
      tileSize: [1, 1, 10],
      gridShape: [4, 3, 1],
    };
    const { ids, weights } = RFC.tilesInBox(level, ['x', 'y', 'z'], {
      x: [1.5, 2.5],
      y: [0, 0.5],
    });
    // (ix, iy, iz) -> ix * 3 + iy; z is not in the box, so it spans its one tile
    expect(Array.from(ids)).toEqual([3, 6]);
    expect(Array.from(weights)).toEqual([0.25, 0.25]);
    expect(
      RFC.tilesInBox(level, ['x', 'y', 'z'], { x: [5, 6], y: [0, 1] }).ids
        .length
    ).toBe(0);
  });

  it('weights count_in_view by the part of each tile in view', () => {
    const index = twoLevels();
    // Only level-0 tile 3 (6 rows) and level-1 tile 1 (2 rows), 60% and 30% inside.
    const count = RFC.countInView(index, twoLevelOffsets(), {
      x: [3.2, 3.8],
      y: [0, 1],
    });
    expect(count).toBeCloseTo(6 * 0.6 + 2 * 0.3);
  });
});

describe('RFC 3 budget, level and the band cut', () => {
  const levels = [{ P: 1 }, { P: 0.25 }, { P: 0.0625 }];

  it('takes b = min(1, max_points / n) and the coarsest level with P(l) >= b', () => {
    expect(RFC.chooseLevel(levels, 100, 500)).toEqual({ budget: 1, level: 0 });
    expect(RFC.chooseLevel(levels, 4000, 500)).toEqual({
      budget: 0.125,
      level: 1,
    });
    expect(RFC.chooseLevel(levels, 1e9, 500_000).level).toBe(2);
  });

  it('expects the part of band l with p < b to be (b - P(l+1)) / (P(l) - P(l+1))', () => {
    expect(RFC.bandPrefixFraction(levels, 1, 0.125)).toBeCloseTo(1 / 3);
    expect(RFC.bandPrefixFraction(levels, 1, 0.25)).toBe(1);
    expect(RFC.bandPrefixFraction(levels, 2, 0.03125)).toBeCloseTo(0.5);
  });

  it('keeps exactly the stored k with k / 2^16 < b', () => {
    for (const b of [1, 0.5, 0.25, 0.1, 1 / 3, 1e-6]) {
      const t = RFC.priorityThreshold(b);
      expect((t - 1) / 2 ** 16).toBeLessThan(b);
      expect(t / 2 ** 16).toBeGreaterThanOrEqual(b);
    }
    expect(RFC.priorityThreshold(1)).toBe(65536);
    expect(RFC.priorityThreshold(0.25)).toBe(16384);
    expect(RFC.P_COLUMN).toBe('__spatialdata_p__');
  });

  it('finds the first priority at or above a threshold', () => {
    const p = Uint16Array.from([1, 5, 5, 9, 12]);
    expect(RFC.lowerBound(p, 5)).toBe(1);
    expect(RFC.lowerBound(p, 6)).toBe(3);
    expect(RFC.lowerBound(p, 100)).toBe(5);
    expect(RFC.lowerBound(p, 0)).toBe(0);
  });

  it('cuts each range at p < b, across the pieces of a range', () => {
    const pieces = [
      { range: 0, p: [1, 5, 9] },
      { range: 0, p: [12, 20] },
      { range: 1, p: [2, 3, 50] },
      { range: 2, p: [1, 11] },
      { range: 2, p: [12] },
    ];
    expect(RFC.prefixLengths(pieces, 10)).toEqual([3, 0, 2, 1, 0]);
  });
});

describe('RFC 3 tile-major plan', () => {
  const box = { x: [0, 4], y: [0, 1] };

  it('reads every band whole when the view fits the budget', () => {
    const plan = RFC.planTileMajorRead(twoLevels(), twoLevelOffsets(), box, {
      maxPoints: 100,
    });
    expect(plan.level).toBe(0);
    expect(plan.budget).toBe(1);
    expect(plan.ranges).toEqual([[0, 28]]);
    expect(plan.cuts).toEqual([]);
    expect(plan.rows).toBe(28);
  });

  it('reads every point in view without a budget, as the Landscape does', () => {
    const plan = RFC.planTileMajorRead(twoLevels(), twoLevelOffsets(), box, {
      maxPoints: Infinity,
    });
    expect(plan).toMatchObject({ level: 0, budget: 1, cuts: [], rows: 28 });
    expect(plan.ranges).toEqual([[0, 28]]);
  });

  it('reads the coarser bands whole and cuts each tile of band l', () => {
    const plan = RFC.planTileMajorRead(twoLevels(), twoLevelOffsets(), box, {
      maxPoints: 14,
    });
    // b = 0.5: level 0, band 1 (p < 0.25) whole, band 0 tiles cut at p < 0.5
    expect(plan.level).toBe(0);
    expect(plan.budget).toBe(0.5);
    expect(plan.ranges).toEqual([[0, 4]]);
    expect(plan.cuts).toEqual([
      [4, 10],
      [10, 16],
      [16, 22],
      [22, 28],
    ]);
    expect(plan.cutFraction).toBeCloseTo(1 / 3);
    expect(plan.threshold).toBe(32768);
    expect(plan.rows).toBe(28);
    expect(plan.tiles).toBe(6);
  });

  it('cuts nothing when b equals P(l)', () => {
    const plan = RFC.planTileMajorRead(twoLevels(), twoLevelOffsets(), box, {
      maxPoints: 7,
    });
    expect(plan).toMatchObject({ level: 1, budget: 0.25, cuts: [], rows: 4 });
    expect(plan.ranges).toEqual([[0, 4]]);
  });

  it('cuts the coarsest band when even it exceeds the budget', () => {
    const plan = RFC.planTileMajorRead(twoLevels(), twoLevelOffsets(), box, {
      maxPoints: 3.5,
    });
    expect(plan.level).toBe(1);
    expect(plan.ranges).toEqual([]);
    expect(plan.cuts).toEqual([
      [0, 2],
      [2, 4],
    ]);
    expect(plan.cutFraction).toBeCloseTo(0.5);
  });

  it('merges touching ranges and drops empty ones', () => {
    expect(
      RFC.mergeRanges([
        [0, 2],
        [2, 4],
        [5, 5],
        [5, 6],
        [5, 7],
      ])
    ).toEqual([
      [0, 4],
      [5, 7],
    ]);
  });
});

describe('RFC 4 shapes plan', () => {
  // Three tiles in 2-D: tile 1 is empty, with NaN bounds; bounds are (N, 2, d).
  const offsets = [0, 2, 2, 5];
  const bounds = Float64Array.from([
    0,
    0,
    1,
    1,
    NaN,
    NaN,
    NaN,
    NaN,
    5,
    5,
    6,
    6,
  ]);

  it('selects the tiles whose bounds meet the box, never an empty one', () => {
    expect(
      RFC.planShapesRead(offsets, bounds, 2, ['x', 'y'], {
        x: [0.5, 5.5],
        y: [0.5, 5.5],
      })
    ).toEqual({ ranges: [[0, 5]], tiles: 2, rows: 5 });
    expect(
      RFC.planShapesRead(offsets, bounds, 2, ['x', 'y'], {
        x: [2, 3],
        y: [2, 3],
      })
    ).toEqual({ ranges: [], tiles: 0, rows: 0 });
  });
});

describe('Parquet ranges by row group', () => {
  const { splitRanges } = load(
    ['../spatialdata/rfc/tables.js'],
    ['splitRanges'],
    'class ParquetReaderLifecycle {}\nconst getPq = () => null;'
  );

  it('splits global rows by file and row group, keeping the range of each piece', () => {
    const fileStarts = [0, 10, 25];
    const groups = { 0: [0, 4, 10], 1: [0, 15] };
    expect(
      splitRanges(
        [
          [2, 12],
          [20, 25],
        ],
        fileStarts,
        (f) => groups[f]
      )
    ).toEqual([
      { range: 0, file: 0, group: 0, start: 2, end: 4 },
      { range: 0, file: 0, group: 1, start: 0, end: 6 },
      { range: 0, file: 1, group: 0, start: 0, end: 2 },
      { range: 1, file: 1, group: 0, start: 10, end: 15 },
    ]);
  });
});

describe('coordinate transformations', () => {
  it('composes scale, translation and sequence into one affine', () => {
    const scale = { type: 'scale', scale: [2, 4] };
    const shift = { type: 'translation', translation: [10, 20] };
    const m = T.affineFromTransform({
      type: 'sequence',
      transformations: [scale, shift],
    });
    expect(T.applyAffine(m, 1, 1)).toEqual([12, 24]);
    expect(T.applyAffine(T.invertAffine(m), 12, 24)).toEqual([1, 1]);
  });

  it('picks the transformation to the named coordinate system', () => {
    const attrs = {
      coordinateTransformations: [
        { type: 'scale', scale: [3, 3], output: { name: 'aligned' } },
        { type: 'scale', scale: [2, 2], output: { name: 'global' } },
      ],
    };
    expect(T.elementToSystem(attrs, 'global')).toEqual([
      [2, 0, 0],
      [0, 2, 0],
    ]);
  });

  it('maps a box through an affine', () => {
    const m = T.affineFromTransform({ type: 'scale', scale: [2, 0.5] });
    expect(T.transformBox(m, { x: [1, 2], y: [4, 8] })).toEqual({
      x: [2, 4],
      y: [2, 4],
    });
  });
});

describe('Landscape parameters from a spatial index', () => {
  const L = load(
    [
      '../spatialdata/rfc/spatial_index.js',
      '../spatialdata/rfc/transforms.js',
      '../spatialdata/rfc/landscape.js',
    ],
    [
      'splitStoreOptions',
      'landscapeParametersFromSpatialIndex',
      'DEFAULT_MAX_SHAPES',
    ]
  );

  const root = () => ({
    consolidated_metadata: {
      metadata: {
        'points/transcripts': {
          attributes: {
            ...pointsAttrs([
              { origin: [0, 0], tile_size: [30, 30], grid_shape: [4, 4], P: 1 },
            ]),
            coordinateTransformations: [
              { type: 'scale', scale: [5, 5], output: { name: 'global' } },
            ],
          },
        },
        'shapes/cell_boundaries': {
          attributes: {
            zarr_conventions: [{ spec_url: RFC.RFC4_SPEC_URL }],
            spatial_index: {
              version: '0.1.0+parquet',
              axes: ['x', 'y'],
              levels: [
                { origin: [0, 0], tile_size: [50, 50], grid_shape: [3, 3] },
              ],
              table: 'table',
            },
          },
        },
        'images/morphology': { attributes: {} },
      },
    },
  });

  it('splits options off the store URL fragment', () => {
    expect(
      L.splitStoreOptions('https://h/d.zarr#points=t_zarr&max_shapes=3')
    ).toEqual({
      url: 'https://h/d.zarr',
      options: { points: 't_zarr', max_shapes: '3' },
    });
    expect(L.splitStoreOptions('https://h/d.zarr')).toEqual({
      url: 'https://h/d.zarr',
      options: {},
    });
  });

  it('derives the view grid, the elements and the read limits', () => {
    const params = L.landscapeParametersFromSpatialIndex(root());
    // level-0 tile of 30 element units, 5 display units each
    expect(params.tile_size).toBe(150);
    expect(params.spatial_index).toEqual({
      points: 'transcripts',
      shapes: 'cell_boundaries',
      table: 'table',
      points_elements: ['transcripts'],
      shapes_elements: ['cell_boundaries'],
      max_shapes: L.DEFAULT_MAX_SHAPES,
    });
    expect(params.spatialdata.image_element).toBe('morphology');
    expect(params.spatialdata.transform_element).toBe('shapes/cell_boundaries');
  });

  it('takes the shapes limit from the options, and refuses unknown elements', () => {
    const params = L.landscapeParametersFromSpatialIndex(root(), {
      max_shapes: '10',
      cluster: 'leiden',
    });
    expect(params.spatial_index).toMatchObject({ max_shapes: 10 });
    expect(params.spatialdata.cluster_column).toBe('leiden');
    expect(() =>
      L.landscapeParametersFromSpatialIndex(root(), { points: 'missing' })
    ).toThrow(/no element "missing"/);
    expect(L.landscapeParametersFromSpatialIndex({})).toBeNull();
  });
});
