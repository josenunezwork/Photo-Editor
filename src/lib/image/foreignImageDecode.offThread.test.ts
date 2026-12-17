/**
 * The decode worker's HEIC job must answer with exactly what the page used to work out from the
 * stand-in PNG, and the open path must hand a HEIC to the worker instead of decoding it in place.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadColourWasm } from '@/../scripts/marketplaceBatch/colourWasm';
import { COLOUR_WASM_SHA256 } from '@/../scripts/marketplaceBatch/decode';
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

afterEach(async () => {
  surfaceRequests.length = 0;
  (await import('./iccTransformWasm')).setIccTransformWasmSourceForTests(null);
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('the decode worker HEIC job', () => {
  it('falls back to the stand-in PNG route when the lazy iccTransformWasm chunk fails to load', async () => {
    vi.resetModules();
    vi.doMock('./iccTransformWasm', () => { throw new Error('Failed to fetch dynamically imported module'); });
    try {
      const { decodeForeignImageForOpen: open } = await import('./foreignImageDecode');
      const reply = await open({ foreign: 'surface', file: heic('heic-display-p3.heic') });
      expect(reply).toMatchObject({ bitmap: { converted: true }, foreign: { width: 64, height: 48 } });
      expect(surfaceRequests).toHaveLength(1);
    } finally {
      vi.doUnmock('./iccTransformWasm');
    }
  });

  it('answers an unprofiled photo with the pixels the PNG route read back', async () => {
    const reply = await decodeForeignImageForOpen({ foreign: 'surface', file: heic('heic.heic') });
    if (!('pixels' in reply)) throw new Error('expected pixels');
    expect(reply.pixels).toEqual(await decodePngPixels(await standInPng('heic.heic')));
    expect(reply.foreign).toEqual({ width: 64, height: 48, iccProfile: null });
    expect(surfaceRequests).toHaveLength(0);
  });

  it('converts a profiled photo in place via icc_transform.wasm without encoding a stand-in PNG', async () => {
    const { iccTransformWasmCalls } = await import('./iccTransformWasm');
    const raw = await decodeHeic(await bytesOf(heic('heic-display-p3.heic')));
    const expected = new Uint8Array(raw.data);
    expect(loadColourWasm(COLOUR_WASM_SHA256)!.transformRgba8(raw.iccProfile!, expected)).toBe(true);
    const png = await standInPng('heic-display-p3.heic');
    const callsBefore = iccTransformWasmCalls();

    const reply = await decodeForeignImageForOpen({ foreign: 'surface', file: heic('heic-display-p3.heic') });
    if (!('pixels' in reply)) throw new Error('expected pixels');
    expect(iccTransformWasmCalls()).toBe(callsBefore + 1);
    expect(reply.pixels).toEqual({ width: 64, height: 48, data: expected });
    expect(reply.foreign.iccProfile).toEqual(extractColorProfileFromBytes(png).data);
    expect(surfaceRequests).toHaveLength(0);

    // `foreign: 'pixels'` also converts in place via WASM rather than returning a PNG.
    const pxReply = await decodeForeignImageForOpen({ foreign: 'pixels', file: heic('heic-display-p3.heic') });
    if (!('pixels' in pxReply)) throw new Error('expected pixels');
    expect(pxReply.pixels).toEqual({ width: 64, height: 48, data: expected });
    expect(surfaceRequests).toHaveLength(0);
  });

  it('falls back to the tagged PNG and decode step when icc_transform.wasm is unavailable', async () => {
    const { setIccTransformWasmSourceForTests } = await import('./iccTransformWasm');
    setIccTransformWasmSourceForTests(async () => { throw new Error('offline'); });
    const png = await standInPng('heic-display-p3.heic');
    const reply = await decodeForeignImageForOpen({ foreign: 'surface', file: heic('heic-display-p3.heic') });
    expect(reply).toMatchObject({ bitmap: { converted: true }, foreign: { width: 64, height: 48 } });
    expect('foreign' in reply && reply.foreign.iccProfile).toEqual(extractColorProfileFromBytes(png).data);
    expect(surfaceRequests).toHaveLength(1);
    const [{ request, bytes }] = surfaceRequests as [typeof surfaceRequests[number]];
    expect(bytes).toEqual(png);
    expect(await bytesOf(request.file)).toEqual(png);
    expect(request).toMatchObject({ width: 64, height: 48, resized: false, preview: false });

    const pxFallback = await decodeForeignImageForOpen({ foreign: 'pixels', file: heic('heic-display-p3.heic') });
    if (!('png' in pxFallback)) throw new Error('expected the PNG fallback');
    expect(await bytesOf(pxFallback.png)).toEqual(png);
  });

  it('answers with the stand-in PNG when asked for it or when the photo exceeds the texture limit', async () => {
    for (const [name, request] of [
      ['heic.heic', { foreign: 'png' }],
      ['heic-display-p3.heic', { foreign: 'png' }],
      ['heic.heic', { foreign: 'surface', maxTextureSize: 48 }],
      ['heic-display-p3.heic', { foreign: 'surface', maxTextureSize: 48 }],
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
    // Decoded before the timers are faked: decodePngPixels yields one setTimeout(0) macrotask.
    const pngPixels = await decodePngPixels(png);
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
    vi.doMock('libheif-js/libheif-wasm/libheif.js', () => ({ default: () => { decoderLoadedOnPage(); throw new Error('decoded on the page'); } }));
    try {
      const { openImageFile } = await import('./open');
      const opened = await openImageFile(file);
      expect(posted).toEqual([{ foreign: 'surface', file }]);
      expect(decoderLoadedOnPage).not.toHaveBeenCalled();
      // Both unprofiled and WASM-converted profiled HEICs return transferred pixels, so the worker exits immediately.
      expect(terminated).toHaveBeenCalledTimes(1);
      const profile = extractColorProfileFromBytes(png);
      expect(opened).toMatchObject({
        width: 64, height: 48, originalWidth: 64, originalHeight: 48, name: name.replace('.heic', ''), resized: false,
        dpi: extractImageDensityFromBytes(png), embeddedColorProfile: profile.data, colorProfile: profile.summary,
        sourceProvenance: { original: { name, byteSize: file.size } },
      });
      if (name === 'heic.heic') {
        expect(opened.pixels).toEqual(pngPixels);
        expect(opened.bitmap).toBeInstanceOf(FakeImageData);
      } else {
        const raw = await decodeHeic(await bytesOf(file));
        const expected = new Uint8Array(raw.data);
        expect(loadColourWasm(COLOUR_WASM_SHA256)!.transformRgba8(raw.iccProfile!, expected)).toBe(true);
        expect(opened.pixels).toEqual({ width: 64, height: 48, data: expected });
        expect(opened.bitmap).toBeInstanceOf(FakeImageData);
      }
    } finally {
      vi.doUnmock('libheif-js/libheif-wasm/libheif.js');
      vi.useRealTimers();
    }
  });

  it('keeps the worker alive for the grace period when a profiled HEIC falls back to a worker bitmap', async () => {
    const { setIccTransformWasmSourceForTests } = await import('./iccTransformWasm');
    setIccTransformWasmSourceForTests(async () => { throw new Error('offline'); });
    const file = heic('heic-display-p3.heic');
    const reply = await decodeForeignImageForOpen({ foreign: 'surface', file });
    const terminated = vi.fn();
    class DecodeWorker {
      onmessage?: (event: { data: unknown }) => void;
      terminate = terminated;
      postMessage() { queueMicrotask(() => this.onmessage?.({ data: reply })); }
    }
    vi.stubGlobal('Worker', DecodeWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.stubGlobal('document', {});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.resetModules();
    try {
      const { openImageFile } = await import('./open');
      const opened = await openImageFile(file);
      expect(terminated).toHaveBeenCalledTimes(0);
      vi.advanceTimersByTime(FOREIGN_BITMAP_WORKER_GRACE_MS);
      expect(terminated).toHaveBeenCalledOnce();
      expect(opened.pixels).toBeUndefined();
      expect(opened.bitmap).toEqual({ converted: true });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a profiled photo whose conversion fails part way', () => {
  const partialIccMock = () => {
    vi.resetModules();
    vi.doMock('./iccTransformWasm', () => ({
      transformIccRgba8Wasm: async (_profile: Uint8Array, rgba: Uint8Array) => {
        rgba.fill(0, 0, rgba.length >> 1);
        throw Object.assign(new Error('partial'), { name: 'IccPartialConversionError' });
      },
    }));
  };

  it('returns the original pixels, not the half-converted raster, from decodeForeignImageToSrgbPixels', async () => {
    const bytes = await bytesOf(heic('heic-display-p3.heic'));
    const clean = await decodeHeic(bytes);
    partialIccMock();
    try {
      const { decodeForeignImageToSrgbPixels } = await import('./foreignImageDecode');
      const result = await decodeForeignImageToSrgbPixels(new File([bytes], 'a.heic'));
      expect(result.width).toBe(clean.width);
      expect(Buffer.compare(Buffer.from(result.data), Buffer.from(clean.data))).toBe(0);
    } finally {
      vi.doUnmock('./iccTransformWasm');
    }
  });

  it('rejects, and returns or encodes no pixels, when the re-decode also fails', async () => {
    const bytes = await bytesOf(heic('heic-display-p3.heic'));
    let reads = 0;
    const file = new File([bytes], 'a.heic');
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => {
        reads += 1;
        if (reads > 1) throw new Error('disk gone');
        return bytes.slice().buffer;
      },
    });
    partialIccMock();
    try {
      const { decodeForeignImageToSrgbPixels, decodeForeignImageForOpen: open, ForeignImageDecodeError } = await import('./foreignImageDecode');
      await expect(decodeForeignImageToSrgbPixels(file)).rejects.toBeInstanceOf(ForeignImageDecodeError);
      reads = 0;
      await expect(open({ foreign: 'png', file })).resolves.toMatchObject({ png: expect.anything() });
      reads = 0;
      await expect(open({ foreign: 'surface', file })).rejects.toBeInstanceOf(ForeignImageDecodeError);
      expect(surfaceRequests).toHaveLength(0);
    } finally {
      vi.doUnmock('./iccTransformWasm');
    }
  });
});
