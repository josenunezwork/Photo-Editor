import { describe, expect, it, vi } from 'vitest';

import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';

import { Compositor } from './Compositor';
import type { Texture } from './gl/texture';

const GL = {
  ACTIVE_TEXTURE: 0x84e0,
  CLAMP_TO_EDGE: 0x812f,
  COLOR_ATTACHMENT0: 0x8ce0,
  COLOR_BUFFER_BIT: 0x4000,
  CONDITION_SATISFIED: 0x911c,
  CURRENT_PROGRAM: 0x8b8d,
  FRAMEBUFFER: 0x8d40,
  FRAMEBUFFER_BINDING: 0x8ca6,
  FRAMEBUFFER_COMPLETE: 0x8cd5,
  NEAREST: 0x2600,
  NO_ERROR: 0,
  R8: 0x8229,
  RED: 0x1903,
  RGBA: 0x1908,
  RGBA8: 0x8058,
  SCISSOR_BOX: 0x0c10,
  SCISSOR_TEST: 0x0c11,
  SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
  TEXTURE0: 0x84c0,
  TEXTURE_2D: 0x0de1,
  TEXTURE_BINDING_2D: 0x8069,
  TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_MIN_FILTER: 0x2801,
  TEXTURE_WRAP_S: 0x2802,
  TEXTURE_WRAP_T: 0x2803,
  TIMEOUT_EXPIRED: 0x911b,
  UNPACK_ALIGNMENT: 0x0cf5,
  UNSIGNED_BYTE: 0x1401,
  VIEWPORT: 0x0ba2,
} as const;

function createMockAsyncCompositor(options?: {
  readonly gpuVerifyResult?: boolean;
  readonly stallPerSubUploadMs?: number;
}) {
  let activeTexture: number = GL.TEXTURE0;
  let framebuffer: WebGLFramebuffer | null = null;
  let program: WebGLProgram | null = null;
  let scissorEnabled = false;
  let scissor: [number, number, number, number] = [0, 0, 16, 16];
  let viewport: [number, number, number, number] = [0, 0, 16, 16];
  const subUploads: Array<{ yOffset: number; height: number; format?: number }> = [];
  let nowMs = 100;
  const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowMs);

  const gl = {
    ...GL,
    activeTexture: vi.fn((unit: number) => {
      activeTexture = unit;
    }),
    bindFramebuffer: vi.fn((_target: number, next: WebGLFramebuffer | null) => {
      framebuffer = next;
    }),
    bindTexture: vi.fn(),
    checkFramebufferStatus: vi.fn(() => GL.FRAMEBUFFER_COMPLETE),
    clear: vi.fn(),
    clearColor: vi.fn(),
    createFramebuffer: vi.fn(() => ({ label: 'fbo' }) as unknown as WebGLFramebuffer),
    createTexture: vi.fn(() => ({ label: 'upload-tex' }) as unknown as WebGLTexture),
    deleteFramebuffer: vi.fn(),
    deleteTexture: vi.fn(),
    disable: vi.fn((cap: number) => {
      if (cap === GL.SCISSOR_TEST) scissorEnabled = false;
    }),
    enable: vi.fn((cap: number) => {
      if (cap === GL.SCISSOR_TEST) scissorEnabled = true;
    }),
    fenceSync: vi.fn(() => ({}) as WebGLSync),
    framebufferTexture2D: vi.fn(),
    getBufferSubData: vi.fn(),
    getError: vi.fn(() => GL.NO_ERROR),
    getParameter: vi.fn((parameter: number) => {
      if (parameter === GL.ACTIVE_TEXTURE) return activeTexture;
      if (parameter === GL.FRAMEBUFFER_BINDING) return framebuffer;
      if (parameter === GL.CURRENT_PROGRAM) return program;
      if (parameter === GL.TEXTURE_BINDING_2D) return null;
      if (parameter === GL.VIEWPORT) return new Int32Array(viewport);
      if (parameter === GL.SCISSOR_BOX) return new Int32Array(scissor);
      if (parameter === GL.UNPACK_ALIGNMENT) return 4;
      return null;
    }),
    isContextLost: vi.fn(() => false),
    isEnabled: vi.fn((cap: number) => cap === GL.SCISSOR_TEST && scissorEnabled),
    pixelStorei: vi.fn(),
    scissor: vi.fn((x: number, y: number, w: number, h: number) => {
      scissor = [x, y, w, h];
    }),
    texImage2D: vi.fn(),
    texParameteri: vi.fn(),
    texSubImage2D: vi.fn((_target: number, _level: number, _x: number, y: number, _w: number, h: number, format: number) => {
      subUploads.push({ yOffset: y, height: h, format });
      nowMs += options?.stallPerSubUploadMs ?? 5;
    }),
    useProgram: vi.fn((next: WebGLProgram | null) => {
      program = next;
    }),
    viewport: vi.fn((x: number, y: number, w: number, h: number) => {
      viewport = [x, y, w, h];
    }),
  } as unknown as WebGL2RenderingContext;

  const textures = new Map<string, Texture>();
  const masks = new Map<string, Texture>();
  const verifyTextureMatchesUploadRgba8Async = vi.fn(async () => options?.gpuVerifyResult ?? true);
  const verifyMaskMatchesUploadAlpha8Async = vi.fn(async () => options?.gpuVerifyResult ?? true);
  const disposeLayerResource = vi.fn((layerId: string) => {
    textures.delete(layerId);
    masks.delete(layerId);
  });
  const deleteMaskResource = vi.fn((layerId: string) => {
    masks.delete(layerId);
  });
  const bumpLayerSourceRevision = vi.fn();
  const invalidate = vi.fn();

  const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
    bumpLayerSourceRevision,
    convertProgram: {
      setUniform: vi.fn(),
      use: vi.fn(),
    },
    deleteMaskResource,
    disposeLayerResource,
    disposed: false,
    gl,
    invalidate,
    quad: {
      drawFullscreen: vi.fn(),
    },
    readback: {
      verifyMaskMatchesUploadAlpha8Async,
      verifyTextureMatchesUploadRgba8Async,
    },
    resources: {
      createLayerSourceTexture: vi.fn((layer: { id: string; size: { w: number; h: number } }) => {
        const tex = {
          handle: { label: layer.id } as unknown as WebGLTexture,
          height: layer.size.h,
          width: layer.size.w,
        } as unknown as Texture;
        textures.set(layer.id, tex);
        return tex;
      }),
      createMaskTexture: vi.fn((layerId: string, width: number, height: number) => {
        let storageMutationGeneration = 0;
        const maskTex = {
          handle: { label: `${layerId}-mask` } as unknown as WebGLTexture,
          height,
          get storageMutationGeneration() {
            return storageMutationGeneration;
          },
          uploadSubPixels: vi.fn((xOffset: number, yOffset: number, w: number, h: number, data: ArrayBufferView, format: number, type: number) => {
            storageMutationGeneration += 1;
            gl.texSubImage2D(GL.TEXTURE_2D, 0, xOffset, yOffset, w, h, format, type, data);
          }),
          width,
        } as unknown as Texture;
        masks.set(layerId, maskTex);
        return maskTex;
      }),
      ensureLayerSourceTexture: vi.fn((layer: { id: string; size: { w: number; h: number } }) => {
        const existing = textures.get(layer.id);
        if (existing) return existing;
        const tex = {
          handle: { label: layer.id } as unknown as WebGLTexture,
          height: layer.size.h,
          width: layer.size.w,
        } as unknown as Texture;
        textures.set(layer.id, tex);
        return tex;
      }),
      getMask: vi.fn((layerId: string) => masks.get(layerId) ?? null),
      getTexture: vi.fn((layerId: string) => textures.get(layerId) ?? null),
    },
    sourceRevisions: new Map<string, number>(),
  }) as unknown as Compositor;

  return {
    bumpLayerSourceRevision,
    compositor,
    deleteMaskResource,
    disposeLayerResource,
    invalidate,
    masks,
    perfSpy,
    subUploads,
    textures,
    verifyMaskMatchesUploadAlpha8Async,
    verifyTextureMatchesUploadRgba8Async,
  };
}

describe('Compositor async checked layer installation', () => {
  it('uploads large rasters in row bands, yields to the event loop, and verifies GPU residency without full CPU readback', async () => {
    const harness = createMockAsyncCompositor({ gpuVerifyResult: true, stallPerSubUploadMs: 9 });
    try {
      const layer = createRasterLayer({ id: 'keep-layer', name: 'Engine Keep', width: 32, height: 300 });
      const pixels = new Uint8Array(32 * 300 * 4).fill(180);
      const progress: number[] = [];
      let macrotaskRanMidInstall = false;
      setTimeout(() => {
        if (harness.subUploads.length > 0 && harness.subUploads.length < 5) {
          macrotaskRanMidInstall = true;
        }
      }, 0);

      const ok = await harness.compositor.installLayerPixelsCheckedAsync(layer, 32, 300, pixels, {
        stripRows: 64,
        onProgress: (value) => progress.push(value),
      });

      expect(ok).toBe(true);
      expect(macrotaskRanMidInstall).toBe(true);
      expect(harness.subUploads.map(({ yOffset, height }) => ({ yOffset, height }))).toEqual([
        { yOffset: 0, height: 64 },
        { yOffset: 64, height: 64 },
        { yOffset: 128, height: 64 },
        { yOffset: 192, height: 64 },
        { yOffset: 256, height: 44 },
      ]);
      expect(harness.verifyTextureMatchesUploadRgba8Async).toHaveBeenCalledTimes(1);
      expect(harness.bumpLayerSourceRevision).toHaveBeenCalledExactlyOnceWith('keep-layer');
      expect(harness.disposeLayerResource).not.toHaveBeenCalled();
      expect(progress.at(-1)).toBe(1);
    } finally {
      harness.perfSpy.mockRestore();
    }
  });

  it('fails closed and disposes partial resources when GPU residency verification rejects', async () => {
    const harness = createMockAsyncCompositor({ gpuVerifyResult: false });
    try {
      const layer = createRasterLayer({ id: 'bad-layer', name: 'Corrupt', width: 16, height: 16 });
      const pixels = new Uint8Array(16 * 16 * 4);
      const ok = await harness.compositor.installLayerPixelsCheckedAsync(layer, 16, 16, pixels);

      expect(ok).toBe(false);
      expect(harness.bumpLayerSourceRevision).not.toHaveBeenCalled();
      expect(harness.disposeLayerResource).toHaveBeenCalledExactlyOnceWith('bad-layer');
      expect(harness.textures.has('bad-layer')).toBe(false);
    } finally {
      harness.perfSpy.mockRestore();
    }
  });

  it('fails closed and cleans up when aborted mid-upload', async () => {
    const harness = createMockAsyncCompositor({ gpuVerifyResult: true, stallPerSubUploadMs: 10 });
    try {
      const abort = new AbortController();
      const layer = createRasterLayer({ id: 'aborted-layer', name: 'Aborted', width: 16, height: 200 });
      const pixels = new Uint8Array(16 * 200 * 4);
      setTimeout(() => abort.abort(), 0);

      const ok = await harness.compositor.installLayerPixelsCheckedAsync(layer, 16, 200, pixels, {
        signal: abort.signal,
        stripRows: 64,
      });

      expect(ok).toBe(false);
      expect(harness.bumpLayerSourceRevision).not.toHaveBeenCalled();
      expect(harness.disposeLayerResource).toHaveBeenCalledExactlyOnceWith('aborted-layer');
    } finally {
      harness.perfSpy.mockRestore();
    }
  });
});

describe('Compositor async checked installs superseded mid-flight', () => {
  it('leaves a source another owner installed under the same id while the upload was yielding', async () => {
    const harness = createMockAsyncCompositor({ gpuVerifyResult: true, stallPerSubUploadMs: 10 });
    try {
      const layer = createRasterLayer({ id: 'retried-layer', name: 'Retried', width: 16, height: 200 });
      const replacement = { handle: {}, height: 200, width: 16 } as unknown as Texture;
      // A cancel-and-retry owner swaps in its own finished source during the first yield.
      setTimeout(() => harness.textures.set('retried-layer', replacement), 0);

      const ok = await harness.compositor.installLayerPixelsCheckedAsync(layer, 16, 200, new Uint8Array(16 * 200 * 4), { stripRows: 64 });

      expect(ok).toBe(false);
      expect(harness.textures.get('retried-layer')).toBe(replacement);
      expect(harness.disposeLayerResource).not.toHaveBeenCalled();
      expect(harness.bumpLayerSourceRevision).not.toHaveBeenCalled();
    } finally {
      harness.perfSpy.mockRestore();
    }
  });

  it('leaves a mask another owner installed under the same id while the upload was yielding', async () => {
    const harness = createMockAsyncCompositor({ gpuVerifyResult: true, stallPerSubUploadMs: 10 });
    try {
      const layer = createAdjustmentLayer({ id: 'retried-mask', name: 'Retried Mask', width: 16, height: 200, effects: [] });
      layer.hasMask = true;
      const replacement = { handle: {}, height: 200, width: 16 } as unknown as Texture;
      setTimeout(() => harness.masks.set('retried-mask', replacement), 0);

      const ok = await harness.compositor.installLayerMaskCheckedAsync(layer, 16, 200, new Uint8Array(16 * 200).fill(90), { stripRows: 64 });

      expect(ok).toBe(false);
      expect(harness.masks.get('retried-mask')).toBe(replacement);
      expect(harness.textures.has('retried-mask')).toBe(true);
      expect(harness.deleteMaskResource).not.toHaveBeenCalled();
      expect(harness.disposeLayerResource).not.toHaveBeenCalled();
      expect(harness.invalidate).not.toHaveBeenCalled();
    } finally {
      harness.perfSpy.mockRestore();
    }
  });
});

describe('Compositor async checked mask installation', () => {
  it('uploads masks in bottom-up row bands, yields to the event loop, and verifies GPU mask residency without full CPU readback', async () => {
    const harness = createMockAsyncCompositor({ gpuVerifyResult: true, stallPerSubUploadMs: 5 });
    try {
      const layer = createAdjustmentLayer({ id: 'mask-layer', name: 'Blur Background', width: 17, height: 200, effects: [] });
      layer.hasMask = true;
      const alpha8 = Uint8Array.from({ length: 17 * 200 }, (_, index) => index % 256);
      let macrotaskRanMidInstall = false;
      setTimeout(() => {
        if (harness.subUploads.length > 0 && harness.subUploads.length < 8) {
          macrotaskRanMidInstall = true;
        }
      }, 0);

      const ok = await harness.compositor.installLayerMaskCheckedAsync(layer, 17, 200, alpha8, {
        stripRows: 64,
      });

      expect(ok).toBe(true);
      expect(macrotaskRanMidInstall).toBe(true);
      expect(harness.subUploads.filter((u) => u.format === GL.RED)).toEqual([
        { yOffset: 0, height: 64, format: GL.RED },
        { yOffset: 64, height: 64, format: GL.RED },
        { yOffset: 128, height: 64, format: GL.RED },
        { yOffset: 192, height: 8, format: GL.RED },
      ]);
      expect(harness.subUploads.filter((u) => u.format === GL.RGBA)).toEqual([
        { yOffset: 136, height: 64, format: GL.RGBA },
        { yOffset: 72, height: 64, format: GL.RGBA },
        { yOffset: 8, height: 64, format: GL.RGBA },
        { yOffset: 0, height: 8, format: GL.RGBA },
      ]);
      expect(harness.verifyMaskMatchesUploadAlpha8Async).toHaveBeenCalledTimes(1);
      expect(harness.invalidate).toHaveBeenCalledTimes(1);
      expect(harness.disposeLayerResource).not.toHaveBeenCalled();
    } finally {
      harness.perfSpy.mockRestore();
    }
  });

  it('fails closed and disposes partial resources when GPU mask residency verification rejects', async () => {
    const harness = createMockAsyncCompositor({ gpuVerifyResult: false });
    try {
      const layer = createAdjustmentLayer({ id: 'bad-mask', name: 'Corrupt Mask', width: 16, height: 16, effects: [] });
      layer.hasMask = true;
      const alpha8 = new Uint8Array(16 * 16).fill(128);
      const ok = await harness.compositor.installLayerMaskCheckedAsync(layer, 16, 16, alpha8);

      expect(ok).toBe(false);
      expect(harness.invalidate).not.toHaveBeenCalled();
      expect(harness.disposeLayerResource).toHaveBeenCalledExactlyOnceWith('bad-mask');
      expect(harness.textures.has('bad-mask')).toBe(false);
      expect(harness.masks.has('bad-mask')).toBe(false);
    } finally {
      harness.perfSpy.mockRestore();
    }
  });

  it('fails closed and cleans up when aborted mid-mask-upload', async () => {
    const harness = createMockAsyncCompositor({ gpuVerifyResult: true, stallPerSubUploadMs: 6 });
    try {
      const abort = new AbortController();
      const layer = createAdjustmentLayer({ id: 'aborted-mask', name: 'Aborted Mask', width: 16, height: 200, effects: [] });
      layer.hasMask = true;
      const alpha8 = new Uint8Array(16 * 200).fill(90);
      setTimeout(() => abort.abort(), 0);

      const ok = await harness.compositor.installLayerMaskCheckedAsync(layer, 16, 200, alpha8, {
        signal: abort.signal,
        stripRows: 64,
      });

      expect(ok).toBe(false);
      expect(harness.invalidate).not.toHaveBeenCalled();
      expect(harness.disposeLayerResource).toHaveBeenCalledExactlyOnceWith('aborted-mask');
    } finally {
      harness.perfSpy.mockRestore();
    }
  });
});
