/**
 * Read the shapes of a view from an RFC 4 element (tiled shapes).
 *
 * One level, one Parquet file (`spatial/shapes.parquet`, GeoArrow geometry). A shape
 * belongs to the tile of its centroid; `tile_bounds/0` holds each tile's bounding box, so
 * the tiles whose bounds meet the view hold every shape that does.
 */

import {
  RFC4_SPEC_URL,
  declaresConvention,
  planShapesRead,
  readShapesIndex,
} from './spatial_index';
import { ParquetParts } from './tables';

const now = () =>
  typeof performance !== 'undefined' ? performance.now() : Date.now();

const toNumbers = (data) =>
  data instanceof BigInt64Array || data instanceof BigUint64Array
    ? Float64Array.from(data, Number)
    : data;

export class TiledShapesReader {
  /**
   * @param {import('./store').SpatialIndexStore} store
   * @param {string} name - the element, under `shapes/`
   * @param {object} [opts]
   * @param {string} [opts.idColumn] - the instance id column (the annotating table's
   *   instance key)
   * @param {string} [opts.geometryColumn] - defaults to "geometry"
   */
  constructor(store, name, opts = {}) {
    this.store = store;
    this.name = name;
    this.path = `shapes/${name}`;
    this.idColumn = opts.idColumn ?? null;
    this.geometryColumn = opts.geometryColumn ?? 'geometry';
  }

  static async open(store, name, opts) {
    const reader = new TiledShapesReader(store, name, opts);
    await reader.open();
    return reader;
  }

  async open() {
    const meta = await this.store.nodeMetadata(this.path);
    const attrs = meta?.attributes ?? {};
    if (!declaresConvention(attrs, RFC4_SPEC_URL)) {
      throw new Error(
        `[TiledShapesReader] ${this.path} does not declare the RFC 4 spatial_index convention`
      );
    }
    this.attrs = attrs;
    this.index = readShapesIndex(attrs);
    const { level } = this.index;
    const dims = this.index.axes.length;
    const t0 = now();
    const [offsets, bounds] = await Promise.all([
      this.store.readArray(`${this.path}/spatial/tile_offsets/0`),
      this.store.readArray(`${this.path}/spatial/tile_bounds/0`),
    ]);
    this.openMs = now() - t0;
    this.tileOffsets = toNumbers(offsets.data);
    this.tileBounds = bounds.data;
    this.dims = dims;
    if (this.tileOffsets.length !== level.nTiles + 1) {
      throw new Error(
        `[TiledShapesReader] tile_offsets/0 has ${this.tileOffsets.length} entries for ` +
          `${level.nTiles} tiles`
      );
    }
    if (this.tileBounds.length !== level.nTiles * 2 * dims) {
      throw new Error(
        `[TiledShapesReader] tile_bounds/0 has ${this.tileBounds.length} values for ` +
          `${level.nTiles} tiles of ${dims} axes`
      );
    }
    this.numRows = this.tileOffsets[this.tileOffsets.length - 1];
    this.parts = new ParquetParts([
      this.store.fileUrl(this.path, 'spatial/shapes.parquet'),
    ]);
    return this;
  }

  /**
   * The shapes intersecting a box, as Arrow table slices of the geometry and id columns.
   *
   * @param {{x: [number, number], y: [number, number]}} box - element coordinates
   * @param {object} [opts]
   * @param {number} [opts.maxRows] - read nothing when more shapes are in view
   * @returns {Promise<{tables: import('apache-arrow').Table[], skipped: boolean,
   *   rows: number, tiles: number, ranges: number, ms: number}>}
   */
  async query(box, { maxRows = Infinity } = {}) {
    const t0 = now();
    const plan = planShapesRead(
      this.tileOffsets,
      this.tileBounds,
      this.dims,
      this.index.axes,
      box
    );
    // Shapes have one level (RFC 4), so a wide view would read them all: past maxRows,
    // nothing is read and the result says so.
    const skipped = plan.rows > maxRows;
    const tables =
      plan.ranges.length && !skipped
        ? await this.parts.readRanges(plan.ranges, {
            columns: [this.geometryColumn, this.idColumn].filter(Boolean),
            decode: (table) => ({ table, length: table.numRows }),
            slice: (decoded, s, e) => decoded.table.slice(s, e),
            key: 'shapes',
          })
        : [];
    return {
      tables,
      skipped,
      rows: plan.rows,
      tiles: plan.tiles,
      ranges: plan.ranges.length,
      ms: now() - t0,
    };
  }

  dispose() {
    this.parts?.dispose();
  }
}
