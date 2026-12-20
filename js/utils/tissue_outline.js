/**
 * A coarse outline of a tissue (or of any set of cells), computed in the
 * browser from cell centroids: the cells are binned onto a grid, the occupied
 * bins are blurred a little, and the edge of the blurred mask is traced
 * (marching squares). One pass over the positions and a grid of at most
 * `max_bins` a side, so it stays cheap for millions of cells.
 *
 * Used where a dataset's DegaFiles hold no outline of their own: the mini map
 * (utils/mini_map.js) and the tissue border drawn on the Landscape.
 */

/** The largest grid side: finer bins than this are widened. */
export const OUTLINE_MAX_BINS = 256;
/** The grid side used when no bin size is given. */
const DEFAULT_BINS = 96;
/** Rings smaller than this many bins (stray cells, pinholes) are dropped. */
const MIN_RING_BINS = 4;

/** A ring's signed area (shoelace). */
export const ring_area = (ring) => {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return area / 2;
};

/** The bounding box of rings: `[x_min, y_min, x_max, y_max]`, or null. */
export const rings_bounds = (rings) => {
  let x_min = Infinity;
  let y_min = Infinity;
  let x_max = -Infinity;
  let y_max = -Infinity;
  (rings || []).forEach((ring) => {
    ring.forEach(([x, y]) => {
      if (x < x_min) x_min = x;
      if (x > x_max) x_max = x;
      if (y < y_min) y_min = y;
      if (y > y_max) y_max = y;
    });
  });
  return Number.isFinite(x_min) ? [x_min, y_min, x_max, y_max] : null;
};

// One pass of a 3x3 box blur.
const box_blur = (values, width, height) => {
  const out = new Float32Array(values.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          sum += values[yy * width + xx];
        }
      }
      out[y * width + x] = sum / 9;
    }
  }
  return out;
};

/**
 * The rings where a `width` x `height` grid of `values` crosses `threshold`
 * (marching squares, with linear interpolation along the grid's edges), in
 * grid coordinates. The grid's border must be below the threshold, so that
 * every ring closes.
 */
export const trace_rings = (values, width, height, threshold = 0.5) => {
  // A crossing lies on a grid edge: horizontal edges are numbered first, then
  // vertical ones. Each edge is crossed at most once.
  const h_edge = (x, y) => y * width + x; // (x, y) - (x + 1, y)
  const v_edge = (x, y) => width * height + y * width + x; // (x, y) - (x, y + 1)
  const at = (x, y) => values[y * width + x];
  const mix = (a, b) => (threshold - a) / (b - a);
  const point_of = (edge) => {
    const vertical = edge >= width * height;
    const index = vertical ? edge - width * height : edge;
    const x = index % width;
    const y = (index - x) / width;
    return vertical
      ? [x, y + mix(at(x, y), at(x, y + 1))]
      : [x + mix(at(x, y), at(x + 1, y)), y];
  };

  // Each segment runs from one edge to another, the inside on its left.
  const next = new Map();
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const tl = at(x, y) >= threshold ? 8 : 0;
      const tr = at(x + 1, y) >= threshold ? 4 : 0;
      const br = at(x + 1, y + 1) >= threshold ? 2 : 0;
      const bl = at(x, y + 1) >= threshold ? 1 : 0;
      const kind = tl | tr | br | bl;
      if (kind === 0 || kind === 15) continue;
      const top = h_edge(x, y);
      const bottom = h_edge(x, y + 1);
      const left = v_edge(x, y);
      const right = v_edge(x + 1, y);
      switch (kind) {
        case 1:
          next.set(left, bottom);
          break;
        case 2:
          next.set(bottom, right);
          break;
        case 3:
          next.set(left, right);
          break;
        case 4:
          next.set(right, top);
          break;
        case 5:
          next.set(left, top);
          next.set(right, bottom);
          break;
        case 6:
          next.set(bottom, top);
          break;
        case 7:
          next.set(left, top);
          break;
        case 8:
          next.set(top, left);
          break;
        case 9:
          next.set(top, bottom);
          break;
        case 10:
          next.set(top, right);
          next.set(bottom, left);
          break;
        case 11:
          next.set(top, right);
          break;
        case 12:
          next.set(right, left);
          break;
        case 13:
          next.set(right, bottom);
          break;
        case 14:
          next.set(bottom, left);
          break;
        default:
          break;
      }
    }
  }

  const rings = [];
  while (next.size > 0) {
    const start = next.keys().next().value;
    const ring = [];
    let edge = start;
    while (next.has(edge)) {
      ring.push(point_of(edge));
      const following = next.get(edge);
      next.delete(edge);
      edge = following;
    }
    // A ring that did not come back to its start is left out (never, with a
    // border below the threshold).
    if (edge === start && ring.length >= 3) rings.push(ring);
  }
  return rings;
};

/** One pass of Chaikin corner cutting on a closed ring. */
export const smooth_ring = (ring) => {
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[(i + 1) % ring.length];
    out.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by]);
    out.push([0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
  }
  return out;
};

/**
 * The outline of the cells at `positions` (a flat array, `size` numbers a
 * cell: x, y and perhaps z), as closed rings of `[x, y]` in the positions' own
 * coordinates. Holes are rings too (wound the other way).
 *
 * @param {ArrayLike<number>} positions
 * @param {object} [options]
 * @param {number} [options.size=2] - Numbers per cell.
 * @param {number} [options.count] - Cells to read (default: all).
 * @param {number} [options.bin] - The bin's side, in the positions' units
 *   (for example 100 um in image pixels). Widened so that the grid is at most
 *   `max_bins` a side. Default: the larger span over 96.
 * @param {number} [options.max_bins=256]
 * @param {(index: number) => boolean} [options.include] - Cells to count
 *   (default: all), for the outline of one cluster.
 * @returns {{rings: number[][][], bin: number, bounds: number[]|null}}
 */
export const outline_from_positions = (
  positions,
  {
    size = 2,
    count = null,
    bin = null,
    max_bins = OUTLINE_MAX_BINS,
    include = null,
  } = {}
) => {
  const empty = { rings: [], bin: 0, bounds: null };
  if (!positions || size < 2) return empty;
  const n = Math.min(
    Number.isFinite(count) ? count : Infinity,
    Math.floor(positions.length / size)
  );

  let x_min = Infinity;
  let y_min = Infinity;
  let x_max = -Infinity;
  let y_max = -Infinity;
  for (let i = 0; i < n; i++) {
    if (include && !include(i)) continue;
    const x = positions[i * size];
    const y = positions[i * size + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < x_min) x_min = x;
    if (x > x_max) x_max = x;
    if (y < y_min) y_min = y;
    if (y > y_max) y_max = y;
  }
  if (!Number.isFinite(x_min)) return empty;

  const span = Math.max(x_max - x_min, y_max - y_min, 1e-9);
  let side = Number.isFinite(bin) && bin > 0 ? bin : span / DEFAULT_BINS;
  side = Math.max(side, span / max_bins);

  // Two empty bins around the cells: the blur spreads by one, and the border
  // must stay below the threshold.
  const pad = 2;
  const width = Math.floor((x_max - x_min) / side) + 1 + 2 * pad;
  const height = Math.floor((y_max - y_min) / side) + 1 + 2 * pad;
  const mask = new Float32Array(width * height);
  for (let i = 0; i < n; i++) {
    if (include && !include(i)) continue;
    const x = positions[i * size];
    const y = positions[i * size + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const gx = Math.floor((x - x_min) / side) + pad;
    const gy = Math.floor((y - y_min) / side) + pad;
    mask[gy * width + gx] = 1;
  }

  // The blurred mask crosses 1/3 about half a bin outside the occupied bins'
  // centers, so that the outline wraps the cells and bridges one-bin gaps.
  const blurred = box_blur(mask, width, height);
  const rings = trace_rings(blurred, width, height, 1 / 3)
    .filter((ring) => Math.abs(ring_area(ring)) >= MIN_RING_BINS)
    .map((ring) =>
      smooth_ring(ring).map(([gx, gy]) => [
        // A grid point is its bin's center.
        x_min + (gx - pad + 0.5) * side,
        y_min + (gy - pad + 0.5) * side,
      ])
    );
  return { rings, bin: side, bounds: rings_bounds(rings) };
};
