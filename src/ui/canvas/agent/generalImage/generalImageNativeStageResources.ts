import { rawTextureTilesByteLength, rawTextureTilesEqual, tileRectsForDirtyRect, type RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import type { LayerResourceBridge } from '@/state/editorStore';
import type { NativeStageRasterReplacement } from './generalImageNativeStageTypes';

export interface NativeStageReplacementResources {
  readonly retainedBytes: number;
  readonly previewLayerIds: readonly string[];
  prepare(): boolean;
  verifyBefore(): boolean;
  verifyAfter(): boolean;
  applyForward(): void;
  applyBackward(): void;
  restoreBefore(): void;
  restoreAfter(): void;
  releasePreview(): boolean;
  retire(): boolean;
}

type Pair = Readonly<{ layerId: string; width: number; height: number; before: readonly RawTextureTileSnapshot[]; after: readonly RawTextureTileSnapshot[]; mask: readonly RawTextureTileSnapshot[] | null }>;

function copyTiles(tiles: readonly RawTextureTileSnapshot[]): RawTextureTileSnapshot[] {
  return tiles.map(tile => ({ ...tile, data: tile.data.slice() }));
}
function sameLayout(left: readonly RawTextureTileSnapshot[], right: readonly RawTextureTileSnapshot[]): boolean {
  return left.length === right.length && left.every((tile, index) => {
    const other = right[index];
    return !!other && tile.role === other.role && tile.storage === other.storage && tile.x === other.x && tile.y === other.y
      && tile.width === other.width && tile.height === other.height && tile.glY === other.glY
      && tile.data.constructor === other.data.constructor && tile.data.byteLength === other.data.byteLength;
  });
}
function erase(tiles: readonly RawTextureTileSnapshot[]): void {
  for (const tile of tiles) tile.data.fill(0);
}

/** A private preview never writes committed layer IDs until the checked publication callback. */
export function createNativeStageReplacementTransaction(
  bridge: LayerResourceBridge,
  replacements: readonly NativeStageRasterReplacement[],
  isCurrent: () => boolean,
): NativeStageReplacementResources {
  let inputs: readonly NativeStageRasterReplacement[] | null = replacements;
  replacements = [];
  let admission: (() => boolean) | null = isCurrent;
  isCurrent = () => false;
  const pairs: Pair[] = [];
  const pending = new Set<string>();
  const previews = Object.freeze(inputs.map(item => item.previewLayer.id));
  let attempted = false, prepared = false, retired = false;
  const capture = (layerId: string, kind: 'layer' | 'mask', width: number, height: number) => {
    if (!bridge.captureDrawableTiles) throw new Error('Raw tile capture is unavailable.');
    const rects = tileRectsForDirtyRect({ x: 0, y: 0, w: width, h: height }, width, height);
    if (!rects.length) throw new Error('Invalid raster dimensions.');
    return bridge.captureDrawableTiles(layerId, kind, layerId, rects);
  };
  const releasePreview = () => {
    for (const id of [...pending]) {
      try { bridge.disposeLayer(id); pending.delete(id); } catch { /* Keep the ID and reservation for another cleanup attempt. */ }
    }
    return pending.size === 0;
  };
  const verify = (direction: 'before' | 'after') => {
    if (!prepared || retired) return false;
    try { return pairs.every(pair => rawTextureTilesEqual(capture(pair.layerId, 'layer', pair.width, pair.height), pair[direction])
      && (!pair.mask || rawTextureTilesEqual(capture(pair.layerId, 'mask', pair.width, pair.height), pair.mask))); }
    catch { return false; }
  };
  const apply = (direction: 'forward' | 'backward') => {
    if (!prepared || retired || (pairs.length > 0 && !bridge.restoreDrawableTilesChecked)) throw new Error('Native stage resources are unavailable.');
    const restore = bridge.restoreDrawableTilesChecked!;
    const applied: Pair[] = [];
    if (!verify(direction === 'forward' ? 'before' : 'after')) throw new Error('Native stage resource predecessor changed.');
    try {
      for (const pair of direction === 'forward' ? pairs : [...pairs].reverse()) {
        restore(pair.layerId, 'layer', direction === 'forward' ? pair.after : pair.before, direction === 'forward' ? pair.before : pair.after);
        applied.push(pair);
      }
      if (!verify(direction === 'forward' ? 'after' : 'before')) throw new Error('Native stage resource verification failed.');
    } catch (error) {
      const errors: unknown[] = [error];
      for (const pair of applied.reverse()) {
        try { restore(pair.layerId, 'layer', direction === 'forward' ? pair.before : pair.after, direction === 'forward' ? pair.after : pair.before); }
        catch (rollbackError) { errors.push(rollbackError); }
      }
      if (errors.length > 1) throw new AggregateError(errors, 'Native stage resource compensation failed.');
      throw error;
    }
  };
  // Recovery compares each write with its actual current bytes; a failed replay need not leave a complete BEFORE or AFTER image.
  const recover = (direction: 'before' | 'after') => {
    if (!prepared || retired || pairs.length > 0 && !bridge.restoreDrawableTilesChecked) throw new Error('Native stage recovery is unavailable.');
    for (const pair of pairs) {
      const current = capture(pair.layerId, 'layer', pair.width, pair.height);
      if (!rawTextureTilesEqual(current, pair[direction])) bridge.restoreDrawableTilesChecked!(pair.layerId, 'layer', pair[direction], current);
      if (pair.mask) {
        const currentMask = capture(pair.layerId, 'mask', pair.width, pair.height);
        if (!rawTextureTilesEqual(currentMask, pair.mask)) bridge.restoreDrawableTilesChecked!(pair.layerId, 'mask', pair.mask, currentMask);
      }
    }
    if (!verify(direction)) throw new Error('Native stage recovery did not restore every resource.');
  };
  return Object.freeze({
    get retainedBytes() { return pairs.reduce((sum, pair) => sum + rawTextureTilesByteLength(pair.before) + rawTextureTilesByteLength(pair.after) + (pair.mask ? rawTextureTilesByteLength(pair.mask) : 0), 0); },
    previewLayerIds: previews,
    prepare: () => {
      if (attempted || retired || !inputs) return false;
      attempted = true;
      const draft = inputs;
      inputs = null;
      const live = () => { try { return admission?.() === true; } catch { return false; } };
      try {
        if (!live() || (draft.length > 0 && (!bridge.captureDrawableTiles || !bridge.restoreDrawableTilesChecked))) return false;
        const targetIds = new Set(draft.map(item => item.beforeLayer.id));
        if (targetIds.size !== draft.length || new Set(previews).size !== previews.length || previews.some(id => targetIds.has(id))) return false;
        for (const item of draft) {
          const { beforeLayer, previewLayer } = item;
          const { w, h } = beforeLayer.sourceSize;
          if (!live() || beforeLayer.type !== 'raster' || previewLayer.type !== 'raster' || previewLayer.sourceSize.w !== w || previewLayer.sourceSize.h !== h || previewLayer.hasMask !== beforeLayer.hasMask) throw new Error('Invalid native preview.');
          const before = copyTiles(capture(beforeLayer.id, 'layer', w, h));
          const after = copyTiles(item.afterRaw);
          const beforeMask = beforeLayer.hasMask ? copyTiles(capture(beforeLayer.id, 'mask', w, h)) : null;
          pairs.push({ layerId: beforeLayer.id, width: w, height: h, before, after, mask: beforeMask });
          if (!sameLayout(before, after) || !live()) throw new Error('Incompatible native preview tiles.');
          pending.add(previewLayer.id);
          bridge.duplicateLayer(beforeLayer.id, previewLayer);
          if (!live() || !rawTextureTilesEqual(before, capture(previewLayer.id, 'layer', w, h))
            || !rawTextureTilesEqual(before, capture(beforeLayer.id, 'layer', w, h))
            || beforeMask && (!rawTextureTilesEqual(beforeMask, capture(previewLayer.id, 'mask', w, h)) || !rawTextureTilesEqual(beforeMask, capture(beforeLayer.id, 'mask', w, h)))) throw new Error('Native preview copy changed its source.');
          bridge.restoreDrawableTilesChecked!(previewLayer.id, 'layer', after, before);
          if (!live() || !rawTextureTilesEqual(after, capture(previewLayer.id, 'layer', w, h))) throw new Error('Native preview pixels did not settle.');
        }
        prepared = true;
        return true;
      } catch { return false; } finally { admission = null; }
    },
    verifyBefore: () => verify('before'), verifyAfter: () => verify('after'),
    applyForward: () => apply('forward'), applyBackward: () => apply('backward'), releasePreview,
    restoreBefore: () => recover('before'), restoreAfter: () => recover('after'),
    retire: () => {
      admission = null;
      if (retired) return true;
      if (pending.size) return false;
      inputs = null;
      for (const pair of pairs) { erase(pair.before); erase(pair.after); if (pair.mask) erase(pair.mask); }
      pairs.length = 0; retired = true; return true;
    },
  });
}
