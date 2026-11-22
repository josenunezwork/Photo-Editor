import { describe, expect, it, vi } from 'vitest';

import { getTexImageSourceSize, Texture } from './texture';

function fakeGl(): WebGL2RenderingContext {
  return {
    CLAMP_TO_EDGE: 0x812f,
    NEAREST: 0x2600,
    NONE: 0,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    UNSIGNED_BYTE: 0x1401,
    activeTexture: vi.fn(),
    bindTexture: vi.fn(),
    createTexture: vi.fn(() => Object.freeze({}) as WebGLTexture),
    deleteTexture: vi.fn(),
    pixelStorei: vi.fn(),
    texImage2D: vi.fn(),
    texParameteri: vi.fn(),
    texSubImage2D: vi.fn(),
  } as unknown as WebGL2RenderingContext;
}

describe('Texture storage mutation generation', () => {
  it('reads bitmap dimensions without DOM video elements', () => {
    vi.stubGlobal('HTMLVideoElement', undefined);
    try {
      const bitmap = { width: 1600, height: 1200 } as ImageBitmap;
      expect(getTexImageSourceSize(bitmap)).toEqual({ width: 1600, height: 1200 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('advances for every storage write and effective resize, but not sampling-only changes', () => {
    const gl = fakeGl();
    const texture = new Texture(gl, {
      width: 1,
      height: 1,
      internalFormat: gl.RGBA8,
      format: gl.RGBA,
      type: gl.UNSIGNED_BYTE,
      filter: gl.NEAREST,
      wrap: gl.CLAMP_TO_EDGE,
    });

    expect(texture.storageMutationGeneration).toBe(0);
    texture.uploadImage({ width: 2, height: 2 } as TexImageSource);
    expect(texture.storageMutationGeneration).toBe(1);
    texture.uploadPixels(new Uint8Array(16));
    expect(texture.storageMutationGeneration).toBe(2);
    texture.uploadSubPixels(0, 0, 1, 1, new Uint8Array(4));
    expect(texture.storageMutationGeneration).toBe(3);
    texture.resize(2, 2);
    expect(texture.storageMutationGeneration).toBe(3);
    texture.resize(3, 2);
    expect(texture.storageMutationGeneration).toBe(4);
    texture.setFilter(0x2601);
    expect(texture.storageMutationGeneration).toBe(4);
    texture.destroy();
    expect(texture.storageMutationGeneration).toBe(5);
  });

  it('keeps mutation and dimension state runtime-private and rejects forged own-property shadows', () => {
    const gl = fakeGl();
    const originalHandle = Object.freeze({ original: true }) as unknown as WebGLTexture;
    vi.mocked(gl.createTexture).mockReturnValueOnce(originalHandle);
    const texture = new Texture(gl, {
      width: 1,
      height: 1,
      internalFormat: gl.RGBA8,
      format: gl.RGBA,
      type: gl.UNSIGNED_BYTE,
    });
    expect(Object.isExtensible(texture)).toBe(false);
    expect(() => Object.assign(texture, {
      storageMutationGenerationValue: Number.MAX_SAFE_INTEGER,
      width: 99,
      height: 99,
      handle: Object.freeze({ forged: true }),
      internalFormat: 0,
      format: 0,
      type: 0,
      filter: 0,
      wrap: 0,
    })).toThrow();
    texture.uploadPixels(new Uint8Array(4));
    expect(texture.storageMutationGeneration).toBe(1);
    expect(texture.width).toBe(1);
    expect(texture.height).toBe(1);
    expect(texture.handle).toBe(originalHandle);
    expect(texture.internalFormat).toBe(gl.RGBA8);
    expect(texture.format).toBe(gl.RGBA);
    expect(texture.type).toBe(gl.UNSIGNED_BYTE);
  });
});

it('uses a video’s native size and accepts bitmap dimensions without DOM globals', () => {
  expect(getTexImageSourceSize({ videoWidth: 640, videoHeight: 480, width: 320, height: 240 } as HTMLVideoElement))
    .toEqual({ width: 640, height: 480 });
  expect(getTexImageSourceSize({ width: 64, height: 32 } as ImageBitmap)).toEqual({ width: 64, height: 32 });
});
