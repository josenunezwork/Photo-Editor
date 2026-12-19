import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { Compositor } from './Compositor';

function harness(native = true, edited = false) {
  const texture = { width: native ? 8000 : 2000, height: native ? 6000 : 1500 };
  const full = { width: 8000, height: 6000 };
  let exactActive = false;
  const exactDuringComposite: boolean[] = [];
  const composite = vi.fn(() => {
    exactDuringComposite.push(exactActive);
    return { texture: full };
  });
  const withExactSpatialOps = vi.fn(<T,>(fn: () => T): T => {
    exactActive = true;
    try { return fn(); } finally { exactActive = false; }
  });
  const read = vi.fn().mockResolvedValue({ width: 256, height: 256, data: new Uint8Array(256 * 256 * 4) });
  const readFull = vi.fn().mockResolvedValue({ width: 8000, height: 6000, data: new Uint8Array(4) });
  const compositor = Object.assign(Object.create(Compositor.prototype), {
    resources: { getTexture: () => texture }, cachedComposite: null, pendingDirty: null,
    previewTargetSizes: new Map([['photo', { width: 8000, height: 6000 }]]),
    composite,
    withExactSpatialOps,
    readback: { readTextureRegionSrgbAsync: read, readTextureSrgbAsync: readFull },
    isContextLost: () => false,
  }) as Compositor;
  const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 8000, height: 6000 });
  const document = createDocument({ name: 'Photo', width: 8000, height: 6000,
    layers: [{ ...layer, opacity: edited ? 0.5 : 1 }] });
  return { compositor, texture, full, composite, withExactSpatialOps, exactDuringComposite, read, readFull, document };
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

describe('pipelined full-document async readback', () => {
  it('runs exactSpatialOps synchronously around composite() before submitting one pipelined readTextureSrgbAsync', async () => {
    const h = harness(true, true);
    const signal = new AbortController().signal;
    let exactAtAsyncSubmit = false;
    h.readFull.mockImplementationOnce(async () => {
      // Exact mode must already be restored once composite() finished before the first await.
      exactAtAsyncSubmit = h.withExactSpatialOps.mock.calls.length === 1 && h.exactDuringComposite[0] === true;
      return { width: 8000, height: 6000, data: new Uint8Array([12, 34, 56, 255]) };
    });

    const result = await h.compositor.readCompositePixelsSrgbAsync(h.document, signal, { exactSpatialOps: true });
    expect(result?.data).toEqual(new Uint8Array([12, 34, 56, 255]));
    expect(h.withExactSpatialOps).toHaveBeenCalledTimes(1);
    expect(h.composite).toHaveBeenCalledTimes(1);
    expect(h.exactDuringComposite).toEqual([true]);
    expect(exactAtAsyncSubmit).toBe(true);
    expect(h.readFull).toHaveBeenCalledTimes(1);
    expect(h.readFull).toHaveBeenCalledWith(h.full, 8000, 6000, false, signal);
  });

  it('uses the direct single-layer fast path and clears hidden RGB at zero alpha', async () => {
    const h = harness(true, false);
    const signal = new AbortController().signal;
    h.readFull.mockResolvedValueOnce({ width: 2, height: 1, data: new Uint8Array([255, 0, 255, 0, 40, 80, 120, 200]) });

    const result = await h.compositor.readCompositePixelsSrgbAsync(h.document, signal, { exactSpatialOps: true });
    expect(result?.data).toEqual(new Uint8Array([0, 0, 0, 0, 40, 80, 120, 200]));
    expect(h.composite).not.toHaveBeenCalled();
    expect(h.withExactSpatialOps).not.toHaveBeenCalled();
    expect(h.readFull).toHaveBeenCalledWith(h.texture, 8000, 6000, false, signal);
  });

  it('returns null without GPU work when already aborted', async () => {
    const h = harness(true, true);
    const controller = new AbortController();
    controller.abort();
    expect(await h.compositor.readCompositePixelsSrgbAsync(h.document, controller.signal, { exactSpatialOps: true })).toBeNull();
    expect(h.composite).not.toHaveBeenCalled();
    expect(h.readFull).not.toHaveBeenCalled();
  });
});
