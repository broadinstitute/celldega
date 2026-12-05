/**
 * The spatial index of SpatialData RFC 3 (tiled points) and RFC 4 (tiled shapes): metadata
 * parsing and the arithmetic of a query, with no I/O.
 *
 *   RFC 3  https://spatialdata-spec.scverse.org/rfcs/0003-tiled-points.html
 *   RFC 4  https://spatialdata-spec.scverse.org/rfcs/0004-tiled-shapes.html
 *
 * Terms follow the RFCs:
 *
 *   level l     a grid (origin o, tile size s, grid shape n) and a rate P(l), P(0) = 1
 *   tile id k   C order over the declared axes, the last axis varying fastest
 *   p           a uniform draw per point, stored as uint16 k / 2^16 in `__spatialdata_p__`
 *   band l      the points with P(l+1) <= p < P(l) (band L: p < P(L)); level l is bands L..l
 *   O_l         `tile_offsets/<l>`: the rows of band l, tile k, are [O_l[k], O_l[k+1])
 *
 * The tile-major table holds band L first, then L-1, ..., then band 0, each band sorted by
 * tile and then by p, so every (band, tile) is one contiguous range of rows.
 */

export const RFC3_SPEC_URL =
  'https://spatialdata-spec.scverse.org/rfcs/0003-tiled-points.html';
export const RFC4_SPEC_URL =
  'https://spatialdata-spec.scverse.org/rfcs/0004-tiled-shapes.html';

/** The draft this reader implements. Other major/minor versions are refused. */
export const SUPPORTED_VERSION = { major: 0, minor: 1 };

/** The priority column: a uint16 k per point, with p = k / 2^16 (RFC 3, Priority). */
export const P_COLUMN = '__spatialdata_p__';
const P_SCALE = 2 ** 16;

const VERSION_PATTERN =
  /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?\+(parquet|zarr)$/;

/**
 * Parse `spatial_index.version`, e.g. "0.1.0-draft+parquet".
 *
 * The suffix names the storage of every table of the element, so a reader never has to
 * look for the other format.
 *
 * @param {string} version
 * @returns {{major: number, minor: number, patch: number, prerelease: string|null,
 *   storage: 'parquet'|'zarr'}}
 */
export const parseIndexVersion = (version) => {
  const match = VERSION_PATTERN.exec(String(version ?? ''));
  if (!match) {
    throw new Error(
      `[spatial_index] unrecognised version "${version}": expected ` +
        `<major>.<minor>.<patch>[-<pre>]+parquet or +zarr`
    );
  }
  const parsed = {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
    storage: match[5],
  };
  if (
    parsed.major !== SUPPORTED_VERSION.major ||
    parsed.minor !== SUPPORTED_VERSION.minor
  ) {
    throw new Error(
      `[spatial_index] version ${version} is not supported: this reader implements ` +
        `${SUPPORTED_VERSION.major}.${SUPPORTED_VERSION.minor}.x`
    );
  }
  return parsed;
};

/** Whether an element's attributes declare the convention of the given RFC. */
export const declaresConvention = (attrs, specUrl) =>
  Array.isArray(attrs?.zarr_conventions) &&
  attrs.zarr_conventions.some((c) => c?.spec_url === specUrl);

const product = (values) => values.reduce((acc, v) => acc * v, 1);

const readLevel = (raw, axes, index) => {
  const level = {
    origin: Array.from(raw?.origin ?? [], Number),
    tileSize: Array.from(raw?.tile_size ?? [], Number),
    gridShape: Array.from(raw?.grid_shape ?? [], Number),
    P: raw?.P === undefined ? null : Number(raw.P),
  };
  for (const key of ['origin', 'tileSize', 'gridShape']) {
    if (level[key].length !== axes.length) {
      throw new Error(
        `[spatial_index] level ${index}: ${key} has ${level[key].length} values for ` +
          `${axes.length} axes`
      );
    }
  }
  if (level.tileSize.some((s) => !(s > 0))) {
    throw new Error(`[spatial_index] level ${index}: tile sizes must be > 0`);
  }
  if (level.gridShape.some((n) => !Number.isInteger(n) || n < 1)) {
    throw new Error(
      `[spatial_index] level ${index}: grid shape must be positive integers`
    );
  }
  level.nTiles = product(level.gridShape);
  return level;
};

/**
 * Read the RFC 3 metadata of a points element.
 *
 * @param {object} attrs - the element group's attributes
 * @returns {null | {version: string, storage: string, axes: string[],
 *   featureKey: string|null, levels: object[], parquetSidecar: string|null}}
 *   null when the element has no spatial index
 */
export const readPointsIndex = (attrs) => {
  const index = attrs?.spatial_index;
  if (!index) return null;
  const { storage } = parseIndexVersion(index.version);
  const axes = Array.from(index.axes ?? [], String);
  if (!axes.includes('x') || !axes.includes('y')) {
    throw new Error('[spatial_index] points axes must include x and y');
  }
  const levels = (index.levels ?? []).map((raw, l) => readLevel(raw, axes, l));
  if (levels.length === 0) {
    throw new Error('[spatial_index] points index declares no levels');
  }
  levels.forEach((level, l) => {
    if (level.P === null) {
      throw new Error(`[spatial_index] points level ${l} has no rate P`);
    }
  });
  if (levels[0].P !== 1) {
    throw new Error(`[spatial_index] P(0) must be 1, found ${levels[0].P}`);
  }
  for (let l = 1; l < levels.length; l += 1) {
    if (!(levels[l].P < levels[l - 1].P && levels[l].P > 0)) {
      throw new Error('[spatial_index] rates P must decrease strictly');
    }
  }
  return {
    version: String(index.version),
    storage,
    axes,
    featureKey: index.feature_key ?? null,
    levels,
    parquetSidecar:
      storage === 'parquet'
        ? (index.parquet ?? 'spatial_index.parquet.json')
        : null,
  };
};

/**
 * Read the RFC 4 metadata of a shapes element.
 *
 * @param {object} attrs - the element group's attributes
 * @returns {null | {version: string, storage: string, axes: string[], level: object,
 *   table: string|null}}
 */
export const readShapesIndex = (attrs) => {
  const index = attrs?.spatial_index;
  if (!index) return null;
  const { storage } = parseIndexVersion(index.version);
  if (storage !== 'parquet') {
    throw new Error(
      `[spatial_index] shapes stored as ${storage} are not supported; RFC 4 shapes are Parquet`
    );
  }
  const axes = Array.from(index.axes ?? [], String);
  if (!axes.includes('x') || !axes.includes('y')) {
    throw new Error('[spatial_index] shapes axes must include x and y');
  }
  const levels = index.levels ?? [];
  if (levels.length !== 1) {
    throw new Error(
      `[spatial_index] shapes index must have exactly one level, found ${levels.length}`
    );
  }
  return {
    version: String(index.version),
    storage,
    axes,
    level: readLevel(levels[0], axes, 0),
    table: index.table ?? null,
  };
};

/**
 * The range of tile indices along each axis that a box touches, clamped to the grid.
 *
 * A point belongs to tile floor((p - o) / s), so a box [lo, hi] touches the tiles from
 * floor((lo - o) / s) to floor((hi - o) / s). Axes the box does not name (z, for a 2-D
 * view) span the whole grid.
 *
 * @param {object} level - a parsed level
 * @param {string[]} axes - the element's axes
 * @param {Object<string, [number, number]>} box - per-axis [min, max]
 * @returns {null | Array<[number, number]>} inclusive index ranges, null when empty
 */
export const tileRanges = (level, axes, box) => {
  const ranges = [];
  for (let a = 0; a < axes.length; a += 1) {
    const n = level.gridShape[a];
    const bounds = box[axes[a]];
    if (!bounds) {
      ranges.push([0, n - 1]);
      continue;
    }
    const [min, max] = bounds;
    if (!(max >= min)) return null;
    const lo = Math.max(
      0,
      Math.floor((min - level.origin[a]) / level.tileSize[a])
    );
    const hi = Math.min(
      n - 1,
      Math.floor((max - level.origin[a]) / level.tileSize[a])
    );
    if (hi < lo) return null;
    ranges.push([lo, hi]);
  }
  return ranges;
};

/**
 * The tiles a box touches, in ascending tile id, with the fraction of each tile inside it.
 *
 * The fraction is the overlap measured along the axes the box names; it is what
 * `count_in_view` weights each tile by (RFC 3, Reading).
 *
 * @returns {{ids: Int32Array, weights: Float64Array}}
 */
export const tilesInBox = (level, axes, box) => {
  const ranges = tileRanges(level, axes, box);
  if (!ranges) return { ids: new Int32Array(0), weights: new Float64Array(0) };

  const strides = new Array(axes.length);
  let stride = 1;
  for (let a = axes.length - 1; a >= 0; a -= 1) {
    strides[a] = stride;
    stride *= level.gridShape[a];
  }

  // Per axis, the overlap fraction of each tile index in its range.
  const fractions = axes.map((axis, a) => {
    const [lo, hi] = ranges[a];
    const out = new Float64Array(hi - lo + 1);
    const bounds = box[axis];
    for (let t = lo; t <= hi; t += 1) {
      if (!bounds) {
        out[t - lo] = 1;
        continue;
      }
      const start = level.origin[a] + t * level.tileSize[a];
      const end = start + level.tileSize[a];
      const overlap = Math.min(end, bounds[1]) - Math.max(start, bounds[0]);
      out[t - lo] = Math.max(0, Math.min(1, overlap / level.tileSize[a]));
    }
    return out;
  });

  const count = ranges.reduce((acc, [lo, hi]) => acc * (hi - lo + 1), 1);
  const ids = new Int32Array(count);
  const weights = new Float64Array(count);
  const index = ranges.map(([lo]) => lo);
  for (let i = 0; i < count; i += 1) {
    let id = 0;
    let weight = 1;
    for (let a = 0; a < axes.length; a += 1) {
      id += index[a] * strides[a];
      weight *= fractions[a][index[a] - ranges[a][0]];
    }
    ids[i] = id;
    weights[i] = weight;
    // Advance the last axis fastest, which keeps ids ascending.
    for (let a = axes.length - 1; a >= 0; a -= 1) {
      index[a] += 1;
      if (index[a] <= ranges[a][1]) break;
      index[a] = ranges[a][0];
    }
  }
  return { ids, weights };
};

/**
 * `count_in_view`: the points in a box, from the offsets alone.
 *
 * Sums O_l[k+1] - O_l[k] over the tiles of every band touching the box, each weighted by
 * the part of the tile inside it -- counting the large tiles of the coarse bands whole
 * would overestimate the points in view by orders of magnitude when zoomed in.
 *
 * @param {object} index - from readPointsIndex
 * @param {ArrayLike<number>[]} offsets - `tile_offsets/<l>` per level
 * @param {object} box - per-axis [min, max], in the element's coordinates
 * @param {object[]} [tilesPerBand] - tilesInBox results, if already computed
 */
export const countInView = (index, offsets, box, tilesPerBand = null) => {
  let count = 0;
  index.levels.forEach((level, band) => {
    const { ids, weights } =
      tilesPerBand?.[band] ?? tilesInBox(level, index.axes, box);
    const O = offsets[band];
    for (let i = 0; i < ids.length; i += 1) {
      count += (O[ids[i] + 1] - O[ids[i]]) * weights[i];
    }
  });
  return count;
};

/**
 * The budget b = min(1, max_points / n) and the coarsest level with P(l) >= b.
 *
 * @returns {{budget: number, level: number}}
 */
export const chooseLevel = (levels, count, maxPoints) => {
  const budget = count > 0 ? Math.min(1, maxPoints / count) : 1;
  let level = 0;
  for (let l = levels.length - 1; l >= 0; l -= 1) {
    if (levels[l].P >= budget) {
      level = l;
      break;
    }
  }
  return { budget, level };
};

/**
 * The fraction of band `band`'s rows that have p < budget.
 *
 * Band l holds p in [P(l+1), P(l)) (band L: [0, P(L))), and p is uniform, so a prefix of
 * this fraction of each tile's rows is, on average, the points with p < b. RFC 3 lets a
 * reader read a count of rows instead of searching `__spatialdata_p__`; it words the count
 * as ceil(b n) for a range of n rows, which holds for p uniform in [0, 1), not for a band.
 */
export const bandPrefixFraction = (levels, band, budget) => {
  const hi = levels[band].P;
  const lo = band + 1 < levels.length ? levels[band + 1].P : 0;
  if (budget >= hi) return 1;
  if (budget <= lo) return 0;
  return (budget - lo) / (hi - lo);
};

/**
 * The stored priorities k below which p < budget: k / 2^16 < b exactly when k < ceil(b 2^16).
 */
export const priorityThreshold = (budget) => Math.ceil(budget * P_SCALE);

/** The first index in [start, end) of an ascending array whose value is >= threshold. */
export const lowerBound = (
  values,
  threshold,
  start = 0,
  end = values.length
) => {
  let lo = start;
  let hi = end;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid] < threshold) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

/**
 * Where each cut range stops: `prefix(rows, p < b)` of RFC 3's reading pseudo-code.
 *
 * The rows of a tile are sorted by p within a band, so its points with p < b are its first
 * rows. A range can come in several pieces (a tile across row groups or chunks).
 *
 * @param {Array<{range: number, p: ArrayLike<number>}>} pieces - in row order, each with
 *   the index of its range and its priorities
 * @param {number} threshold - from priorityThreshold
 * @returns {number[]} the rows kept at the start of each piece
 */
export const prefixLengths = (pieces, threshold) => {
  const kept = new Array(pieces.length).fill(0);
  let done = -1;
  pieces.forEach((piece, i) => {
    if (piece.range === done) return;
    const end = lowerBound(piece.p, threshold);
    kept[i] = end;
    if (end < piece.p.length) done = piece.range;
  });
  return kept;
};

/**
 * Merge sorted [start, end) ranges that touch or overlap.
 * @param {Array<[number, number]>} ranges - sorted by start
 */
export const mergeRanges = (ranges) => {
  const merged = [];
  for (const [start, end] of ranges) {
    if (end <= start) continue;
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
};

/**
 * Plan a tile-major read of a box: the level, the budget and the rows to read.
 *
 * Follows the reading pseudo-code of RFC 3: count the points in view from the offsets,
 * choose b and l, then take the bands from the coarsest (L) down to l. A band coarser than
 * l holds p < P(l+1) < b, so it is read whole (`ranges`). Band l holds p in
 * [P(l+1), P(l)): unless b = P(l), each of its tiles is cut at p < b (`cuts`), which the
 * reader finds from the priorities (prefixLengths) or estimates (`cutFraction`).
 *
 * @param {object} index - from readPointsIndex
 * @param {ArrayLike<number>[]} offsets - `tile_offsets/<l>` per level
 * @param {object} box - per-axis [min, max], in the element's coordinates
 * @param {object} [opts]
 * @param {number} [opts.maxPoints] - the most points to read
 * @returns {{level: number, budget: number, count: number,
 *   ranges: Array<[number, number]>, cuts: Array<[number, number]>, cutFraction: number,
 *   threshold: number, rows: number, tiles: number}} `ranges` merged and sorted; `cuts`
 *   one per band-l tile, sorted and after every range; `rows` counts both, before cutting
 */
export const planTileMajorRead = (
  index,
  offsets,
  box,
  { maxPoints = 500_000 } = {}
) => {
  const tilesPerBand = index.levels.map((level) =>
    tilesInBox(level, index.axes, box)
  );
  const count = countInView(index, offsets, box, tilesPerBand);
  const { budget, level } = chooseLevel(index.levels, count, maxPoints);
  const cutFraction = bandPrefixFraction(index.levels, level, budget);

  const ranges = [];
  const cuts = [];
  let tiles = 0;
  for (let band = index.levels.length - 1; band >= level; band -= 1) {
    const out = band === level && cutFraction < 1 ? cuts : ranges;
    const O = offsets[band];
    const { ids } = tilesPerBand[band];
    for (let i = 0; i < ids.length; i += 1) {
      const start = O[ids[i]];
      const end = O[ids[i] + 1];
      if (end <= start) continue;
      out.push([start, end]);
      tiles += 1;
    }
  }

  // Within a band, ascending tile ids give ascending rows, and bands are stored from L
  // down to 0, so the ranges are sorted and band l, the one cut, comes last.
  const merged = mergeRanges(ranges);
  const span = (list) => list.reduce((acc, [s, e]) => acc + (e - s), 0);
  return {
    level,
    budget,
    count,
    ranges: merged,
    cuts,
    cutFraction,
    threshold: priorityThreshold(budget),
    rows: span(merged) + span(cuts),
    tiles,
  };
};

/**
 * Plan an RFC 4 read: the rows of the tiles whose bounds intersect a box.
 *
 * A shape belongs to the tile of its centroid, so a shape can reach past its grid cell.
 * `tile_bounds/0` holds each tile's actual bounding box (NaN for an empty tile), which is
 * what makes the query exact: every shape that intersects the box is in a selected tile.
 *
 * @param {ArrayLike<number>} tileOffsets - `tile_offsets/0`, N + 1 rows
 * @param {ArrayLike<number>} tileBounds - `tile_bounds/0` flattened, shape (N, 2, d)
 * @param {number} dims - d
 * @param {string[]} axes - the element's axes
 * @param {object} box - per-axis [min, max]
 * @returns {{ranges: Array<[number, number]>, tiles: number, rows: number}}
 */
export const planShapesRead = (tileOffsets, tileBounds, dims, axes, box) => {
  const n = tileOffsets.length - 1;
  const named = axes
    .map((axis, a) => [a, box[axis]])
    .filter(([, bounds]) => Boolean(bounds));
  const ranges = [];
  let tiles = 0;
  for (let k = 0; k < n; k += 1) {
    const start = tileOffsets[k];
    const end = tileOffsets[k + 1];
    if (end <= start) continue;
    const base = k * 2 * dims;
    let hit = true;
    for (const [a, [min, max]] of named) {
      const lo = tileBounds[base + a];
      const hi = tileBounds[base + dims + a];
      // NaN bounds compare false, so an empty tile is never selected.
      if (!(hi >= min && lo <= max)) {
        hit = false;
        break;
      }
    }
    if (hit) {
      ranges.push([start, end]);
      tiles += 1;
    }
  }
  const merged = mergeRanges(ranges);
  const rows = merged.reduce((acc, [s, e]) => acc + (e - s), 0);
  return { ranges: merged, tiles, rows };
};
