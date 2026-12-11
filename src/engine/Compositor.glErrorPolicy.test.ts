import { afterEach, describe, expect, it, vi } from 'vitest';

import { createRasterLayer } from '@/model/Layer';

import { Compositor } from './Compositor';
import { discardStaleGlErrors, setGlPerCallErrorChecks } from './gl/glErrorPolicy';
import type { Texture } from './gl/texture';

const GL = {
  ACTIVE_TEXTURE: 0x84e0, CLAMP_TO_EDGE: 0x812f, COLOR_ATTACHMENT0: 0x8ce0, COLOR_BUFFER_BIT: 0x4000,
  CURRENT_PROGRAM: 0x8b8d, FRAMEBUFFER: 0x8d40, FRAMEBUFFER_BINDING: 0x8ca6, FRAMEBUFFER_COMPLETE: 0x8cd5,
  NEAREST: 0x2600, NO_ERROR: 0, R8: 0x8229, RED: 0x1903, RGBA: 0x1908, RGBA8: 0x8058, SCISSOR_BOX: 0x0c10,
  SCISSOR_TEST: 0x0c11, TEXTURE0: 0x84c0, TEXTURE_2D: 0x0de1, TEXTURE_BINDING_2D: 0x8069, TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_MIN_FILTER: 0x2801, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803, UNPACK_ALIGNMENT: 0x0cf5,
  UNSIGNED_BYTE: 0x1401, VIEWPORT: 0x0ba2,
} as const;
const OUT_OF_MEMORY = 0x0505;
const INVALID_OPERATION = 0x0502;

/** A mocked compositor whose GL error queue is scripted: `queue` holds pending flags, `getError` pops one. */
function harness(options: { readonly failAllocation?: boolean; readonly failBand?: number; readonly lost?: () => boolean } = {}) {
  const queue: number[] = [];
  let lost = false;
  let nowMs = 100;
  let bands = 0;
  const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  const gl = {
    ...GL,
    activeTexture: vi.fn(), bindFramebuffer: vi.fn(), bindTexture: vi.fn(),
    checkFramebufferStatus: vi.fn(() => GL.FRAMEBUFFER_COMPLETE), clear: vi.fn(), clearColor: vi.fn(),
    createFramebuffer: vi.fn(() => ({}) as WebGLFramebuffer), createTexture: vi.fn(() => ({}) as WebGLTexture),
    deleteFramebuffer: vi.fn(), deleteTexture: vi.fn(), disable: vi.fn(), enable: vi.fn(),
    fenceSync: vi.fn(() => ({}) as WebGLSync), framebufferTexture2D: vi.fn(), getBufferSubData: vi.fn(),
    getError: vi.fn(() => queue.shift() ?? GL.NO_ERROR),
    getParameter: vi.fn((parameter: number) => {
      if (parameter === GL.VIEWPORT || parameter === GL.SCISSOR_BOX) return new Int32Array([0, 0, 16, 16]);
      if (parameter === GL.ACTIVE_TEXTURE) return GL.TEXTURE0;
      if (parameter === GL.UNPACK_ALIGNMENT) return 4;
      return null;
    }),
    isContextLost: vi.fn(() => options.lost?.() ?? lost),
    isEnabled: vi.fn(() => false), pixelStorei: vi.fn(), scissor: vi.fn(), texImage2D: vi.fn(), texParameteri: vi.fn(),
    texSubImage2D: vi.fn(() => {
      bands += 1;
      if (options.failBand === bands) queue.push(INVALID_OPERATION);
      nowMs += 9;
    }),
    useProgram: vi.fn(), viewport: vi.fn(),
  } as unknown as WebGL2RenderingContext;

  const textures = new Map<string, Texture>();
  const masks = new Map<string, Texture>();
  const disposeLayerResource = vi.fn((id: string) => { textures.delete(id); masks.delete(id); });
  const bumpLayerSourceRevision = vi.fn();
  const createLayerSourceTexture = vi.fn((layer: { id: string; size: { w: number; h: number } }) => {
    if (options.failAllocation) queue.push(OUT_OF_MEMORY);
    const texture = { handle: {} as WebGLTexture, width: layer.size.w, height: layer.size.h, storageMutationGeneration: 0 } as unknown as Texture;
    textures.set(layer.id, texture);
    return texture;
  });
  const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
    bumpLayerSourceRevision,
    convertProgram: { setUniform: vi.fn(), use: vi.fn() },
    disposeLayerResource,
    disposed: false,
    gl,
    invalidate: vi.fn(),
    layerResourceWitnesses: new WeakMap(),
    quad: { drawFullscreen: vi.fn() },
    // Verifies that never notice a failed allocation: only the batch boundary can.
    readback: {
      verifyInstalledMatchesUploadRgba8Sync: vi.fn(() => true),
      verifyTextureMatchesUploadRgba8Async: vi.fn(async () => true),
    },
    resources: {
      createLayerSourceTexture,
      getMask: vi.fn((id: string) => masks.get(id) ?? null),
      getMaskGeneration: vi.fn(() => 0),
      getTexture: vi.fn((id: string) => textures.get(id) ?? null),
    },
    sourceRevisions: new Map<string, number>(),
  }) as unknown as Compositor;
  return {
    compositor, gl, queue, textures, disposeLayerResource, bumpLayerSourceRevision, perfSpy,
    setLost: (value: boolean) => { lost = value; },
    getErrorCalls: () => (gl.getError as unknown as { mock: { calls: unknown[] } }).mock.calls.length,
  };
}

afterEach(() => {
  setGlPerCallErrorChecks(null);
  vi.restoreAllMocks();
});

describe('Compositor GL error policy', () => {
  it('runs witness checks without a single getError call in production', () => {
    setGlPerCallErrorChecks(false);
    const h = harness();
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 8, height: 8 });
    h.textures.set(layer.id, { width: 8, height: 8, storageMutationGeneration: 0 } as unknown as Texture);
    // A pending error from unrelated work must not be consumed or reported by a witness.
    h.queue.push(INVALID_OPERATION);
    const witness = h.compositor.captureLayerResourceWitness(layer.id, 8, 8);
    expect(witness).not.toBeNull();
    for (let index = 0; index < 20; index += 1) expect(h.compositor.layerResourceWitnessMatches(witness!)).toBe(true);
    expect(h.compositor.layerResourceMatches(layer.id, 8, 8)).toBe(true);
    expect(h.getErrorCalls()).toBe(0);
    expect(h.queue).toEqual([INVALID_OPERATION]);
  });

  it('keeps the per-call witness check in dev builds', () => {
    setGlPerCallErrorChecks(true);
    const h = harness();
    h.textures.set('layer', { width: 8, height: 8, storageMutationGeneration: 0 } as unknown as Texture);
    const witness = h.compositor.captureLayerResourceWitness('layer', 8, 8);
    expect(witness).not.toBeNull();
    h.queue.push(INVALID_OPERATION);
    expect(h.compositor.layerResourceWitnessMatches(witness!)).toBe(false);
    expect(h.getErrorCalls()).toBe(2);
  });

  it('witness still fails on context loss in production', () => {
    setGlPerCallErrorChecks(false);
    const h = harness();
    h.textures.set('layer', { width: 8, height: 8, storageMutationGeneration: 0 } as unknown as Texture);
    const witness = h.compositor.captureLayerResourceWitness('layer', 8, 8);
    h.setLost(true);
    expect(h.compositor.layerResourceWitnessMatches(witness!)).toBe(false);
    expect(h.compositor.captureLayerResourceWitness('layer', 8, 8)).toBeNull();
  });

  for (const dev of [false, true]) {
    const mode = dev ? 'dev' : 'production';

    it(`falls back when an allocation reports OUT_OF_MEMORY only at the batch boundary (${mode}, sync)`, () => {
      setGlPerCallErrorChecks(dev);
      const h = harness({ failAllocation: true });
      const layer = createRasterLayer({ id: 'text', name: 'Text', width: 4, height: 4 });
      expect(h.compositor.installLayerPixelsChecked(layer, 4, 4, new Uint8Array(64))).toBe(false);
      expect(h.disposeLayerResource).toHaveBeenCalledWith('text');
      expect(h.bumpLayerSourceRevision).not.toHaveBeenCalled();
      expect(h.textures.has('text')).toBe(false);
    });

    it(`falls back when an allocation reports OUT_OF_MEMORY only at the batch boundary (${mode}, async)`, async () => {
      setGlPerCallErrorChecks(dev);
      const h = harness({ failAllocation: true });
      const layer = createRasterLayer({ id: 'keep', name: 'Keep', width: 16, height: 300 });
      expect(await h.compositor.installLayerPixelsCheckedAsync(layer, 16, 300, new Uint8Array(16 * 300 * 4), { stripRows: 64 })).toBe(false);
      expect(h.disposeLayerResource).toHaveBeenCalledWith('keep');
      expect(h.bumpLayerSourceRevision).not.toHaveBeenCalled();
    });

    it(`does not blame a stale error from an earlier caller on the next install (${mode})`, async () => {
      setGlPerCallErrorChecks(dev);
      const h = harness();
      h.queue.push(INVALID_OPERATION, OUT_OF_MEMORY);
      const layer = createRasterLayer({ id: 'text', name: 'Text', width: 4, height: 4 });
      expect(h.compositor.installLayerPixelsChecked(layer, 4, 4, new Uint8Array(64))).toBe(true);
      h.queue.push(INVALID_OPERATION);
      const big = createRasterLayer({ id: 'keep', name: 'Keep', width: 16, height: 300 });
      expect(await h.compositor.installLayerPixelsCheckedAsync(big, 16, 300, new Uint8Array(16 * 300 * 4), { stripRows: 64 })).toBe(true);
    });

    it(`does not let another caller's start drain swallow a band error across a yield (${mode})`, async () => {
      setGlPerCallErrorChecks(dev);
      const h = harness({ failBand: 1 });
      // Another operation starting during the first yield drains the queue, as installs now do.
      setTimeout(() => discardStaleGlErrors(h.gl), 0);
      const layer = createRasterLayer({ id: 'keep', name: 'Keep', width: 16, height: 300 });
      expect(await h.compositor.installLayerPixelsCheckedAsync(layer, 16, 300, new Uint8Array(16 * 300 * 4), { stripRows: 64 })).toBe(false);
      expect(h.disposeLayerResource).toHaveBeenCalledWith('keep');
    });
  }

  it('asks getError a handful of times per install in production, not once per band', async () => {
    setGlPerCallErrorChecks(false);
    const h = harness();
    const layer = createRasterLayer({ id: 'keep', name: 'Keep', width: 16, height: 1024 });
    expect(await h.compositor.installLayerPixelsCheckedAsync(layer, 16, 1024, new Uint8Array(16 * 1024 * 4), { stripRows: 64 })).toBe(true);
    // 16 bands, a yield after each: start drain + one boundary per yield + conversion + final residency.
    const production = h.getErrorCalls();
    setGlPerCallErrorChecks(true);
    const d = harness();
    const devLayer = createRasterLayer({ id: 'keep', name: 'Keep', width: 16, height: 1024 });
    expect(await d.compositor.installLayerPixelsCheckedAsync(devLayer, 16, 1024, new Uint8Array(16 * 1024 * 4), { stripRows: 64 })).toBe(true);
    expect(production).toBeLessThan(d.getErrorCalls());
  });

  it('refuses an install on a lost context without draining', () => {
    setGlPerCallErrorChecks(false);
    const h = harness();
    h.setLost(true);
    const layer = createRasterLayer({ id: 'text', name: 'Text', width: 4, height: 4 });
    expect(h.compositor.installLayerPixelsChecked(layer, 4, 4, new Uint8Array(64))).toBe(false);
    expect(h.getErrorCalls()).toBe(0);
  });
});
