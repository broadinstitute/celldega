export const visibleTiles = (min_x, max_x, min_y, max_y, tileSize) => {
  const startTileX = Math.floor(min_x / tileSize);
  const endTileX = Math.floor(max_x / tileSize);
  const startTileY = Math.floor(min_y / tileSize);
  const endTileY = Math.floor(max_y / tileSize);

  const tiles = [];
  for (let x = startTileX; x <= endTileX; x++) {
    for (let y = startTileY; y <= endTileY; y++) {
      tiles.push({ tileX: x, tileY: y, name: `${x}_${y}` });
    }
  }
  return tiles;
};

/** The `tiles` inside a `width` x `height` image of `tileSize` tiles. */
export const tiles_in_extent = (tiles, width, height, tileSize) => {
  if (!(width > 0 && height > 0 && tileSize > 0)) return tiles;
  const max_x = Math.ceil(width / tileSize);
  const max_y = Math.ceil(height / tileSize);
  return tiles.filter(
    ({ tileX, tileY }) =>
      tileX >= 0 && tileY >= 0 && tileX < max_x && tileY < max_y
  );
};
