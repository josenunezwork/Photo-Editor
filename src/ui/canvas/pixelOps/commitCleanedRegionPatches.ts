import type { ReadbackPixels } from '@/engine/Compositor';
import {
  pruneIdenticalRawTextureTilePairs, rawTextureTilesByteLength, rawTextureTilesEqual, type RawTextureTileSnapshot,
} from '@/engine/gl/rasterTileRects';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { HealRect } from '@/tools/paint/healRect';
import { regionTileRects, type RegionTileDiff } from './regionTileHistory';

export interface CleanedRegionPatch {
  readonly rect: HealRect;
  /** 1 where a pixel was modified, 0 where it stays untouched so unmasked pixels keep exact 16-bit precision. */
  readonly mask: Uint8Array;
  /** Layer bytes of `rect` before cleaning, verified before writing. */
  readonly before: Uint8Array;
  /** Straight-alpha sRGB bytes of `rect` after cleaning. */
  readonly after: Uint8Array;
}

export interface CleanedRegionPorts {
  readonly bridge: LayerResourceBridge;
  readonly layerId: string;
  readonly size: { readonly w: number; readonly h: number };
  readonly read: (rect: HealRect) => ReadbackPixels | null;
  /** Publishes the one History step; false when refused. */
  readonly commit: (diff: RegionTileDiff) => boolean;
}

const sameBytes = (pixels: ReadbackPixels | null, bytes: Uint8Array) => pixels !== null
  && pixels.data.length === bytes.length && bytes.every((value, index) => pixels.data[index] === value);

/**
 * Restores the layer's own stored values wherever no mask covers a pixel. An 8-bit upload rounds its whole box,
 * and only masked pixels may change.
 */
function keepUnmasked(
  before: RawTextureTileSnapshot,
  after: RawTextureTileSnapshot,
  patches: readonly CleanedRegionPatch[],
): RawTextureTileSnapshot {
  const channels = before.data.length / (before.width * before.height);
  const data = before.data.slice();
  for (const { rect, mask } of patches) {
    const x0 = Math.max(rect.x, before.x), x1 = Math.min(rect.x + rect.w, before.x + before.width);
    const y0 = Math.max(rect.y, before.y), y1 = Math.min(rect.y + rect.h, before.y + before.height);
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      if (!mask[(y - rect.y) * rect.w + x - rect.x]) continue;
      // Tile rows run bottom-up, as WebGL reads them.
      const at = ((before.height - 1 - (y - before.y)) * before.width + x - before.x) * channels;
      for (let c = 0; c < channels; c += 1) data[at + c] = after.data[at + c]!;
    }
  }
  return { ...after, data };
}

/**
 * Writes every cleaned patch as ONE atomic History step, or restores the layer unchanged on any error.
 * No await may come between the caller's live-document check and calling this.
 */
export function commitCleanedRegionPatches(
  patches: readonly CleanedRegionPatch[],
  ports: CleanedRegionPorts,
  tileSize: number,
): void {
  const { bridge, layerId, size } = ports;
  const keys = new Map<string, { x: number; y: number; width: number; height: number }>();
  for (const { rect } of patches) {
    for (const tile of regionTileRects(rect, size.w, size.h, tileSize)) keys.set(`${tile.x},${tile.y}`, tile);
  }
  const rects = [...keys.values()];
  const capture = () => bridge.captureDrawableTiles!(layerId, 'layer', layerId, rects, { preferHalfFloat: true });
  if (!patches.every(({ rect, before }) => sameBytes(ports.read(rect), before))) {
    throw new Error('The layer changed after it was read.');
  }
  const before = capture();
  try {
    for (const { rect, after } of patches) {
      if (!bridge.applyImageRegion!(layerId, 'layer', layerId, size.w, size.h, rect, after, 1, true)) {
        throw new Error('A cleaned patch was not uploaded.');
      }
    }
    const uploaded = capture();
    const exact = uploaded.map((tile, index) => {
      const own = before[index]!;
      return keepUnmasked(
        own,
        tile,
        patches.filter(({ rect }) => rect.x < own.x + own.width && own.x < rect.x + rect.w
          && rect.y < own.y + own.height && own.y < rect.y + rect.h),
      );
    });
    if (!rawTextureTilesEqual(exact, uploaded)) bridge.restoreDrawableTilesChecked!(layerId, 'layer', exact, uploaded);
    if (!patches.every(({ rect, after }) => sameBytes(ports.read(rect), after))) {
      throw new Error('The cleaned pixels do not read back.');
    }
    const changed = pruneIdenticalRawTextureTilePairs(before, exact);
    const bytes = rawTextureTilesByteLength(changed.before) + rawTextureTilesByteLength(changed.after);
    if (!ports.commit({ ...changed, bytes })) throw new Error('History refused the cleaned pixels.');
  } catch (error) {
    bridge.restoreDrawableTilesChecked!(layerId, 'layer', before, capture());
    throw error;
  }
}
