import { concatenate_polygon_data } from '../vector_tile/concatenate_functions';

// apache-arrow Type ids used below.
const ARROW_LIST = 12;
const ARROW_STRUCT = 13;
const ARROW_FIXED_SIZE_LIST = 16;

/**
 * Extract polygon data from a single data chunk
 *
 * The vertex level is either interleaved x, y pairs (a List or FixedSizeList of
 * doubles) or GeoArrow's struct<x, y>, which geopandas writes for SpatialData
 * shapes. Struct coordinates stay in separate x and y buffers: the path
 * conversion walks every vertex anyway, so it pairs them without an extra
 * interleaving copy.
 *
 * @param {Object} polygonChunk - The polygon level chunk data
 * @param {Object} ringChunk - The ring level chunk data
 * @param {Object} vertexChunk - The vertex level chunk data
 * @returns {Object|null} - Polygon data object with length, startIndices, and attributes
 */
function getPolygonDataFromChunk(polygonChunk, ringChunk, vertexChunk) {
  const polygonOffsets = polygonChunk.valueOffsets;
  const ringOffsets = ringChunk?.valueOffsets;
  const separated = vertexChunk?.type?.typeId === ARROW_STRUCT;
  const xChunk = vertexChunk?.children?.[0];
  const yChunk = separated ? vertexChunk.children[1] : null;
  const xValues = xChunk?.values;
  const yValues = yChunk?.values;

  // IPC buffers are padded for alignment. Their capacity can exceed the
  // logical length, and the trailing bytes are not polygon offsets.
  const numPolygons = polygonChunk.length;
  if (
    !polygonOffsets ||
    polygonOffsets.length < numPolygons + 1 ||
    !ringOffsets ||
    !xValues ||
    (separated && !yValues)
  ) {
    throw new Error('Invalid polygon geometry: missing coordinate offsets');
  }
  const pointCapacity = separated
    ? Math.min(xChunk.length, yChunk.length, xValues.length, yValues.length)
    : Math.min(xChunk.length, xValues.length) / 2;

  // Build resolved indices: for each polygon, find coordinate start
  const resolvedIndices = new Int32Array(numPolygons + 1);
  let previousRing = -1;
  let previousPoint = -1;
  for (let i = 0; i <= numPolygons; i++) {
    const ringIdx = polygonOffsets[i];
    const pointIdx = ringOffsets[ringIdx];
    if (
      !Number.isInteger(ringIdx) ||
      ringIdx < previousRing ||
      ringIdx < 0 ||
      ringIdx > ringChunk.length ||
      !Number.isInteger(pointIdx) ||
      pointIdx < previousPoint ||
      pointIdx < 0 ||
      pointIdx > pointCapacity
    ) {
      throw new Error(
        'Invalid polygon geometry: coordinate offsets out of bounds'
      );
    }
    resolvedIndices[i] = pointIdx;
    previousRing = ringIdx;
    previousPoint = pointIdx;
  }

  // A sliced Arrow list can reference the middle of its child buffers. Keep
  // only that slice and rebase its offsets before concatenating with tiles.
  const firstPoint = resolvedIndices[0];
  const lastPoint = resolvedIndices[numPolygons];
  const copyFinite = (values, start, end) => {
    const out = new Float64Array(values.subarray(start, end));
    for (let i = 0; i < out.length; i++) {
      if (!Number.isFinite(out[i])) {
        throw new Error('Invalid polygon geometry: non-finite coordinate');
      }
    }
    return out;
  };
  const attributes = separated
    ? {
        getPolygonX: {
          value: copyFinite(xValues, firstPoint, lastPoint),
          size: 1,
        },
        getPolygonY: {
          value: copyFinite(yValues, firstPoint, lastPoint),
          size: 1,
        },
      }
    : {
        getPolygon: {
          value: copyFinite(xValues, firstPoint * 2, lastPoint * 2),
          size: 2,
        },
      };
  for (let i = 0; i < resolvedIndices.length; i++) {
    resolvedIndices[i] -= firstPoint;
  }

  return {
    length: numPolygons,
    startIndices: resolvedIndices,
    attributes,
  };
}

/**
 * Extract deck.gl binary polygon data from an Arrow table.
 *
 * The expected layout is polygon -> rings -> vertices, so the coordinate buffers
 * become getPolygon (or getPolygonX/getPolygonY) and the list offsets become
 * startIndices.
 *
 * The vertex level may be a List or a FixedSizeList of interleaved pairs, or a
 * struct<x, y>. Parquet has no fixed-size list type, so a writer's
 * `fixed_size_list<n, 2>` is stored as a plain List and only readers that honour
 * the embedded ARROW:schema hint reconstruct the fixed-size type -- parquet-wasm
 * does not. Both interleaved forms are equally usable here.
 *
 * @param {Object} arrowTable - Arrow table holding the geometry column
 * @param {string} [geometryColumnName] - Column to read. Defaults to the DegaFiles
 *   names (GEOMETRY / geometry); a SpatialData profile passes its own.
 * @returns {Object|null} - Polygon data, or null if the column is missing or not in the
 *   expected binary layout
 */
export const get_polygon_data = (arrowTable, geometryColumnName) => {
  // Get geometry column by name (more robust than index). Only a string names a
  // column: `tables.map(get_polygon_data)` passes the array index here.
  const geometryColumn =
    typeof geometryColumnName === 'string' && geometryColumnName
      ? arrowTable.getChild(geometryColumnName)
      : arrowTable.getChild('GEOMETRY') ||
        arrowTable.getChild('geometry') ||
        arrowTable.getChildAt(0);

  if (!geometryColumn) {
    // console.warn('[get_polygon_data] No geometry column found');
    return null;
  }

  // Check if this is the expected nested list type
  if (geometryColumn.data[0]?.type.typeId !== ARROW_LIST) {
    return null;
  }

  const dataChunks = geometryColumn.data;
  const numChunks = dataChunks.length;

  // Follow each chunk's own children so sliced or empty chunks cannot shift
  // the association between polygon offsets and their coordinate buffers.
  const extractChunk = (polygonChunk) => {
    const ringChunk = polygonChunk.children[0];
    const vertexChunk = ringChunk?.children[0];
    const vertexTypeId = vertexChunk?.type?.typeId;
    if (
      ![ARROW_LIST, ARROW_STRUCT, ARROW_FIXED_SIZE_LIST].includes(vertexTypeId)
    ) {
      throw new Error(
        `Invalid polygon geometry: unsupported vertex layout (type ${vertexTypeId})`
      );
    }
    return getPolygonDataFromChunk(polygonChunk, ringChunk, vertexChunk);
  };

  // For single chunk (original behavior), use direct extraction
  if (numChunks === 1) {
    return extractChunk(dataChunks[0]);
  }

  // Multi-chunk handling (multiple row groups)
  // Process each chunk separately, then concatenate using proven logic
  const chunkPolygonData = [];

  for (let chunkIdx = 0; chunkIdx < numChunks; chunkIdx++) {
    const polygonChunk = dataChunks[chunkIdx];

    // Skip empty chunks
    if (polygonChunk.length === 0) {
      continue;
    }

    const chunkData = extractChunk(polygonChunk);
    if (chunkData && chunkData.length > 0) {
      chunkPolygonData.push(chunkData);
    }
  }

  // Use the same concatenation logic as the non-row-group approach
  return concatenate_polygon_data(chunkPolygonData);
};
