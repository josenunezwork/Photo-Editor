import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import type { CutoutEdgeTile } from '@/lib/selection/cutoutEdgeColor';
import type { CutoutEdge } from '@/lib/selection/photoMaskLayers';

import type { LayerResourceBridge } from './layerResourceBridge';

/** Puts squares with a cleaned edge into a layer of `w` by `h` pixels. */
export function writeCutoutEdgeTiles(bridge: Pick<LayerResourceBridge, 'applyImageRegion'>, layerId: string, { w, h }: { w: number; h: number }, tiles: readonly CutoutEdgeTile[]): void {
  for (const { pixels, rect } of tiles) {
    if (!bridge.applyImageRegion?.(layerId, 'layer', layerId, w, h, rect, pixels, 1, true)) throw new Error('The edge of the cut-out could not be cleaned.');
  }
}

/** Cleans the edge of every layer of a cut-out, and gives back what puts the old pixels back. A failure leaves all as it was. */
export function cleanCutoutEdges(bridge: LayerResourceBridge, edges: readonly CutoutEdge[]): (live: LayerResourceBridge) => void {
  const before: { id: string; tiles: RawTextureTileSnapshot[] }[] = [];
  const putBack = (live: LayerResourceBridge) => { for (const { id, tiles } of before) live.restoreDrawableTiles?.(id, 'layer', tiles); };
  if (!bridge.captureDrawableTiles || !bridge.restoreDrawableTiles) return putBack;
  try {
    for (const { layerId, size, tiles } of edges) {
      const rects = tiles.map(({ rect: { x, y, w, h } }) => ({ x, y, width: w, height: h }));
      before.push({ id: layerId, tiles: bridge.captureDrawableTiles(layerId, 'layer', layerId, rects, { preferHalfFloat: true }) });
      writeCutoutEdgeTiles(bridge, layerId, size, tiles);
    }
  } catch (error) {
    putBack(bridge);
    throw error;
  }
  return putBack;
}

/** What Undo and Redo hold for the edges: the new pixels, and the old ones at twice that. */
export const cutoutEdgeBytes = (edges: readonly CutoutEdge[]) => edges.reduce((sum, { tiles }) => tiles.reduce((all, { pixels }) => all + pixels.byteLength * 3, sum), 0);
