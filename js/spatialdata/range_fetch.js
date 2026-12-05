/**
 * Reads of a SpatialData store, sent around two costs the browser and the host add.
 *
 * Chrome's HTTP cache makes concurrent range requests to one file (the row groups of a
 * Parquet part file, the chunks of a Zarr shard) complete one after another instead of
 * together. Measured in Chrome against Hugging Face, 24 concurrent 200 kB range reads of
 * one file take 1.8 s in the default cache mode and 0.9 s with `cache: 'no-store'`. The
 * readers keep their own byte caches, so the HTTP cache saves little for range reads. With
 * `no-store` Chrome also sends `Cache-Control: no-cache`; Hugging Face's CDN serves those
 * requests just as fast.
 *
 * Hugging Face answers every request for a file with a redirect to a signed CDN URL, and
 * marks the redirect `no-store`, so the browser asks again for each read: a 200 kB range
 * read took 173 ms through the redirect and 79 ms from the CDN URL directly, and every
 * redirect counts against the Hub's limit of 3,000 per 5 minutes per IP address. Once a
 * file of a registered store has redirected, its later requests go straight to the URL it
 * redirected to, until that URL's `Expires` time or for ten minutes at most; a request that
 * fails there drops the shortcut and asks the original URL again.
 *
 * parquet-wasm makes its own requests and takes no request options, so the wrapper wraps
 * `globalThis.fetch`, which parquet-wasm, zarrita and viv all call when they make a
 * request. It changes only requests whose URL is under a registered store; every other
 * request passes through unchanged.
 */

/** Store roots, each ending in a slash, whose requests the wrapper handles. */
const roots = new Set();

/** The fetch that the wrapper calls, once installed. */
let innerFetch = null;

/** Where files of the stores redirected to: request URL -> { url, until } (epoch ms). */
const redirects = new Map();

/** The longest a redirect target is used without asking the original URL again. */
const REDIRECT_TTL_MS = 10 * 60 * 1000;

/** Stop using a signed URL this long before its `Expires` time. */
const EXPIRY_MARGIN_MS = 60 * 1000;

/** Redirect targets kept; the oldest are forgotten first. */
const MAX_REDIRECTS = 10_000;

/** `url` as an absolute URL without its query and fragment, or null. */
const bareUrl = (url) => {
  try {
    const parsed = new URL(String(url), globalThis.location?.href);
    parsed.search = '';
    parsed.hash = '';
    return parsed.href;
  } catch {
    return null;
  }
};

/** The URL of a fetch input: a string, a URL or a Request. */
const inputUrl = (input) =>
  typeof input === 'string' ? input : (input?.href ?? input?.url);

const isUnderStore = (url) => {
  if (roots.size === 0 || url === undefined) return false;
  const bare = bareUrl(url);
  if (bare === null) return false;
  for (const root of roots) {
    if (bare.startsWith(root)) return true;
  }
  return false;
};

/** Until when (epoch ms) a redirect target learned at `now` may be used. */
const usableUntil = (target, now) => {
  let until = now + REDIRECT_TTL_MS;
  try {
    // CloudFront and Hugging Face sign URLs with an Expires time in epoch seconds.
    const expires = Number(new URL(target).searchParams.get('Expires'));
    if (expires > 0) until = Math.min(until, expires * 1000 - EXPIRY_MARGIN_MS);
  } catch {
    /* keep the default */
  }
  return until;
};

const remember = (from, target) => {
  const until = usableUntil(target, Date.now());
  if (until <= Date.now()) return;
  redirects.delete(from);
  redirects.set(from, { url: target, until });
  if (redirects.size > MAX_REDIRECTS) {
    redirects.delete(redirects.keys().next().value);
  }
};

/** The request sent to `url` instead, with the same method, headers and options. */
const sentTo = (url, request) =>
  new Request(url, {
    method: request.method,
    headers: request.headers,
    cache: request.cache,
    credentials: request.credentials,
    mode: request.mode,
    signal: request.signal,
  });

async function fetchStoreRequest(input, init) {
  if (!isUnderStore(inputUrl(input))) return innerFetch(input, init);
  let request;
  try {
    request = new Request(input, init);
  } catch {
    // Let fetch reject the input as it would have.
    return innerFetch(input, init);
  }
  if (request.cache === 'default' && request.headers.has('Range')) {
    request = new Request(request, { cache: 'no-store' });
  }

  const known = redirects.get(request.url);
  if (known !== undefined) {
    if (Date.now() < known.until) {
      try {
        const response = await innerFetch(sentTo(known.url, request));
        if (response.ok) return response;
      } catch (error) {
        if (request.signal?.aborted) throw error;
      }
    }
    redirects.delete(request.url);
  }

  const response = await innerFetch(request);
  if (
    response.ok &&
    response.redirected &&
    response.url &&
    response.url !== request.url
  ) {
    remember(request.url, response.url);
  }
  return response;
}

/**
 * Send the requests of the store at `storeUrl` around the browser's HTTP cache for byte
 * ranges and, once a file has redirected, straight to where it redirected.
 *
 * Safe to call more than once: the first call wraps `globalThis.fetch`, later calls add
 * stores to it.
 *
 * @param {string} storeUrl - URL of the .zarr root
 */
export const wrapStoreFetches = (storeUrl) => {
  const root = bareUrl(storeUrl);
  if (root === null || typeof globalThis.Request !== 'function') return;
  roots.add(`${root.replace(/\/+$/, '')}/`);
  if (innerFetch === null && typeof globalThis.fetch === 'function') {
    innerFetch = globalThis.fetch;
    globalThis.fetch = fetchStoreRequest;
  }
};
