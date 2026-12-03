/**
 * Row-range access to the tables of a spatial index, in either storage format.
 *
 * Both readers answer the same question: "give me rows [a, b), [c, d), ... of these
 * columns". The spatial index turns a view into such ranges; how the rows are fetched is
 * the storage's business:
 *
 *   ParquetParts    the part files listed in the Parquet sidecar (RFC 3) or the single
 *                   file of a shapes element (RFC 4). A row group is the unit of a read, so
 *                   each needed row group is read once, decoded, cached and sliced.
 *   ZarrDataFrame   a dataframe following the `df:` convention, one sharded array per
 *                   column. zarrita reads just the inner chunks a range covers.
 */

import * as arrow from 'apache-arrow';
import * as zarr from 'zarrita';

import { getPq } from '../../read_parquet/pqInitializer';
import { ParquetReaderLifecycle } from '../../read_parquet/reader_lifecycle';

/** The rows of all decoded row groups kept in memory, across a ParquetParts. */
const DEFAULT_MAX_CACHED_ROWS = 12_000_000;

/**
 * The most parquet-wasm reads in flight at once, across every reader.
 *
 * One read per row group keeps the network busy, but parquet-wasm does not cope with
 * unbounded concurrency on a handle: on a part file of 1,873 row groups, 64 concurrent
 * reads took 2.5x as long as 16, 100 took 27x, and 130 aborted the module ("RuntimeError:
 * unreachable"). Throughput is flat from about 8, so 16 leaves headroom for latency.
 */
const MAX_CONCURRENT_READS = 16;

let activeReads = 0;
const waitingReads = [];

/** Run `task` when a read slot is free. */
export const withReadSlot = async (task) => {
  if (activeReads >= MAX_CONCURRENT_READS) {
    await new Promise((resolve) => waitingReads.push(resolve));
  }
  activeReads += 1;
  try {
    return await task();
  } finally {
    activeReads -= 1;
    waitingReads.shift()?.();
  }
};

/** Index of the last entry of a sorted array that is <= value. */
const floorIndex = (sorted, value) => {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sorted[mid] <= value) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

/**
 * Split global row ranges into per-row-group pieces.
 *
 * @param {Array<[number, number]>} ranges - sorted [start, end)
 * @param {ArrayLike<number>} fileStarts - first row of each file, plus the total
 * @param {(file: number) => ArrayLike<number>} groupStarts - first row of each row group of
 *   a file (local to the file), plus the file's row count
 * @returns {Array<{range: number, file: number, group: number, start: number,
 *   end: number}>} local rows, with the index of the range each piece comes from
 */
export const splitRanges = (ranges, fileStarts, groupStarts) => {
  const pieces = [];
  for (let r = 0; r < ranges.length; r += 1) {
    const [rangeStart, rangeEnd] = ranges[r];
    let row = rangeStart;
    while (row < rangeEnd) {
      const file = floorIndex(fileStarts, row);
      const local = row - fileStarts[file];
      const starts = groupStarts(file);
      const group = floorIndex(starts, local);
      const groupEnd = fileStarts[file] + starts[group + 1];
      const end = Math.min(rangeEnd, groupEnd);
      pieces.push({
        range: r,
        file,
        group,
        start: local - starts[group],
        end: end - fileStarts[file] - starts[group],
      });
      row = end;
    }
  }
  return pieces;
};

/**
 * The part files of one Parquet table, read by global row ranges.
 *
 * Footers are opened lazily, only for the files a read touches -- the sidecar's
 * `first_row` says which file holds a row without opening any of them.
 */
export class ParquetParts extends ParquetReaderLifecycle {
  /**
   * @param {string[]} urls - part files, in table order
   * @param {number[]|null} firstRow - the sidecar's `first_row` (len(urls) + 1), or null to
   *   compute it from the footers (one file, as for RFC 4 shapes)
   * @param {object} [opts]
   * @param {number} [opts.maxCachedRows]
   */
  constructor(urls, firstRow = null, { maxCachedRows } = {}) {
    super();
    this.urls = urls;
    this.firstRow = firstRow ? Float64Array.from(firstRow) : null;
    this.maxCachedRows = maxCachedRows ?? DEFAULT_MAX_CACHED_ROWS;
    this.cachedRows = 0;
    this.projectionBroken = false;
    this._files = new Map();
    this._cache = new Map();
    this.stats = { rowGroupsRead: 0, rowsDecoded: 0, footers: 0 };
  }

  async _initialize() {
    this.pq = await getPq();
    if (!this.firstRow) {
      const infos = await Promise.all(
        this.urls.map((_, i) => this._fileInfo(i))
      );
      const firstRow = new Float64Array(this.urls.length + 1);
      infos.forEach((info, i) => {
        firstRow[i + 1] = firstRow[i] + info.starts[info.starts.length - 1];
      });
      this.firstRow = firstRow;
    }
  }

  get numRows() {
    return this.firstRow ? this.firstRow[this.firstRow.length - 1] : 0;
  }

  /** Open a part file's footer, once. */
  _fileInfo(i) {
    if (!this._files.has(i)) {
      const opening = (async () => {
        const file = await this._openParquetFile(this.pq, this.urls[i]);
        if (!file) return null;
        this.stats.footers += 1;
        const metadata = file.metadata();
        const n = metadata.numRowGroups();
        const starts = new Float64Array(n + 1);
        for (let g = 0; g < n; g += 1) {
          const group = metadata.rowGroup(g);
          starts[g + 1] = starts[g] + group.numRows();
          group.free?.();
        }
        metadata.free?.();
        if (
          this.firstRow &&
          this.firstRow[i + 1] - this.firstRow[i] !== starts[n]
        ) {
          throw new Error(
            `[ParquetParts] ${this.urls[i]} holds ${starts[n]} rows, but the sidecar ` +
              `says ${this.firstRow[i + 1] - this.firstRow[i]}`
          );
        }
        return { file, starts };
      })();
      opening.catch(() => this._files.delete(i));
      this._files.set(i, opening);
    }
    return this._files.get(i);
  }

  async _readGroup(info, group, columns) {
    // One record batch for the whole row group: fewer batches decode faster.
    const batchSize = Math.max(1, info.starts[group + 1] - info.starts[group]);
    const options = {
      rowGroups: [group],
      batchSize,
      ...(columns && !this.projectionBroken ? { columns } : {}),
    };
    try {
      return await withReadSlot(() => this._readParquetIPC(info.file, options));
    } catch (error) {
      if (!options.columns) throw error;
      // The parquet-wasm fork carries the projection fix; if it ever regresses, read every
      // column instead of failing, and say so once.
      this.projectionBroken = true;
      // eslint-disable-next-line no-console
      console.warn(
        `[ParquetParts] column projection failed (${error.message}); reading all columns`
      );
      return withReadSlot(() =>
        this._readParquetIPC(info.file, { rowGroups: [group], batchSize })
      );
    }
  }

  /**
   * A decoded row group, from the cache or read now.
   *
   * @param {number} file
   * @param {number} group
   * @param {string[]|null} columns
   * @param {(table: arrow.Table) => {length: number}} decode
   * @param {string} decodeKey - distinguishes decoders sharing this instance
   */
  _decodedGroup(file, group, columns, decode, decodeKey) {
    const key = `${decodeKey}|${file}|${group}`;
    const hit = this._cache.get(key);
    if (hit) {
      this._cache.delete(key);
      this._cache.set(key, hit);
      return hit.promise;
    }
    const entry = { promise: null, rows: 0 };
    entry.promise = (async () => {
      const info = await this._fileInfo(file);
      if (!info || this.disposed) return null;
      const ipc = await this._readGroup(info, group, columns);
      if (!ipc || this.disposed) return null;
      const decoded = decode(arrow.tableFromIPC(ipc));
      this.stats.rowGroupsRead += 1;
      this.stats.rowsDecoded += decoded.length;
      entry.rows = decoded.length;
      this.cachedRows += decoded.length;
      this._evict();
      return decoded;
    })();
    entry.promise.catch(() => {
      if (this._cache.get(key) === entry) this._cache.delete(key);
    });
    this._cache.set(key, entry);
    return entry.promise;
  }

  _evict() {
    for (const [key, entry] of this._cache) {
      if (this.cachedRows <= this.maxCachedRows) break;
      if (entry.rows === 0) continue;
      this._cache.delete(key);
      this.cachedRows -= entry.rows;
    }
  }

  /**
   * Read global row ranges.
   *
   * @param {Array<[number, number]>} ranges - sorted [start, end)
   * @param {object} how
   * @param {string[]|null} how.columns - columns to project, or null for all
   * @param {(table: arrow.Table) => object} how.decode - turns a row group's Arrow table
   *   into what is cached (must expose `length`)
   * @param {(decoded: object, start: number, end: number, piece: object) => object}
   *   how.slice - `piece` says which range the slice belongs to (see splitRanges)
   * @param {string} how.key - names the decoder in the cache
   * @returns {Promise<object[]>} slices, in range order
   */
  async readRanges(ranges, { columns = null, decode, slice, key }) {
    await this.initialize();
    if (this.disposed) return [];

    // Footers first: splitting a range needs the row groups of every file it touches.
    const files = new Set();
    for (const [start, end] of ranges) {
      if (end <= start) continue;
      const first = floorIndex(this.firstRow, start);
      const last = floorIndex(this.firstRow, end - 1);
      for (let f = first; f <= last; f += 1) files.add(f);
    }
    const infos = new Map(
      await Promise.all(
        [...files].map(async (f) => [f, await this._fileInfo(f)])
      )
    );
    if (this.disposed) return [];

    const pieces = splitRanges(
      ranges,
      this.firstRow,
      (f) => infos.get(f).starts
    );
    const groups = new Map();
    for (const piece of pieces) {
      const id = `${piece.file}|${piece.group}`;
      if (!groups.has(id)) {
        groups.set(
          id,
          this._decodedGroup(piece.file, piece.group, columns, decode, key)
        );
      }
    }
    const decoded = new Map(
      await Promise.all(
        [...groups.entries()].map(async ([id, p]) => [id, await p])
      )
    );
    if (this.disposed) return [];
    return pieces.map((piece) =>
      slice(
        decoded.get(`${piece.file}|${piece.group}`),
        piece.start,
        piece.end,
        piece
      )
    );
  }

  dispose() {
    this._cache.clear();
    this.cachedRows = 0;
    super.dispose();
  }
}

/**
 * Concatenate typed arrays (or plain arrays) of one kind.
 * @param {ArrayLike[]} parts
 */
export const concatArrays = (parts) => {
  if (parts.length === 1) return parts[0];
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const Ctor = parts[0]?.constructor ?? Array;
  if (Ctor === Array) return [].concat(...parts.map((p) => Array.from(p)));
  const out = new Ctor(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
};

const DF_CONVENTION = 'df:';
const ENUM_CONVENTION = 'enum:';

const declares = (attrs, name) =>
  Array.isArray(attrs?.zarr_conventions) &&
  attrs.zarr_conventions.some((c) => c?.name === name);

/**
 * A dataframe stored with the `df:` convention: a group listing its column names in a
 * `columns` array, one array `column_<i>` per column. A categorical column is an `enum:`
 * group of `codes` and `enum_values`.
 */
export class ZarrDataFrame {
  /**
   * @param {import('./store').SpatialIndexStore} store
   * @param {string} path - the dataframe group, e.g. points/x/spatial/points
   */
  constructor(store, path) {
    this.store = store;
    this.path = path;
    this._columns = new Map();
  }

  async open() {
    if (this._opening) return this._opening;
    this._opening = (async () => {
      const meta = await this.store.nodeMetadata(this.path);
      const attrs = meta?.attributes ?? {};
      if (!declares(attrs, DF_CONVENTION)) {
        throw new Error(
          `[ZarrDataFrame] ${this.path} does not declare the df: convention`
        );
      }
      const [rows] = attrs['df:shape'] ?? [];
      this.numRows = Number(rows);
      const { data } = await this.store.readArray(`${this.path}/columns`);
      this.names = Array.from(data, String);
      return this;
    })();
    return this._opening;
  }

  /** The array (or enum codes and values) of a column, opened once. */
  column(name) {
    if (!this._columns.has(name)) {
      const opening = (async () => {
        await this.open();
        const i = this.names.indexOf(name);
        if (i < 0) {
          throw new Error(`[ZarrDataFrame] ${this.path} has no column ${name}`);
        }
        const path = `${this.path}/column_${i}`;
        const meta = await this.store.nodeMetadata(path);
        if (meta?.node_type === 'group') {
          if (!declares(meta.attributes, ENUM_CONVENTION)) {
            throw new Error(
              `[ZarrDataFrame] ${path} is a group but not an enum: column`
            );
          }
          const [codesName = 'codes'] = meta.attributes['enum:codes'] ?? [];
          const [codes, values] = await Promise.all([
            this.store.openArray(`${path}/${codesName}`),
            this.store.readArray(`${path}/enum_values`),
          ]);
          return {
            kind: 'enum',
            array: codes,
            values: Array.from(values.data, String),
          };
        }
        return { kind: 'array', array: await this.store.openArray(path) };
      })();
      opening.catch(() => this._columns.delete(name));
      this._columns.set(name, opening);
    }
    return this._columns.get(name);
  }

  /**
   * Read row ranges of some columns, one array per range.
   *
   * @param {Array<[number, number]>} ranges
   * @param {string[]} names
   * @returns {Promise<Object<string, ArrayLike[]>>}
   */
  async readRangeParts(ranges, names) {
    const columns = await Promise.all(names.map((name) => this.column(name)));
    const out = {};
    await Promise.all(
      columns.map(async (column, c) => {
        out[names[c]] = await Promise.all(
          ranges.map(async ([start, end]) => {
            const chunk = await zarr.get(column.array, [
              zarr.slice(start, end),
            ]);
            return chunk.data;
          })
        );
      })
    );
    return out;
  }

  /**
   * Read row ranges of some columns.
   *
   * @param {Array<[number, number]>} ranges
   * @param {string[]} names
   * @returns {Promise<Object<string, ArrayLike>>} each column concatenated over the ranges
   */
  async readRanges(ranges, names) {
    const parts = await this.readRangeParts(ranges, names);
    const out = {};
    for (const name of names) {
      out[name] = parts[name].length
        ? concatArrays(parts[name])
        : new Float32Array(0);
    }
    return out;
  }
}
