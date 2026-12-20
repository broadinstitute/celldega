import { handleAsyncError } from '../temp_utils/errorHandler';

import { arrayBufferToArrowTable } from './arrayBufferToArrowTable';

const fetch_bytes = async (url, fetch_options, aws) => {
  const response = aws ? await aws.fetch(url) : await fetch(url, fetch_options);

  if (!response.ok) {
    const error = new Error(`Request failed with status ${response.status}`);
    error.status = response.status;
    throw error;
  }

  return response.arrayBuffer();
};

/**
 * A file's bytes, downloaded once per `cache` (a Map from URL to the pending
 * or downloaded bytes). A failed request is not kept: the next call asks again.
 */
const cached_bytes = (url, fetch_options, aws, cache) => {
  let bytes = cache.get(url);
  if (!bytes) {
    bytes = fetch_bytes(url, fetch_options, aws);
    cache.set(url, bytes);
    bytes.catch(() => {
      if (cache.get(url) === bytes) cache.delete(url);
    });
  }
  return bytes;
};

/**
 * Fetch a Parquet file as an Arrow table. Rejects when the request or the
 * parsing fails: the error carries the response's `status` when there was one,
 * so a caller can tell a file that is not there (404) from a request that
 * failed (a 503, a dropped connection).
 *
 * With a `cache` (a Map, e.g. `viz_state.dataset_files`) the file is
 * downloaded once and parsed again at each call, so every caller gets a table
 * of its own. A widget of several datasets uses one for the files it reads
 * again each time a dataset comes into focus.
 */
export const fetch_arrow_table = async (
  url,
  fetch_options,
  aws,
  cache = null
) => {
  const arrayBuffer = await (cache
    ? cached_bytes(url, fetch_options, aws, cache)
    : fetch_bytes(url, fetch_options, aws));
  // Awaited so a parse failure (e.g. an HTML error body) rejects here.
  return await arrayBufferToArrowTable(arrayBuffer);
};

/**
 * Fetch a Parquet file as an Arrow table, or `[]` when it could not be read
 * (the failure is logged). For optional files, where nothing is the answer;
 * where a failed request must not pass for an empty table (a gene's
 * expression), use fetch_arrow_table.
 */
export const get_arrow_table = async (
  url,
  fetch_options,
  aws,
  cache = null
) => {
  try {
    return await fetch_arrow_table(url, fetch_options, aws, cache);
  } catch (error) {
    handleAsyncError(error, {
      context: 'loading arrow table data',
      url,
      logUnexpected: true,
      throwOnAuth: false,
    });
    return [];
  }
};
