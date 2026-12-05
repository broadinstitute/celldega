import { landscapeParametersFromSpatialIndex } from '../spatialdata/rfc/landscape';
import { rootMetadata } from '../spatialdata/root_metadata';

import { options } from './fetch_options';

/**
 * Root Zarr attribute holding the profile when a store carries no manifest file.
 *
 * A SpatialData store can record everything a viewer needs in its own root attributes,
 * which means no `visualization/` directory has to exist.
 */
const ROOT_MANIFEST_KEY = 'spatial_tiling';

const celldegaParametersFromSpatialTiling = (manifest) => ({
  // Viewer policy belongs in this adapter rather than the generic storage profile.
  technology: manifest?.source?.technology ?? 'Xenium',
  use_row_groups: true,
  use_int_index: true,
  segmentation_approach: ['default'],
  image_info: [],
  image_format: '.webp',
  ...manifest,
  // Canonical spatial tiling stores grid geometry inside tile_grid.
  // Celldega's existing viewport code expects the legacy top-level field.
  tile_size: manifest?.tile_size ?? manifest?.tile_grid?.tile_size,
});

/** A URL naming a Zarr store rather than a DegaFiles directory. */
const isZarrStore = (url) => /\.zarr\/*$/i.test(String(url));

export const set_landscape_parameters = async (
  img,
  base_url,
  aws,
  manifest_name = 'landscape_parameters.json',
  store_options = {}
) => {
  const fetch_url = (url) => (aws ? aws.fetch(url) : fetch(url, options.fetch));
  const fetch_manifest = (name) => fetch_url(`${base_url}/${name}`);

  // A .zarr URL is a store, not a DegaFiles bundle: its root is read first, which spares
  // the 404 of the manifest file, a round trip on every load of a remote store. A store
  // whose root holds no profile still gets its manifest file read.
  const rootFirst = !aws && isZarrStore(base_url);
  if (rootFirst) {
    const fromRoot = await readRootManifest(fetch_url, base_url, store_options);
    if (fromRoot) {
      img.landscape_parameters = fromRoot;
      return;
    }
  }

  let response = await fetch_manifest(manifest_name);

  // Fall back to the legacy manifest name so DegaFiles built before the
  // cell_cloud.json / neighborhood_cloud.json rename still render.
  if (!response.ok && manifest_name !== 'landscape_parameters.json') {
    response = await fetch_manifest('landscape_parameters.json');
  }

  if (response.ok) {
    img.landscape_parameters = await response.json();
    return;
  }

  // No manifest file: `base_url` may point straight at a .zarr store that keeps its
  // profile in the root group's attributes. Tried only after the file, so a DegaFiles
  // bundle never pays for this request.
  const fromRoot = rootFirst
    ? null
    : await readRootManifest(fetch_url, base_url, store_options, aws);
  if (fromRoot) {
    img.landscape_parameters = fromRoot;
    return;
  }

  throw new Error(
    `Failed to fetch ${manifest_name}: ${response.status} ${response.statusText}. ` +
      `No ${ROOT_MANIFEST_KEY} block or element with a spatial index in ` +
      `${base_url}/zarr.json either, so this is neither a DegaFiles bundle nor a ` +
      `spatially tiled SpatialData store.`
  );
};

/**
 * Read the profile out of a Zarr group's attributes, or derive one from the elements that
 * carry a spatial index (SpatialData RFC 3 and RFC 4), which needs nothing written for
 * Celldega.
 *
 * @returns the manifest, or null when this is not such a store
 */
async function readRootManifest(
  fetch_url,
  base_url,
  store_options = {},
  aws = null
) {
  let root;
  try {
    if (aws) {
      const response = await fetch_url(`${base_url}/zarr.json`);
      if (!response.ok) return null;
      root = await response.json();
    } else {
      // Shared with the readers that open the store next (root_metadata.js).
      ({ json: root } = await rootMetadata(base_url, options.fetch));
      if (!root) return null;
    }
  } catch {
    // A store that is not reachable is reported by the caller's error, not here.
    return null;
  }
  const manifest = root?.attributes?.[ROOT_MANIFEST_KEY];
  if (manifest) return celldegaParametersFromSpatialTiling(manifest);
  // Errors here (a malformed index, an element named in the URL that does not exist)
  // are the user's to see, so they propagate.
  return landscapeParametersFromSpatialIndex(root, store_options);
}
