import { afterEach, describe, expect, it, vi } from 'vitest';
import { PNG } from 'pngjs';
import { strToU8, zipSync } from 'fflate';

import { readExportBitmapPixels } from '@/engine/readExportBitmapPixels';
import * as encoding from '@/lib/export/exportFormats';
import { embedPngIccProfile, webpSrgbProfileParts } from '@/lib/export/metadata';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { srgbIccProfile } from '@/lib/export/srgbProfile';
import { iccProfileForNclx } from '@/lib/image/nclxColorProfile';
import { readSrgbExportBitmapPixels } from '@/lib/image/readSrgbExportBitmapPixels';
import { BatchExportRefusal } from '@/lib/library/batchExportCopy';
import { DEFAULT_BATCH_EXPORT_SETTINGS, normalizeBatchExportSettings, type BatchExportLongEdgePreset } from '@/lib/library/batchExportSettings';
import { STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { downsamplePixelBuffer, loadProjectDocumentComposite, loadProjectDocumentFittedComposite } from '@/lib/library/projectDocuments';
import { buildPng, pngChunk, type PngFixture } from '@/test/pngFixtures';

vi.mock('@/engine/readExportBitmapPixels', () => ({ readExportBitmapPixels: vi.fn() }));
vi.mock('@/lib/image/readSrgbExportBitmapPixels', () => ({ readSrgbExportBitmapPixels: vi.fn() }));

vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentComposite: vi.fn(),
  loadProjectDocumentFittedComposite: vi.fn(),
}));

import { exportConfiguredProjectPhotoDetailed } from './convertBatchExportFile';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import * as dimensions from './batchExportDimensions';

const linkedRef: LibraryDocumentRef = {
  id: 'linked', title: 'Linked photo', width: 2, height: 1, layerCount: 1, thumbnail: null, addedAt: 0,
  source: { kind: 'handle', handle: {} as FileSystemFileHandle },
};

describe('exportConfiguredProjectPhotoDetailed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps an exact size exact under a file-size limit, on the chosen colour, lowering only the quality', async () => {
    vi.mocked(loadProjectDocumentComposite).mockResolvedValue({ width: 4000, height: 3000, data: new Uint8Array(4) });
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob').mockResolvedValue(new Blob([new Uint8Array(60_000)]));
    const settings = normalizeBatchExportSettings({
      ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'custom', customLongEdgePx: 3000, canvas: { width: 2400, height: 3000 },
      backgroundColor: '#0a64ff', maxFileKb: 50,
    });
    const result = await exportConfiguredProjectPhotoDetailed(
      { ...linkedRef, source: { kind: 'snapshot', tileDocumentId: 'saved-head' } }, 'photo.jpg', settings, async () => null);
    expect(result).toMatchObject({ width: 2400, height: 3000, overFileSizeCap: { capKb: 50 } });
    expect(encode.mock.calls.length).toBeGreaterThan(1);
    for (const [, options] of encode.mock.calls) {
      expect(options).toMatchObject({ padToCanvas: { width: 2400, height: 3000 }, resize: { mode: 'pixels', width: 2400, height: 1800 }, matte: [10, 100, 255] });
    }
  });

  it('shares the dimension planner with the preview using the decoded size', async () => {
    const pixels = { width: 4000, height: 3000, data: new Uint8Array(4) };
    const snapshot: LibraryDocumentRef = { ...linkedRef, source: { kind: 'snapshot', tileDocumentId: 'saved-head' } };
    const settings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: '2048' } as const;
    vi.mocked(loadProjectDocumentComposite).mockResolvedValue(pixels);
    vi.spyOn(encoding, 'encodePixelsToBlob').mockResolvedValue(new Blob(['jpeg']));
    const planner = vi.spyOn(dimensions, 'plannedBatchExportOutput');

    const result = await exportConfiguredProjectPhotoDetailed(snapshot, 'photo.jpg', settings, async () => null);

    expect(planner).toHaveBeenCalledExactlyOnceWith(4000, 3000, settings);
    const summary = dimensions.summarizeBatchExportOutput([pixels], settings, { originalsUnknown: false });
    expect(summary.buckets).toEqual([{ width: result?.width, height: result?.height, count: 1 }]);
  });

  it.each([
    { preset: 'full', width: 4000, height: 3000, output: [4000, 3000] },
    { preset: '2048', width: 1000, height: 1000, output: [1000, 1000] },
    { preset: '2048', width: 2048, height: 1536, output: [2048, 1536] },
    { preset: '2048', width: 4000, height: 3000, output: [2048, 1536], resize: 2048 },
    { preset: 'custom', width: 3001, height: 1999, output: [1500, 999], resize: 1500 },
    { preset: 'square', width: 1000, height: 500, output: [1500, 1500], padToSquare: 1500 },
    { preset: 'square', width: 1500, height: 1500, output: [1500, 1500], padToSquare: 1500 },
    { preset: 'square', width: 4000, height: 3000, output: [1500, 1500], resize: 1500, padToSquare: 1500 },
  ] satisfies { preset: BatchExportLongEdgePreset; width: number; height: number; output: number[];
    resize?: number; padToSquare?: number }[])(
    'preserves encoder options and measured dimensions for $preset at $width × $height',
    async ({ preset, width, height, output, resize, padToSquare }) => {
      const data = new Uint8ClampedArray([28, 90, 143, 255]);
      const pixels = { width, height, data: new Uint8Array(data.buffer) };
      const source = new File([Uint8Array.of(0xff, 0xd8, 0xff)], 'linked.jpg', { type: 'image/jpeg' });
      const snapshot: LibraryDocumentRef = { ...linkedRef, source: { kind: 'snapshot', tileDocumentId: 'saved-head' } };
      const settings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: preset, customLongEdgePx: 1500,
        quality: 83, background: 'white' } as const;
      vi.mocked(loadProjectDocumentComposite).mockResolvedValue(pixels);
      vi.spyOn(encoding, 'decodeBlobToImageData').mockResolvedValue({ width, height, data, colorSpace: 'srgb' });
      const encode = vi.spyOn(encoding, 'encodePixelsToBlob').mockResolvedValue(new Blob(['jpeg']));

      for (const ref of [snapshot, linkedRef]) {
        const result = await exportConfiguredProjectPhotoDetailed(ref, 'export.jpg', settings, async () => source);
        expect(result).toMatchObject({ file: { name: 'export.jpg', type: 'image/jpeg' }, width: output[0], height: output[1] });
        expect(encode.mock.lastCall).toEqual([pixels, {
          format: 'jpeg', quality: 0.83, matte: [255, 255, 255], flattenAlpha: true,
          ...(resize === undefined ? {} : { resize: { mode: 'long-edge', value: resize } }),
          ...(padToSquare === undefined ? {} : { padToSquare }),
        }, true, expect.any(AbortSignal)]);
        expect(encode.mock.lastCall?.[0].data.buffer).toBe(data.buffer);
        expect(await result?.file.text()).toBe('jpeg');
      }
      expect(encode).toHaveBeenCalledTimes(2);
    },
  );

  it('ends a queued or running encode within one poll of Stop and leaves no timer behind', async () => {
    vi.useFakeTimers();
    try {
      const pixels = { width: 2, height: 2, data: new Uint8Array(16) };
      vi.mocked(loadProjectDocumentComposite).mockResolvedValue(pixels);
      const snapshot: LibraryDocumentRef = { ...linkedRef, source: { kind: 'snapshot', tileDocumentId: 'saved-head' } };
      let seen = null as AbortSignal | null;
      vi.spyOn(encoding, 'encodePixelsToBlob').mockImplementation((_pixels, _options, _transfer, signal) => {
        seen = signal ?? null;
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('Export canceled.')), { once: true });
        });
      });
      let live = true;
      const result = exportConfiguredProjectPhotoDetailed(snapshot, 'photo.jpg', DEFAULT_BATCH_EXPORT_SETTINGS, async () => null, () => live);
      await vi.advanceTimersByTimeAsync(250);
      expect(seen?.aborted).toBe(false);
      live = false;
      await vi.advanceTimersByTimeAsync(100);
      await expect(result).resolves.toBeNull();
      expect(seen?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);

      // A finished encode stops watching the fence.
      vi.mocked(encoding.encodePixelsToBlob).mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
      await expect(exportConfiguredProjectPhotoDetailed(snapshot, 'photo.jpg', DEFAULT_BATCH_EXPORT_SETTINGS, async () => null))
        .resolves.toMatchObject({ file: { name: 'photo.jpg' } });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('applies an explicit opaque background even on full-size PNG originals', async () => {
    const rgba = new Uint8Array([220, 20, 30, 0, 12, 34, 56, 255]);
    const bytes = encodeRgba8PngFastBytes({ width: 2, height: 1, data: rgba });
    const source = new File([bytes], 'product.png', { type: 'image/png' });
    const exported = await exportConfiguredProjectPhotoDetailed(linkedRef, 'product.png', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', background: 'black',
    }, async () => source);
    const decoded = await decodePngPixels(new Uint8Array(await exported!.file.arrayBuffer()));
    expect(decoded.data).toEqual(new Uint8Array([0, 0, 0, 255, 12, 34, 56, 255]));
  });

  it.each(['snapshot', 'handle'] as const)('resizes a %s with the same linear-light filter as editor export', async kind => {
    const pixels = { width: 128, height: 1, data: new Uint8Array(128 * 4) };
    for (let x = 0; x < pixels.width; x++) {
      const code = x % 2 === 0 ? 0 : 255;
      pixels.data.set([code, code, code, 255], x * 4);
    }
    const source = new File([encodeRgba8PngFastBytes(pixels)], 'stripes.png', { type: 'image/png' });
    const ref: LibraryDocumentRef = kind === 'handle' ? linkedRef : {
      ...linkedRef, source: { kind: 'snapshot', tileDocumentId: 'saved-head' },
    };
    vi.mocked(loadProjectDocumentComposite).mockResolvedValue(pixels);
    vi.mocked(loadProjectDocumentFittedComposite).mockResolvedValue({
      pixels: downsamplePixelBuffer(pixels, 64), sourceWidth: 128, sourceHeight: 1,
    });

    const result = await exportConfiguredProjectPhotoDetailed(ref, 'resized.png', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: 'custom', customLongEdgePx: 64,
    }, async () => source);

    expect(result).toMatchObject({ width: 64, height: 1 });
    const decoded = await decodePngPixels(new Uint8Array(await result!.file.arrayBuffer()));
    expect(decoded).toMatchObject({ width: 64, height: 1 });
    expect(Array.from(decoded.data.subarray(16, 20))).toEqual([188, 188, 188, 255]);
  });

  it.each([
    { kind: 'snapshot', inputWidth: 128, inputHeight: 32, fitWidth: 64, fitHeight: 16, background: 'white' },
    { kind: 'handle', inputWidth: 4, inputHeight: 2, fitWidth: 4, fitHeight: 2, background: 'auto' },
  ] as const)('centers a $kind in a 64 × 64 square without cropping or upscaling', async ({
    kind, inputWidth, inputHeight, fitWidth, fitHeight, background,
  }) => {
    const color = Uint8Array.of(28, 90, 143, 255);
    const data = new Uint8Array(inputWidth * inputHeight * 4);
    for (let offset = 0; offset < data.length; offset += 4) data.set(color, offset);
    const pixels = { width: inputWidth, height: inputHeight, data };
    const source = new File([encodeRgba8PngFastBytes(pixels)], 'photo.png', { type: 'image/png' });
    const ref: LibraryDocumentRef = kind === 'handle' ? linkedRef : {
      ...linkedRef, source: { kind: 'snapshot', tileDocumentId: 'saved-head' },
    };
    vi.mocked(loadProjectDocumentComposite).mockResolvedValue(pixels);
    const settings = normalizeBatchExportSettings({
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: 'square', customLongEdgePx: 64, background,
    });
    const result = await exportConfiguredProjectPhotoDetailed(ref, 'square.png', settings, async () => source);

    expect(result).toMatchObject({ width: 64, height: 64 });
    const decoded = await decodePngPixels(new Uint8Array(await result!.file.arrayBuffer()));
    expect(decoded).toMatchObject({ width: 64, height: 64 });
    const left = (64 - fitWidth) / 2;
    const top = (64 - fitHeight) / 2;
    const at = (x: number, y: number) => decoded.data.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4);
    const padding = background === 'white' ? Uint8Array.of(255, 255, 255, 255) : new Uint8Array(4);
    expect(at(left, top - 1)).toEqual(padding);
    expect(at(left, top)).toEqual(color);
    expect(at(left + fitWidth - 1, top + fitHeight - 1)).toEqual(color);
    expect(at(left, top + fitHeight)).toEqual(padding);
    if (left > 0) expect(at(left - 1, top)).toEqual(padding);
  });

  it('stops a prepared photo before decoding when the source read completes after Stop', async () => {
    let running = true;
    const decode = vi.spyOn(encoding, 'decodeBlobToImageData')
      .mockRejectedValue(new Error('The decoder should not run after Stop'));
    const source = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'photo.jpg', { type: 'image/jpeg' });
    await expect(exportConfiguredProjectPhotoDetailed(linkedRef, 'photo.jpg', DEFAULT_BATCH_EXPORT_SETTINGS,
      async () => {
        running = false;
        return source;
      }, () => running)).resolves.toBeNull();
    expect(decode).not.toHaveBeenCalled();
  });

  it.each([
    [
      { width: 2, height: 1, bitDepth: 1, colorType: 3, palette: [200, 100, 37, 40, 50, 60], transparency: [1], sample: (x: number) => x },
      [200, 100, 37, 1, 40, 50, 60, 255],
    ],
    [
      { width: 2, height: 1, bitDepth: 8, colorType: 4, sample: (x: number, _y: number, channel: number) => x * 30 + channel + 100 },
      [100, 100, 100, 101, 130, 130, 130, 131],
    ],
  ] satisfies [PngFixture, number[]][])('converts a supported PNG variant to JPEG with straight-alpha pixels', async (fixture, expected) => {
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob').mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
    const source = new File([new Uint8Array(buildPng(fixture))], 'photo.png', { type: 'image/png' });
    const result = await exportConfiguredProjectPhotoDetailed(linkedRef, 'photo.jpg',
      DEFAULT_BATCH_EXPORT_SETTINGS, async () => source);

    expect(result).toMatchObject({ width: 2, height: 1, file: { name: 'photo.jpg', type: 'image/jpeg' } });
    expect(encode).toHaveBeenCalledWith({ width: 2, height: 1, data: new Uint8Array(expected) },
      expect.objectContaining({ format: 'jpeg' }), true, expect.any(AbortSignal));
  });

  it('uses color-managed browser decoding for 16-bit PNG and closes the bitmap', async () => {
    const png = new PNG({ width: 1, height: 1 });
    const source = new File([new Uint8Array(PNG.sync.write(png, { bitDepth: 16, colorType: 6 }))], 'deep.png', { type: 'image/png' });
    const bitmap = { close: vi.fn() };
    const decode = vi.fn(async () => bitmap);
    vi.stubGlobal('createImageBitmap', decode);
    const pixels = { width: 1, height: 1, data: new Uint8Array([17, 23, 39, 255]) };
    vi.mocked(readExportBitmapPixels).mockReturnValueOnce(pixels);
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob').mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));

    await exportConfiguredProjectPhotoDetailed(linkedRef, 'deep.jpg', DEFAULT_BATCH_EXPORT_SETTINGS, async () => source);

    expect(decode).toHaveBeenCalledExactlyOnceWith(source, {
      colorSpaceConversion: 'default', imageOrientation: 'from-image', premultiplyAlpha: 'none',
    });
    expect(encode).toHaveBeenCalledWith(pixels, expect.objectContaining({ format: 'jpeg' }), true, expect.any(AbortSignal));
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('normalizes only wide-gamut PNG, WebP and AVIF through the sRGB surface; sRGB-tagged and untagged sources keep the exact readback', async () => {
    const untaggedWebp = Uint8Array.from(Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=', 'base64'));
    const webpWith = (profile: Uint8Array) => {
      const parts = webpSrgbProfileParts(untaggedWebp, profile);
      const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
      let at = 0;
      for (const part of parts) { out.set(part, at); at += part.byteLength; }
      return out;
    };
    const pngWith = (profile: Uint8Array) => embedPngIccProfile(
      encodeRgba8PngFastBytes({ width: 1, height: 1, data: Uint8Array.of(220, 40, 30, 128) }), profile, 'Source ICC',
    );
    const box = (type: string, ...body: Uint8Array[]) => {
      const length = 8 + body.reduce((sum, part) => sum + part.byteLength, 0);
      const out = new Uint8Array(length);
      new DataView(out.buffer).setUint32(0, length, false);
      out.set(new TextEncoder().encode(type), 4);
      let at = 8;
      for (const part of body) { out.set(part, at); at += part.byteLength; }
      return out;
    };
    const avifWithNclx = (primaries: number, transfer: number) => {
      const colr = box('colr', new TextEncoder().encode('nclx'), Uint8Array.of(0, primaries, 0, transfer, 0, 0, 0x80));
      const iprp = box('iprp', box('ipco', colr), box('ipma', Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 1)));
      const meta = box('meta', new Uint8Array(4), box('pitm', Uint8Array.of(0, 0, 0, 0, 0, 1)), iprp);
      return Uint8Array.from([...box('ftyp', new TextEncoder().encode('avif'), new Uint8Array(4), new TextEncoder().encode('mif1')), ...meta]);
    };
    const displayP3 = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;

    const encode = vi.spyOn(encoding, 'encodePixelsToBlob').mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
    const srgbPixels = { width: 1, height: 1, data: Uint8Array.of(210, 50, 40, 255) };
    const rawPixels = { width: 1, height: 1, data: Uint8Array.of(10, 20, 30, 0) };
    vi.mocked(readSrgbExportBitmapPixels).mockReturnValue(srgbPixels);
    vi.mocked(readExportBitmapPixels).mockReturnValue(rawPixels);

    for (const [name, bytes, type, wide] of [
      ['p3.png', await pngWith(displayP3), 'image/png', true],
      ['p3.webp', webpWith(displayP3), 'image/webp', true],
      ['p3.avif', avifWithNclx(12, 13), 'image/avif', true],
      // The editor's own exports carry this sRGB profile: their bytes must not move.
      ['srgb.png', await pngWith(srgbIccProfile()), 'image/png', false],
      ['srgb.webp', webpWith(srgbIccProfile()), 'image/webp', false],
      ['srgb.avif', avifWithNclx(1, 13), 'image/avif', false],
      ['plain.webp', untaggedWebp, 'image/webp', false],
    ] as const) {
      vi.mocked(readSrgbExportBitmapPixels).mockClear();
      vi.mocked(readExportBitmapPixels).mockClear();
      const bitmap = { width: 1, height: 1, close: vi.fn() };
      vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
      const source = new File([bytes as Uint8Array<ArrayBuffer>], name, { type });

      await exportConfiguredProjectPhotoDetailed(linkedRef, 'out.jpg', DEFAULT_BATCH_EXPORT_SETTINGS, async () => source);

      expect(wide ? readSrgbExportBitmapPixels : readExportBitmapPixels, name).toHaveBeenCalledExactlyOnceWith(bitmap);
      expect(wide ? readExportBitmapPixels : readSrgbExportBitmapPixels, name).not.toHaveBeenCalled();
      expect(encode).toHaveBeenLastCalledWith(wide ? srgbPixels : rawPixels, expect.objectContaining({ format: 'jpeg' }), true, expect.any(AbortSignal));
      expect(bitmap.close).toHaveBeenCalledOnce();
    }
  });

  it('asks the browser to normalize JPEG color', async () => {
    const data = new Uint8ClampedArray([100, 110, 120, 255]);
    const decode = vi.spyOn(encoding, 'decodeBlobToImageData').mockResolvedValue({ width: 1, height: 1, data } as ImageData);
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob').mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
    const source = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'photo.jpg', { type: 'image/jpeg' });

    await exportConfiguredProjectPhotoDetailed(linkedRef, 'photo.jpg', DEFAULT_BATCH_EXPORT_SETTINGS, async () => source);

    expect(decode).toHaveBeenCalledWith(source, { colorSpaceConversion: 'default' });
    expect(encode).toHaveBeenCalledWith({ width: 1, height: 1, data: new Uint8Array(data) },
      expect.objectContaining({ format: 'jpeg' }), true, expect.any(AbortSignal));
  });

  it('converts a linked OpenRaster file from its stored full-size composite', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('No browser decoder'); }));
    const pixels = { width: 2, height: 1, data: new Uint8Array([102, 124, 41, 255, 4, 8, 12, 7]) };
    const png = encodeRgba8PngFastBytes(pixels);
    const archive = zipSync({
      mimetype: strToU8('image/openraster'),
      'stack.xml': strToU8('<image version="0.0.6" w="2" h="1"><stack><layer name="Layer" src="data/layer.png"/></stack></image>'),
      'data/layer.png': png,
      'mergedimage.png': png,
      'Thumbnails/thumbnail.png': png,
    });
    const source = new File([new Uint8Array(archive)], 'photo.ora');
    const result = await exportConfiguredProjectPhotoDetailed(linkedRef, 'photo.png',
      { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png' }, async () => source);

    expect(result).toMatchObject({ width: 2, height: 1, file: { name: 'photo.png', type: 'image/png' } });
    expect((await decodePngPixels(new Uint8Array(await result!.file.arrayBuffer()))).data).toEqual(pixels.data);
  });

  it('reports a corrupt PNG in plain words, keeping the decode reason only as the cause', async () => {
    const bytes = buildPng({
      width: 2, height: 1, bitDepth: 1, colorType: 3, palette: [1, 2, 3], sample: x => x,
    });
    const source = new File([new Uint8Array(bytes)], 'broken.png', { type: 'image/png' });
    const error = await exportConfiguredProjectPhotoDetailed(linkedRef, 'broken.png', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: 'full',
    }, async () => source).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('This photo could not be read. Open it in the editor to check the file.');
    expect((error as Error).message).toBe(COPY.couldNotDecode);
    expect((error as Error).message).not.toContain('palette');
    expect(((error as Error).cause as Error).message).toBe('PNG palette index is out of range.');
  });

  it('omits source metadata from a full-size Automatic PNG and preserves its straight pixels', async () => {
    const data = Uint8Array.of(97, 23, 57, 0, 15, 234, 142, 71);
    const png = encodeRgba8PngFastBytes({ width: 2, height: 1, data });
    const sourceText = pngChunk('tEXt', new TextEncoder().encode('Comment\0Private product note'));
    const source = new File([png.slice(0, 33), Uint8Array.from(sourceText), png.slice(33)], 'product.png', { type: 'image/png' });
    const result = await exportConfiguredProjectPhotoDetailed(linkedRef, 'product.png', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png',
    }, async () => source);

    expect(await result!.file.text()).not.toContain('Private product note');
    expect(await result!.file.text()).toContain('iCCP');
    expect((await decodePngPixels(new Uint8Array(await result!.file.arrayBuffer()))).data).toEqual(data);
  });

  it('records measured pixel dimensions from passed-through PNG files rather than stale Library record dimensions', async () => {
    const actualWidth = 320;
    const actualHeight = 180;
    const rgba = new Uint8Array(actualWidth * actualHeight * 4);
    rgba[0] = 200;
    rgba[1] = 100;
    rgba[2] = 37;
    rgba[3] = 1;
    const pngBytes = encodeRgba8PngFastBytes({
      width: actualWidth,
      height: actualHeight,
      data: rgba,
    });
    const onDiskFile = new File([pngBytes], '01-61362GY-A_f1.png', { type: 'image/png' });

    const staleRef: LibraryDocumentRef = {
      id: 'photo-png',
      title: '01-61362GY-A_f1',
      width: 1000,
      height: 1000,
      layerCount: 1,
      thumbnail: null,
      addedAt: 100,
      product: { sku: '61362GY-A' },
      source: {
        kind: 'handle',
        handle: {
          kind: 'file',
          name: '01-61362GY-A_f1.png',
          queryPermission: async () => 'granted',
          getFile: async () => onDiskFile,
        } as unknown as FileSystemFileHandle,
      },
    };

    const result = await exportConfiguredProjectPhotoDetailed(
      staleRef,
      '61362GY-A.png',
      {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        format: 'png',
        longEdgePreset: 'full',
        namingPattern: 'sku',
        sourceChoice: 'originals',
      },
      async () => onDiskFile,
    );

    expect(result).not.toBeNull();
    expect(result?.file.name).toBe('61362GY-A.png');
    expect(result?.width).toBe(actualWidth);
    expect(result?.height).toBe(actualHeight);
    expect(new Uint8Array(await result!.file.arrayBuffer())).toEqual(pngBytes);
  });

  it.each(['edited', 'originals'] as const)('exports the saved head for %s when there is no linked original', async sourceChoice => {
    const saved = { width: 2, height: 1, data: new Uint8Array([12, 34, 56, 255, 200, 190, 180, 37]) };
    vi.mocked(loadProjectDocumentComposite).mockImplementation(async tileId => {
      expect(tileId).toBe('saved-head');
      return saved;
    });
    const snapshot: LibraryDocumentRef = {
      id: 'photo', title: 'Catalogue', width: 2, height: 1, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'saved-head' },
    };
    const resolveSavedFile = vi.fn(async () => null);

    const result = await exportConfiguredProjectPhotoDetailed(snapshot, 'Catalogue.png', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', sourceChoice,
    }, resolveSavedFile);

    expect(resolveSavedFile).not.toHaveBeenCalled();
    expect(result).toMatchObject({ width: saved.width, height: saved.height });
    const decoded = await decodePngPixels(new Uint8Array(await result!.file.arrayBuffer()));
    expect(decoded.data).toEqual(saved.data);
  });

  it('preserves linkedCompositeMissing and StorageFullError instead of overwriting them with couldNotDecode', async () => {
    const bulkIngest = await import('@/lib/library/bulkIngest');
    const psdRef: LibraryDocumentRef = {
      id: 'psd-1', title: 'Layered.psd', width: 100, height: 100, layerCount: 2, thumbnail: null, addedAt: 1,
      source: { kind: 'handle', handle: { kind: 'file', name: 'Layered.psd' } as FileSystemFileHandle },
    };
    const fakeFile = new File([new Uint8Array([0x38, 0x42, 0x50, 0x53])], 'Layered.psd', { type: 'image/vnd.adobe.photoshop' });
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('unsupported'); }));

    vi.spyOn(bulkIngest, 'readLinkedLayeredFileComposite').mockResolvedValueOnce(null);
    const missing = await exportConfiguredProjectPhotoDetailed(psdRef, 'Layered.jpg', DEFAULT_BATCH_EXPORT_SETTINGS, async () => fakeFile)
      .catch((error: unknown) => error);
    expect(missing).toBeInstanceOf(BatchExportRefusal);
    expect((missing as Error).message).toBe(COPY.linkedCompositeMissing);

    const quota = new StorageFullError(STORAGE_FULL_OPERATION.exportFile, 1024);
    vi.spyOn(bulkIngest, 'readLinkedLayeredFileComposite').mockRejectedValueOnce(quota);
    const quotaResult = await exportConfiguredProjectPhotoDetailed(psdRef, 'Layered.jpg', DEFAULT_BATCH_EXPORT_SETTINGS, async () => fakeFile)
      .catch((error: unknown) => error);
    expect(quotaResult).toBe(quota);

    vi.spyOn(bulkIngest, 'readLinkedLayeredFileComposite').mockResolvedValueOnce(undefined);
    const corrupt = await exportConfiguredProjectPhotoDetailed(psdRef, 'Layered.jpg', DEFAULT_BATCH_EXPORT_SETTINGS, async () => fakeFile)
      .catch((error: unknown) => error);
    expect(corrupt).toBeInstanceOf(BatchExportRefusal);
    expect((corrupt as Error).message).toBe(COPY.couldNotDecode);
  });

  it('keeps enlarging smaller square photos during file-size limit steps only when enlargeToSquare is on', async () => {
    const pixels = { width: 676, height: 676, data: new Uint8Array(4) };
    const snapshot: LibraryDocumentRef = { ...linkedRef, source: { kind: 'snapshot', tileDocumentId: 'saved-head' } };
    vi.mocked(loadProjectDocumentComposite).mockResolvedValue(pixels);
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob').mockImplementation(async (_src, options) => {
      const side = options.padToSquare ?? 2000;
      return new Blob([new Uint8Array(side > 1650 ? 250_000 : 120_000)]);
    });

    const on = normalizeBatchExportSettings({
      ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'square', customLongEdgePx: 2000, enlargeToSquare: true, maxFileKb: 200,
    });
    const onResult = await exportConfiguredProjectPhotoDetailed(snapshot, 'mug.jpg', on, async () => null);
    expect(onResult?.width).toBeLessThan(2000);
    expect(encode.mock.calls.length).toBeGreaterThan(2);
    for (const [, options, transferOwned] of encode.mock.calls) {
      expect(options.resize).toEqual({ mode: 'long-edge', value: options.padToSquare });
      expect(transferOwned).toBe(false);
    }

    encode.mockClear();
    const off = normalizeBatchExportSettings({
      ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'square', customLongEdgePx: 2000, maxFileKb: 200,
    });
    await exportConfiguredProjectPhotoDetailed(snapshot, 'mug.jpg', off, async () => null);
    for (const [, options] of encode.mock.calls) {
      expect(options.resize).toBeUndefined();
    }
  });
});
