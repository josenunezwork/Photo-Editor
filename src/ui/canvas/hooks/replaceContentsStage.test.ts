import { describe, expect, it, vi } from 'vitest';
import { createRasterLayer } from '@/model/Layer';
import { carryHidingMask, hiddenSide, outlinedThing, standInPlace } from './replaceContentsCutOut';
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

describe('swapping the thing in a cut-out', () => {
  it('stands the new thing on the old feet at the old height, and what hid the old one hides it at the same place', () => {
    const target = createRasterLayer({ name: 'Product', width: 10, height: 20, offset: { x: 100, y: 50 }, hasMask: true });
    // Something stands in front of the right half of the old thing, which fills its picture: photo columns 105 to 109.
    const mask = { width: 10, height: 20, data: new Uint8Array(10 * 20 * 4).map((_, at) => (at >> 2) % 10 < 5 ? 255 : 0) };
    const old = { x: 0, y: 0, w: 10, h: 20 }, next = { w: 40, h: 40 }, side = hiddenSide(target, mask, old);
    expect(side).toBe(1);
    // The new thing is wider, inside a wide photo: it grows to the free side.
    const place = standInPlace(target, old, next, { x: 10, y: 10, w: 20, h: 20 }, side);
    expect(place).toMatchObject({ size: { w: 40, h: 40 }, offset: { x: 80, y: 40 } });
    const carried = carryHidingMask(target, mask, next, place);
    expect([90, 104, 105, 109].map((x) => carried[(60 - 40) * 40 + x - 80])).toEqual([1, 1, 0, 0]);
  });

  it('takes an outline for a cut-out, and leaves a circle, a fade and a hidden side alone', () => {
    const find = (cover: (x: number, y: number) => number) => outlinedThing(40, 40, (at) => cover(at % 40, Math.floor(at / 40)), true);
    const chair = (x: number, y: number) => (x >= 10 && x < 30 && y >= 5 && y < 30) || (x >= 10 && x < 14 && y < 36 && y >= 5) ? 1 : 0;
    expect(find(chair)).toEqual({ x: 10, y: 5, w: 20, h: 31 });
    expect(find((x, y) => (x - 19.5) ** 2 + (y - 19.5) ** 2 < 225 ? 1 : 0)).toBeNull();
    expect(find((x) => x / 39)).toBeNull();
    expect(find((x, y) => x > 25 + y / 8 ? 0 : 1)).toBeNull();
  });
});
