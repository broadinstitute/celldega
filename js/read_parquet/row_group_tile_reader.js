/**
 * RowGroupTileReader - Efficient tile-based data access from row-grouped parquet files
 *
 * Supports both:
 * - Single file mode (legacy): one parquet file with all row groups
 * - Chunked mode: multiple parquet files, each with max N row groups
 *
 * Row group indices are computed using a simple formula:
 *   row_group_index = tile_x * num_tiles_y + tile_y
 *
 * For chunked mode:
 *   file_index = row_group_index // max_row_groups_per_file
 *   local_row_group_index = row_group_index % max_row_groups_per_file
 */

import * as arrow from 'apache-arrow';

import { concatenate_arrow_tables } from '../vector_tile/concatenate_functions';

import { normalizeBaseUrl } from './normalize_base_url';
import { getPq } from './pqInitializer';
import { probeColumnProjection } from './projection_probe';
import { ParquetReaderLifecycle } from './reader_lifecycle';

/**
 * RowGroupTileReader class for efficient streaming tile-based data access
 */
export class RowGroupTileReader extends ParquetReaderLifecycle {
  /**
   * Create a new RowGroupTileReader
   * @param {string} baseUrl - Base URL for the landscape files
   * @param {Object} tileGrid - Grid dimensions { num_tiles_x, num_tiles_y }
   * @param {Object|string} fileConfig - Either a URL string (single file) or chunk config object
   */
  constructor(baseUrl, tileGrid, fileConfig) {
    super();
    // Tolerate a trailing slash: it would otherwise create an empty path segment that
    // absorbs one ".." from a relative directory, silently mis-resolving store paths.
    baseUrl = normalizeBaseUrl(baseUrl);
    this.baseUrl = baseUrl;
    this.numTilesX = tileGrid?.num_tiles_x || 0;
    this.numTilesY = tileGrid?.num_tiles_y || 0;
    this.initialized = false;
    this.requestCache = new Map();
    this.maxCachedReads = 4;
    // Columns to request, when the caller knows which it needs. Undefined means read
    // everything, which is the behaviour for any file whose layout is not declared.
    this.columns =
      Array.isArray(fileConfig?.columns) && fileConfig.columns.length
        ? fileConfig.columns
        : null;
    this.projectionBroken = false;

    // Determine mode: chunked or single file
    if (typeof fileConfig === 'string') {
      // Legacy single file mode
      this.chunkedMode = false;
      this.url = `${baseUrl}/${fileConfig}`;
      this.parquetFile = null;
    } else if (typeof fileConfig === 'object' && fileConfig.path) {
      // Canonical Shapes are a single Parquet file when the grid fits in one
      // chunk. The root manifest records that form as `path`, matching the
      // profile validator and avoiding a fictitious directory/files pair.
      this.chunkedMode = false;
      this.url = `${baseUrl}/${fileConfig.path}`;
      this.parquetFile = null;
    } else if (typeof fileConfig === 'object' && fileConfig.files) {
      // Check if we can use single-file mode (only 1 chunk file)
      if (fileConfig.files.length === 1) {
        // Use single-file mode for simplicity and better compatibility
        this.chunkedMode = false;
        this.url = `${baseUrl}/${fileConfig.directory}/${fileConfig.files[0]}`;
        this.parquetFile = null;
        // console.log(
        //   `[RowGroupTileReader] Single chunk file detected, using single-file mode`
        // );
      } else {
        // True chunked mode with multiple files
        this.chunkedMode = true;
        this.directory = fileConfig.directory;
        this.files = fileConfig.files;
        this.maxRowGroupsPerFile = fileConfig.max_row_groups_per_file || 10000;
        this.totalRowGroups = fileConfig.total_row_groups || 0;
      }
    } else {
      throw new Error(
        '[RowGroupTileReader] Invalid fileConfig: must be string URL or chunk config object'
      );
    }
  }

  _getCachedRead(cacheKey) {
    if (!this.requestCache.has(cacheKey)) {
      return null;
    }

    const cachedRead = this.requestCache.get(cacheKey);
    this.requestCache.delete(cacheKey);
    this.requestCache.set(cacheKey, cachedRead);
    return cachedRead;
  }

  _setCachedRead(cacheKey, readPromise) {
    this.requestCache.set(cacheKey, readPromise);

    while (this.requestCache.size > this.maxCachedReads) {
      const oldestKey = this.requestCache.keys().next().value;
      this.requestCache.delete(oldestKey);
    }

    return readPromise;
  }

  /**
   * Build the parquet-wasm read options.
   *
   * Column projection was previously removed: upstream 0.7.x paired correctly projected
   * batches with the *unprojected* schema, so the IPC buffer was malformed and
   * tableFromIPC threw (kylebarron/parquet-wasm#810). The experimental fork carries the
   * fix from PR #811, so `columns` is requested again when the caller declares which
   * columns it needs.
   *
   * `projectionBroken` latches on the first failure and every later read goes back to
   * asking for everything. A viewer that renders slightly more bytes is better than one
   * that renders nothing, and the fallback is what makes it safe to try this against an
   * unreleased dependency.
   *
   * @param {Array<number>} rowGroups - Row group indices local to the file being read
   * @returns {{rowGroups: Array<number>, columns?: Array<string>}}
   */
  _readOptions(rowGroups) {
    if (!this.columns || this.projectionBroken) {
      return { rowGroups };
    }
    return { rowGroups, columns: this.columns };
  }

  /**
   * Read as an Arrow IPC stream with projection, falling back to a full read once if
   * projection fails. The handle bookkeeping is the lifecycle's (_readParquetIPC).
   *
   * @param {object} parquetFile
   * @param {Array<number>} rowGroups
   * @param {boolean} [temporary] - Release the handle after the read (chunked files)
   */
  async _readIPCWithFallback(parquetFile, rowGroups, temporary = false) {
    const options = this._readOptions(rowGroups);
    if (!options.columns) {
      return this._readParquetIPC(parquetFile, options, temporary);
    }
    try {
      // Keep the handle open: a failed projected read retries on it.
      const arrowIPC = await this._readParquetIPC(parquetFile, options, false);
      if (temporary) this._releaseParquetFile(parquetFile);
      return arrowIPC;
    } catch (error) {
      this.projectionBroken = true;
      // eslint-disable-next-line no-console
      console.warn(
        `[RowGroupTileReader] column projection failed (${error.name}: ${error.message}); ` +
          'falling back to full-column reads for the rest of this session'
      );
      return this._readParquetIPC(parquetFile, { rowGroups }, temporary);
    }
  }

  /**
   * Report once, in the console, whether projection works here.
   *
   * Picks the *largest* row group, not the first non-empty one. The profile writes an
   * empty row group per empty tile and the first occupied tile often holds a handful of
   * rows, where the byte comparison rounds to nothing and says less than it appears to.
   */
  async _probeProjection(parquetFile) {
    if (!this.columns) return;
    try {
      const metadata = parquetFile.metadata();
      let rowGroup = -1;
      let mostRows = 0;
      for (let i = 0; i < metadata.numRowGroups(); i += 1) {
        const rows = metadata.rowGroup(i).numRows();
        if (rows > mostRows) {
          mostRows = rows;
          rowGroup = i;
        }
      }
      if (rowGroup < 0) return;

      const report = await probeColumnProjection({
        parquetFile,
        rowGroup,
        columns: this.columns,
        label: this.directory || this.url,
        toArrow: (wasmTable) => arrow.tableFromIPC(wasmTable.intoIPCStream()),
      });
      if (report && report.ok === false) this.projectionBroken = true;
    } catch (error) {
      // A probe must not stop the viewer from loading, but it must not fail quietly
      // either -- a silent probe looks identical to a passing one.
      // eslint-disable-next-line no-console
      console.warn(
        `[RowGroupTileReader] projection probe could not run on ` +
          `${this.directory || this.url}: ${error.name}: ${error.message}`
      );
    }
  }

  async _readRowGroups(uniqueIndices, options = {}) {
    const returnTablesArray = options.returnTablesArray === true;

    if (!this.chunkedMode) {
      const arrowIPC = await this._readIPCWithFallback(
        this.parquetFile,
        uniqueIndices
      );
      if (!arrowIPC || this.disposed) return null;
      const table = arrow.tableFromIPC(arrowIPC);
      return returnTablesArray ? [table] : table;
    }

    const byFile = new Map();
    for (const globalIndex of uniqueIndices) {
      const { fileIndex, localIndex } = this.computeChunkLocation(globalIndex);
      if (!byFile.has(fileIndex)) {
        byFile.set(fileIndex, []);
      }
      byFile.get(fileIndex).push(localIndex);
    }

    const tables = await Promise.all(
      [...byFile.entries()].map(async ([fileIndex, localIndices]) => {
        const pqFile = await this._getParquetFile(fileIndex);
        const arrowIPC = await this._readIPCWithFallback(
          pqFile,
          localIndices,
          true
        );
        if (!arrowIPC || this.disposed) return null;
        return arrow.tableFromIPC(arrowIPC);
      })
    );

    if (this.disposed || tables.length === 0) {
      return null;
    }

    if (returnTablesArray) {
      return tables;
    }

    if (tables.length === 1) {
      return tables[0];
    }

    return concatenate_arrow_tables(tables);
  }

  /**
   * Compute the row group index from tile coordinates using the formula:
   *   row_group_index = tile_x * num_tiles_y + tile_y
   *
   * @param {number} tileX - Tile X coordinate
   * @param {number} tileY - Tile Y coordinate
   * @returns {number} - Row group index
   */
  computeRowGroupIndex(tileX, tileY) {
    return tileX * this.numTilesY + tileY;
  }

  /**
   * For chunked mode: compute which file and local row group index
   * @param {number} globalRowGroupIndex - Global row group index
   * @returns {{fileIndex: number, localIndex: number}}
   */
  computeChunkLocation(globalRowGroupIndex) {
    const fileIndex = Math.floor(
      globalRowGroupIndex / this.maxRowGroupsPerFile
    );
    const localIndex = globalRowGroupIndex % this.maxRowGroupsPerFile;
    return { fileIndex, localIndex };
  }

  /**
   * Check if the server supports Range requests (needed for streaming)
   * @param {string} url - URL to check
   * @returns {Promise<boolean>}
   */
  async _checkRangeSupport(url) {
    try {
      const urlObj = new URL(url);
      if (urlObj.hostname === 'localhost' || urlObj.hostname === '127.0.0.1') {
        return true;
      }

      const response = await fetch(url, {
        method: 'GET',
        headers: { Range: 'bytes=0-7' },
      });

      if (!response.ok && response.status !== 206) {
        // console.log(
        //   `[RowGroupTileReader] Range check failed with status ${response.status}`
        // );
        return false;
      }

      const footerResponse = await fetch(url, {
        method: 'GET',
        headers: { Range: 'bytes=-8' },
      });

      if (!footerResponse.ok && footerResponse.status !== 206) {
        // console.log(`[RowGroupTileReader] Footer range check failed`);
        return false;
      }

      return true;
    } catch {
      // Range check failed
      return false;
    }
  }

  /**
   * Get or create a ParquetFile for a specific chunk file
   * @param {number} fileIndex - Index of the chunk file
   * @returns {Promise<ParquetFile>}
   */
  async _getParquetFile(fileIndex) {
    // Note: We intentionally DON'T cache ParquetFile objects because
    // parquet-wasm's ParquetFile.read() is not safe for concurrent calls.
    // Each read gets a fresh ParquetFile instance.
    const fileName = this.files[fileIndex];
    if (!fileName) {
      throw new Error(
        `[RowGroupTileReader] No file for index ${fileIndex}. Available: ${this.files.length} files`
      );
    }

    const fileUrl = `${this.baseUrl}/${this.directory}/${fileName}`;
    const pq = await getPq();

    // console.log(`[RowGroupTileReader] Loading chunk file: ${fileName}`);
    const parquetFile = await this._openParquetFile(pq, fileUrl);

    return parquetFile;
  }

  /**
   * Initialize the reader (for single file mode or first access)
   */
  async _initialize() {
    const pq = await getPq();

    if (!this.chunkedMode) {
      // Single file mode
      const rangeSupported = await this._checkRangeSupport(this.url);

      if (!rangeSupported) {
        throw new Error(
          `[RowGroupTileReader] Range requests not supported for ${this.url}. ` +
            `Row group mode requires a server that supports HTTP Range requests with CORS.`
        );
      }

      // console.log(
      //   `[RowGroupTileReader] Range requests supported, creating streaming ParquetFile...`
      // );
      const parquetFile = await this._openParquetFile(pq, this.url);
      if (this.disposed) return;
      this.parquetFile = parquetFile;
      // Metadata available via this.parquetFile.metadata() if needed
      await this._probeProjection(this.parquetFile);
    } else {
      // Chunked mode - check range support on first file
      const firstFileUrl = `${this.baseUrl}/${this.directory}/${this.files[0]}`;
      const rangeSupported = await this._checkRangeSupport(firstFileUrl);

      if (!rangeSupported) {
        throw new Error(
          `[RowGroupTileReader] Range requests not supported. ` +
            `Row group mode requires a server that supports HTTP Range requests with CORS.`
        );
      }

      // console.log(
      //   `[RowGroupTileReader] Chunked mode enabled: ${this.files.length} files, ` +
      //     `${this.totalRowGroups} total row groups, max ${this.maxRowGroupsPerFile} per file`
      // );

      // Chunked is the common case -- 7,535 tiles at 400 per file is 19 files -- so
      // probing only the single-file branch meant never probing at all.
      if (this.columns) {
        const first = await this._getParquetFile(0);
        await this._probeProjection(first);
      }
    }
  }

  /**
   * Check if tile coordinates are within the grid bounds
   * @param {number} tileX - Tile X coordinate
   * @param {number} tileY - Tile Y coordinate
   * @returns {boolean} - True if within bounds
   */
  isValidTile(tileX, tileY) {
    return (
      tileX >= 0 &&
      tileX < this.numTilesX &&
      tileY >= 0 &&
      tileY < this.numTilesY
    );
  }

  /**
   * Read data for specific tiles using formula-based indexing
   * @param {Array<{tile_x: number, tile_y: number}>} tilesInView - Array of tile coordinates
   * @returns {Promise<arrow.Table|null>} - Arrow Table with data for requested tiles
   */
  async readTiles(tilesInView, options = {}) {
    if (!this.initialized) {
      await this.initialize();
    }
    if (this.disposed) return null;

    // Compute row group indices using formula
    const rowGroupIndices = [];
    for (const tile of tilesInView) {
      if (this.isValidTile(tile.tile_x, tile.tile_y)) {
        const index = this.computeRowGroupIndex(tile.tile_x, tile.tile_y);
        rowGroupIndices.push(index);
      }
    }

    if (rowGroupIndices.length === 0) {
      // console.log(
      //   `[RowGroupTileReader] No valid tiles in request. Grid: ${this.numTilesX}x${this.numTilesY}`
      // );
      return null;
    }

    // Remove duplicates and sort
    const uniqueIndices = [...new Set(rowGroupIndices)].sort((a, b) => a - b);
    const returnTablesArray = options.returnTablesArray === true;
    const cacheKey = `${returnTablesArray ? 'tables' : 'table'}:${uniqueIndices.join(',')}`;
    const cachedRead = this._getCachedRead(cacheKey);
    if (cachedRead) {
      return cachedRead;
    }

    const readPromise = this._readRowGroups(uniqueIndices, options).catch(
      () => {
        this.requestCache.delete(cacheKey);
        return null;
      }
    );

    return this._setCachedRead(cacheKey, readPromise);
  }

  /**
   * Check if streaming mode is active
   * @returns {boolean}
   */
  isStreaming() {
    return this.initialized;
  }

  /** Release cached Arrow data and the persistent parquet-wasm reader. */
  dispose() {
    this.requestCache.clear();
    super.dispose();
    this.initialized = false;
  }
}

/**
 * Factory function to create and initialize a RowGroupTileReader
 * @param {string} baseUrl - Base URL for landscape files
 * @param {Object} tileGrid - Grid dimensions
 * @param {Object|string} fileConfig - File configuration
 * @returns {Promise<RowGroupTileReader>} - Initialized reader
 */
export async function createRowGroupTileReader(baseUrl, tileGrid, fileConfig) {
  const reader = new RowGroupTileReader(baseUrl, tileGrid, fileConfig);
  await reader.initialize();
  return reader;
}

export default RowGroupTileReader;
