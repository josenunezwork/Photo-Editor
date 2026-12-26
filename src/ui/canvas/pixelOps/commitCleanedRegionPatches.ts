import type { ReadbackPixels } from '@/engine/Compositor';
import { pruneIdenticalRawTextureTilePairs, rawTextureTilesByteLength, rawTextureTilesEqual, type RawTextureTileSnapshot } from '@/engine/gl/rasterTileRects';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { HealRect } from '@/tools/paint/healRect';
import { regionTileRects, type RegionTileDiff } from './regionTileHistory';

export interface CleanedRegionPatch { readonly rect: HealRect; readonly mask: Uint8Array; readonly before: Uint8Array; readonly after: Uint8Array }
export interface CleanedRegionPorts { readonly bridge: LayerResourceBridge; readonly layerId: string; readonly size: { readonly w: number; readonly h: number }; readonly read: (rect: HealRect) => ReadbackPixels | null; readonly commit: (diff: RegionTileDiff) => boolean }

const sameBytes = (pixels: ReadbackPixels | null, bytes: Uint8Array) =>
  pixels !== null && pixels.data.length === bytes.length && bytes.every((v, i) => pixels.data[i] === v);

function keepUnmasked(before: RawTextureTileSnapshot, after: RawTextureTileSnapshot, patches: readonly CleanedRegionPatch[]): RawTextureTileSnapshot {
  const ch = before.data.length / (before.width * before.height), data = before.data.slice();
  for (const { rect, mask } of patches) {
    for (let y = Math.max(rect.y, before.y); y < Math.min(rect.y + rect.h, before.y + before.height); y += 1) {
      for (let x = Math.max(rect.x, before.x); x < Math.min(rect.x + rect.w, before.x + before.width); x += 1) {
        if (!mask[(y - rect.y) * rect.w + x - rect.x]) continue;
        const at = ((before.height - 1 - (y - before.y)) * before.width + x - before.x) * ch;
        for (let c = 0; c < ch; c += 1) data[at + c] = after.data[at + c]!;
      }
    }
  }
  return { ...after, data };
}

/** Writes every cleaned patch as one atomic History step, or restores the layer unchanged on any error. */
export function commitCleanedRegionPatches(patches: readonly CleanedRegionPatch[], ports: CleanedRegionPorts, tileSize: number): void {
  const { bridge, layerId, size } = ports;
  const keys = new Map<string, { x: number; y: number; width: number; height: number }>();
  for (const { rect } of patches) for (const tile of regionTileRects(rect, size.w, size.h, tileSize)) keys.set(`${tile.x},${tile.y}`, tile);
  const rects = [...keys.values()], capture = () => bridge.captureDrawableTiles!(layerId, 'layer', layerId, rects, { preferHalfFloat: true });
  if (!patches.every(({ rect, before }) => sameBytes(ports.read(rect), before))) throw new Error('The layer changed after it was read.');
  const before = capture();
  try {
    for (const { rect, after } of patches) {
      if (!bridge.applyImageRegion!(layerId, 'layer', layerId, size.w, size.h, rect, after, 1, true)) throw new Error('A cleaned patch was not uploaded.');
    }
    const uploaded = capture();
    const exact = uploaded.map((tile, i) => keepUnmasked(before[i]!, tile, patches.filter(({ rect }) =>
      rect.x < before[i]!.x + before[i]!.width && before[i]!.x < rect.x + rect.w && rect.y < before[i]!.y + before[i]!.height && before[i]!.y < rect.y + rect.h)));
    if (!rawTextureTilesEqual(exact, uploaded)) bridge.restoreDrawableTilesChecked!(layerId, 'layer', exact, uploaded);
    if (!patches.every(({ rect, after }) => sameBytes(ports.read(rect), after))) throw new Error('The cleaned pixels do not read back.');
    const changed = pruneIdenticalRawTextureTilePairs(before, exact);
    if (!ports.commit({ ...changed, bytes: rawTextureTilesByteLength(changed.before) + rawTextureTilesByteLength(changed.after) })) throw new Error('History refused the cleaned pixels.');
  } catch (error) {
    bridge.restoreDrawableTilesChecked!(layerId, 'layer', before, capture());
    throw error;
  }
}
