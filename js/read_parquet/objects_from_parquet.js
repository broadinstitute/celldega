import { arrayBufferToArrowTable } from './arrayBufferToArrowTable';
import { getRowKeyArray, getTableColumn } from './table_accessors';

// Per-cell rows (cell metadata, UMAP, centroids) of a Landscape with several
// datasets and one AnnData whose obs names carry each dataset's name
// (`cell_name_prefix`) hold their dataset's index here. Datasets may reuse cell
// names, so their rows are kept apart rather than keyed together.
export const DATASET_INDEX_COLUMN = '__dataset_index__';

/**
 * Converts a Parquet-encoded ArrayBuffer into an object using the specified key field.
 *
 * Rows with a {@link DATASET_INDEX_COLUMN} are also grouped by dataset:
 * `groups[i]` holds dataset i's rows, and `result` is the first dataset's.
 *
 * @param {ArrayBuffer} bytes - The Parquet bytes.
 * @param {string} keyField - The name of the field to use as the key.
 * @returns {Promise<{ result: Object, attr: string[], groups?: Object[] }>}
 */
export const objects_from_parquet = async (
  bytes,
  keyField = '__index_level_0__'
) => {
  const table = await arrayBufferToArrowTable(bytes.buffer);
  const fields = table.schema.fields.map((f) => f.name);

  if (fields.length < 2) return { result: {}, attr: [] };

  const keyCandidates = [
    keyField,
    '__index_level_0__',
    'index',
    'name',
    'cell_id',
    'cluster',
    'leiden',
  ];
  const keyColumn = getTableColumn(table, keyCandidates);

  const keyCol =
    keyColumn.values.length > 0
      ? keyColumn.values.map((value) => String(value))
      : getRowKeyArray(table, keyCandidates);
  const valueFields = fields.filter(
    (f) => f !== keyColumn.name && f !== DATASET_INDEX_COLUMN
  );
  // toArray() returns a column's raw values, so a missing number (null, e.g. a
  // pandas NaN) would read as 0. Keep the nulls, which show as N.A., in columns
  // that have any.
  const valueCols = valueFields.map((f) => {
    const column = table.getChild(f);
    return column.nullCount > 0 ? Array.from(column) : column.toArray();
  });

  const datasetColumn = fields.includes(DATASET_INDEX_COLUMN)
    ? table.getChild(DATASET_INDEX_COLUMN).toArray()
    : null;
  if (datasetColumn) {
    const groups = [];
    for (let i = 0; i < table.numRows; i++) {
      const group = (groups[Number(datasetColumn[i])] ??= {});
      group[String(keyCol[i])] = valueCols.map((col) => col[i]);
    }
    return { result: groups[0] ?? {}, attr: valueFields, groups };
  }

  const result = {};
  for (let i = 0; i < table.numRows; i++) {
    const key = String(keyCol[i]);
    result[key] = valueCols.map((col) => col[i]);
  }

  return { result, attr: valueFields };
};
