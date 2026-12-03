/** @jest-environment node */
/**
 * get_polygon_data must accept every vertex layout that actually reaches it.
 *
 * Parquet has no fixed-size-list type, so a writer's `fixed_size_list<n,2>` is stored as
 * a plain List; only readers that honour the embedded ARROW:schema hint (pyarrow)
 * reconstruct the fixed-size type, and parquet-wasm does not. Both interleaved forms
 * therefore occur in practice. A guard that demanded FixedSizeList returned null for both
 * DegaFiles and SpatialData, which surfaced as "Cannot destructure property 'startIndices'
 * of null". GeoArrow's separated `struct<x, y>` (what geopandas writes for SpatialData
 * shapes) must stay in separate x and y buffers.
 *
 * The fixtures are real apache-arrow vectors, so each chunk carries its own children the
 * way decoded IPC does.
 */

/* global require */

const fs = require('fs');
const path = require('path');

const arrow = require('apache-arrow');

let get_polygon_data;

beforeAll(() => {
  const source = fs
    .readFileSync(
      path.join(__dirname, '../read_parquet/get_polygon_data.js'),
      'utf8'
    )
    .replace(/^import[\s\S]*?;$/gm, '')
    .replace(/^export /gm, '');
  // Fixtures below are single-chunk, so the concatenation path is not exercised.
  const code = `const concatenate_polygon_data = () => null;\n${source}\nmodule.exports = { get_polygon_data };`;
  const mod = { exports: {} };
  new Function('module', 'exports', code)(mod, mod.exports);
  ({ get_polygon_data } = mod.exports);
});

// Two triangles: polygon -> ring -> vertex.
const TRIANGLES = [
  [
    [
      [0, 0],
      [4, 0],
      [0, 4],
    ],
  ],
  [
    [
      [10, 10],
      [14, 10],
      [10, 14],
    ],
  ],
];
const COORDS = TRIANGLES.flat(3);

const float = () => new arrow.Float64();
const nested = (vertexType) => {
  const ringType = new arrow.List(new arrow.Field('item', vertexType, false));
  return new arrow.List(new arrow.Field('item', ringType, false));
};
const VERTEX_TYPES = {
  // What parquet-wasm produces for a list of pairs.
  list: new arrow.List(new arrow.Field('item', float(), false)),
  // What pyarrow reconstructs from the ARROW:schema hint.
  fixed: new arrow.FixedSizeList(2, new arrow.Field('item', float(), false)),
  // GeoArrow separated coordinates.
  struct: new arrow.Struct([
    new arrow.Field('x', float(), false),
    new arrow.Field('y', float(), false),
  ]),
};

const roundTrip = (table) => arrow.tableFromIPC(arrow.tableToIPC(table));

const buildTable = (layout, columnName = 'geometry') => {
  const polygons =
    layout === 'struct'
      ? TRIANGLES.map((rings) =>
          rings.map((ring) => ring.map(([x, y]) => ({ x, y })))
        )
      : TRIANGLES;
  return roundTrip(
    new arrow.Table({
      [columnName]: arrow.vectorFromArray(
        polygons,
        nested(VERTEX_TYPES[layout])
      ),
    })
  );
};

describe('vertex layouts', () => {
  test.each([
    ['List (what parquet-wasm produces)', 'list'],
    ['FixedSizeList (what pyarrow reconstructs)', 'fixed'],
  ])('accepts %s', (_label, layout) => {
    const out = get_polygon_data(buildTable(layout));
    expect(out).not.toBeNull();
    expect(out.length).toBe(2);
    expect(out.attributes.getPolygon.size).toBe(2);
    expect(Array.from(out.attributes.getPolygon.value)).toEqual(COORDS);
    // polygon offset -> ring offset -> coordinate index
    expect(Array.from(out.startIndices)).toEqual([0, 3, 6]);
  });

  test('both interleaved layouts produce identical output', () => {
    const a = get_polygon_data(buildTable('list'));
    const b = get_polygon_data(buildTable('fixed'));
    expect(Array.from(a.startIndices)).toEqual(Array.from(b.startIndices));
    expect(Array.from(a.attributes.getPolygon.value)).toEqual(
      Array.from(b.attributes.getPolygon.value)
    );
  });

  test('accepts canonical GeoArrow struct<x, y> without interleaving', () => {
    const out = get_polygon_data(buildTable('struct'), 'geometry');
    expect(out).not.toBeNull();
    expect(out.length).toBe(2);
    expect(out.attributes.getPolygon).toBeUndefined();
    expect(Array.from(out.attributes.getPolygonX.value)).toEqual([
      0, 4, 0, 10, 14, 10,
    ]);
    expect(Array.from(out.attributes.getPolygonY.value)).toEqual([
      0, 0, 4, 10, 10, 14,
    ]);
    expect(Array.from(out.startIndices)).toEqual([0, 3, 6]);
  });

  test('returns null when the named column is absent', () => {
    expect(get_polygon_data(buildTable('list'), 'not_a_column')).toBeNull();
  });

  test('reads the column named by the profile', () => {
    const table = buildTable('list', 'display_geometry');
    expect(get_polygon_data(table, 'display_geometry')).not.toBeNull();
  });

  test('a non-string second argument falls back to the default names', () => {
    // Array.prototype.map passes the index as the second argument.
    const [out] = [buildTable('list')].map(get_polygon_data);
    expect(out).not.toBeNull();
    expect(out.length).toBe(2);
  });
});
