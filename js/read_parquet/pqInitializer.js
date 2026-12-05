// Use parquet-wasm ESM with synchronous initialization from embedded WASM
import {
  initSync,
  readParquet,
  readSchema,
  ParquetFile,
  // eslint-disable-next-line import/extensions
} from 'parquet-wasm/esm/parquet_wasm.js';
import wasmBinary from 'parquet-wasm/esm/parquet_wasm_bg.wasm';

import { buildInfo } from '../utils/build_info';

// Reported by the build stamp rather than hardcoded: an npm alias can install a fork
// under the `parquet-wasm` name, so a literal here goes stale silently.
const PARQUET_WASM_VERSION = buildInfo.parquetWasm ?? 'unknown';

let initialized = false;

function ensureInitialized() {
  if (!initialized) {
    // wasmBinary is loaded as a Uint8Array by esbuild's wasm plugin. initSync takes it, or
    // a WebAssembly.Module, as `module`: passed bare, it logs a deprecation warning.
    initSync({ module: wasmBinary });
    initialized = true;
    // console.log(`[parquet-wasm] Initialized version ${PARQUET_WASM_VERSION}`);

    // Expose globally for debugging
    if (typeof window !== 'undefined') {
      window.parquet_wasm = {
        readParquet,
        readSchema,
        ParquetFile,
        version: PARQUET_WASM_VERSION,
      };
    }
  }
}

// Re-export parquet-wasm functions with auto-initialization
export async function getPq() {
  ensureInitialized();
  // Return an object with the same API as the old pq module
  return {
    readParquet,
    readSchema,
    ParquetFile,
    version: PARQUET_WASM_VERSION,
  };
}

/**
 * Read a parquet file with options (e.g., specific row groups)
 * @param {Uint8Array} data - Parquet file data
 * @param {Object} options - ReaderOptions: { rowGroups?: number[], columns?: string[], limit?: number, offset?: number }
 * @returns {Table} - Arrow Table in WASM memory
 */
export function readParquetWithOptions(data, options = {}) {
  ensureInitialized();
  return readParquet(data, options);
}

/**
 * Get the parquet-wasm version
 */
export function getVersion() {
  return PARQUET_WASM_VERSION;
}
