import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { Compositor } from './Compositor';

function harness(native = true, edited = false) {
  const texture = { width: native ? 8000 : 2000, height: native ? 6000 : 1500 };
  const full = { width: 8000, height: 6000 };
  const composite = vi.fn(() => ({ texture: full }));
  const read = vi.fn().mockResolvedValue({ width: 256, height: 256, data: new Uint8Array(256 * 256 * 4) });
  const compositor = Object.assign(Object.create(Compositor.prototype), {
    resources: { getTexture: () => texture }, cachedComposite: null, pendingDirty: null,
    previewTargetSizes: new Map([['photo', { width: 8000, height: 6000 }]]),
    composite, readback: { readTextureRegionSrgbAsync: read }, isContextLost: () => false,
  }) as Compositor;
  const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 8000, height: 6000 });
  const document = createDocument({ name: 'Photo', width: 8000, height: 6000,
    layers: [{ ...layer, opacity: edited ? 0.5 : 1 }] });
  return { compositor, texture, full, composite, read, document };
}

describe('native export regional readback', () => {
  it('reads a plain native photo without allocating a full float composite', async () => {
    const h = harness();
    const rect = { x: 100, y: 200, w: 256, h: 256 };
    const signal = new AbortController().signal;
    const raw = { width: 2, height: 1, data: new Uint8Array([200, 100, 37, 0, 200, 100, 37, 1]) };
    h.read.mockResolvedValueOnce(raw);
    const result = await h.compositor.readCompositeRegionPixelsSrgbAsync(h.document, rect, signal);
    expect(result?.data).toEqual(new Uint8Array([0, 0, 0, 0, 200, 100, 37, 1]));
    expect(h.composite).not.toHaveBeenCalled();
    expect(h.read).toHaveBeenCalledWith(h.texture, 8000, 6000, rect, false, signal, undefined);
  });
  it.each([[false, false], [true, true]])('composites when native=%s and edited=%s', async (native, edited) => {
    const h = harness(native, edited);
    await h.compositor.readCompositeRegionPixelsSrgbAsync(h.document, { x: 0, y: 0, w: 128, h: 128 });
    expect(h.composite).toHaveBeenCalledOnce();
    expect(h.read.mock.calls[0]![0]).toBe(h.full);
  });
  it('does no GPU work for a canceled request', async () => {
    const h = harness();
    const controller = new AbortController(); controller.abort();
    expect(await h.compositor.readCompositeRegionPixelsSrgbAsync(h.document, { x: 0, y: 0, w: 128, h: 128 }, controller.signal)).toBeNull();
    expect(h.read).not.toHaveBeenCalled();
    expect(h.composite).not.toHaveBeenCalled();
  });
});
