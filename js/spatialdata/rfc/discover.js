/**
 * Find what a SpatialData store offers a viewer: its points and shapes with a spatial
 * index (RFC 3, RFC 4), its tables and images, from the consolidated metadata alone.
 */

import {
  readPointsIndex,
  readShapesIndex,
  declaresConvention,
  RFC3_SPEC_URL,
  RFC4_SPEC_URL,
} from './spatial_index';

/**
 * A table's `uns["spatialdata_attrs"]`: which elements it annotates (`region`), the obs
 * column naming the element of each row (`region_key`) and the one holding the instance
 * id (`instance_key`). AnnData stores each as a string array, a scalar (0-d) for one value.
 */
const readTableAnnotation = async (store, name) => {
  const base = `tables/${name}/uns/spatialdata_attrs`;
  if (store.metadata && !store.metadata.has(base)) return null;
  const read = async (key) => {
    try {
      const { data } = await store.readArray(`${base}/${key}`);
      if (typeof data === 'string') return data;
      const values = Array.from(data ?? [], String);
      return values.length === 1 ? values[0] : values;
    } catch {
      return null;
    }
  };
  const [region, regionKey, instanceKey] = await Promise.all([
    read('region'),
    read('region_key'),
    read('instance_key'),
  ]);
  return {
    region: region === null ? [] : [].concat(region),
    region_key: regionKey,
    instance_key: instanceKey,
  };
};

/**
 * @param {import('./store').SpatialIndexStore} store - opened
 * @returns {Promise<{points: object[], shapes: object[], tables: object[],
 *   images: string[]}>}
 */
export const discoverSpatialIndex = async (store) => {
  await store.open();
  const describe = async (kind, read, specUrl) => {
    const out = [];
    for (const name of store.children(kind)) {
      // eslint-disable-next-line no-await-in-loop
      const meta = await store.nodeMetadata(`${kind}/${name}`);
      const attrs = meta?.attributes ?? {};
      if (!declaresConvention(attrs, specUrl)) continue;
      try {
        out.push({ name, index: read(attrs), attrs });
      } catch (error) {
        // A malformed or newer index is reported, not silently skipped.
        out.push({ name, error: error.message, attrs });
      }
    }
    return out;
  };

  const tables = await Promise.all(
    store.children('tables').map(async (name) => ({
      name,
      annotation: await readTableAnnotation(store, name),
    }))
  );

  return {
    points: await describe('points', readPointsIndex, RFC3_SPEC_URL),
    shapes: await describe('shapes', readShapesIndex, RFC4_SPEC_URL),
    tables,
    images: store.children('images'),
  };
};
