import { describe, expect, it, vi } from 'vitest';
import { createRasterLayer } from '@/model/Layer';
import { Compositor } from './Compositor';

const layer = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 2, height: 1 }), hasMask: true };
function engine(state: { mask?: object; lost?: boolean; paged?: boolean }) {
  return Object.assign(Object.create(Compositor.prototype) as object, {
    disposed: false,
    isContextLost: () => state.lost === true,
    resources: { getMask: () => state.mask ?? null, isLayerResourcePaged: () => state.paged === true },
    readMaskPixelsSrgb: vi.fn(() => state.mask ? { width: 2, height: 1, data: new Uint8Array(8).fill(7) } : null),
  }) as unknown as Compositor;
}

describe('saving a layer whose mask is gone', () => {
  it('stores the layer as it is drawn, without a mask', () => {
    const compositor = engine({});
    expect(compositor.maskIsGone(layer)).toBe(true);
    expect(compositor.readMaskPixelsForSave(layer)).toEqual({ width: 2, height: 1, data: new Uint8Array(8).fill(255) });
    expect(compositor.readMaskPixelsForSave({ ...layer, maskProperties: { inverted: true } })?.data).toEqual(new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255]));
  });

  it('stores the real mask while there is one', () => {
    expect(engine({ mask: {} }).readMaskPixelsForSave(layer)?.data[0]).toBe(7);
    expect(engine({}).maskIsGone({ ...layer, hasMask: false })).toBe(false);
  });

  it.each([{ lost: true }, { paged: true }])('never makes one up while the real mask can still return (%j)', state => {
    expect(engine(state).maskIsGone(layer)).toBe(false);
    expect(engine(state).readMaskPixelsForSave(layer)).toBeNull();
  });
});
