import { handleAsyncError } from '../temp_utils/errorHandler';

import { arrayBufferToArrowTable } from './arrayBufferToArrowTable';

/**
 * A tile's Parquet file as an Arrow table, kept in `cache`, or `null` when
 * there is none to show: a tile with no cells or transcripts in it has no file
 * (a 404, which is not an error), and a request or a file that fails is logged.
 */
export const get_arrow_table_and_cache_new = async (
  cache,
  url,
  options,
  aws = null
) => {
  let data;

  if (cache.get(url)) {
    data = cache.get(url);
  } else {
    try {
      const response =
        aws !== null ? await aws.fetch(url) : await fetch(url, options.fetch);

      // No file: a tile at the dataset's edge that holds transcripts and no
      // cell boundaries, say. Nothing to draw there, and nothing to report.
      if (response.status === 404) return null;

      if (!response.ok) {
        throw new Error(`Network response was not ok: ${response.statusText}`);
      }

      const arrayBuffer = await response.arrayBuffer();
      // Await here so a parse failure is caught below instead of becoming
      // an unhandled promise rejection (and so the cache stores the
      // resolved table, not a pending/rejecting promise).
      data = await arrayBufferToArrowTable(arrayBuffer);
      cache.set(url, data);
    } catch (error) {
      handleAsyncError(error, {
        context: `fetching or parsing Arrow data from ${url}`,
        url,
        logUnexpected: true,
        throwOnAuth: false,
      });
      data = null;
    }
  }

  return data;
};
