// Run Celldega's RFC 3/4 readers against a store over HTTP, outside the browser.
//
// Every points element with a spatial index answers the same box queries; elements that
// hold the same points (the Parquet, tile-row-group and Zarr variants of one dataset, in one
// store or in the split stores of split_rfc_store.py) must return identical points in
// identical order, so the variants check each other. Shapes are queried too. Prints the
// plan, rows, requests and time of each query.
//
//   # serve the stores with byte ranges (celldega.viz.local_server does)
//   npx esbuild scripts/spatialdata_rfc/validate_rfc_reader.mjs --bundle --platform=node \
//     --format=esm --loader:.wasm=binary --outfile=/tmp/validate_rfc.mjs
//   STORE=http://127.0.0.1:<port>/skin/skin_rfc.zarr node /tmp/validate_rfc.mjs
//   # several stores, comma-separated: their points are compared with each other
//   STORE=http://.../skin_rfc_parquet.zarr,http://.../skin_rfc_zarr.zarr node /tmp/validate_rfc.mjs
//
// CUT=count reads the expected number of rows of the finest band instead of cutting it at
// p < b from the priorities (the default, CUT=p).
import {
  SpatialIndexStore,
  TiledPointsReader,
  TiledShapesReader,
  discoverSpatialIndex,
} from '../../js/spatialdata/rfc/index.js';

const STORES = (process.env.STORE ?? '').split(',').filter(Boolean);
if (STORES.length === 0)
  throw new Error(
    'set STORE to the URL of a .zarr store, or several separated by commas'
  );
const MAX_POINTS = Number(process.env.MAX_POINTS ?? 500_000);
const CUT = process.env.CUT === 'count' ? 'count' : 'p';

const fmt = (n) => Math.round(n).toLocaleString('en-US');
const ms = (t) => `${t.toFixed(0)} ms`;

const opened = [];
const readers = [];
for (const url of STORES) {
  const t0 = performance.now();
  const store = new SpatialIndexStore(url);
  // eslint-disable-next-line no-await-in-loop
  const found = await discoverSpatialIndex(store);
  const storeName = url.replace(/\/+$/, '').split('/').pop();
  console.log(
    `${storeName} opened in ${ms(performance.now() - t0)}: points ` +
      `[${found.points.map((p) => `${p.name} (${p.index?.storage ?? p.error})`).join(', ')}], ` +
      `shapes [${found.shapes.map((s) => s.name).join(', ')}], tables ` +
      `[${found.tables.map((t) => `${t.name} -> ${t.annotation?.region} by ${t.annotation?.instance_key}`).join(', ')}]`
  );
  opened.push({ store, found, storeName });
  for (const element of found.points.filter((p) => p.index)) {
    const t = performance.now();
    // eslint-disable-next-line no-await-in-loop
    const reader = await TiledPointsReader.open(store, element.name);
    const level0 = reader.index.levels[0];
    const label =
      STORES.length > 1 ? `${storeName}/${element.name}` : element.name;
    console.log(
      `  ${label}: ${fmt(reader.numRows)} rows, ${reader.index.levels.length} levels, ` +
        `level-0 grid ${level0.gridShape.join('x')} of ${level0.tileSize[0].toFixed(1)}, ` +
        `${reader.featureNames.length} features, opened in ${ms(performance.now() - t)}`
    );
    readers.push({ reader, store, label });
  }
}
if (readers.length === 0)
  throw new Error('no points element with a spatial index');

// Boxes centred on the data, from the whole extent down to about one level-0 tile.
const { levels, axes } = readers[0].reader.index;
const grid0 = levels[0];
const xi = axes.indexOf('x');
const yi = axes.indexOf('y');
const extent = {
  x: [
    grid0.origin[xi],
    grid0.origin[xi] + grid0.gridShape[xi] * grid0.tileSize[xi],
  ],
  y: [
    grid0.origin[yi],
    grid0.origin[yi] + grid0.gridShape[yi] * grid0.tileSize[yi],
  ],
};
const centre = [
  (extent.x[0] + extent.x[1]) / 2,
  (extent.y[0] + extent.y[1]) / 2,
];
const boxes = [1, 1 / 4, 1 / 16, 1 / 64, 1 / 256].map((f) => {
  const hw = ((extent.x[1] - extent.x[0]) * f) / 2;
  const hh = ((extent.y[1] - extent.y[0]) * f) / 2;
  return {
    label: `${(f * 100).toFixed(2)}% width`,
    box: {
      x: [centre[0] - hw, centre[0] + hw],
      y: [centre[1] - hh, centre[1] + hh],
    },
  };
});

const checksum = (result, featureNames) => {
  let h = 0;
  for (let i = 0; i < result.length; i += 1) {
    h = (h * 31 + Math.round(result.x[i] * 1000)) % 2147483647;
    h = (h * 31 + Math.round(result.y[i] * 1000)) % 2147483647;
    const name = featureNames[result.codes[i]] ?? '';
    for (let c = 0; c < name.length; c += 1) {
      h = (h * 31 + name.charCodeAt(c)) % 2147483647;
    }
  }
  return h;
};

let failures = 0;
for (const pass of ['cold', 'warm']) {
  console.log(
    `\n${pass} queries, max ${fmt(MAX_POINTS)} points, finest band cut by ${CUT}:`
  );
  for (const { label, box } of boxes) {
    const results = [];
    for (const { reader, store, label: name } of readers) {
      const before = { ...store.stats };
      // eslint-disable-next-line no-await-in-loop
      const r = await reader.query(box, { maxPoints: MAX_POINTS, cut: CUT });
      const after = store.stats;
      const pq = reader.parts?.stats;
      results.push({ name, r, sum: checksum(r, reader.featureNames) });
      console.log(
        `  ${label.padEnd(12)} ${name.padEnd(22)} level ${r.level} budget ` +
          `${r.budget.toFixed(4)} count ${fmt(r.count)} -> ${fmt(r.length)} of ` +
          `${fmt(r.rows)} rows planned, ${r.ranges} ranges + ${r.cuts} cut / ` +
          `${r.tiles} tiles, ${ms(r.ms)}` +
          (pq
            ? ` [row groups read ${pq.rowGroupsRead}, footers ${pq.footers}]`
            : ` [zarr requests +${after.requests - before.requests}, ` +
              `${fmt((after.bytes - before.bytes) / 1024)} KiB]`)
      );
    }
    const [first, ...rest] = results;
    for (const other of rest) {
      if (other.r.length !== first.r.length || other.sum !== first.sum) {
        failures += 1;
        console.log(
          `  MISMATCH ${first.name} vs ${other.name}: ` +
            `${first.r.length}/${first.sum} vs ${other.r.length}/${other.sum}`
        );
      }
    }
  }
}

for (const { store, found, storeName } of opened) {
  for (const element of found.shapes.filter((s) => s.index)) {
    const table = found.tables.find((t) =>
      t.annotation?.region?.includes(element.name)
    );
    const t = performance.now();
    // eslint-disable-next-line no-await-in-loop
    const shapes = await TiledShapesReader.open(store, element.name, {
      idColumn: table?.annotation?.instance_key ?? undefined,
    });
    console.log(
      `\n${storeName} shapes ${element.name}: ${fmt(shapes.numRows)} shapes, grid ` +
        `${shapes.index.level.gridShape.join('x')}, annotated by ${table?.name} ` +
        `(${shapes.idColumn}), opened in ${ms(performance.now() - t)}`
    );
    for (const { label, box } of boxes.slice(2)) {
      // eslint-disable-next-line no-await-in-loop
      const r = await shapes.query(box);
      const rows = r.tables.reduce((acc, tb) => acc + tb.numRows, 0);
      const ids = r.tables[0]?.getChild(shapes.idColumn);
      console.log(
        `  ${label.padEnd(12)} ${fmt(rows)} shapes (${r.tiles} tiles, ${r.ranges} ranges, ` +
          `${r.tables.length} slices) in ${ms(r.ms)}; first id ${ids?.get(0)}`
      );
      if (rows !== r.rows) {
        failures += 1;
        console.log(`  MISMATCH: planned ${r.rows} rows, read ${rows}`);
      }
    }
  }
}

console.log(failures ? `\n${failures} failure(s)` : '\nall variants agree');
process.exit(failures ? 1 : 0);
