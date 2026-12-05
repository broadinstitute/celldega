export const extractPolygonPaths = (data, displayTransform = null) => {
  const paths = [];
  if (!data || !Number.isSafeInteger(data.length) || data.length < 0) {
    throw new Error('Invalid polygon row count');
  }
  const startIndices = data.startIndices || [];
  const coordinates = data.attributes?.getPolygon?.value || [];
  // A SpatialData store hands the vertices over as separate x and y buffers.
  const xs = data.attributes?.getPolygonX?.value;
  const ys = data.attributes?.getPolygonY?.value;
  const separated = Boolean(xs && ys);
  const vertices = separated
    ? Math.min(xs.length, ys.length)
    : coordinates.length / 2;
  // Optional affine map to display coordinates: the first two rows of a 3x3 matrix.
  const matrix = displayTransform?.affine_matrix;
  const [a = 1, b = 0, c = 0] = matrix?.[0] || [];
  const [d = 0, e = 1, f = 0] = matrix?.[1] || [];

  for (let i = 0; i < data.length; ++i) {
    const path = [];
    const start = startIndices[i];
    const end = startIndices[i + 1];
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < start ||
      end > vertices
    ) {
      throw new Error(`Invalid polygon coordinate offsets at row ${i}`);
    }

    for (let j = start; j < end; j += 1) {
      const x = separated ? xs[j] : coordinates[j * 2];
      const y = separated ? ys[j] : coordinates[j * 2 + 1];
      // Dropping a bad vertex would join its neighbors across a missing span.
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw new Error(`Invalid polygon coordinate at row ${i}`);
      }
      path.push([a * x + b * y + c, d * x + e * y + f]);
    }

    paths.push(path);
  }

  return paths;
};
