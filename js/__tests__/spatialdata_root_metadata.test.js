/**
 * @jest-environment node
 */

/**
 * A SpatialData store is opened from its root `zarr.json` alone.
 *
 * Over a remote store every request is a round trip, and a load used to fetch the root once
 * per reader, a `zarr.json` per node (after probing for Zarr v2 files) and a HEAD before
 * each shard index. These tests pin that the root is fetched once, that metadata is
 * answered from it without a request (an unlisted node is absent), and that shard indexes
 * are read with suffix ranges, falling back to a HEAD on a host that refuses them. The node
 * environment is used because jsdom has no `Request`.
 */

/* global require */

const fs = require('fs');
const { URL: NodeURL } = require('node:url');
const path = require('path');

const SOURCE = fs
  .readFileSync(path.join(__dirname, '../spatialdata/root_metadata.js'), 'utf8')
  .replace(
    /^import \{ FetchStore \} from 'zarrita';$/m,
    'const FetchStore = function FetchStore(url, options) { this.url = url; this.options = options; };'
  )
  .replace(/^export const /gm, 'const ');

/** A fresh copy of the module, so each test starts with nothing remembered. */
const load = () => {
  const module = { exports: {} };
  // jest.setup.js replaces the global URL with a mock; hand the module the real one.
  new Function(
    'module',
    'URL',
    `${SOURCE}\nmodule.exports = { rootMetadata, withRootMetadata, suffixRangeFetch, storeFetch };`
  )(module, NodeURL);
  return module.exports;
};

const STORE = 'http://host/data/skin_rfc.zarr';
const encode = (value) => new TextEncoder().encode(JSON.stringify(value));
const decode = (bytes) => JSON.parse(new TextDecoder().decode(bytes));

const ROOT = {
  zarr_format: 3,
  node_type: 'group',
  attributes: { spatialdata_attrs: { version: '0.2' } },
  consolidated_metadata: {
    kind: 'inline',
    metadata: {
      images: { node_type: 'group' },
      'images/morphology_focus': {
        node_type: 'group',
        attributes: { ome: {} },
      },
      'images/morphology_focus/s0': { node_type: 'array', shape: [4, 64, 64] },
      'tables/table/var': { node_type: 'group' },
      'tables/table/var/mean': { node_type: 'array', shape: [5006] },
    },
  },
};

afterEach(() => {
  delete global.fetch;
  jest.restoreAllMocks();
});

describe('rootMetadata', () => {
  const serve = (status = 200, body = ROOT) =>
    jest.fn(async () => new Response(encode(body), { status }));

  test('fetches the root once for every reader of a load', async () => {
    global.fetch = serve();
    const { rootMetadata } = load();
    const [a, b] = await Promise.all([
      rootMetadata(STORE),
      rootMetadata(`${STORE}/`),
    ]);
    const c = await rootMetadata(STORE);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch.mock.calls[0][0]).toBe(`${STORE}/zarr.json`);
    expect(a).toBe(b);
    expect(c).toBe(a);
    expect(a.json).toEqual(ROOT);
    expect(decode(a.bytes)).toEqual(ROOT);
  });

  test('passes the fetch options of the call that fetches', async () => {
    global.fetch = serve();
    const { rootMetadata } = load();
    const init = { headers: { Authorization: 'Bearer t' } };
    await rootMetadata(STORE, init);
    expect(global.fetch.mock.calls[0][1]).toBe(init);
  });

  test('reports a missing root, and does not keep it', async () => {
    global.fetch = serve(404, {});
    const { rootMetadata } = load();
    const root = await rootMetadata(STORE);
    expect(root).toEqual({ status: 404, bytes: null, json: null });
    await rootMetadata(STORE);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  test('does not keep a failed fetch', async () => {
    global.fetch = jest.fn(async () => {
      throw new TypeError('offline');
    });
    const { rootMetadata } = load();
    await expect(rootMetadata(STORE)).rejects.toThrow('offline');
    global.fetch = serve();
    expect((await rootMetadata(STORE)).json).toEqual(ROOT);
  });

  test('reads the root again after a minute, so a rewritten store is seen', async () => {
    global.fetch = serve();
    const { rootMetadata } = load();
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await rootMetadata(STORE);
    now.mockReturnValue(1_000_000 + 59_000);
    await rootMetadata(STORE);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1_000_000 + 61_000);
    await rootMetadata(STORE);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});

describe('withRootMetadata', () => {
  let withRootMetadata;
  beforeEach(() => {
    ({ withRootMetadata } = load());
  });

  const root = { status: 200, bytes: encode(ROOT), json: ROOT };
  const innerStore = () => ({
    get: jest.fn(async () => new Uint8Array([7])),
    getRange: jest.fn(async () => new Uint8Array([8])),
  });

  test('answers the metadata of listed nodes without a request', async () => {
    const inner = innerStore();
    const store = withRootMetadata(inner, root);
    expect(decode(await store.get('/tables/table/var/mean/zarr.json'))).toEqual(
      ROOT.consolidated_metadata.metadata['tables/table/var/mean']
    );
    expect(decode(await store.get('/zarr.json'))).toEqual(ROOT);
    expect(inner.get).not.toHaveBeenCalled();
  });

  test('resolves keys against the node the store is rooted at', async () => {
    const inner = innerStore();
    const store = withRootMetadata(inner, root, 'images/morphology_focus');
    expect(decode(await store.get('/zarr.json'))).toEqual(
      ROOT.consolidated_metadata.metadata['images/morphology_focus']
    );
    expect(decode(await store.get('/s0/zarr.json'))).toEqual(
      ROOT.consolidated_metadata.metadata['images/morphology_focus/s0']
    );
    expect(inner.get).not.toHaveBeenCalled();
  });

  test('an unlisted node and Zarr v2 files are absent, without a 404', async () => {
    const inner = innerStore();
    const store = withRootMetadata(inner, root);
    expect(await store.get('/tables/table/uns/gene_colors/zarr.json')).toBe(
      undefined
    );
    expect(await store.get('/images/morphology_focus/.zattrs')).toBe(undefined);
    expect(await store.get('/.zgroup')).toBe(undefined);
    expect(await store.get('/tables/table/var/mean/.zarray')).toBe(undefined);
    expect(inner.get).not.toHaveBeenCalled();
  });

  test('chunks and ranges go to the inner store', async () => {
    const inner = innerStore();
    const store = withRootMetadata(inner, root);
    expect(
      await store.get('/tables/table/var/mean/c/0', { signal: null })
    ).toEqual(new Uint8Array([7]));
    expect(inner.get).toHaveBeenCalledWith('/tables/table/var/mean/c/0', {
      signal: null,
    });
    const range = { suffixLength: 20 };
    expect(
      await store.getRange('/images/morphology_focus/s0/c/0/0/0', range)
    ).toEqual(new Uint8Array([8]));
    expect(inner.getRange).toHaveBeenCalledWith(
      '/images/morphology_focus/s0/c/0/0/0',
      range,
      undefined
    );
  });

  test('without consolidated metadata, the inner store is used as is', () => {
    const inner = innerStore();
    const bare = { zarr_format: 3, node_type: 'group' };
    expect(withRootMetadata(inner, { bytes: encode(bare), json: bare })).toBe(
      inner
    );
    expect(withRootMetadata(inner, { bytes: null, json: null })).toBe(inner);
    expect(withRootMetadata(inner, null)).toBe(inner);
  });
});

describe('suffixRangeFetch', () => {
  const SHARD = `${STORE}/tables/table/var/mean/c/0`;
  const FILE = Uint8Array.from({ length: 100 }, (_, i) => i);
  const tail = (n) => FILE.slice(FILE.length - n);
  const suffix = (n, url = SHARD) =>
    new Request(url, { headers: { Range: `bytes=-${n}` } });

  /** A host that answers suffix ranges with `onSuffix`, and HEAD and explicit ranges. */
  const host = (onSuffix) =>
    jest.fn(async (request) => {
      const range = request.headers.get('Range');
      if (request.method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: { 'Content-Length': String(FILE.length) },
        });
      }
      const explicit = /^bytes=(\d+)-(\d+)$/.exec(range ?? '');
      if (explicit) {
        return new Response(FILE.slice(+explicit[1], +explicit[2] + 1), {
          status: 206,
        });
      }
      if (range?.startsWith('bytes=-')) return onSuffix(request);
      return new Response(FILE, { status: 200 });
    });
  const bytes = async (response) =>
    new Uint8Array(await response.arrayBuffer());

  test('reads a shard index with one request where suffix ranges are served', async () => {
    global.fetch = host(async () => new Response(tail(16), { status: 206 }));
    const { suffixRangeFetch } = load();
    const response = await suffixRangeFetch(suffix(16));
    expect(response.status).toBe(206);
    expect(await bytes(response)).toEqual(tail(16));
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('falls back to a HEAD on a host that refuses them, and remembers it', async () => {
    // GitHub's raw files answer 501 to `Range: bytes=-N`.
    global.fetch = host(async () => new Response('', { status: 501 }));
    const { suffixRangeFetch } = load();
    const first = await suffixRangeFetch(suffix(16));
    expect(first.status).toBe(206);
    expect(await bytes(first)).toEqual(tail(16));
    const sent = global.fetch.mock.calls.map(([r]) => [
      r.method,
      r.headers.get('Range'),
    ]);
    expect(sent).toEqual([
      ['GET', 'bytes=-16'],
      ['HEAD', null],
      ['GET', 'bytes=84-99'],
    ]);

    global.fetch.mockClear();
    expect(await bytes(await suffixRangeFetch(suffix(8)))).toEqual(tail(8));
    expect(global.fetch.mock.calls.map(([r]) => r.method)).toEqual([
      'HEAD',
      'GET',
    ]);
  });

  test('keeps the last bytes of a server that ignores Range', async () => {
    global.fetch = host(async () => new Response(FILE, { status: 200 }));
    const { suffixRangeFetch } = load();
    const response = await suffixRangeFetch(suffix(10));
    expect(response.status).toBe(206);
    expect(await bytes(response)).toEqual(tail(10));
  });

  test('returns a missing file or a transient error as is', async () => {
    const { suffixRangeFetch } = load();
    global.fetch = host(async () => new Response('', { status: 404 }));
    expect((await suffixRangeFetch(suffix(16))).status).toBe(404);
    global.fetch = host(async () => new Response('', { status: 429 }));
    expect((await suffixRangeFetch(suffix(16))).status).toBe(429);
    // A rate limit says nothing about suffix ranges: the next read tries one again.
    global.fetch = host(async () => new Response(tail(4), { status: 206 }));
    await suffixRangeFetch(suffix(4));
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('a network error falls back to a HEAD; an abort is rethrown', async () => {
    const { suffixRangeFetch } = load();
    global.fetch = host(async () => {
      throw new TypeError('network');
    });
    expect(await bytes(await suffixRangeFetch(suffix(16)))).toEqual(tail(16));

    const controller = new AbortController();
    controller.abort();
    const aborted = new Request(SHARD, {
      headers: { Range: 'bytes=-16' },
      signal: controller.signal,
    });
    global.fetch = jest.fn(async () => {
      throw new DOMException('aborted', 'AbortError');
    });
    await expect(suffixRangeFetch(aborted)).rejects.toThrow('aborted');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('passes other requests through untouched', async () => {
    global.fetch = host(async () => new Response('', { status: 501 }));
    const { suffixRangeFetch } = load();
    const plain = new Request(`${STORE}/zarr.json`);
    await suffixRangeFetch(plain);
    const explicit = new Request(SHARD, { headers: { Range: 'bytes=0-9' } });
    expect(await bytes(await suffixRangeFetch(explicit))).toEqual(
      FILE.slice(0, 10)
    );
    expect(global.fetch.mock.calls.map(([r]) => r)).toEqual([plain, explicit]);
  });

  test('storeFetch asks zarrita for suffix ranges through this handler', () => {
    const { storeFetch } = load();
    const store = storeFetch(`${STORE}/`);
    expect(store.url).toBe(STORE);
    expect(store.options).toEqual({
      useSuffixRequest: true,
      fetch: expect.any(Function),
    });
  });
});
