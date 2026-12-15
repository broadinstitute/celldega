import { options } from '../global_variables/fetch_options';
import { getGeneExpressionColumns } from '../read_parquet/gene_expression_columns';
import { fetch_arrow_table } from '../read_parquet/get_arrow_table';

function processExpression(exp_value, max_exp) {
  const log_exp_value = Math.log1p(exp_value);
  const log_max_exp = Math.log1p(max_exp);
  return (log_exp_value / log_max_exp) * 255;
}

function ensureExpressionArray(cats) {
  const requiredLength = cats.cell_names_array.length;

  if (
    !(cats.cell_exp_array instanceof Uint8Array) ||
    cats.cell_exp_array.length !== requiredLength
  ) {
    cats.cell_exp_array = new Uint8Array(requiredLength);
  } else {
    cats.cell_exp_array.fill(0);
  }

  return cats.cell_exp_array;
}

// Exported for reuse by neighborhood-cloud gene-shapes coloring
// (nbhd_cloud_shapes_layer.js), which normalizes shape opacity the same way
// per-cell gene coloring does -- log1p ratio against a whole-tissue max, not
// a plain linear ratio, so opacity doesn't wash out toward 0 for typical
// (non-outlier) expression values.
export function toExpressionByte(exp_value, max_exp) {
  if (
    !Number.isFinite(exp_value) ||
    !Number.isFinite(max_exp) ||
    max_exp <= 0
  ) {
    return 0;
  }

  const normalized = processExpression(exp_value, max_exp);
  if (!Number.isFinite(normalized)) {
    return 0;
  }

  return Math.max(0, Math.min(255, Math.round(normalized)));
}

/** What a gene the dataset holds no expression of reads as. */
const NO_EXPRESSION = () => ({ cell_names: [], cell_exp: [] });

/**
 * Read gene expression from row group reader
 * @param {Object} cbgReader - CBGRowGroupReader instance
 * @param {string} geneName - Gene name to read
 * @returns {Promise<{cell_names: Array, cell_exp: Array}>}
 */
async function readGeneFromRowGroups(cbgReader, geneName) {
  // A read that fails rejects: only a gene the file does not hold reads as none.
  const table = await cbgReader.readGene(geneName, { strict: true });

  if (!table) return NO_EXPRESSION();

  return getGeneExpressionColumns(table, geneName);
}

/**
 * A gene's expression could not be loaded: the request failed (a 503, a
 * dropped connection) or what came back could not be read. Not a gene the
 * dataset has no expression of, which loads as no cells.
 */
class ExpressionLoadError extends Error {
  constructor(gene, cause) {
    super(
      `could not load the expression of ${gene}${cause?.message ? `: ${cause.message}` : ''}`
    );
    this.name = 'ExpressionLoadError';
    this.gene = gene;
    this.status = cause?.status;
    this.cause = cause;
  }
}

// Recently loaded gene expression, so adding a gene to a multi-gene selection
// doesn't refetch the genes already shown. One cache per widget (kept on its
// `cats`): it goes away with the widget, and a new widget reads files rewritten
// at the same URL afresh. Holds promises, so concurrent requests for one gene
// share a fetch. A request that fails is not kept: the next one for the gene
// asks again, and it never passes for a gene without expression.
const EXPRESSION_CACHE_LIMIT = 20;

export const load_gene_expression = (
  cache,
  base_url,
  version,
  gene,
  aws,
  cbgReader
) => {
  const key = `${base_url}|${version}|${gene}`;
  if (cache.has(key)) return cache.get(key);

  const read = async () => {
    // An AnnData Zarr source returns integer cell indices and values directly.
    if (cbgReader?.readGeneExpression)
      return cbgReader.readGeneExpression(gene);
    if (cbgReader) return readGeneFromRowGroups(cbgReader, gene);
    // Traditional mode: fetch individual gene file
    const folder = version === 'default' ? 'cbg' : `cbg_${version}`;
    let exp_table;
    try {
      exp_table = await fetch_arrow_table(
        `${base_url}/${folder}/${gene}.parquet`,
        options.fetch,
        aws
      );
    } catch (error) {
      // No file for the gene: the dataset has no expression of it (one of
      // several datasets may lack a gene the others have).
      if (error?.status === 404) return NO_EXPRESSION();
      throw error;
    }
    return getGeneExpressionColumns(exp_table, gene);
  };
  const request = read().catch((error) => {
    throw new ExpressionLoadError(gene, error);
  });

  cache.set(key, request);
  request.catch(() => {
    if (cache.get(key) === request) cache.delete(key);
  });
  if (cache.size > EXPRESSION_CACHE_LIMIT) {
    cache.delete(cache.keys().next().value);
  }
  return request;
};

/** The genes an expression array sums, as one key. */
export const expression_key = (genes) => (genes || []).join('\u0001');

/** The largest value of raw (summed) expression; 0 when there is none. */
export const raw_expression_max = (raw) => {
  let max = 0;
  for (let index = 0; index < (raw?.length ?? 0); index += 1) {
    if (raw[index] > max) max = raw[index];
  }
  return max;
};

/**
 * Raw (summed) expression as opacity bytes: `max_exp` is drawn at full opacity
 * (see toExpressionByte), and cells not `included` get none.
 *
 * @param {ArrayLike<number>} raw - Each cell's (summed) expression.
 * @param {ArrayLike<number>} included - Nonzero for the cells shown.
 * @param {number} max_exp - The expression drawn at full opacity.
 * @param {Uint8Array} [out] - Zeroed bytes to write to (default: a new array).
 * @returns {Uint8Array}
 */
export const expression_bytes = (
  raw,
  included,
  max_exp,
  out = new Uint8Array(raw.length)
) => {
  for (let index = 0; index < raw.length; index += 1) {
    if (included[index]) out[index] = toExpressionByte(raw[index], max_exp);
  }
  return out;
};

/**
 * The expression full opacity is set by, before the TRX slider's scale: the
 * dataset's own max (`cats.cell_exp_max`), unless the datasets drawn with it
 * share one (`cats.shared_cell_exp_max`, a group landscape's or a Yearbook of
 * datasets': viz/landscape_datasets.js), so that equal expression gets equal
 * opacity in each of them.
 */
export const cell_exp_reference_max = (cats) => {
  const shared = cats.shared_cell_exp_max?.();
  return typeof shared === 'number' && Number.isFinite(shared)
    ? shared
    : (cats.cell_exp_max ?? 0);
};

/**
 * Expression at which cells reach full opacity: the max (see
 * cell_exp_reference_max), times the zoomed-out TRX slider's scale
 * (`cats.cell_exp_scale`, 1 by default).
 */
export const cell_exp_display_max = (cats) =>
  cell_exp_reference_max(cats) * (cats.cell_exp_scale ?? 1);

/** Recompute `cats.cell_exp_array` from the kept raw expression. */
export const rescale_cell_exp_array = (cats) => {
  const { cell_exp_raw: summed, cell_exp_included: included } = cats;
  if (!summed) return;

  cats.cell_exp_array = expression_bytes(
    summed,
    included,
    cell_exp_display_max(cats),
    ensureExpressionArray(cats)
  );
};

/**
 * Wait for `promise`, counting the loads `cats` waits on in
 * `cats.loading_genes`; `cats.on_loading_genes`, when set, hears each change
 * (a Landscape's grid shows a loading mark over the dataset meanwhile).
 */
const count_gene_loads = async (cats, promise) => {
  cats.loading_genes = (cats.loading_genes ?? 0) + 1;
  cats.on_loading_genes?.(cats.loading_genes);
  try {
    return await promise;
  } finally {
    cats.loading_genes -= 1;
    cats.on_loading_genes?.(cats.loading_genes);
  }
};

/**
 * Fill `cats.cell_exp_array` with the expression of `inst_gene`, a gene name
 * or a list of genes. Several genes are summed per cell (raw values), and the
 * sum is scaled like a single gene, against the largest summed value instead
 * of one gene's meta_gene max.
 *
 * With `cats.load_expression_beside` set (several datasets under one camera),
 * the array is filled once the datasets beside this one have the genes too.
 *
 * A gene whose expression cannot be loaded (ExpressionLoadError) changes
 * nothing: `cats.exp_error` then says which genes and why, and
 * `cats.on_expression_error`, when set, hears of it (a Landscape puts its
 * selection back to what the cells show). The failed request is not cached, so
 * selecting the genes again asks again.
 *
 * @returns {Promise<boolean>} false when the array was not filled: a newer
 *   call replaced this one while it was loading (the array is left to that
 *   call), or the expression could not be loaded (`cats.exp_error`).
 */
export const update_cell_exp_array = async (
  cats,
  genes,
  base_url,
  inst_gene,
  version,
  vector_name_integer,
  aws,
  cbgReader = null // Optional: row group reader for CBG data
) => {
  const gene_list = Array.isArray(inst_gene) ? inst_gene : [inst_gene];
  const request_id = (cats.exp_request_id = (cats.exp_request_id ?? 0) + 1);

  const cache = (cats.expression_cache ??= new Map());
  // Datasets drawn beside this one (a group landscape, a Yearbook of datasets:
  // viz/landscape_datasets.js) load the genes at the same time, and none
  // shows them until every one has: then all do at once, on the scale they
  // share, which no later load changes.
  const beside = cats.load_expression_beside?.(gene_list) ?? null;
  cats.exp_error = null;
  let expression;
  try {
    expression = await count_gene_loads(
      cats,
      Promise.all(
        gene_list.map((gene) =>
          load_gene_expression(cache, base_url, version, gene, aws, cbgReader)
        )
      )
    );
  } catch (error) {
    // A newer call's outcome stands. Else nothing shows these genes, and
    // nothing of them is kept: not zeros in place of what failed to load.
    if (cats.exp_request_id !== request_id) return false;
    cats.exp_error = { genes: gene_list, message: error.message, error };
    cats.on_expression_error?.(error, gene_list);
    return false;
  }
  if (cats.exp_request_id !== request_id) return false;
  if (beside) {
    await beside;
    if (cats.exp_request_id !== request_id) return false;
  }

  // An empty metadata selection means no cells, not an unrestricted view.
  const allowedCellIds = cats.meta_cell_id_set ?? null;
  const num_cells = cats.cell_names_array.length;
  const summed = new Float64Array(num_cells);
  const included = new Uint8Array(num_cells);

  expression.forEach(({ cell_names, cell_exp }) => {
    cell_names.forEach((raw_name, i) => {
      const name = String(raw_name);
      let index = -1;
      let cell_name = name;

      if (!vector_name_integer) {
        index = cats.cell_name_to_index_map.get(name) ?? -1;
      } else {
        const cellIndex = Number(name);
        if (
          Number.isInteger(cellIndex) &&
          cellIndex >= 0 &&
          cellIndex < cats.nameMapping_inv.length
        ) {
          index = cellIndex;
          cell_name = String(cats.nameMapping_inv[cellIndex]);
        }
      }

      if (index < 0 || index >= num_cells) return;
      summed[index] += Number(cell_exp[i]) || 0;
      if (!allowedCellIds || allowedCellIds.has(cell_name)) {
        included[index] = 1;
      }
    });
  });

  // One gene keeps its whole-dataset max from meta_gene; a sum uses the
  // largest summed value over all cells (the same whole-dataset reference),
  // as does a gene whose source stores no max (e.g. a Zarr without var["max"]).
  const stored_max =
    gene_list.length === 1 ? Number(genes.meta_gene[gene_list[0]]?.max) : NaN;
  cats.cell_exp_max = Number.isFinite(stored_max)
    ? stored_max
    : summed.reduce((max, value) => Math.max(max, value), 0);
  // Kept so the zoomed-out TRX slider can rescale opacity without refetching,
  // and so cell tooltips can report the expression with the genes it sums.
  cats.cell_exp_raw = summed;
  cats.cell_exp_included = included;
  cats.cell_exp_genes = gene_list;
  // Whose cells these are: several datasets may share one `cats` in turn (the
  // dataset in focus), and the raw values outlive a change of focus.
  cats.cell_exp_url = base_url;
  rescale_cell_exp_array(cats);
  return true;
};
