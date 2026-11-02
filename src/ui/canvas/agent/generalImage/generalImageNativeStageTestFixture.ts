import { rawTextureTilesEqual, type RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createNativeStagePlan } from './generalImageNativeStagePlan';
import { createPreparedNativeStage } from './generalImageNativeStage';
import type { NativeStageAddedLayer, NativeStageRasterReplacement } from './generalImageNativeStageTypes';

export function raw(values: number[]): RawTextureTileSnapshot[] {
  return [{ role: 'resource-color', storage: 'rgba16f-float32', x: 0, y: 0, width: 1, height: 1, glY: 0, data: new Float32Array(values) }];
}
export const copy = (tiles: readonly RawTextureTileSnapshot[]) => tiles.map(tile => ({ ...tile, data: tile.data.slice() }));
export function fixture(twoReplacements = false) {
  const source = { ...createRasterLayer({ id: 'cached-text-raster', name: 'Imported raster', width: 1, height: 1 }), hasMask: true, text: createTextContent(1, 1) };
  const second = { ...source, id: 'cached-text-raster-2' };
  const originalLayers = twoReplacements ? [source, second] : [source];
  const before = createDocument({ name: 'Cached source', width: 1, height: 1, layers: originalLayers, activeLayerId: source.id });
  const adjustment = { ...createAdjustmentLayer({ name: 'Masked adjustment', width: 1, height: 1, effects: [] }), hasMask: true };
  const after = { ...before, layers: [...originalLayers, adjustment], activeLayerId: adjustment.id };
  // Transparent RGB and half-float payloads must come from the cached raster, never a sidecar rerender.
  const original = raw([0.333251953125, -0.0001220703125, 0.99951171875, 0]), changed = raw([0.007816314697265625, 0.79150390625, 0.1251220703125, 0]);
  const mask = [{ ...raw([1, 2, 3, 4])[0]!, role: 'resource-mask' as const }];
  const resources = new Map<string, RawTextureTileSnapshot[]>([[source.id, copy(original)]]);
  const masks = new Map<string, RawTextureTileSnapshot[]>([[source.id, copy(mask)]]);
  if (twoReplacements) { resources.set(second.id, copy(original)); masks.set(second.id, copy(mask)); }
  let current = true, failDispose = false, reservation = 0;
  const writes: string[] = [];
  const bridge = {
    duplicateLayer: (id: string, layer: { id: string }) => { resources.set(layer.id, copy(resources.get(id)!)); masks.set(layer.id, copy(masks.get(id)!)); },
    captureDrawableTiles: (id: string, kind: 'layer' | 'mask') => copy((kind === 'layer' ? resources : masks).get(id)!),
    restoreDrawableTilesChecked: (id: string, _kind: 'layer', desired: readonly RawTextureTileSnapshot[], expected: readonly RawTextureTileSnapshot[]) => {
      if (!rawTextureTilesEqual(resources.get(id)!, expected)) throw new Error('Changed predecessor');
      writes.push(id); resources.set(id, copy(desired));
    },
    disposeLayer: (id: string) => { if (failDispose && id === 'private-shadow') throw new Error('Cleanup blocked'); resources.delete(id); masks.delete(id); },
  } as unknown as LayerResourceBridge;
  const replacement: NativeStageRasterReplacement = { kind: 'replace-raster', beforeLayer: source, afterLayer: source, afterRaw: changed, previewLayer: { ...source, id: 'private-shadow' } };
  const addition: NativeStageAddedLayer = { kind: 'added', layer: adjustment, pixels: null, mask: new Float32Array([0.75]) };
  const replacement2: NativeStageRasterReplacement = { ...replacement, beforeLayer: second, afterLayer: second, previewLayer: { ...second, id: 'private-shadow-2' } };
  const plan = createNativeStagePlan(before, after, twoReplacements ? [replacement, replacement2, addition] : [replacement, addition]);
  if (!plan) throw new Error('Fixture plan refused');
  const stage = createPreparedNativeStage(plan, bridge, {
    isCurrent: () => current, isPreviewIdAvailable: id => !resources.has(id) && !masks.has(id),
    reserve: bytes => { reservation += bytes; return true; }, refund: () => { reservation = 0; },
    installAdded: layers => { for (const item of layers) masks.set(item.layer.id, copy(mask)); return true; },
    captureAddedState: layers => {
      const expected = layers.map(item => [item.layer.id, copy(masks.get(item.layer.id)!)] as const);
      return () => expected.every(([id, pixels]) => masks.has(id) && rawTextureTilesEqual(masks.get(id)!, pixels));
    },
  });
  return { before, after, source, second, original, changed, resources, masks, mask, bridge, stage, plan, replacement, addition, writes,
    reservation: () => reservation, stale: () => { current = false; }, failDispose: (value: boolean) => { failDispose = value; } };
}
export function publishFixture(h: ReturnType<typeof fixture>) {
  useEditorStore.getState().setDocument(h.before); useEditorStore.setState({ resourceBridge: h.bridge });
  if (!h.stage.prepare()) throw new Error('Fixture preparation refused');
  h.stage.publishResources();
  const currentBridge = () => { if (useEditorStore.getState().resourceBridge !== h.bridge) throw new Error('Resource bridge changed'); };
  useEditorStore.getState().commitCompletedDocumentResourceCommand('Keep native composition', h.before, h.after,
    () => { currentBridge(); h.stage.redoResources(); }, () => { currentBridge(); h.stage.undoResources(); }, undefined, h.stage.retainedBytes,
    { disposeRetainedSnapshots: () => h.stage.retire(), resourceReplayRecovery: {
      compensateRedo: () => { currentBridge(); h.stage.recoverBefore(); h.stage.verifyHistoryBefore(); },
      compensateUndo: () => { currentBridge(); h.stage.recoverAfter(); h.stage.verifyHistoryAfter(); },
      verifyPublishedRedo: () => { currentBridge(); h.stage.verifyHistoryAfter(); },
      verifyPublishedUndo: () => { currentBridge(); h.stage.verifyHistoryBefore(); },
    } });
  if (!h.stage.transferToHistory()) throw new Error('Fixture transfer refused');
}
