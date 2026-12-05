/**
 * Landscape on a SpatialData store with a spatial index (RFC 3 points, RFC 4 shapes).
 *
 * The store needs nothing written for Celldega: the parameters Landscape runs on are
 * derived from the elements' own metadata, and the transcripts and boundaries of a view
 * are read through the index. Table metadata, expression and images keep going through
 * the SpatialData adapter.
 *
 * Options ride on the store URL's fragment, so a notebook and a static page pick them the
 * same way:
 *
 *   https://host/data.zarr#points=transcripts_zarr&max_points=300000
 *
 * The point budget bounds every read of the points (RFC 3, "Reading"), so the TRX button
 * loads transcripts at any zoom, from a coarser level the further out. RFC 4 shapes have
 * no levels: past `max_shapes` shapes in view, the boundaries are left out and cells stay
 * points.
 */

import { get_polygon_data } from '../../read_parquet/get_polygon_data';
import { trx_force_tile_factor } from '../../ui/trx_handle';
import { concatenate_polygon_data } from '../../vector_tile/concatenate_functions';
import { extractPolygonPaths } from '../../vector_tile/polygons/extractPolygonPaths';

import { discoverSpatialIndex } from './discover';
import { TiledPointsReader } from './points_reader';
import { TiledShapesReader } from './shapes_reader';
import {
  RFC3_SPEC_URL,
  RFC4_SPEC_URL,
  declaresConvention,
  readPointsIndex,
  readShapesIndex,
} from './spatial_index';
import { SpatialIndexStore } from './store';
import {
  asDisplayTransform,
  elementToSystem,
  invertAffine,
  transformBox,
} from './transforms';

/** Key of the landscape parameters that switches a view onto the spatial index. */
export const SPATIAL_INDEX_KEY = 'spatial_index';

/** Points read for one view at most, unless the URL says otherwise. */
export const DEFAULT_MAX_POINTS = 500_000;

/** Shapes in view above which the boundaries are not read, unless the URL says otherwise. */
export const DEFAULT_MAX_SHAPES = 50_000;

const COORDINATE_SYSTEM = 'global';

/**
 * Split `url#key=value&...` into the URL and its options.
 * @returns {{url: string, options: Object<string, string>}}
 */
export const splitStoreOptions = (url) => {
  const text = String(url ?? '');
  const hash = text.indexOf('#');
  if (hash < 0) return { url: text, options: {} };
  const options = Object.fromEntries(
    new URLSearchParams(text.slice(hash + 1)).entries()
  );
  return { url: text.slice(0, hash), options };
};

const pick = (wanted, names, preferred) => {
  if (wanted) {
    if (!names.includes(wanted)) {
      throw new Error(
        `[spatial_index] no element "${wanted}" with a spatial index; found ` +
          `[${names.join(', ')}]`
      );
    }
    return wanted;
  }
  return names.includes(preferred) ? preferred : (names[0] ?? null);
};

/**
 * Landscape parameters for a store, from its root `zarr.json`, or null when no element has
 * a spatial index.
 *
 * @param {object} rootMeta - the root zarr.json, with consolidated metadata
 * @param {object} [options] - from the URL fragment: points, shapes, image, max_points,
 *   max_shapes, cut ('p', the default, or 'count'; see points_reader.js), cluster,
 *   technology
 */
export const landscapeParametersFromSpatialIndex = (rootMeta, options = {}) => {
  const nodes = rootMeta?.consolidated_metadata?.metadata;
  if (!nodes) return null;
  const elements = (kind, specUrl) =>
    Object.entries(nodes)
      .filter(([key, meta]) => {
        const parts = key.split('/');
        return (
          parts.length === 2 &&
          parts[0] === kind &&
          declaresConvention(meta?.attributes, specUrl)
        );
      })
      .map(([key]) => key.split('/')[1])
      .sort();
  const pointsNames = elements('points', RFC3_SPEC_URL);
  const shapesNames = elements('shapes', RFC4_SPEC_URL);
  if (!pointsNames.length && !shapesNames.length) return null;

  const points = pick(options.points, pointsNames, 'transcripts');
  const shapes = pick(options.shapes, shapesNames, 'cell_boundaries');
  const images = Object.keys(nodes)
    .map((key) => key.split('/'))
    .filter((parts) => parts.length === 2 && parts[0] === 'images')
    .map((parts) => parts[1])
    .sort();
  const image = options.image ?? images[0] ?? null;

  // The view grid that gates loading is the level-0 grid of the points (or shapes),
  // carried into display units by the element's transform.
  const ref = points
    ? nodes[`points/${points}`].attributes
    : nodes[`shapes/${shapes}`].attributes;
  const index = points ? readPointsIndex(ref) : readShapesIndex(ref);
  const level0 = points ? index.levels[0] : index.level;
  const affine = elementToSystem(ref, COORDINATE_SYSTEM);
  const scale = Math.hypot(affine[0][0], affine[1][0]);
  const tileSize = level0.tileSize[index.axes.indexOf('x')] * scale;
  const table = shapes
    ? readShapesIndex(nodes[`shapes/${shapes}`].attributes).table
    : null;

  return {
    // Viewer policy for subcellular spatial data, not the data's provenance.
    technology: options.technology ?? 'Xenium',
    use_row_groups: true,
    use_int_index: false,
    segmentation_approach: ['default'],
    image_info: [],
    image_format: '.webp',
    tile_size: tileSize,
    spatialdata: {
      store_url: '.',
      table: table ?? 'table',
      native: ['metadata', 'cbg', ...(image ? ['images'] : [])],
      image_element: image,
      transform_element: shapes ? `shapes/${shapes}` : null,
      coordinate_system: COORDINATE_SYSTEM,
      cluster_column: options.cluster ?? null,
    },
    [SPATIAL_INDEX_KEY]: {
      points,
      shapes,
      table,
      points_elements: pointsNames,
      shapes_elements: shapesNames,
      max_points: Number(options.max_points) || DEFAULT_MAX_POINTS,
      max_shapes: Number(options.max_shapes) || DEFAULT_MAX_SHAPES,
      cut: options.cut === 'count' ? 'count' : 'p',
    },
  };
};

/**
 * Open the readers and point the transcript and boundary layers at them.
 *
 * @param {object} viz_state
 * @param {string} storeUrl
 * @param {object} params - landscape parameters with a SPATIAL_INDEX_KEY block
 */
export const initializeSpatialIndexReaders = async (
  viz_state,
  storeUrl,
  params
) => {
  const config = params[SPATIAL_INDEX_KEY];
  const store = new SpatialIndexStore(storeUrl);
  // No request: the landscape parameters were read from the same root.
  await store.open();
  // The readers open from the element metadata alone, so they open while the table's
  // annotation is read: one round trip, not two. The shapes learn their id column after.
  const [found, points, shapes] = await Promise.all([
    discoverSpatialIndex(store),
    config.points
      ? TiledPointsReader.open(store, config.points, { cut: config.cut })
      : null,
    config.shapes ? TiledShapesReader.open(store, config.shapes) : null,
  ]);
  const table =
    found.tables.find((t) => t.name === config.table) ??
    found.tables.find((t) => t.annotation?.region?.includes(config.shapes));
  const instanceKey = table?.annotation?.instance_key ?? null;
  if (shapes) shapes.idColumn = instanceKey;

  viz_state.spatial_index = {
    store,
    points,
    shapes,
    instanceKey,
    maxPoints: config.max_points ?? DEFAULT_MAX_POINTS,
    maxShapes: config.max_shapes ?? DEFAULT_MAX_SHAPES,
    pointsDisplay: points
      ? elementToSystem(points.attrs, COORDINATE_SYSTEM)
      : null,
    shapesDisplay: shapes
      ? elementToSystem(shapes.attrs, COORDINATE_SYSTEM)
      : null,
    geneLut: null,
    last: null,
  };

  if (points) {
    // The forceable zone of TRX (trx_handle.js) spans four times the level-0 grid, so
    // the whole element can be shown: the budget keeps each read to max_points.
    const gridTiles = points.index.levels[0].nTiles;
    const maxTiles = viz_state.max_tiles_to_view || 1;
    viz_state.intermediate_zoom_limit = Math.max(
      trx_force_tile_factor(viz_state),
      Math.ceil((4 * gridTiles) / maxTiles)
    );
    viz_state.trx_position_encoding = 'separate_columns';
    viz_state.trx_position_columns = ['x', 'y'];
    viz_state.trx_feature_column = points.featureColumn;
    viz_state.trx_display_transform = asDisplayTransform(
      viz_state.spatial_index.pointsDisplay
    );
  }
  if (shapes) {
    viz_state.cell_geometry_encoding = 'geoarrow.polygon';
    viz_state.cell_geometry_column = shapes.geometryColumn;
    viz_state.cell_id_column = instanceKey;
    viz_state.cell_display_transform = asDisplayTransform(
      viz_state.spatial_index.shapesDisplay
    );
  }
  return viz_state.spatial_index;
};

/**
 * The display-space box of the tiles in view, in an element's coordinates.
 * @returns {{x: [number, number], y: [number, number]}|null}
 */
const elementBox = (tiles_in_view, viz_state, displayAffine) => {
  if (!tiles_in_view?.length) return null;
  const params = viz_state.img.landscape_parameters;
  const size = params.tile_size ?? params.tile_grid?.tile_size;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const { tileX, tileY } of tiles_in_view) {
    minX = Math.min(minX, tileX);
    maxX = Math.max(maxX, tileX);
    minY = Math.min(minY, tileY);
    maxY = Math.max(maxY, tileY);
  }
  const display = {
    x: [minX * size, (maxX + 1) * size],
    y: [minY * size, (maxY + 1) * size],
  };
  return transformBox(invertAffine(displayAffine), display);
};

/** Map the reader's feature codes to Landscape gene ids, rebuilt if features grow. */
const geneLut = (state, viz_state) => {
  const names = state.points.featureNames;
  if (!state.geneLut || state.geneLut.length !== names.length) {
    const mapping = viz_state.genes.g_nameMapping ?? {};
    state.geneLut = Int32Array.from(names, (name) => mapping[name] ?? -1);
  }
  return state.geneLut;
};

/** Publish the last read of each kind, stamped with the page's clock, for benchmarks. */
const report = (state, kind, info) => {
  const at =
    typeof performance !== 'undefined' ? performance.now() : Date.now();
  state.last = { ...state.last, [kind]: { ...info, at: Math.round(at) } };
  if (typeof window !== 'undefined') {
    window.celldega_spatial_index = state.last;
  }
};

/**
 * Transcripts of the tiles in view, through the RFC 3 index.
 *
 * Mirrors what the Parquet path hands the transcript layer: one chunk of separate x and y
 * buffers, rendered with the element's transform in the shader, and gene ids per point.
 */
export const grabSpatialIndexTranscripts = async (tiles_in_view, viz_state) => {
  const state = viz_state.spatial_index;
  const box = elementBox(tiles_in_view, viz_state, state.pointsDisplay);
  const empty = () => {
    viz_state.genes.trx_gene_ids = new Int32Array();
    viz_state.combo_data.trx = [];
    viz_state.combo_data.trx_compact = {
      geneIds: new Int32Array(),
      positions: new Float64Array(),
      size: 2,
      coordinateChunks: [],
      displayTransform: viz_state.trx_display_transform,
    };
    return [];
  };
  if (!box) return empty();

  const result = await state.points.query(box, { maxPoints: state.maxPoints });

  // Coarse bands are stored in tiles larger than the view; keep only the points inside
  // it, as RFC 3's reading pseudo-code does.
  const lut = geneLut(state, viz_state);
  const n = result.length;
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  const geneIds = new Int32Array(n);
  let kept = 0;
  const [x0, x1] = box.x;
  const [y0, y1] = box.y;
  for (let i = 0; i < n; i += 1) {
    const px = result.x[i];
    const py = result.y[i];
    if (px < x0 || px > x1 || py < y0 || py > y1) continue;
    x[kept] = px;
    y[kept] = py;
    const code = result.codes[i];
    geneIds[kept] = code >= 0 ? lut[code] : -1;
    kept += 1;
  }
  const xs = x.subarray(0, kept);
  const ys = y.subarray(0, kept);
  const ids = geneIds.subarray(0, kept);

  report(state, 'points', {
    element: state.points.name,
    storage: state.points.index.storage,
    level: result.level,
    budget: result.budget,
    count: Math.round(result.count),
    cut: result.cut,
    read: result.length,
    shown: kept,
    ranges: result.ranges,
    cuts: result.cuts,
    tiles: result.tiles,
    ms: Math.round(result.ms),
  });

  viz_state.genes.trx_gene_ids = ids;
  viz_state.combo_data.trx = [];
  viz_state.combo_data.trx_compact = {
    geneIds: ids,
    positions: new Float64Array(),
    size: 2,
    coordinateChunks: [{ x: xs, y: ys, rowOffset: 0, length: kept }],
    displayTransform: viz_state.trx_display_transform,
  };
  return kept
    ? [
        {
          length: kept,
          rowOffset: 0,
          attributes: {
            getX: { value: xs, size: 1 },
            getY: { value: ys, size: 1 },
          },
        },
      ]
    : [];
};

/** Boundaries of the tiles in view, through the RFC 4 index. */
export const grabSpatialIndexCells = async (tiles_in_view, viz_state) => {
  const state = viz_state.spatial_index;
  const box = elementBox(tiles_in_view, viz_state, state.shapesDisplay);
  if (!box) return { paths: [], cellNames: [] };

  const result = await state.shapes.query(box, { maxRows: state.maxShapes });
  const tables = result.tables.filter((t) => t.numRows > 0);
  const cellNames = tables.flatMap((t) => {
    const ids = t.getChild(state.shapes.idColumn);
    return ids ? Array.from(ids.toArray(), String) : [];
  });
  const polygons = tables
    .map((t) => get_polygon_data(t, state.shapes.geometryColumn))
    .filter((d) => d && d.length > 0);
  let data = null;
  if (polygons.length === 1) [data] = polygons;
  else if (polygons.length > 1) data = concatenate_polygon_data(polygons);
  const paths = data
    ? extractPolygonPaths(data, viz_state.cell_display_transform)
    : [];

  report(state, 'shapes', {
    element: state.shapes.name,
    shapes: cellNames.length,
    ...(result.skipped
      ? { skipped: result.rows, max_shapes: state.maxShapes }
      : {}),
    tiles: result.tiles,
    ranges: result.ranges,
    ms: Math.round(result.ms),
  });
  return { paths, cellNames };
};
