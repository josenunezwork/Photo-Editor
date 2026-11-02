import { describe, expect, it } from 'vitest';
import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { rawTextureTilesEqual } from '@/engine/gl/rawTextureTileSnapshot';
import { createRasterLayer } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/editorStore';
import type { NativeStageRasterReplacement } from './generalImageNativeStageTypes';
import { createNativeStageReplacementTransaction } from './generalImageNativeStageResources';

const tile = (data: number[]): RawTextureTileSnapshot => ({ role: 'resource-color', storage: 'rgba16f-float32', x: 0, y: 0, width: 1, height: 1, glY: 0, data: new Float32Array(data) });
const clone = (items: readonly RawTextureTileSnapshot[]) => items.map(item => ({ ...item, data: item.data.slice() }));
function harness() {
  const raster = new Map<string, RawTextureTileSnapshot[]>(), masks = new Map<string, RawTextureTileSnapshot[]>();
  const writes: string[] = [], disposed: string[] = [];
  let failWrite = '', failDispose = '', current = true;
  const bridge = {
    duplicateLayer: (source: string, target: { id: string }) => { raster.set(target.id, clone(raster.get(source)!)); if (masks.has(source)) masks.set(target.id, clone(masks.get(source)!)); },
    captureDrawableTiles: (id: string, kind: 'layer' | 'mask') => clone((kind === 'layer' ? raster : masks).get(id)!),
    restoreDrawableTilesChecked: (id: string, _kind: 'layer', desired: readonly RawTextureTileSnapshot[], expected: readonly RawTextureTileSnapshot[]) => {
      writes.push(id);
      if (!rawTextureTilesEqual(raster.get(id)!, expected)) throw new Error('predecessor');
      if (id === failWrite) { failWrite = ''; throw new Error('injected write failure'); }
      raster.set(id, clone(desired));
    },
    disposeLayer: (id: string) => { if (id === failDispose) throw new Error('injected disposal failure'); disposed.push(id); raster.delete(id); masks.delete(id); },
  } as unknown as LayerResourceBridge;
  const make = (id: string, shadow: string, before: number[], after: number[], hasMask = false): NativeStageRasterReplacement => {
    const layer = { ...createRasterLayer({ name: 'Source', width: 1, height: 1 }), id, hasMask };
    raster.set(id, [tile(before)]);
    if (hasMask) masks.set(id, [{ ...tile([0.75, 0, 0, 1]), role: 'resource-mask' }]);
    return { kind: 'replace-raster', beforeLayer: layer, afterLayer: layer, previewLayer: { ...layer, id: shadow }, afterRaw: [tile(after)] };
  };
  return { raster, masks, writes, disposed, bridge, make, isCurrent: () => current,
    failWrite: (id: string) => { failWrite = id; }, failDispose: (id: string) => { failDispose = id; }, stale: () => { current = false; } };
}

describe('private native stage replacement resources', () => {
  it('keeps exact source pixels and masks separate from the preview and replays raw before and after', () => {
    const h = harness(), delta = h.make('source', 'shadow', [0.1234, -0.01, 0.95, 0], [0.02, 0.8, 0.3, 0], true);
    const sourceBefore = clone(h.raster.get('source')!), sourceMask = clone(h.masks.get('source')!);
    const tx = createNativeStageReplacementTransaction(h.bridge, [delta], h.isCurrent);
    expect(tx.prepare()).toBe(true);
    expect(h.writes).toEqual(['shadow']);
    expect(rawTextureTilesEqual(h.raster.get('source')!, sourceBefore)).toBe(true);
    expect(rawTextureTilesEqual(h.masks.get('shadow')!, sourceMask)).toBe(true);
    expect(rawTextureTilesEqual(h.raster.get('shadow')!, delta.afterRaw)).toBe(true);
    (delta.afterRaw[0]!.data as Float32Array).fill(7);
    expect(tx.verifyBefore()).toBe(true);
    tx.applyForward(); expect(tx.verifyAfter()).toBe(true);
    expect(Array.from(h.raster.get('source')![0]!.data)).toEqual(Array.from(tile([0.02, 0.8, 0.3, 0]).data));
    tx.applyBackward(); expect(tx.verifyBefore()).toBe(true);
    tx.applyForward(); expect(tx.verifyAfter()).toBe(true);
    expect(tx.releasePreview()).toBe(true);
    expect(h.raster.has('source')).toBe(true);
    expect(rawTextureTilesEqual(h.masks.get('source')!, sourceMask)).toBe(true);
    expect(tx.retire()).toBe(true); expect(tx.retainedBytes).toBe(0);
  });
  it('compensates an earlier committed write when a later write fails', () => {
    const h = harness(), a = h.make('a', 'preview-a', [0.1, 0.2, 0.3, 1], [0.3, 0.2, 0.1, 1]), b = h.make('b', 'preview-b', [0, 0, 0, 1], [1, 1, 1, 1]);
    const tx = createNativeStageReplacementTransaction(h.bridge, [a, b], h.isCurrent);
    expect(tx.prepare()).toBe(true); h.failWrite('b');
    expect(() => tx.applyForward()).toThrow('injected write failure');
    expect(tx.verifyBefore()).toBe(true);
    expect(h.writes.slice(-3)).toEqual(['a', 'b', 'a']);
  });
  it('refuses stale preparation and keeps failed preview cleanup charged until retried', () => {
    const h = harness(), delta = h.make('source', 'shadow', [0, 0, 0, 1], [1, 1, 1, 1]);
    const stale = createNativeStageReplacementTransaction(h.bridge, [delta], h.isCurrent);
    h.stale(); expect(stale.prepare()).toBe(false); expect(h.writes).toEqual([]);
    const tx = createNativeStageReplacementTransaction(h.bridge, [delta], () => true);
    expect(tx.prepare()).toBe(true); h.failDispose('shadow');
    const bytes = tx.retainedBytes;
    expect(tx.releasePreview()).toBe(false); expect(tx.retire()).toBe(false); expect(tx.retainedBytes).toBe(bytes);
    h.failDispose(''); expect(tx.releasePreview()).toBe(true); expect(tx.retire()).toBe(true);
  });
  it('replays after the admission currentness callback is revoked', () => {
    const h = harness(), delta = h.make('source', 'shadow', [0, 0, 0, 1], [1, 1, 1, 1]);
    let calls = 0;
    const tx = createNativeStageReplacementTransaction(h.bridge, [delta], () => { calls++; return h.isCurrent(); });
    expect(tx.prepare()).toBe(true);
    const admissionCalls = calls; h.stale();
    tx.applyForward(); tx.applyBackward();
    expect(tx.verifyBefore()).toBe(true); expect(calls).toBe(admissionCalls);
  });
  it('refuses replay when a retained source mask changes', () => {
    const h = harness(), delta = h.make('source', 'shadow', [0, 0, 0, 1], [1, 1, 1, 1], true);
    const tx = createNativeStageReplacementTransaction(h.bridge, [delta], h.isCurrent);
    expect(tx.prepare()).toBe(true);
    h.masks.get('source')![0]!.data[0] = 0;
    expect(tx.verifyBefore()).toBe(false);
    expect(() => tx.applyForward()).toThrow('predecessor changed');
    expect(h.writes).toEqual(['shadow']);
  });
  it('copies bridge capture buffers before retaining them', () => {
    const h = harness(), delta = h.make('source', 'shadow', [0.1, 0.2, 0.3, 0], [0.9, 0.8, 0.7, 0]);
    h.bridge.captureDrawableTiles = (id, kind) => (kind === 'layer' ? h.raster : h.masks).get(id)!;
    const tx = createNativeStageReplacementTransaction(h.bridge, [delta], h.isCurrent);
    expect(tx.prepare()).toBe(true);
    h.raster.get('source')![0]!.data.fill(1);
    expect(tx.verifyBefore()).toBe(false);
    expect(() => tx.applyForward()).toThrow('predecessor changed');
  });
  it('rechecks source lifetime after shadow duplication before any pixel write', () => {
    const h = harness(), delta = h.make('source', 'shadow', [0, 0, 0, 1], [1, 1, 1, 1]);
    const duplicate = h.bridge.duplicateLayer;
    h.bridge.duplicateLayer = (source, target) => { duplicate(source, target); h.stale(); };
    const tx = createNativeStageReplacementTransaction(h.bridge, [delta], h.isCurrent);
    expect(tx.prepare()).toBe(false); expect(h.writes).toEqual([]);
    expect(h.raster.has('source')).toBe(true); expect(tx.releasePreview()).toBe(true); expect(tx.retire()).toBe(true);
  });
  it('handles the addition-only transaction without tile bridge capabilities', () => {
    const tx = createNativeStageReplacementTransaction({} as LayerResourceBridge, [], () => true);
    expect(tx.prepare()).toBe(true); expect(tx.verifyBefore()).toBe(true);
    expect(() => { tx.applyForward(); tx.applyBackward(); }).not.toThrow();
    expect(tx.releasePreview()).toBe(true); expect(tx.retire()).toBe(true);
  });
});
