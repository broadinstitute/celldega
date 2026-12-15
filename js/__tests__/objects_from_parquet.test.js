/* global require */
const fs = require('fs');
const path = require('path');

const arrow = require('apache-arrow');

const read = (file) =>
  fs
    .readFileSync(path.join(__dirname, '..', file), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');

// The parquet bytes are stood in for by the Arrow table they decode to.
const objects_from_parquet = new Function(
  'arrayBufferToArrowTable',
  `${read('read_parquet/table_accessors.js')}
   ${read('read_parquet/objects_from_parquet.js')}
   return objects_from_parquet;`
)(async (table) => table);

test('missing numbers stay missing instead of reading as 0', async () => {
  const table = arrow.tableFromArrays({
    cell_id: ['a', 'b', 'c'],
    score: arrow.vectorFromArray([1.5, null, 0], new arrow.Float64()),
    count: arrow.vectorFromArray([3, null, 1], new arrow.Int32()),
    leiden: ['0', '1', '1'],
  });
  const { result, attr } = await objects_from_parquet(
    { buffer: table },
    'cell_id'
  );
  expect(attr).toEqual(['score', 'count', 'leiden']);
  expect(result.a).toEqual([1.5, 3, '0']);
  expect(result.b).toEqual([null, null, '1']);
  // A real zero is still zero.
  expect(result.c).toEqual([0, 1, '1']);
});

test('rows of several datasets that reuse cell names stay apart', async () => {
  // One AnnData covering two datasets whose DegaFiles both name their cells
  // cell1, cell2 (widget.py _CellNames sends each row's dataset).
  const table = arrow.tableFromArrays({
    cell_id: ['cell1', 'cell2', 'cell1', 'cell2', 'cell1'],
    leiden: ['0', '1', '2', '0', '1'],
    __dataset_index__: arrow.vectorFromArray(
      [0, 0, 1, 1, 3],
      new arrow.Int32()
    ),
  });
  const { result, attr, groups } = await objects_from_parquet(
    { buffer: table },
    'cell_id'
  );
  expect(attr).toEqual(['leiden']);
  expect(groups[0]).toEqual({ cell1: ['0'], cell2: ['1'] });
  expect(groups[1]).toEqual({ cell1: ['2'], cell2: ['0'] });
  // A dataset with no rows has no group.
  expect(groups[2]).toBeUndefined();
  expect(groups[3]).toEqual({ cell1: ['1'] });
  // `result` is the first dataset's rows, never a mix of datasets.
  expect(result).toBe(groups[0]);
});

test('rows without a dataset column are not grouped', async () => {
  const table = arrow.tableFromArrays({
    cell_id: ['cell1', 'cell1'],
    leiden: ['0', '2'],
  });
  const parsed = await objects_from_parquet({ buffer: table }, 'cell_id');
  expect(parsed.groups).toBeUndefined();
  expect(parsed.result).toEqual({ cell1: ['2'] });
});
