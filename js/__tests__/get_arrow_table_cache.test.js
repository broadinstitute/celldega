/* global require */

// A dataset's small files, read again each time it takes focus in a widget of
// several datasets (ui/switch_dataset.js): with a cache they are downloaded
// once (read_parquet/get_arrow_table.js), so focusing a dataset does not wait
// on the network again. `fetch` and the Parquet decoder are stood in for.

const fs = require('fs');
const path = require('path');

const source = fs
  .readFileSync(
    path.join(__dirname, '..', 'read_parquet', 'get_arrow_table.js'),
    'utf8'
  )
  .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
  .replace(/^export (const|function) /gm, '$1 ');

const load = (answers) => {
  const requested = [];
  const fetch = jest.fn(async (url) => {
    requested.push(url);
    const status = answers[url]?.shift() ?? 404;
    return {
      ok: status === 200,
      status,
      arrayBuffer: async () => `bytes of ${url}`,
    };
  });
  const api = new Function(
    'fetch',
    `
    const handleAsyncError = () => {};
    const arrayBufferToArrowTable = async (bytes) => ({ bytes });
    ${source}
    return { fetch_arrow_table, get_arrow_table };
    `
  )(fetch);
  return { ...api, requested };
};

describe('get_arrow_table with a cache', () => {
  test('a file is downloaded once, and parsed for each caller', async () => {
    const { get_arrow_table, requested } = load({ 'u/cells': [200] });
    const cache = new Map();

    const first = await get_arrow_table('u/cells', {}, null, cache);
    const second = await get_arrow_table('u/cells', {}, null, cache);

    expect(requested).toEqual(['u/cells']);
    expect(first).toEqual({ bytes: 'bytes of u/cells' });
    // A table of its own: a caller may change its table's buffers.
    expect(second).not.toBe(first);
    expect(second).toEqual(first);
  });

  test('two callers at once share one request', async () => {
    const { get_arrow_table, requested } = load({ 'u/genes': [200] });
    const cache = new Map();

    await Promise.all([
      get_arrow_table('u/genes', {}, null, cache),
      get_arrow_table('u/genes', {}, null, cache),
    ]);

    expect(requested).toEqual(['u/genes']);
  });

  test('a failed request is asked for again', async () => {
    const { fetch_arrow_table, requested } = load({ 'u/cells': [503, 200] });
    const cache = new Map();

    await expect(
      fetch_arrow_table('u/cells', {}, null, cache)
    ).rejects.toMatchObject({ status: 503 });
    await expect(
      fetch_arrow_table('u/cells', {}, null, cache)
    ).resolves.toEqual({ bytes: 'bytes of u/cells' });
    expect(requested).toEqual(['u/cells', 'u/cells']);
  });

  test('without a cache every call asks', async () => {
    const { get_arrow_table, requested } = load({ 'u/cells': [200, 200] });

    await get_arrow_table('u/cells', {});
    await get_arrow_table('u/cells', {});

    expect(requested).toEqual(['u/cells', 'u/cells']);
  });

  test('credentials sign the one request', async () => {
    const { get_arrow_table, requested } = load({});
    const aws = {
      fetch: jest.fn(async () => ({
        ok: true,
        status: 200,
        arrayBuffer: async () => 'signed',
      })),
    };
    const cache = new Map();

    await get_arrow_table('u/cells', {}, aws, cache);
    await get_arrow_table('u/cells', {}, aws, cache);

    expect(aws.fetch).toHaveBeenCalledTimes(1);
    expect(requested).toEqual([]);
  });
});
