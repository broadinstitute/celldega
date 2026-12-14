import { handleAsyncError } from '../temp_utils/errorHandler';

import { arrayBufferToArrowTable } from './arrayBufferToArrowTable';

/**
 * Fetch a Parquet file as an Arrow table. Rejects when the request or the
 * parsing fails: the error carries the response's `status` when there was one,
 * so a caller can tell a file that is not there (404) from a request that
 * failed (a 503, a dropped connection).
 */
export const fetch_arrow_table = async (url, fetch_options, aws) => {
  const response = aws ? await aws.fetch(url) : await fetch(url, fetch_options);

  if (!response.ok) {
    const error = new Error(`Request failed with status ${response.status}`);
    error.status = response.status;
    throw error;
  }

  const arrayBuffer = await response.arrayBuffer();
  // Awaited so a parse failure (e.g. an HTML error body) rejects here.
  return await arrayBufferToArrowTable(arrayBuffer);
};

/**
 * Fetch a Parquet file as an Arrow table, or `[]` when it could not be read
 * (the failure is logged). For optional files, where nothing is the answer;
 * where a failed request must not pass for an empty table (a gene's
 * expression), use fetch_arrow_table.
 */
export const get_arrow_table = async (url, fetch_options, aws) => {
  try {
    return await fetch_arrow_table(url, fetch_options, aws);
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
