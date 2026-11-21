import { afterEach, describe, expect, it, vi } from 'vitest';
import { PNG } from 'pngjs';
import { strToU8, zipSync } from 'fflate';

import { readExportBitmapPixels } from '@/engine/readExportBitmapPixels';
import * as encoding from '@/lib/export/encode';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { DEFAULT_BATCH_EXPORT_SETTINGS, normalizeBatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { downsamplePixelBuffer, loadProjectDocumentComposite, loadProjectDocumentFittedComposite } from '@/lib/library/projectDocuments';
import { buildPng, pngChunk, type PngFixture } from '@/test/pngFixtures';

vi.mock('@/engine/readExportBitmapPixels', () => ({ readExportBitmapPixels: vi.fn() }));

vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentComposite: vi.fn(),
  loadProjectDocumentFittedComposite: vi.fn(),
}));

import { exportConfiguredProjectPhotoDetailed } from './convertBatchExportFile';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

const linkedRef: LibraryDocumentRef = {
  id: 'linked', title: 'Linked photo', width: 2, height: 1, layerCount: 1, thumbnail: null, addedAt: 0,
  source: { kind: 'handle', handle: {} as FileSystemFileHandle },
};

describe('exportConfiguredProjectPhotoDetailed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('applies an explicit opaque background even on full-size PNG originals', async () => {
    const rgba = new Uint8Array([220, 20, 30, 0, 12, 34, 56, 255]);
    const bytes = encodeRgba8PngFastBytes({ width: 2, height: 1, data: rgba });
    const source = new File([bytes], 'product.png', { type: 'image/png' });
    const exported = await exportConfiguredProjectPhotoDetailed(linkedRef, 'product.png', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', background: 'black',
    }, async () => source);
    const decoded = await decodeRgba8Png(new Uint8Array(await exported!.file.arrayBuffer()));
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
    const decoded = await decodeRgba8Png(new Uint8Array(await result!.file.arrayBuffer()));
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
    const decoded = await decodeRgba8Png(new Uint8Array(await result!.file.arrayBuffer()));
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
      expect.objectContaining({ format: 'jpeg' }), true);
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
    expect(encode).toHaveBeenCalledWith(pixels, expect.objectContaining({ format: 'jpeg' }), true);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('asks the browser to normalize JPEG color', async () => {
    const data = new Uint8ClampedArray([100, 110, 120, 255]);
    const decode = vi.spyOn(encoding, 'decodeBlobToImageData').mockResolvedValue({ width: 1, height: 1, data } as ImageData);
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob').mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
    const source = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'photo.jpg', { type: 'image/jpeg' });

    await exportConfiguredProjectPhotoDetailed(linkedRef, 'photo.jpg', DEFAULT_BATCH_EXPORT_SETTINGS, async () => source);

    expect(decode).toHaveBeenCalledWith(source, { colorSpaceConversion: 'default' });
    expect(encode).toHaveBeenCalledWith({ width: 1, height: 1, data: new Uint8Array(data) },
      expect.objectContaining({ format: 'jpeg' }), true);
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
    expect((await decodeRgba8Png(new Uint8Array(await result!.file.arrayBuffer()))).data).toEqual(pixels.data);
  });

  it('reports a corrupt PNG with its decode reason even for full-size PNG export', async () => {
    const bytes = buildPng({
      width: 2, height: 1, bitDepth: 1, colorType: 3, palette: [1, 2, 3], sample: x => x,
    });
    const source = new File([new Uint8Array(bytes)], 'broken.png', { type: 'image/png' });
    await expect(exportConfiguredProjectPhotoDetailed(linkedRef, 'broken.png', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: 'full',
    }, async () => source)).rejects.toThrow(COPY.couldNotDecode('PNG palette index is out of range.'));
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
    expect((await decodeRgba8Png(new Uint8Array(await result!.file.arrayBuffer()))).data).toEqual(data);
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
    const decoded = await decodeRgba8Png(new Uint8Array(await result!.file.arrayBuffer()));
    expect(decoded.data).toEqual(saved.data);
  });
});
