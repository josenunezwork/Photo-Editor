import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ResourceManager } from '@/engine/ResourceManager';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { decodeBlobToSrgbBitmap, decodeToLayer } from './open';

/**
 * The decision these tests own is narrow and load-bearing: an unscaled source
 * that declares no colour transform must reach the GPU as the straight-alpha
 * bitmap the browser decoded, with no Canvas2D surface in between. Everything
 * else — a profiled source, a resized one — must keep the normalized path,
 * because a wrong colour transform is a worse defect than premultiplication.
 */

class FakeImageElement {
  decoding = '';
  naturalHeight = 3;
  naturalWidth = 15;
  onerror: (() => void) | null = null;
  onload: (() => void) | null = null;

  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }
}

class FakeBitmap {
  readonly close = vi.fn();

  constructor(readonly width = 15, readonly height = 3) {}
}

function webp(chunks: [string, number[]][]): Uint8Array {
  const body: number[] = [...'WEBP'].map((character) => character.charCodeAt(0));

  for (const [type, payload] of chunks) {
    body.push(...[...type].map((character) => character.charCodeAt(0)));
    body.push(payload.length & 255, payload.length >> 8 & 255, payload.length >> 16 & 255, payload.length >>> 24);
    body.push(...payload);
    if (payload.length % 2 === 1) body.push(0);
  }

  return Uint8Array.from([
    ...[...'RIFF'].map((character) => character.charCodeAt(0)),
    body.length & 255, body.length >> 8 & 255, body.length >> 16 & 255, body.length >>> 24,
    ...body,
  ]);
}

const transparentWebp = webp([['VP8L', [1, 2, 3, 4]]]);
const profiledWebp = webp([['VP8X', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]], ['ICCP', [1, 2, 3, 4]], ['VP8L', [1, 2, 3, 4]]]);

function webpFile(bytes: Uint8Array): File {
  return new File([uint8ArrayToArrayBuffer(bytes)], 'sweep.webp', { type: 'image/webp' });
}

function resourcesStub(): ResourceManager {
  return { createLayerSourceTexture: vi.fn(), dispose: vi.fn(), disposeAll: vi.fn() } as unknown as ResourceManager;
}

function stubBrowser(): { createElement: ReturnType<typeof vi.fn>; bitmap: FakeBitmap; drawImage: ReturnType<typeof vi.fn> } {
  const bitmap = new FakeBitmap();
  const drawImage = vi.fn();
  const createElement = vi.fn(() => ({ getContext: () => ({ drawImage }), height: 0, width: 0 }));
  vi.stubGlobal('Image', FakeImageElement);
  vi.stubGlobal('ImageBitmap', FakeBitmap);
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL: vi.fn() });
  vi.stubGlobal('document', { createElement });
  return { createElement, bitmap, drawImage };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('straight-alpha import of transparent interchange formats', () => {
  it('uploads an unscaled untagged WebP without a Canvas2D normalization pass', async () => {
    const { createElement, bitmap } = stubBrowser();
    const upload = vi.fn();

    await decodeToLayer(webpFile(transparentWebp), resourcesStub(), upload, { x: 0, y: 0 });

    expect(upload).toHaveBeenCalledWith(expect.any(String), bitmap);
    expect(createElement).not.toHaveBeenCalled();
    // Skipping the canvas must not skip the release: the bitmap is still the
    // caller's to close once the upload has consumed it.
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('keeps the normalization pass for a WebP that embeds an ICC profile', async () => {
    const { createElement, bitmap, drawImage } = stubBrowser();
    const upload = vi.fn();

    await decodeToLayer(webpFile(profiledWebp), resourcesStub(), upload, { x: 0, y: 0 });

    expect(createElement).toHaveBeenCalledWith('canvas');
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 15, 3);
    expect(upload).not.toHaveBeenCalledWith(expect.any(String), bitmap);
  });

  it('keeps the normalization pass for a resized source, whose resampling is separately lossy', async () => {
    const { createElement } = stubBrowser();

    await decodeToLayer(webpFile(transparentWebp), resourcesStub(), vi.fn(), { x: 0, y: 0 }, { maxTextureSize: 8 });

    expect(createElement).toHaveBeenCalledWith('canvas');
  });

  it('returns an archive-owned untagged bitmap unchanged, and normalizes a profiled one', async () => {
    const { createElement, bitmap } = stubBrowser();

    await expect(decodeBlobToSrgbBitmap(new Blob([uint8ArrayToArrayBuffer(transparentWebp)]))).resolves.toBe(bitmap);
    expect(createElement).not.toHaveBeenCalled();

    await decodeBlobToSrgbBitmap(new Blob([uint8ArrayToArrayBuffer(profiledWebp)]));
    expect(createElement).toHaveBeenCalledWith('canvas');
  });
});
