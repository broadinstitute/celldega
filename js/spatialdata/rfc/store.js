/**
 * A SpatialData store opened for the spatial index of RFC 3 and RFC 4.
 *
 * One root request: SpatialData consolidates the metadata of every node into the root
 * `zarr.json`, so the element groups, their `spatial_index` attributes and the metadata of
 * the index arrays are all known after it. Arrays are read with zarrita over a store that
 * caches byte ranges, so the sharded columns of a Zarr table are fetched once while a
 * viewer pans and zooms over them.
 */

import * as zarr from 'zarrita';

import { wrapStoreFetches } from '../range_fetch';

/** Byte budget for cached range responses (compressed shard chunks). */
const DEFAULT_RANGE_CACHE_BYTES = 256 * 1024 * 1024;

/**
 * A least-recently-used cache of byte arrays with a total size budget.
 * In-flight requests are cached as promises, so concurrent readers share one fetch.
 */
export class ByteCache {
  constructor(maxBytes = DEFAULT_RANGE_CACHE_BYTES) {
    this.maxBytes = maxBytes;
    this.bytes = 0;
    this._entries = new Map();
  }

  get(key) {
    const entry = this._entries.get(key);
    if (!entry) return undefined;
    this._entries.delete(key);
    this._entries.set(key, entry);
    return entry.value;
  }

  /** Cache `promise`, then account for its size once it resolves. */
  remember(key, promise) {
    const entry = { value: promise, size: 0 };
    this._entries.set(key, entry);
    promise.then(
      (bytes) => {
        if (this._entries.get(key) !== entry) return;
        entry.value = Promise.resolve(bytes);
        entry.size = bytes?.byteLength ?? 0;
        this.bytes += entry.size;
        this._evict();
      },
      () => {
        if (this._entries.get(key) === entry) this._entries.delete(key);
      }
    );
    return promise;
  }

  _evict() {
    for (const [key, entry] of this._entries) {
      if (this.bytes <= this.maxBytes) break;
      if (entry.size === 0) continue; // still in flight
      this._entries.delete(key);
      this.bytes -= entry.size;
    }
  }

  clear() {
    this._entries.clear();
    this.bytes = 0;
  }
}

/**
 * The most requests in flight at once through one store.
 *
 * A view of a sharded Zarr table can ask for hundreds of inner chunks at once (tiles x
 * columns). Browsers queue them per host anyway; issuing them all at once only moves the
 * queue somewhere less visible, and a small server's listen backlog overflows.
 */
const MAX_CONCURRENT_REQUESTS = 24;

/** A counting semaphore. */
const limiter = (max) => {
  let active = 0;
  const waiting = [];
  return async (task) => {
    if (active >= max) await new Promise((resolve) => waiting.push(resolve));
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  };
};

/** Wrap a zarrita store so range requests are limited, cached and de-duplicated. */
const withRangeCache = (inner, cache, slot) => ({
  get: (key, options) => slot(() => inner.get(key, options)),
  getRange(key, range, options) {
    const id = `${key}|${range.offset ?? ''}|${range.length ?? ''}|${range.suffixLength ?? ''}`;
    const hit = cache.get(id);
    if (hit) return hit;
    return cache.remember(
      id,
      slot(() => inner.getRange(key, range, options))
    );
  },
});

const joinPath = (...parts) =>
  parts
    .filter((p) => p !== undefined && p !== null && p !== '')
    .join('/')
    .replace(/\/{2,}/g, '/');

export class SpatialIndexStore {
  /**
   * @param {string} url - the .zarr root
   * @param {object} [opts]
   * @param {number} [opts.rangeCacheBytes]
   */
  constructor(url, { rangeCacheBytes } = {}) {
    this.url = String(url).replace(/\/+$/, '');
    wrapStoreFetches(this.url);
    this.rangeCache = new ByteCache(rangeCacheBytes);
    this.root = null;
    this.metadata = null; // path -> zarr.json content, from the consolidated metadata
    this._arrays = new Map();
    this._stats = { requests: 0, bytes: 0 };
  }

  /** Fetch the root and the consolidated metadata, once. */
  async open() {
    if (this._opening) return this._opening;
    this._opening = (async () => {
      const response = await fetch(`${this.url}/zarr.json`);
      this._stats.requests += 1;
      if (!response.ok) {
        throw new Error(
          `[SpatialIndexStore] no zarr.json at ${this.url} (${response.status})`
        );
      }
      const rootBytes = new Uint8Array(await response.arrayBuffer());
      this._stats.bytes += rootBytes.byteLength;
      const rootMeta = JSON.parse(new TextDecoder().decode(rootBytes));
      this.rootAttributes = rootMeta.attributes ?? {};
      const consolidated = rootMeta.consolidated_metadata?.metadata ?? null;
      this.metadata = consolidated
        ? new Map(Object.entries(consolidated))
        : null;

      const fetchStore = new zarr.FetchStore(this.url);
      const counted = this._countingStore(fetchStore);
      const cached = withRangeCache(
        counted,
        this.rangeCache,
        limiter(MAX_CONCURRENT_REQUESTS)
      );
      // zarrita reads the consolidated metadata from the root as well; hand it the bytes
      // already fetched rather than requesting them again.
      const seeded = {
        ...cached,
        get: (key, options) =>
          key === '/zarr.json'
            ? Promise.resolve(rootBytes)
            : cached.get(key, options),
      };
      const store = await zarr.withMaybeConsolidatedMetadata(seeded, {
        format: 'v3',
      });
      this.root = zarr.root(store);
      return this;
    })();
    return this._opening;
  }

  /** Counts requests and bytes, for the benchmark readout. */
  _countingStore(inner) {
    const stats = this._stats;
    const count = (bytes) => {
      stats.requests += 1;
      stats.bytes += bytes?.byteLength ?? 0;
      return bytes;
    };
    return {
      get: (key, options) => inner.get(key, options).then(count),
      getRange: (key, range, options) =>
        inner.getRange(key, range, options).then(count),
    };
  }

  /** Requests and bytes fetched through zarrita so far. */
  get stats() {
    return { ...this._stats };
  }

  async fetchJson(path) {
    const response = await fetch(`${this.url}/${path}`);
    this._stats.requests += 1;
    if (!response.ok) return null;
    const text = await response.text();
    this._stats.bytes += text.length;
    return JSON.parse(text);
  }

  /** A node's `zarr.json`, from the consolidated metadata when present. */
  async nodeMetadata(path) {
    const key = path.replace(/^\/+|\/+$/g, '');
    if (this.metadata?.has(key)) return this.metadata.get(key);
    return this.fetchJson(joinPath(key, 'zarr.json'));
  }

  /**
   * Names of the direct children of a group (e.g. `points`), from the consolidated
   * metadata. Without it a store cannot be listed over HTTP, so this returns [].
   */
  children(groupPath) {
    if (!this.metadata) return [];
    const prefix = `${groupPath.replace(/\/+$/, '')}/`;
    const names = new Set();
    for (const key of this.metadata.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      if (rest && !rest.includes('/')) names.add(rest);
    }
    return [...names].sort();
  }

  /** Open a zarrita array, once. */
  openArray(path) {
    if (!this._arrays.has(path)) {
      this._arrays.set(
        path,
        zarr.open.v3(this.root.resolve(path), { kind: 'array' }).catch((e) => {
          this._arrays.delete(path);
          throw e;
        })
      );
    }
    return this._arrays.get(path);
  }

  /** Read a whole array; strings stored as numpy fixed-width UTF-32 are decoded too. */
  async readArray(path) {
    const meta = await this.nodeMetadata(path);
    if (meta?.data_type?.name === 'fixed_length_utf32') {
      return this.readFixedLengthUtf32(path, meta);
    }
    const array = await this.openArray(path);
    const chunk = await zarr.get(array);
    // zarrita returns the bare value of a 0-d array.
    return chunk !== null && typeof chunk === 'object' && 'data' in chunk
      ? chunk
      : { data: [chunk], shape: [] };
  }

  /**
   * Decode an array of `fixed_length_utf32` strings (numpy `<U`, as zarr-python writes the
   * `columns` and `enum_values` of a dataframe), which zarrita cannot open.
   *
   * @returns {Promise<{data: string[], shape: number[]}>}
   */
  async readFixedLengthUtf32(path, meta) {
    const width = meta.data_type.configuration.length_bytes;
    const [n] = meta.shape;
    const [chunkLength] = meta.chunk_grid.configuration.chunk_shape;
    const separator = meta.chunk_key_encoding?.configuration?.separator ?? '/';
    const prefix =
      meta.chunk_key_encoding?.name === 'v2' ? '' : `c${separator}`;
    const codecs = [];
    for (const codec of [...meta.codecs].reverse()) {
      if (codec.name === 'bytes') {
        if (codec.configuration?.endian === 'big') {
          throw new Error(`[SpatialIndexStore] big-endian strings in ${path}`);
        }
        continue;
      }
      const factory = zarr.registry.get(codec.name);
      if (!factory) {
        throw new Error(
          `[SpatialIndexStore] codec ${codec.name} of ${path} is not available`
        );
      }
      // Codecs resolve in pipeline order; there are one or two of them.
      // eslint-disable-next-line no-await-in-loop
      const Codec = await factory();
      codecs.push(Codec.fromConfig(codec.configuration ?? {}, meta));
    }

    const strings = new Array(n);
    const chunks = Math.ceil(n / chunkLength);
    await Promise.all(
      Array.from({ length: chunks }, async (_, c) => {
        const response = await fetch(`${this.url}/${path}/${prefix}${c}`);
        this._stats.requests += 1;
        const start = c * chunkLength;
        const count = Math.min(chunkLength, n - start);
        if (!response.ok) {
          strings.fill(meta.fill_value ?? '', start, start + count);
          return;
        }
        let bytes = new Uint8Array(await response.arrayBuffer());
        this._stats.bytes += bytes.byteLength;
        for (const codec of codecs) {
          // eslint-disable-next-line no-await-in-loop
          bytes = await codec.decode(bytes);
        }
        const view = new DataView(
          bytes.buffer,
          bytes.byteOffset,
          bytes.byteLength
        );
        for (let i = 0; i < count; i += 1) {
          let s = '';
          for (let j = 0; j < width; j += 4) {
            const cp = view.getUint32(i * width + j, true);
            if (cp === 0) break;
            s += String.fromCodePoint(cp);
          }
          strings[start + i] = s;
        }
      })
    );
    return { data: strings, shape: [n] };
  }

  /** URL of a file inside the store, e.g. a Parquet part file. */
  fileUrl(...parts) {
    return `${this.url}/${joinPath(...parts)}`;
  }
}
