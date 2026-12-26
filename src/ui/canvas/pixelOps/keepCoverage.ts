import { tileRectsForDirtyRect, type RawTextureTileSnapshot } from '@/engine/gl/rasterTileRects';
import { useEditorStore } from '@/state/editorStore';

import type { DrawableTarget } from './coverage';

/** No coverage, in any raw tile storage: half floats keep a sign bit, so -0 (0x8000) counts too. */
function isClear(data: ArrayLike<number>, index: number, half: boolean): boolean {
  const value = data[index]!;
  return half ? (value & 0x7fff) === 0 : value === 0;
}

/**
 * Lock Transparent Pixels for a tool that writes whole pixels: `after` (RGBA, changed in place) takes the coverage of
 * `before` back, bit for bit, and keeps its own color. The color is straight (not premultiplied), so a half-covered
 * edge keeps the tool's color at its old coverage with no dark or light rim. Where the tool left nothing, or nothing
 * was there, the old pixel stays whole: what it pulled in from empty surroundings cannot creep in as gray or black.
 * `half` says the values are raw half-float bits. Returns whether anything changed.
 */
export function keepPixelCoverage(before: ArrayLike<number>, after: RawTextureTileSnapshot['data'], half = false): boolean {
  let changed = false;
  for (let i = 0; i + 3 < after.length; i += 4) {
    const alpha = i + 3;
    if (isClear(before, alpha, half) || isClear(after, alpha, half)) {
      for (let c = i; c <= alpha; c += 1) {
        if (after[c] !== before[c]) { after[c] = before[c]!; changed = true; }
      }
    } else if (after[alpha] !== before[alpha]) {
      after[alpha] = before[alpha]!;
      changed = true;
    }
  }
  return changed;
}

/** {@link keepPixelCoverage} for one captured tile; null when nothing changes. */
export function keepTileCoverage(before: RawTextureTileSnapshot, after: RawTextureTileSnapshot): RawTextureTileSnapshot | null {
  if (before.storage !== after.storage || before.data.length !== after.data.length) return null;
  const data = after.data.slice();
  return keepPixelCoverage(before.data, data, after.storage === 'rgba16f-half') ? { ...after, data } : null;
}

/**
 * Puts the coverage of `backupId` back into `target` inside `rect` (the whole drawable when null), one tile at a time
 * so a large photo never holds more than two tiles. Run it after a tool's work and before its History is planned, so
 * the History records what the person sees.
 */
export function keepCoverageFromBackup(
  target: DrawableTarget,
  backupId: string,
  rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null,
): void {
  const bridge = useEditorStore.getState().resourceBridge;
  if (target.kind !== 'layer' || !bridge?.captureDrawableTilePair || !bridge.restoreDrawableTiles) return;
  const tiles = tileRectsForDirtyRect(rect ?? { x: 0, y: 0, w: target.width, h: target.height }, target.width, target.height);
  for (const tile of tiles) {
    const { before, after } = bridge.captureDrawableTilePair(target.layer.id, 'layer', backupId, target.layer.id, [tile], { preferHalfFloat: true });
    const kept = before[0] && after[0] ? keepTileCoverage(before[0], after[0]) : null;
    if (kept) bridge.restoreDrawableTiles(target.layer.id, 'layer', [kept]);
  }
}
