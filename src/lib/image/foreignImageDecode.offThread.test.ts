/**
 * The decode worker's HEIC job must answer with exactly what the page used to work out from the
 * stand-in PNG, and the open path must hand a HEIC to the worker instead of decoding it in place.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { extractColorProfileFromBytes } from './colorProfile';
import { FOREIGN_BITMAP_WORKER_GRACE_MS, type ImageDecodeRequest } from './decodeWorkerClient';
import { extractImageDensityFromBytes } from './density';
import { decodePngPixels } from './pngDecoder';

const surfaceRequests = vi.hoisted(() => [] as { request: ImageDecodeRequest; bytes: Uint8Array }[]);
vi.mock('./decodeImageSurface', () => ({
  decodeImageSurface: async (request: ImageDecodeRequest, bytes: Uint8Array) => {
    surfaceRequests.push({ request, bytes });
    return { bitmap: { converted: true } };
  },
}));

const { decodeForeignImageForOpen, decodeForeignImageToPngFile, decodeHeic, standInPngHeader } = await import('./foreignImageDecode');

const heic = (name: string) => new File([new Uint8Array(readFileSync(resolve(import.meta.dirname, '../../../tests/fixtures/formats', name)))], name, { lastModified: 5 });
const bytesOf = async (file: File) => new Uint8Array(await file.arrayBuffer());
const standInPng = async (name: string) => bytesOf(await decodeForeignImageToPngFile(heic(name), 'heic'));

afterEach(() => {
  surfaceRequests.length = 0;
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('the decode worker HEIC job', () => {
  it('answers an unprofiled photo with the pixels the PNG route read back', async () => {
    const reply = await decodeForeignImageForOpen({ foreign: 'surface', file: heic('heic.heic') });
    if (!('pixels' in reply)) throw new Error('expected pixels');
    expect(reply.pixels).toEqual(await decodePngPixels(await standInPng('heic.heic')));
    expect(reply.foreign).toEqual({ width: 64, height: 48, iccProfile: null });
    expect(surfaceRequests).toHaveLength(0);
  });

  it('converts a profiled photo through the same tagged PNG and decode step', async () => {
    const png = await standInPng('heic-display-p3.heic');
    const reply = await decodeForeignImageForOpen({ foreign: 'surface', file: heic('heic-display-p3.heic') });
    expect(reply).toMatchObject({ bitmap: { converted: true }, foreign: { width: 64, height: 48 } });
    expect('foreign' in reply && reply.foreign.iccProfile).toEqual(extractColorProfileFromBytes(png).data);
    expect(surfaceRequests).toHaveLength(1);
    const [{ request, bytes }] = surfaceRequests as [typeof surfaceRequests[number]];
    expect(bytes).toEqual(png);
    expect(await bytesOf(request.file)).toEqual(png);
    expect(request).toMatchObject({ width: 64, height: 48, resized: false, preview: false });
  });

  it('answers with the stand-in PNG when asked for it, when the photo exceeds the texture limit, and for profiled pixels', async () => {
    for (const [name, request] of [
      ['heic.heic', { foreign: 'png' }],
      ['heic.heic', { foreign: 'surface', maxTextureSize: 48 }],
      ['heic-display-p3.heic', { foreign: 'pixels' }],
    ] as const) {
      const reply = await decodeForeignImageForOpen({ ...request, file: heic(name) });
      if (!('png' in reply)) throw new Error('expected the PNG');
      expect(reply).toMatchObject({ width: 64, height: 48 });
      expect(reply.png).toMatchObject({ name, type: 'image/png', lastModified: 5 });
      expect(await bytesOf(reply.png)).toEqual(await standInPng(name));
    }
    const fits = await decodeForeignImageForOpen({ foreign: 'surface', file: heic('heic.heic'), maxTextureSize: 64 });
    expect('pixels' in fits).toBe(true);
    const plain = await decodeForeignImageForOpen({ foreign: 'pixels', file: heic('heic.heic') });
    expect('pixels' in plain && plain.pixels.data).toEqual((await decodeHeic(await bytesOf(heic('heic.heic')))).data);
  });

  it.each(['heic.heic', 'heic-display-p3.heic'])('reads the same profile and density from the one-pixel stand-in as from the full PNG of %s', async (name) => {
    const png = await standInPng(name);
    const header = await standInPngHeader(extractColorProfileFromBytes(png).data);
    expect(extractColorProfileFromBytes(header)).toEqual(extractColorProfileFromBytes(png));
    expect(extractImageDensityFromBytes(header)).toBe(extractImageDensityFromBytes(png));
  });
});

describe('opening a HEIC on the page', () => {
  it.each(['heic.heic', 'heic-display-p3.heic'])('decodes %s in the worker, never on the page, and opens what the PNG route gave', async (name) => {
    const file = heic(name);
    const png = await standInPng(name);
    const reply = await decodeForeignImageForOpen({ foreign: 'surface', file });
    const posted: unknown[] = [];
    const terminated = vi.fn();
    class DecodeWorker {
      onmessage?: (event: { data: unknown }) => void;
      terminate = terminated;
      postMessage(message: unknown) { posted.push(message); queueMicrotask(() => this.onmessage?.({ data: reply })); }
    }
    class FakeImageData { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} }
    vi.stubGlobal('Worker', DecodeWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.stubGlobal('ImageData', FakeImageData);
    vi.stubGlobal('document', {});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const decoderLoadedOnPage = vi.fn();
    vi.resetModules();
    vi.doMock('libheif-js/libheif-wasm/libheif-bundle.mjs', () => ({ default: () => { decoderLoadedOnPage(); throw new Error('decoded on the page'); } }));
    try {
      const { openImageFile } = await import('./open');
      const opened = await openImageFile(file);
      expect(posted).toEqual([{ foreign: 'surface', file }]);
      expect(decoderLoadedOnPage).not.toHaveBeenCalled();
      // A bitmap made in the worker dies with it, so that worker is kept until the caller has had time to upload.
      expect(terminated).toHaveBeenCalledTimes(name === 'heic.heic' ? 1 : 0);
      vi.advanceTimersByTime(FOREIGN_BITMAP_WORKER_GRACE_MS);
      expect(terminated).toHaveBeenCalledOnce();
      const profile = extractColorProfileFromBytes(png);
      expect(opened).toMatchObject({
        width: 64, height: 48, originalWidth: 64, originalHeight: 48, name: name.replace('.heic', ''), resized: false,
        dpi: extractImageDensityFromBytes(png), embeddedColorProfile: profile.data, colorProfile: profile.summary,
        sourceProvenance: { original: { name, byteSize: file.size } },
      });
      if (name === 'heic.heic') {
        expect(opened.pixels).toEqual(await decodePngPixels(png));
        expect(opened.bitmap).toBeInstanceOf(FakeImageData);
      } else {
        expect(opened.pixels).toBeUndefined();
        expect(opened.bitmap).toEqual({ converted: true });
      }
    } finally {
      vi.doUnmock('libheif-js/libheif-wasm/libheif-bundle.mjs');
      vi.useRealTimers();
    }
  });
});
