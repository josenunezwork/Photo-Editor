import type { ReadbackPixels } from '@/engine/Compositor';
import {
  pruneIdenticalRawTextureTilePairs, rawTextureTilesByteLength, rawTextureTilesEqual, type RawTextureTileSnapshot,
} from '@/engine/gl/rasterTileRects';
import type { SpeckPatchPlan, SpeckRect } from '@/lib/specks/speckPatches';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { regionTileRects, type RegionTileDiff } from '@/ui/canvas/pixelOps/regionTileHistory';

/** Small tiles: specks lie far apart, and Undo keeps every tile one touches. */
const TILE = 64;

export interface CleanedPatch {
  readonly plan: SpeckPatchPlan;
  /** The bytes of `plan.rect` as they were read before the fill, and as they are to be. */
  readonly before: Uint8Array;
  readonly after: Uint8Array;
}

export interface CleanedSpecksPorts {
  readonly bridge: LayerResourceBridge;
  readonly layerId: string;
  readonly size: { readonly w: number; readonly h: number };
  readonly read: (rect: SpeckRect) => ReadbackPixels | null;
  /** Publishes the one History step; false when it was refused. */
  readonly commit: (diff: RegionTileDiff) => boolean;
}

const sameBytes = (pixels: ReadbackPixels | null, bytes: Uint8Array) => pixels !== null
  && pixels.data.length === bytes.length && bytes.every((value, index) => pixels.data[index] === value);

/**
 * Puts back the layer's own stored values wherever no mask covers a pixel. An upload rounds its whole box to 8 bits, and
 * only the marks may change.
 */
function keepUnmasked(before: RawTextureTileSnapshot, after: RawTextureTileSnapshot, patches: readonly CleanedPatch[]): RawTextureTileSnapshot {
  const channels = before.data.length / (before.width * before.height);
  const data = before.data.slice();
  for (const { plan: { rect, mask } } of patches) {
    const x0 = Math.max(rect.x, before.x), x1 = Math.min(rect.x + rect.w, before.x + before.width);
    const y0 = Math.max(rect.y, before.y), y1 = Math.min(rect.y + rect.h, before.y + before.height);
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      if (!mask[(y - rect.y) * rect.w + x - rect.x]) continue;
      // Tile rows run bottom up, as WebGL reads them.
      const at = ((before.height - 1 - (y - before.y)) * before.width + x - before.x) * channels;
      for (let c = 0; c < channels; c += 1) data[at + c] = after.data[at + c]!;
    }
  }
  return { ...after, data };
}

/**
 * Writes every patch as one History step, or none of them. No await may come between the caller's check of the live photo
 * and this. Throws after putting the pixels back; a throw out of the putting back itself leaves the pixels uncertain.
 */
export function commitCleanedSpecks(patches: readonly CleanedPatch[], ports: CleanedSpecksPorts): void {
  const { bridge, layerId, size } = ports;
  const keys = new Map<string, { x: number; y: number; width: number; height: number }>();
  for (const { plan } of patches) for (const tile of regionTileRects(plan.rect, size.w, size.h, TILE)) keys.set(`${tile.x},${tile.y}`, tile);
  const rects = [...keys.values()];
  const capture = () => bridge.captureDrawableTiles!(layerId, 'layer', layerId, rects, { preferHalfFloat: true });
  if (!patches.every(({ plan, before }) => sameBytes(ports.read(plan.rect), before))) throw new Error('The layer changed after it was read.');
  const before = capture();
  try {
    for (const { plan, after } of patches) {
      if (!bridge.applyImageRegion!(layerId, 'layer', layerId, size.w, size.h, plan.rect, after, 1, true)) throw new Error('A cleaned patch was not uploaded.');
    }
    const uploaded = capture();
    const exact = uploaded.map((tile, index) => {
      const own = before[index]!;
      return keepUnmasked(own, tile, patches.filter(({ plan: { rect } }) => rect.x < own.x + own.width && own.x < rect.x + rect.w
        && rect.y < own.y + own.height && own.y < rect.y + rect.h));
    });
    if (!rawTextureTilesEqual(exact, uploaded)) bridge.restoreDrawableTilesChecked!(layerId, 'layer', exact, uploaded);
    if (!patches.every(({ plan, after }) => sameBytes(ports.read(plan.rect), after))) throw new Error('The cleaned pixels do not read back.');
    const changed = pruneIdenticalRawTextureTilePairs(before, exact);
    const bytes = rawTextureTilesByteLength(changed.before) + rawTextureTilesByteLength(changed.after);
    if (!ports.commit({ ...changed, bytes })) throw new Error('History refused the cleaned specks.');
  } catch (error) {
    bridge.restoreDrawableTilesChecked!(layerId, 'layer', before, capture());
    throw error;
  }
}
