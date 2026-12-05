/**
 * Open a SpatialData store with as few round trips as its metadata allows.
 *
 * SpatialData consolidates the metadata of every node into the root `zarr.json`, so one
 * request tells a reader the whole hierarchy. Without the helpers here, each part of a
 * load fetched it again (the landscape parameters, the spatial index, the table, the image)
 * and opened every node with its own `zarr.json`, probing for Zarr v2 files first. Over a
 * remote store each of those requests is a round trip, and most of them happened one after
 * another: on the skin store at 160 ms per request, 36 requests in a row before the first
 * image chunk.
 *
 *   rootMetadata      the root zarr.json, fetched once per load and shared
 *   withRootMetadata  a zarrita store that answers every metadata key from it
 *   storeFetch        a FetchStore that reads a shard index in one request, not two
 */

import { FetchStore } from 'zarrita';

/** How long a fetched root is reused: longer than a load, short enough to see a rewrite. */
const ROOT_TTL_MS = 60 * 1000;

const roots = new Map(); // store URL -> { promise, until }

const trimUrl = (url) => String(url).replace(/\/+$/, '');

/**
 * The root `zarr.json` of a store, fetched once for everything that opens the store while
 * a Landscape loads.
 *
 * Kept a minute, so a store rewritten in place is read afresh by the next widget. A failed
 * or unsuccessful fetch is not kept.
 *
 * @param {string} url - the .zarr root
 * @param {RequestInit} [init] - options of the fetch, if this call makes it
 * @returns {Promise<{status: number, bytes: Uint8Array|null, json: object|null}>}
 */
export const rootMetadata = (url, init) => {
  const key = trimUrl(url);
  const now = Date.now();
  const hit = roots.get(key);
  if (hit && now < hit.until) return hit.promise;

  const promise = (async () => {
    const response = await fetch(`${key}/zarr.json`, init);
    if (!response.ok) {
      return { status: response.status, bytes: null, json: null };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const json = JSON.parse(new TextDecoder().decode(bytes));
    return { status: response.status, bytes, json };
  })();
  const entry = { promise, until: now + ROOT_TTL_MS };
  roots.set(key, entry);
  const forget = () => {
    if (roots.get(key) === entry) roots.delete(key);
  };
  promise.then((root) => root.bytes || forget(), forget);
  return promise;
};

const V2_METADATA = /(^|\/)\.(zattrs|zgroup|zarray|zmetadata)$/;
const V3_METADATA = /(^|\/)zarr\.json$/;

/**
 * A zarrita store over a node of a store (its root, or e.g. `images/morphology_focus`) that
 * answers metadata keys from the root's consolidated metadata, without a request.
 *
 * A node the consolidated metadata does not list is absent, as zarr-python treats it, and
 * a v3 store holds no v2 metadata (`.zattrs`, `.zgroup`, ...), so neither costs a 404.
 * Chunks go to `inner`. Without consolidated metadata in `root`, `inner` is returned.
 *
 * @param {{get: Function, getRange: Function}} inner - store rooted at the node
 * @param {{bytes: Uint8Array|null, json: object|null}} root - from rootMetadata
 * @param {string} [nodePath] - the node's path from the store root
 */
export const withRootMetadata = (inner, root, nodePath = '') => {
  const nodes = root?.json?.consolidated_metadata?.metadata;
  if (!nodes || root.json.zarr_format !== 3) return inner;
  const node = String(nodePath).replace(/^\/+|\/+$/g, '');
  const encoder = new TextEncoder();
  const encoded = new Map();

  const metadata = (key) => {
    const name = key.replace(/^\/+/, '');
    if (V2_METADATA.test(name)) return { found: true, bytes: undefined };
    if (!V3_METADATA.test(name)) return { found: false };
    const path = [node, name.replace(V3_METADATA, '').replace(/\/+$/, '')]
      .filter(Boolean)
      .join('/');
    if (path === '') return { found: true, bytes: root.bytes };
    if (!Object.prototype.hasOwnProperty.call(nodes, path)) {
      return { found: true, bytes: undefined };
    }
    if (!encoded.has(path)) {
      encoded.set(path, encoder.encode(JSON.stringify(nodes[path])));
    }
    return { found: true, bytes: encoded.get(path) };
  };

  return {
    async get(key, options) {
      const known = metadata(key);
      return known.found ? known.bytes : inner.get(key, options);
    },
    getRange: (key, range, options) => inner.getRange(key, range, options),
  };
};

const SUFFIX_RANGE = /^bytes=-(\d+)$/;

/** Statuses with which a host says it does not serve suffix ranges. */
const SUFFIX_REFUSED = new Set([400, 416, 501]);

const noSuffixRanges = new Set(); // origins

/** Read the last bytes of a file with a HEAD for its length, then an explicit range. */
const fetchTail = async (request, suffix) => {
  const headers = new Headers(request.headers);
  headers.delete('Range');
  const head = await fetch(new Request(request, { method: 'HEAD', headers }));
  if (!head.ok) return head;
  const length = Number(head.headers.get('Content-Length'));
  headers.set('Range', `bytes=${Math.max(0, length - suffix)}-${length - 1}`);
  return fetch(new Request(request, { headers }));
};

/**
 * A fetch handler for a FetchStore with `useSuffixRequest`, which reads the index at the
 * end of a shard with one `Range: bytes=-N` request, where zarrita by default sends a HEAD
 * for the file's length first: a round trip per sharded array or image level.
 *
 * Hugging Face serves suffix ranges, GitHub's raw files answer 501: a host that refuses
 * them is remembered and read with the HEAD. A server that ignores Range and sends the
 * whole file gets its last N bytes kept.
 *
 * @param {Request} request
 * @returns {Promise<Response>}
 */
export const suffixRangeFetch = async (request) => {
  const match = SUFFIX_RANGE.exec(request.headers.get('Range') ?? '');
  if (!match) return fetch(request);
  const suffix = Number(match[1]);
  const { origin } = new URL(request.url);
  if (noSuffixRanges.has(origin)) return fetchTail(request, suffix);

  let response;
  try {
    response = await fetch(request.clone());
  } catch (error) {
    if (request.signal?.aborted) throw error;
    return fetchTail(request, suffix);
  }
  if (response.status === 200) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return new Response(bytes.slice(Math.max(0, bytes.length - suffix)), {
      status: 206,
    });
  }
  if (!SUFFIX_REFUSED.has(response.status)) return response;
  noSuffixRanges.add(origin);
  return fetchTail(request, suffix);
};

/** A zarrita FetchStore at `url` that reads shard indexes with suffix ranges. */
export const storeFetch = (url) =>
  new FetchStore(trimUrl(url), {
    useSuffixRequest: true,
    fetch: suffixRangeFetch,
  });

/** For tests: forget the roots and the hosts that refused suffix ranges. */
export const resetRootMetadata = () => {
  roots.clear();
  noSuffixRanges.clear();
};
