import type { RawTextureTileSnapshot } from '@/engine/gl/rasterTileRects';
import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

type TileCalls = Pick<LayerResourceBridge, 'createLayer' | 'replaceLayer'>
  & Required<Pick<LayerResourceBridge, 'captureDrawableTiles' | 'restoreDrawableTiles' | 'restoreDrawableTilesChecked' | 'readLayerPixelBounds'>>;

/** Tile access for a test canvas that holds one snapshot per layer. `blank` makes the snapshot of a new, empty layer. */
export function snapshotTiles(resources: Map<string, LayerResourceSnapshot>, blank: (id: string, width: number, height: number) => LayerResourceSnapshot): TileCalls {
  const sourceOf = (id: string) => {
    const found = resources.get(id);
    if (!found) throw new Error(`No pixels for ${id}.`);
    return found.source;
  };
  // Rows run from the bottom, in a tile as in its layer.
  const eachRow = (layerWidth: number, tile: { x: number; glY: number; width: number; height: number }, copy: (inTile: number, inLayer: number, values: number) => void) => {
    for (let row = 0; row < tile.height; row += 1) copy(row * tile.width * 4, ((tile.glY + row) * layerWidth + tile.x) * 4, tile.width * 4);
  };
  const write = (id: string, tiles: readonly RawTextureTileSnapshot[]) => {
    const source = sourceOf(id);
    const data = source.data.slice();
    for (const tile of tiles) eachRow(source.width, tile, (inTile, inLayer, values) => { data.set(tile.data.subarray(inTile, inTile + values), inLayer); });
    resources.set(id, { ...resources.get(id)!, source: { ...source, data } as LayerResourceSnapshot['source'] });
  };
  return {
    createLayer: ({ id, sourceSize }) => { resources.set(id, blank(id, sourceSize.w, sourceSize.h)); },
    replaceLayer: (from, to) => { resources.set(to, { ...resources.get(from)!, id: to }); },
    readLayerPixelBounds: () => null,
    captureDrawableTiles: (_id, _kind, from, rects) => rects.map((rect) => {
      const { data, height, role, storage, width } = sourceOf(from);
      const tile = { role, storage, ...rect, glY: height - (rect.y + rect.height) };
      const part = data.slice(0, rect.width * rect.height * 4);
      eachRow(width, tile, (inTile, inLayer, values) => { part.set(data.subarray(inLayer, inLayer + values), inTile); });
      return { ...tile, data: part } as RawTextureTileSnapshot;
    }),
    restoreDrawableTiles: (id, _kind, tiles) => { write(id, tiles); },
    restoreDrawableTilesChecked: (id, _kind, tiles) => { write(id, tiles); },
  };
}
