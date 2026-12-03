/**
 * NGFF coordinate transformations, reduced to the 2-D affine acting on x and y.
 *
 * A 2-D affine is [[a, b, c], [d, e, f]]: x' = a x + b y + c, y' = d x + e y + f -- the
 * `affine_matrix` form the transcript and boundary layers already apply in their shaders
 * and path builders.
 */

export const IDENTITY_AFFINE = [
  [1, 0, 0],
  [0, 1, 0],
];

/** m2 ∘ m1: apply m1, then m2. */
export const composeAffine = (m2, m1) => {
  const [[a1, b1, c1], [d1, e1, f1]] = m1;
  const [[a2, b2, c2], [d2, e2, f2]] = m2;
  return [
    [a2 * a1 + b2 * d1, a2 * b1 + b2 * e1, a2 * c1 + b2 * f1 + c2],
    [d2 * a1 + e2 * d1, d2 * b1 + e2 * e1, d2 * c1 + e2 * f1 + f2],
  ];
};

export const invertAffine = (m) => {
  const [[a, b, c], [d, e, f]] = m;
  const det = a * e - b * d;
  if (!det) throw new Error('[transforms] the affine is not invertible');
  return [
    [e / det, -b / det, (b * f - c * e) / det],
    [-d / det, a / det, (c * d - a * f) / det],
  ];
};

export const applyAffine = (m, x, y) => [
  m[0][0] * x + m[0][1] * y + m[0][2],
  m[1][0] * x + m[1][1] * y + m[1][2],
];

export const isIdentityAffine = (m) =>
  m[0][0] === 1 &&
  m[0][1] === 0 &&
  m[0][2] === 0 &&
  m[1][0] === 0 &&
  m[1][1] === 1 &&
  m[1][2] === 0;

/**
 * The axis-aligned box covering a box's image under an affine.
 * @param {number[][]} m
 * @param {{x: [number, number], y: [number, number]}} box
 */
export const transformBox = (m, box) => {
  const corners = [
    [box.x[0], box.y[0]],
    [box.x[0], box.y[1]],
    [box.x[1], box.y[0]],
    [box.x[1], box.y[1]],
  ].map(([x, y]) => applyAffine(m, x, y));
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return {
    x: [Math.min(...xs), Math.max(...xs)],
    y: [Math.min(...ys), Math.max(...ys)],
  };
};

const axisNames = (spec) =>
  Array.isArray(spec?.axes)
    ? spec.axes.map((a) => (typeof a === 'string' ? a : a?.name))
    : null;

/**
 * One NGFF transformation as a 2-D affine.
 *
 * @param {object} transform - identity | scale | translation | affine | sequence
 * @param {string[]} axes - the element's axes, the order of the transform's vectors when
 *   the transform does not name its own input axes
 */
export const affineFromTransform = (transform, axes = ['x', 'y']) => {
  if (!transform || transform.type === 'identity') return IDENTITY_AFFINE;
  const inputAxes = axisNames(transform.input) ?? axes;
  const xi = inputAxes.indexOf('x');
  const yi = inputAxes.indexOf('y');
  if (xi < 0 || yi < 0) {
    throw new Error('[transforms] a transformation without x and y axes');
  }

  switch (transform.type) {
    case 'scale': {
      const s = transform.scale ?? [];
      return [
        [s[xi] ?? 1, 0, 0],
        [0, s[yi] ?? 1, 0],
      ];
    }
    case 'translation': {
      const t = transform.translation ?? [];
      return [
        [1, 0, t[xi] ?? 0],
        [0, 1, t[yi] ?? 0],
      ];
    }
    case 'affine': {
      // (n+1) x (n+1) row-major, or n x (n+1) without the last row.
      const rows = transform.affine;
      const outputAxes = axisNames(transform.output) ?? inputAxes;
      const xo = outputAxes.indexOf('x');
      const yo = outputAxes.indexOf('y');
      const n = inputAxes.length;
      const row = (r) => [rows[r][xi], rows[r][yi], rows[r][n]];
      return [row(xo), row(yo)];
    }
    case 'sequence': {
      let acc = IDENTITY_AFFINE;
      for (const step of transform.transformations ?? []) {
        acc = composeAffine(affineFromTransform(step, inputAxes), acc);
      }
      return acc;
    }
    default:
      throw new Error(
        `[transforms] coordinate transformation "${transform.type}" is not supported`
      );
  }
};

/**
 * The affine from an element's own coordinates to a named coordinate system.
 *
 * @param {object} attrs - the element's attributes (`coordinateTransformations`, `axes`)
 * @param {string} [target] - coordinate system name; the first one when absent
 */
export const elementToSystem = (attrs, target = 'global') => {
  const list = attrs?.coordinateTransformations ?? [];
  const chosen =
    list.find((t) => t?.output?.name === target) ?? list[0] ?? null;
  return affineFromTransform(chosen, attrs?.axes ?? ['x', 'y']);
};

/** The `display_transform` object the layers take. */
export const asDisplayTransform = (affine) => ({ affine_matrix: affine });
