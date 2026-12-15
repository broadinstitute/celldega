/* global require */

// A tile's file through the fetch path (read_parquet/get_arrow_table_and_cache.js),
// with `fetch` and the Parquet decoder stood in for: a tile with nothing in it has
// no file, which is not an error; a request that fails is one.

const fs = require('fs');
const path = require('path');

const source = fs
  .readFileSync(
    path.join(__dirname, '..', 'read_parquet', 'get_arrow_table_and_cache.js'),
    'utf8'
  )
  .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
  .replace(/^export (const|function) /gm, '$1 ');

const load = (answers) => {
  const logged = [];
  const requested = [];
  const fetch = jest.fn(async (url) => {
    requested.push(url);
    const [status, table] = answers[url] ?? [404];
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 503 ? 'Service Unavailable' : '',
      arrayBuffer: async () => table,
    };
  });
  const { get_arrow_table_and_cache_new } = new Function(
    'fetch',
    'logged',
    `
    const handleAsyncError = (error, context) => logged.push([error, context]);
    const arrayBufferToArrowTable = async (table) => {
      if (table === 'unreadable') throw new Error('not a Parquet file');
      return { table };
    };
    ${source}
    return { get_arrow_table_and_cache_new };`
  )(fetch, logged);
  return { get: get_arrow_table_and_cache_new, logged, requested };
};

const options = { fetch: {} };
const tile = (name) =>
  `https://data/cell_segmentation/cell_tile_${name}.parquet`;

describe("a tile's file", () => {
  test('is read once and kept', async () => {
    const { get, logged, requested } = load({ [tile('2_54')]: [200, 'cells'] });
    const cache = new Map();
    expect(await get(cache, tile('2_54'), options)).toEqual({ table: 'cells' });
    expect(await get(cache, tile('2_54'), options)).toEqual({ table: 'cells' });
    expect(requested).toHaveLength(1);
    expect(logged).toEqual([]);
  });

  test('that is not there (a tile with nothing in it) is nothing, and no error', async () => {
    const { get, logged } = load({});
    const cache = new Map();
    expect(await get(cache, tile('1_54'), options)).toBeNull();
    expect(logged).toEqual([]);
    expect(cache.size).toBe(0);
  });

  test('whose request fails, or that cannot be read, is nothing, and is reported', async () => {
    const { get, logged, requested } = load({
      [tile('3_3')]: [503],
      [tile('4_4')]: [200, 'unreadable'],
    });
    const cache = new Map();
    expect(await get(cache, tile('3_3'), options)).toBeNull();
    expect(logged).toHaveLength(1);
    expect(logged[0][0].message).toContain('Service Unavailable');
    expect(logged[0][1].url).toBe(tile('3_3'));
    expect(await get(cache, tile('4_4'), options)).toBeNull();
    expect(logged).toHaveLength(2);
    // Neither is kept: the tile is asked for again when it is next in view.
    expect(cache.size).toBe(0);
    await get(cache, tile('3_3'), options);
    expect(requested.filter((url) => url === tile('3_3'))).toHaveLength(2);
  });

  test('goes through the signing client when there is one', async () => {
    const { get, requested } = load({});
    const aws = {
      fetch: jest.fn(async () => ({
        ok: true,
        status: 200,
        arrayBuffer: async () => 'signed',
      })),
    };
    expect(await get(new Map(), tile('5_5'), options, aws)).toEqual({
      table: 'signed',
    });
    expect(aws.fetch).toHaveBeenCalledWith(tile('5_5'));
    expect(requested).toEqual([]);
  });
});
