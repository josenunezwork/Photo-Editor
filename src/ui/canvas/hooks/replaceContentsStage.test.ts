import { describe, expect, it, vi } from 'vitest';
import { createRasterLayer } from '@/model/Layer';
import { stageReplaceContents } from './replaceContentsStage';

const raw = (width: number, height: number, role: 'resource-color' | 'resource-mask', value: number) => ({
  version: 1, role, width, height, origin: 'webgl-lower-left', storage: 'rgba8', data: new Uint8Array(width * height * 4).fill(value),
} as const);

function fixture() {
  const layer = createRasterLayer({ name: 'Product', width: 4, height: 4, hasMask: true });
  const before = { id: layer.id, source: raw(4, 4, 'resource-color', 17), mask: raw(4, 4, 'resource-mask', 83) };
  const resources = new Map<string, typeof before>([[layer.id, before]]);
  const compositor = {
    layerResourceAbsent: (id: string) => !resources.has(id),
    installLayerPixelsChecked: vi.fn((staged: typeof layer, w: number, h: number, pixels: Uint8Array) => {
      resources.set(staged.id, { id: staged.id, source: { ...raw(w, h, 'resource-color', 0), data: pixels.slice() }, mask: null as never });
      return true;
    }),
    layerResourceMatches: (id: string, w: number, h: number) => resources.get(id)?.source.width === w && resources.get(id)?.source.height === h,
    restoreLayerResourceSnapshotChecked: vi.fn((snapshot: typeof before) => { resources.set(snapshot.id, snapshot); }),
    resampleDrawableToLayer: vi.fn((id: string, kind: 'layer' | 'mask', _rect: unknown, w: number, h: number) => {
      const current = resources.get(id)!;
      resources.set(id, kind === 'mask' ? { ...current, mask: raw(w, h, 'resource-mask', 41) } : { ...current, source: raw(w, h, 'resource-color', 17) });
    }),
    captureLayerResourceSnapshot: (id: string) => resources.get(id) ?? null,
    disposeLayerResource: vi.fn((id: string) => { resources.delete(id); }),
  };
  return { layer, before, resources, compositor };
}

describe('replacement staging', () => {
  it('stages source and resized mask separately without modifying the live resource', () => {
    const { layer, before, resources, compositor } = fixture();
    const pixels = new Uint8Array(2 * 2 * 4).fill(9);
    const after = stageReplaceContents(compositor as never, layer, before as never,
      { pixels: { width: 2, height: 2, data: pixels } } as never, 2, 2, () => {});
    expect(after.id).toBe(layer.id);
    expect(after.source.data).toEqual(pixels);
    expect(after.mask?.data).toEqual(new Uint8Array(16).fill(41));
    expect(resources.get(layer.id)).toBe(before);
    expect([...resources.keys()]).toEqual([layer.id]);
    expect(compositor.resampleDrawableToLayer.mock.calls.map(call => call[1])).toEqual(['mask']);
  });

  it('does not touch the live resource when staging fails, and releases both stages', () => {
    const { layer, before, resources, compositor } = fixture();
    compositor.resampleDrawableToLayer.mockImplementationOnce(() => { throw new Error('mask failed'); });
    expect(() => stageReplaceContents(compositor as never, layer, before as never,
      { pixels: { width: 2, height: 2, data: new Uint8Array(16) } } as never, 2, 2, () => {})).toThrow('mask failed');
    expect(resources.get(layer.id)).toBe(before);
    expect([...resources.keys()]).toEqual([layer.id]);
    expect(compositor.disposeLayerResource).toHaveBeenCalledTimes(2);
  });

  it('checks ownership again after disposing the stage', () => {
    const { layer, before, resources, compositor } = fixture();
    let owns = true;
    const dispose = compositor.disposeLayerResource;
    dispose.mockImplementation((id) => { resources.delete(id); owns = false; });
    expect(() => stageReplaceContents(compositor as never, layer, before as never,
      { pixels: { width: 4, height: 4, data: new Uint8Array(64) } } as never, 4, 4,
      () => { if (!owns) throw new Error('owner changed'); })).toThrow('owner changed');
    expect(resources.get(layer.id)).toBe(before);
  });

  it('attempts to release every stage when one cleanup fails', () => {
    const { layer, before, resources, compositor } = fixture();
    compositor.disposeLayerResource.mockImplementationOnce((id) => { resources.delete(id); throw new Error('cleanup failed'); });
    expect(() => stageReplaceContents(compositor as never, layer, before as never,
      { pixels: { width: 2, height: 2, data: new Uint8Array(16) } } as never, 2, 2, () => {})).toThrow('could not be released');
    expect(compositor.disposeLayerResource).toHaveBeenCalledTimes(2);
    expect(resources.get(layer.id)).toBe(before);
  });

});
