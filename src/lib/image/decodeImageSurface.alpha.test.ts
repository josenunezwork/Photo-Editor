import { afterEach, describe, expect, it, vi } from 'vitest';

import { embedPngIccProfile, webpSrgbProfileParts } from '@/lib/export/metadata';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { srgbIccProfile } from '@/lib/export/srgbProfile';
import { pngChunk } from '@/test/pngFixtures';
import { extractColorProfileFromBytes } from './colorProfile';
import { decodeImageSurface } from './decodeImageSurface';

/** Minimal valid VP8L 1x1 lossless WebP (untagged, declaresNoColorTransform === true). */
const MINIMAL_UNTAGGED_WEBP = Uint8Array.from(Buffer.from(
  'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
  'base64',
));

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function pngWithGama(width: number, height: number, data: Uint8Array): Uint8Array {
  const plain = encodeRgba8PngFastBytes({ width, height, data });
  const gamaPayload = new Uint8Array(4);
  new DataView(gamaPayload.buffer).setUint32(0, 45_455, false);
  const gama = Uint8Array.from(pngChunk('gAMA', gamaPayload));
  return concatBytes([plain.subarray(0, 33), gama, plain.subarray(33)]);
}

function makeFakeCanvasEnv(expectedRgba: Uint8Array) {
  const contextOptions: Array<Record<string, unknown> | undefined> = [];
  const canvases: Array<{ width: number; height: number; transferred: boolean }> = [];
  const getImageDataSpy = vi.fn((_x: number, _y: number, width: number, height: number) => ({
    width,
    height,
    data: new Uint8ClampedArray(expectedRgba),
  }));
  const transferSpy = vi.fn(() => ({ width: 2, height: 1, close: vi.fn(), kind: 'transferred' }));
  const bitmapClose = vi.fn();

  class FakeOffscreenCanvas {
    width: number;
    height: number;
    transferred = false;

    constructor(width: number, height: number) {
      this.width = width;
      this.height = height;
      canvases.push(this);
    }

    getContext(kind: string, options?: Record<string, unknown>) {
      if (kind !== '2d') return null;
      contextOptions.push(options);
      return {
        drawImage: vi.fn(),
        getImageData: getImageDataSpy,
      };
    }

    transferToImageBitmap() {
      this.transferred = true;
      return transferSpy();
    }
  }

  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2, height: 1, close: bitmapClose })));
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);

  return { contextOptions, canvases, getImageDataSpy, transferSpy, bitmapClose };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('decodeImageSurface straight-alpha sRGB normalization', () => {
  const straightPixels = Uint8Array.of(240, 235, 225, 64, 180, 120, 60, 128);

  it('reads straight-alpha pixels and clears OffscreenCanvas for a PNG carrying GIMPshop sRGB iCCP', async () => {
    const env = makeFakeCanvasEnv(straightPixels);
    const plain = encodeRgba8PngFastBytes({ width: 2, height: 1, data: straightPixels });
    const profiledPng = await embedPngIccProfile(plain, srgbIccProfile(), 'sRGB');
    expect(extractColorProfileFromBytes(profiledPng)).toMatchObject({ container: 'png', summary: { source: 'embedded' } });
    const file = new File([profiledPng as Uint8Array<ArrayBuffer>], 'exported-cutout.png', { type: 'image/png' });

    const payload = await decodeImageSurface({ file, width: 2, height: 1, resized: false, preview: false }, profiledPng);

    expect('pixels' in payload).toBe(true);
    if (!('pixels' in payload)) throw new Error('expected straight pixels payload');
    expect(payload.pixels).toEqual({ width: 2, height: 1, data: straightPixels });
    expect(env.contextOptions).toEqual([{ colorSpace: 'srgb', alpha: true }]);
    expect(env.getImageDataSpy).toHaveBeenCalledExactlyOnceWith(0, 0, 2, 1);
    expect(env.transferSpy).not.toHaveBeenCalled();
    expect(env.bitmapClose).toHaveBeenCalledOnce();
    expect(env.canvases[0]?.width).toBe(0);
    expect(env.canvases[0]?.height).toBe(0);
  });

  it('reads straight-alpha pixels and clears OffscreenCanvas for a gAMA-tagged PNG', async () => {
    const env = makeFakeCanvasEnv(straightPixels);
    const gamaPng = pngWithGama(2, 1, straightPixels);
    const file = new File([gamaPng as Uint8Array<ArrayBuffer>], 'gama-cutout.png', { type: 'image/png' });

    const payload = await decodeImageSurface({ file, width: 2, height: 1, resized: false, preview: false }, gamaPng);

    expect('pixels' in payload).toBe(true);
    if (!('pixels' in payload)) throw new Error('expected straight pixels payload');
    expect(payload.pixels.data).toEqual(straightPixels);
    expect(env.contextOptions).toEqual([{ colorSpace: 'srgb', alpha: true }]);
    expect(env.transferSpy).not.toHaveBeenCalled();
    expect(env.canvases[0]?.width).toBe(0);
    expect(env.canvases[0]?.height).toBe(0);
  });

  it('reads straight-alpha pixels and clears OffscreenCanvas for a WebP carrying an ICCP chunk', async () => {
    const env = makeFakeCanvasEnv(straightPixels);
    const profiledWebp = concatBytes(webpSrgbProfileParts(MINIMAL_UNTAGGED_WEBP, srgbIccProfile()));
    const file = new File([profiledWebp as Uint8Array<ArrayBuffer>], 'cutout.webp', { type: 'image/webp' });

    const payload = await decodeImageSurface({ file, width: 2, height: 1, resized: false, preview: false }, profiledWebp);

    expect('pixels' in payload).toBe(true);
    if (!('pixels' in payload)) throw new Error('expected straight pixels payload');
    expect(payload.pixels.data).toEqual(straightPixels);
    expect(env.contextOptions).toEqual([{ colorSpace: 'srgb', alpha: true }]);
    expect(env.getImageDataSpy).toHaveBeenCalledExactlyOnceWith(0, 0, 2, 1);
    expect(env.transferSpy).not.toHaveBeenCalled();
    expect(env.canvases[0]?.width).toBe(0);
    expect(env.canvases[0]?.height).toBe(0);
  });

  it('keeps the fast alpha:false transferToImageBitmap path for JPEG', async () => {
    const env = makeFakeCanvasEnv(straightPixels);
    const jpegBytes = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9);
    const file = new File([jpegBytes as Uint8Array<ArrayBuffer>], 'photo.jpg', { type: 'image/jpeg' });

    const payload = await decodeImageSurface({ file, width: 2, height: 1, resized: false, preview: false }, jpegBytes);

    expect('bitmap' in payload).toBe(true);
    expect(env.contextOptions).toEqual([{ colorSpace: 'srgb', alpha: false }]);
    expect(env.transferSpy).toHaveBeenCalledOnce();
    expect(env.getImageDataSpy).not.toHaveBeenCalled();
    expect(env.bitmapClose).toHaveBeenCalledOnce();
  });

  it('keeps untagged WebP on the zero-copy createImageBitmap path without touching OffscreenCanvas', async () => {
    const env = makeFakeCanvasEnv(straightPixels);
    const file = new File([MINIMAL_UNTAGGED_WEBP as Uint8Array<ArrayBuffer>], 'plain.webp', { type: 'image/webp' });

    const payload = await decodeImageSurface({ file, width: 2, height: 1, resized: false, preview: false }, MINIMAL_UNTAGGED_WEBP);

    expect('bitmap' in payload).toBe(true);
    expect(env.canvases).toHaveLength(0);
    expect(env.getImageDataSpy).not.toHaveBeenCalled();
    expect(env.transferSpy).not.toHaveBeenCalled();
  });
});
