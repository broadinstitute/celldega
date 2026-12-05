/**
 * @jest-environment node
 */

/**
 * Requests of a SpatialData store are sent around the browser's HTTP cache and the host's
 * redirects.
 *
 * Chrome's HTTP cache serializes concurrent range requests to one URL, so the readers send
 * their range requests with `cache: 'no-store'`; Hugging Face redirects every request, so a
 * file that has redirected is asked at its target afterwards. parquet-wasm takes no request
 * options, so range_fetch.js wraps `globalThis.fetch`; these tests pin that the wrapper
 * changes requests under a registered store and nothing else. The node environment is used
 * because jsdom has no `Request`.
 */

/* global require */

const fs = require('fs');
const { URL: NodeURL } = require('node:url');
const path = require('path');

const SOURCE = fs
  .readFileSync(path.join(__dirname, '../spatialdata/range_fetch.js'), 'utf8')
  .replace(/^export const /gm, 'const ');

/** A fresh copy of the module, so each test starts with no registered store. */
const loadRangeFetch = () => {
  const module = { exports: {} };
  // jest.setup.js replaces the global URL with a mock; hand the module the real one.
  new Function(
    'module',
    'URL',
    `${SOURCE}\nmodule.exports = { wrapStoreFetches };`
  )(module, NodeURL);
  return module.exports;
};

const STORE = 'http://host/data/kidney_rfc.zarr';
const PART = `${STORE}/points/transcripts/spatial/points.parquet/part.000000000000.parquet`;
const RANGE = { headers: { Range: 'bytes=0-99' } };
const CDN = 'https://cdn.example/xet-bridge/abc123?Signature=s';

/** What the inner fetch resolves to: a response that did or did not redirect. */
const served = (url, { redirected = false, ok = true } = {}) => ({
  ok,
  status: ok ? 206 : 403,
  redirected,
  url,
});

describe('requests of a store, around the HTTP cache and redirects', () => {
  let savedFetch;
  let inner;

  beforeEach(() => {
    savedFetch = globalThis.fetch;
    inner = jest.fn(async () => new Response('x'));
    globalThis.fetch = inner;
  });

  afterEach(() => {
    globalThis.fetch = savedFetch;
    jest.restoreAllMocks();
  });

  /** The Request the wrapped fetch handed on. */
  const sent = () => {
    expect(inner).toHaveBeenCalledTimes(1);
    const [request] = inner.mock.calls[0];
    expect(request).toBeInstanceOf(Request);
    return request;
  };

  /** The URLs the inner fetch was asked for, in order. */
  const asked = () => inner.mock.calls.map(([request]) => request.url);

  test('a range request under a registered store is sent with cache no-store', async () => {
    loadRangeFetch().wrapStoreFetches(STORE);
    await fetch(PART, RANGE);
    const request = sent();
    expect(request.cache).toBe('no-store');
    expect(request.url).toBe(PART);
    expect(request.headers.get('Range')).toBe('bytes=0-99');
  });

  test('a Request, as parquet-wasm and zarrita pass, and a URL, as viv passes, are handled alike', async () => {
    loadRangeFetch().wrapStoreFetches(STORE);
    await fetch(new Request(PART, RANGE));
    expect(sent().cache).toBe('no-store');

    inner.mockClear();
    await fetch(new NodeURL(`${STORE}/images/morphology/s0/c/0/0/0`), RANGE);
    expect(sent().cache).toBe('no-store');
  });

  test('requests outside the registered stores pass through unchanged', async () => {
    loadRangeFetch().wrapStoreFetches(STORE);
    const urls = [
      'http://other/data/kidney_rfc.zarr/zarr.json',
      // a sibling whose name starts with the store's
      'http://host/data/kidney_rfc.zarr2/points/part.0.parquet',
      'http://host/data/kidney_rfc.zar',
    ];
    await Promise.all(urls.map((url) => fetch(url, RANGE)));
    expect(inner.mock.calls).toEqual(urls.map((url) => [url, RANGE]));
  });

  test('whole-file reads and explicit cache modes keep their cache mode', async () => {
    loadRangeFetch().wrapStoreFetches(STORE);
    await fetch(`${STORE}/zarr.json`);
    expect(sent().cache).toBe('default');

    inner.mockClear();
    await fetch(PART, { ...RANGE, cache: 'force-cache' });
    expect(sent().cache).toBe('force-cache');
  });

  test('an input that makes no Request is handed to fetch as is, to be rejected there', async () => {
    loadRangeFetch().wrapStoreFetches(STORE);
    const init = { ...RANGE, method: 'GET', body: 'x' }; // a GET cannot have a body
    await fetch(PART, init);
    expect(inner).toHaveBeenCalledWith(PART, init);
  });

  test("a store URL's fragment, query and trailing slash do not matter", async () => {
    const { wrapStoreFetches } = loadRangeFetch();
    wrapStoreFetches(`${STORE}/?token=abc#points=transcripts_zarr`);
    await fetch(`${PART}?token=abc`, RANGE);
    expect(sent().cache).toBe('no-store');
  });

  test('registering more stores keeps one wrapper and covers each store', async () => {
    const { wrapStoreFetches } = loadRangeFetch();
    wrapStoreFetches(STORE);
    const wrapped = globalThis.fetch;
    expect(wrapped).not.toBe(inner);

    wrapStoreFetches(STORE);
    wrapStoreFetches('http://host/data/skin_rfc.zarr');
    expect(globalThis.fetch).toBe(wrapped);

    await fetch('http://host/data/skin_rfc.zarr/points/t/p.parquet', RANGE);
    expect(sent().cache).toBe('no-store');
  });

  test('once a file has redirected, its later requests go straight to the target', async () => {
    loadRangeFetch().wrapStoreFetches(STORE);
    inner.mockResolvedValueOnce(served(CDN, { redirected: true }));
    inner.mockResolvedValue(served(CDN));
    await fetch(PART, RANGE);
    await fetch(PART, { headers: { Range: 'bytes=100-199' } });

    expect(asked()).toEqual([PART, CDN]);
    const [direct] = inner.mock.calls[1];
    expect(direct.headers.get('Range')).toBe('bytes=100-199');
    expect(direct.cache).toBe('no-store');
    expect(direct.method).toBe('GET');
  });

  test('a response that did not redirect is not remembered', async () => {
    loadRangeFetch().wrapStoreFetches(STORE);
    inner.mockResolvedValue(served(PART));
    await fetch(PART, RANGE);
    await fetch(PART, RANGE);
    expect(asked()).toEqual([PART, PART]);
  });

  test('a target that fails is dropped and the original URL asked again', async () => {
    loadRangeFetch().wrapStoreFetches(STORE);
    const CDN2 = 'https://cdn.example/xet-bridge/abc123?Signature=t';
    inner
      .mockResolvedValueOnce(served(CDN, { redirected: true }))
      .mockResolvedValueOnce(served(CDN, { ok: false })) // e.g. a signature that expired
      .mockResolvedValueOnce(served(CDN2, { redirected: true }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch')) // a network error
      .mockResolvedValue(served(CDN2, { redirected: true }));
    await fetch(PART, RANGE);
    const response = await fetch(PART, RANGE);
    expect(response.url).toBe(CDN2);
    await fetch(PART, RANGE);
    expect(asked()).toEqual([PART, CDN, PART, CDN2, PART]);
  });

  test('an aborted request is not retried at the original URL', async () => {
    loadRangeFetch().wrapStoreFetches(STORE);
    inner.mockResolvedValueOnce(served(CDN, { redirected: true }));
    await fetch(PART, RANGE);

    const controller = new AbortController();
    controller.abort();
    inner.mockRejectedValueOnce(new DOMException('aborted', 'AbortError'));
    await expect(
      fetch(PART, { ...RANGE, signal: controller.signal })
    ).rejects.toThrow('aborted');
    expect(asked()).toEqual([PART, CDN]);
  });

  test('a target is used until its Expires time, and for ten minutes at most', async () => {
    loadRangeFetch().wrapStoreFetches(STORE);
    const now = 1_800_000_000_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const signed = (seconds) =>
      `${CDN}&Expires=${Math.floor(now / 1000) + seconds}`;

    // About to expire: not worth keeping.
    inner.mockResolvedValueOnce(served(signed(30), { redirected: true }));
    await fetch(PART, RANGE);
    inner.mockResolvedValueOnce(served(signed(3600), { redirected: true }));
    await fetch(PART, RANGE);
    expect(asked()).toEqual([PART, PART]);

    // Valid for an hour: used, but asked again after ten minutes.
    inner.mockResolvedValue(served(signed(3600)));
    await fetch(PART, RANGE);
    clock.mockReturnValue(now + 11 * 60 * 1000);
    await fetch(PART, RANGE);
    expect(asked()).toEqual([PART, PART, signed(3600), PART]);
  });
});
