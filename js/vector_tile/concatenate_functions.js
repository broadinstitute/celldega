export const concatenate_polygon_data = (dataObjects) => {
  // A SpatialData store hands the vertices over as separate x and y buffers
  // (getPolygonX/getPolygonY); DegaFiles interleave them (getPolygon).
  const separated = dataObjects.some(
    (data) => data?.attributes?.getPolygonX && data?.attributes?.getPolygonY
  );
  const startIndices = [0];
  const spans = [];
  let vertexCount = 0;

  for (const data of dataObjects) {
    if (!data) {
      continue;
    }
    if (!Number.isSafeInteger(data.length) || data.length < 0) {
      throw new Error('Invalid polygon row count');
    }

    const offsets = data.startIndices || [];
    const xs = data.attributes?.getPolygonX?.value;
    const ys = data.attributes?.getPolygonY?.value;
    const coordinates = data.attributes?.getPolygon?.value || [];
    if (separated && !(xs && ys)) {
      throw new Error('Cannot concatenate separated and interleaved polygons');
    }
    const vertices = separated
      ? Math.min(xs.length, ys.length)
      : coordinates.length / 2;

    // Arrow buffers may contain unused prefixes, suffixes or alignment padding.
    // Copy only the logical rows. Invalid spans must not reach PathLayer, where
    // they can turn unrelated cells into a single connected path.
    for (let i = 0; i < data.length; i++) {
      const start = offsets[i];
      const end = offsets[i + 1];
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        end < start ||
        end > vertices
      ) {
        throw new Error(`Invalid polygon coordinate offsets at row ${i}`);
      }
      spans.push({ xs, ys, coordinates, start, end });
      vertexCount += end - start;
      startIndices.push(vertexCount);
    }
  }

  const slice = (array, start, end) =>
    array.subarray ? array.subarray(start, end) : array.slice(start, end);

  let attributes;
  if (separated) {
    const x = new Float64Array(vertexCount);
    const y = new Float64Array(vertexCount);
    let offset = 0;
    for (const span of spans) {
      x.set(slice(span.xs, span.start, span.end), offset);
      y.set(slice(span.ys, span.start, span.end), offset);
      offset += span.end - span.start;
    }
    attributes = {
      getPolygonX: { value: x, size: 1 },
      getPolygonY: { value: y, size: 1 },
    };
  } else {
    const value = new Float64Array(vertexCount * 2);
    let offset = 0;
    for (const span of spans) {
      const coordinates = slice(span.coordinates, span.start * 2, span.end * 2);
      value.set(coordinates, offset);
      offset += coordinates.length;
    }
    attributes = { getPolygon: { value, size: 2 } };
  }

  return {
    length: startIndices.length - 1,
    startIndices: new Int32Array(startIndices),
    attributes,
  };
};

export const concatenate_arrow_tables = (tables) => {
  if (tables.length === 0) return null; // No tables to concatenate
  let baseTable = tables[0]; // Use the first table as the base
  for (let i = 1; i < tables.length; i++) {
    // Start from the second table
    baseTable = baseTable.concat(tables[i]); // Concatenate each table to the base table
  }
  return baseTable;
};
