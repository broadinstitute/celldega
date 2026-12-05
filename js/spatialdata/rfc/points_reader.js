/**
 * Read the points of a view from an RFC 3 element (tiled, multiscale points).
 *
 * A query takes a box in the element's coordinates and a point budget. It plans from the
 * offsets alone (no point is read to decide what to read), then reads the planned row
 * ranges of the tile-major table in whichever storage the element uses.
 *
 * The finest band read is cut at p < b, as RFC 3's `prefix(rows, p < b)` defines it, from
 * the priorities themselves (`cut: 'p'`, the default). `cut: 'count'` reads instead the
 * expected number of rows, without reading p.
 */

import {
  P_COLUMN,
  RFC3_SPEC_URL,
  declaresConvention,
  mergeRanges,
  planTileMajorRead,
  prefixLengths,
  readPointsIndex,
} from './spatial_index';
import { ParquetParts, ZarrDataFrame, concatArrays } from './tables';

const now = () =>
  typeof performance !== 'undefined' ? performance.now() : Date.now();

/** Offsets fit int32 below 2^31 rows and int64 above; JavaScript numbers hold both. */
const toNumbers = (data) =>
  data instanceof BigInt64Array || data instanceof BigUint64Array
    ? Float64Array.from(data, Number)
    : data;

export class TiledPointsReader {
  /**
   * @param {import('./store').SpatialIndexStore} store
   * @param {string} name - the element, under `points/`
   * @param {object} [opts]
   * @param {number} [opts.maxCachedRows] - Parquet only: decoded rows kept in memory
   * @param {'p'|'count'} [opts.cut] - how the finest band is cut (see the module)
   */
  constructor(store, name, opts = {}) {
    this.store = store;
    this.name = name;
    this.path = `points/${name}`;
    this.opts = opts;
    this.featureNames = [];
    this._featureIndex = new Map();
    this._luts = new WeakMap();
  }

  static async open(store, name, opts) {
    const reader = new TiledPointsReader(store, name, opts);
    await reader.open();
    return reader;
  }

  async open() {
    const meta = await this.store.nodeMetadata(this.path);
    const attrs = meta?.attributes ?? {};
    if (!declaresConvention(attrs, RFC3_SPEC_URL)) {
      throw new Error(
        `[TiledPointsReader] ${this.path} does not declare the RFC 3 spatial_index convention`
      );
    }
    this.attrs = attrs;
    this.index = readPointsIndex(attrs);
    // The feature column of the tile-major table: the index names it when a feature-major
    // table exists; otherwise the element's own feature key does.
    this.featureColumn =
      this.index.featureKey ?? attrs.spatialdata_attrs?.feature_key ?? null;

    // The Parquet sidecar does not depend on the offsets: read both at once.
    const sidecarRead =
      this.index.storage === 'parquet'
        ? this.store.fetchJson(`${this.path}/${this.index.parquetSidecar}`)
        : null;
    // Awaited below; until then a failure must not be reported as unhandled.
    sidecarRead?.catch(() => {});

    const t0 = now();
    this.offsets = await Promise.all(
      this.index.levels.map(async (level, l) => {
        const { data } = await this.store.readArray(
          `${this.path}/spatial/tile_offsets/${l}`
        );
        if (data.length !== level.nTiles + 1) {
          throw new Error(
            `[TiledPointsReader] tile_offsets/${l} has ${data.length} entries for ` +
              `${level.nTiles} tiles`
          );
        }
        return toNumbers(data);
      })
    );
    this.openMs = now() - t0;
    const L = this.offsets.length - 1;
    this.numRows = this.offsets[0][this.offsets[0].length - 1];
    if (this.offsets[L][0] !== 0) {
      throw new Error('[TiledPointsReader] band L must start at row 0');
    }

    if (this.index.storage === 'parquet') {
      const sidecar = await sidecarRead;
      const spatial = sidecar?.tables?.spatial;
      if (!spatial?.files?.length) {
        throw new Error(
          `[TiledPointsReader] the Parquet sidecar of ${this.path} lists no spatial files`
        );
      }
      if (spatial.first_row[spatial.first_row.length - 1] !== this.numRows) {
        throw new Error(
          `[TiledPointsReader] the sidecar counts ${spatial.first_row.at(-1)} rows, ` +
            `the offsets ${this.numRows}`
        );
      }
      this.parts = new ParquetParts(
        spatial.files.map((f) => this.store.fileUrl(this.path, f)),
        spatial.first_row,
        { maxCachedRows: this.opts.maxCachedRows }
      );
      this._setFeatureNames(sidecar.tables?.feature?.categories ?? []);
    } else {
      this.frame = new ZarrDataFrame(this.store, `${this.path}/spatial/points`);
      await this.frame.open();
      if (this.featureColumn) {
        const column = await this.frame.column(this.featureColumn);
        if (column.kind === 'enum') this._setFeatureNames(column.values);
      }
    }
    return this;
  }

  _setFeatureNames(names) {
    this.featureNames = Array.from(names, String);
    this._featureIndex = new Map(this.featureNames.map((n, i) => [n, i]));
  }

  /** The global code of a feature name, appending names a store did not list. */
  _featureCode(name) {
    let code = this._featureIndex.get(name);
    if (code === undefined) {
      code = this.featureNames.length;
      this.featureNames.push(name);
      this._featureIndex.set(name, code);
    }
    return code;
  }

  /**
   * Map a row group's dictionary to global codes, once per dictionary. Per RFC 3 a row
   * group's dictionary holds only the categories present in it, in any order, so its
   * codes are local to it.
   */
  _dictionaryLut(dictionary) {
    let lut = this._luts.get(dictionary);
    if (!lut) {
      lut = new Int32Array(dictionary.length);
      for (let i = 0; i < dictionary.length; i += 1) {
        lut[i] = this._featureCode(String(dictionary.get(i)));
      }
      this._luts.set(dictionary, lut);
    }
    return lut;
  }

  /** Decode a row group into compact columns: x, y, global feature codes and maybe p. */
  _decodeParquet(table, withPriority = false) {
    const n = table.numRows;
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    const codes = new Int32Array(n);
    const p = withPriority ? new Uint16Array(n) : null;
    let offset = 0;
    for (const batch of table.batches) {
      const rows = batch.numRows;
      for (const [name, out] of [
        ['x', x],
        ['y', y],
        ...(p ? [[P_COLUMN, p]] : []),
      ]) {
        const data = batch.getChild(name)?.data?.[0];
        if (!data?.values) {
          throw new Error(`[TiledPointsReader] no ${name} column`);
        }
        const values = data.values.subarray(
          data.offset,
          data.offset + data.length
        );
        out.set(values, offset);
      }
      const feature = this.featureColumn
        ? batch.getChild(this.featureColumn)
        : null;
      const data = feature?.data?.[0];
      if (!data) {
        codes.fill(-1, offset, offset + rows);
      } else if (data.dictionary) {
        const lut = this._dictionaryLut(data.dictionary);
        const indices = data.values;
        const start = data.offset;
        for (let i = 0; i < rows; i += 1) {
          codes[offset + i] = lut[indices[start + i]];
        }
        if (data.nullCount > 0) {
          for (let i = 0; i < rows; i += 1) {
            if (!feature.isValid(i)) codes[offset + i] = -1;
          }
        }
      } else {
        for (let i = 0; i < rows; i += 1) {
          const value = feature.get(i);
          codes[offset + i] =
            value === null ? -1 : this._featureCode(String(value));
        }
      }
      offset += rows;
    }
    return { x, y, codes, p, length: n };
  }

  _columns() {
    return ['x', 'y', this.featureColumn].filter(Boolean);
  }

  _zarrPart(out) {
    return {
      x: out.x,
      y: out.y,
      codes: this.featureColumn
        ? out[this.featureColumn]
        : new Int32Array(out.x.length).fill(-1),
    };
  }

  /** Rows read whole, as {x, y, codes} parts in row order. */
  async _readWhole(ranges) {
    if (!ranges.length) return [];
    if (this.parts) {
      return this.parts.readRanges(ranges, {
        columns: this._columns(),
        decode: (table) => this._decodeParquet(table),
        slice: (d, s, e) => ({
          x: d.x.subarray(s, e),
          y: d.y.subarray(s, e),
          codes: d.codes.subarray(s, e),
        }),
        key: 'points',
      });
    }
    return [
      this._zarrPart(await this.frame.readRanges(ranges, this._columns())),
    ];
  }

  /** The rows of each cut range with p below the threshold, as parts in row order. */
  async _readCuts(cuts, threshold) {
    if (!cuts.length) return [];
    if (this.parts) {
      // A Parquet read is whole row groups anyway: decode p with the other columns and cut
      // in memory, in one pass.
      const pieces = await this.parts.readRanges(cuts, {
        columns: [...this._columns(), P_COLUMN],
        decode: (table) => this._decodeParquet(table, true),
        slice: (d, s, e, piece) => ({
          range: piece.range,
          x: d.x.subarray(s, e),
          y: d.y.subarray(s, e),
          codes: d.codes.subarray(s, e),
          p: d.p.subarray(s, e),
        }),
        key: 'points+p',
      });
      const kept = prefixLengths(pieces, threshold);
      return pieces
        .map((piece, i) => ({
          x: piece.x.subarray(0, kept[i]),
          y: piece.y.subarray(0, kept[i]),
          codes: piece.codes.subarray(0, kept[i]),
        }))
        .filter((part) => part.x.length > 0);
    }
    // Zarr reads only the chunks it needs: the priorities of the cut ranges first, then
    // the other columns of the rows kept.
    const { [P_COLUMN]: priorities } = await this.frame.readRangeParts(cuts, [
      P_COLUMN,
    ]);
    const kept = prefixLengths(
      priorities.map((p, range) => ({ range, p })),
      threshold
    );
    const prefixes = cuts
      .map(([start], i) => [start, start + kept[i]])
      .filter(([start, end]) => end > start);
    if (!prefixes.length) return [];
    return [
      this._zarrPart(await this.frame.readRanges(prefixes, this._columns())),
    ];
  }

  /**
   * The points of a box, at the level its budget allows.
   *
   * @param {{x: [number, number], y: [number, number]}} box - element coordinates
   * @param {object} [opts]
   * @param {number} [opts.maxPoints] - the most points to read
   * @param {'p'|'count'} [opts.cut] - how the finest band is cut (see the module)
   * @returns {Promise<{x: Float32Array, y: Float32Array, codes: ArrayLike<number>,
   *   length: number, level: number, budget: number, count: number, rows: number,
   *   ranges: number, cuts: number, cut: string, tiles: number, ms: number}>} `rows`:
   *   the rows planned before the cut; `length`: the points returned
   */
  async query(box, { maxPoints = 500_000, cut = this.opts.cut ?? 'p' } = {}) {
    const t0 = now();
    const plan = planTileMajorRead(this.index, this.offsets, box, {
      maxPoints,
    });
    let parts;
    if (cut === 'count') {
      // The expected number of rows of each band-l tile with p < b (bandPrefixFraction).
      const prefixes = plan.cuts.map(([start, end]) => [
        start,
        start +
          Math.min(end - start, Math.ceil((end - start) * plan.cutFraction)),
      ]);
      parts = await this._readWhole(mergeRanges([...plan.ranges, ...prefixes]));
    } else {
      const [whole, cuts] = await Promise.all([
        this._readWhole(plan.ranges),
        this._readCuts(plan.cuts, plan.threshold),
      ]);
      parts = [...whole, ...cuts];
    }
    const x = parts.length
      ? concatArrays(parts.map((part) => part.x))
      : new Float32Array(0);
    const y = parts.length
      ? concatArrays(parts.map((part) => part.y))
      : new Float32Array(0);
    const codes = parts.length
      ? concatArrays(parts.map((part) => part.codes))
      : new Int32Array(0);
    return {
      x,
      y,
      codes,
      length: x.length,
      level: plan.level,
      budget: plan.budget,
      count: plan.count,
      rows: plan.rows,
      ranges: plan.ranges.length,
      cuts: plan.cuts.length,
      cut,
      tiles: plan.tiles,
      ms: now() - t0,
    };
  }

  dispose() {
    this.parts?.dispose();
  }
}
