import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeTiff } from '@/lib/export/tiff';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { iccProfileForNclx } from '@/lib/image/nclxColorProfile';
import { decodeTiff } from '@/lib/image/tiffDecoder';
import { createSrgbConverter, resolveTiffProfile } from '@/lib/image/tiffIcc';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { ArchiveLimitError, MAX_ARCHIVE_COMPRESSED_BYTES } from '@/lib/platform/archiveLimits';
import { createOpenRasterArchive } from '@/lib/project/openRaster';
import { createPhotoshopDocument, MAX_PHOTOSHOP_FILE_BYTES, PhotoshopLimitError } from '@/lib/project/photoshop';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { renderProjectThumbnail } from './projectThumbnailRender';
import { MAX_LIBRARY_THUMBNAIL_BYTES } from './libraryDb';

const fitted = vi.hoisted(() => vi.fn());
vi.mock('./projectSnapshotCompositeRead', () => ({ loadSnapshotFittedComposite: fitted }));

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); });

function surfaces(encode: (quality: number) => string) {
  const sizes: number[][] = [];
  const putImageData = vi.fn();
  const drawImage = vi.fn();
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
  vi.stubGlobal('OffscreenCanvas', class {
    width: number;
    height: number;
    constructor(width: number, height: number) {
      this.width = width;
      this.height = height;
      sizes.push([width, height]);
    }
    getContext() { return { putImageData, drawImage }; }
    async convertToBlob({ quality }: { quality: number }) { return new Blob([encode(quality)], { type: 'image/webp' }); }
  });
  return { sizes, putImageData, drawImage };
}

function syntheticRgba(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      data[o] = (x * 13 + y * 5) & 255;
      data[o + 1] = (x * 7 + y * 19) & 255;
      data[o + 2] = (x * 3 + y * 11 + 80) & 255;
      data[o + 3] = 255;
    }
  }
  return data;
}

/** Minimal valid JPEG header (SOI + optional EXIF Orientation + optional XMP Orientation + SOF0 + SOS). */
function minimalJpegHeader(
  storedWidth: number,
  storedHeight: number,
  options: { exifOrientation?: number; xmpOrientation?: number } = {},
): Uint8Array {
  const segments: number[] = [0xff, 0xd8];
  if (options.exifOrientation !== undefined) {
    const tiff = [
      0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
      0x00, 0x01,
      0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, options.exifOrientation, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
    ];
    const exifHeader = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
    const len = 2 + exifHeader.length + tiff.length;
    segments.push(0xff, 0xe1, len >> 8, len & 0xff, ...exifHeader, ...tiff);
  }
  if (options.xmpOrientation !== undefined) {
    const header = Array.from('http://ns.adobe.com/xap/1.0/\0', c => c.charCodeAt(0));
    const xml = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:tiff="http://ns.adobe.com/tiff/1.0/" tiff:Orientation="${options.xmpOrientation}"/></rdf:RDF></x:xmpmeta>`;
    const body = Array.from(xml, c => c.charCodeAt(0));
    const len = 2 + header.length + body.length;
    segments.push(0xff, 0xe1, len >> 8, len & 0xff, ...header, ...body);
  }
  segments.push(
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    storedHeight >> 8, storedHeight & 0xff,
    storedWidth >> 8, storedWidth & 0xff,
    0x01, 0x01, 0x11, 0x00,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    0xff, 0xd9,
  );
  return Uint8Array.from(segments);
}

/** Builds a minimal valid uncompressed RGB8 TIFF with an explicit EXIF Orientation tag (274). */
function syntheticOrientedTiff(storedWidth: number, storedHeight: number, orientation: number): Uint8Array {
  const pixelBytes = storedWidth * storedHeight * 3;
  const ifdOffset = 8;
  const entryCount = 9;
  const ifdSize = 2 + entryCount * 12 + 4;
  const bpsOffset = ifdOffset + ifdSize;
  const stripOffset = bpsOffset + 6;
  const out = new Uint8Array(stripOffset + pixelBytes);
  const view = new DataView(out.buffer);
  out[0] = 0x49; out[1] = 0x49; // II little-endian
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);
  view.setUint16(ifdOffset, entryCount, true);
  const entries: Array<[number, number, number, number]> = [
    [256, 4, 1, storedWidth],
    [257, 4, 1, storedHeight],
    [258, 3, 3, bpsOffset],
    [259, 3, 1, 1], // uncompressed
    [262, 3, 1, 2], // RGB
    [273, 4, 1, stripOffset],
    [274, 3, 1, orientation],
    [277, 3, 1, 3], // 3 samples/pixel
    [279, 4, 1, pixelBytes],
  ];
  for (let i = 0; i < entries.length; i += 1) {
    const [tag, type, count, value] = entries[i]!;
    const at = ifdOffset + 2 + i * 12;
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, count, true);
    view.setUint32(at + 8, value, true);
  }
  view.setUint16(bpsOffset, 8, true);
  view.setUint16(bpsOffset + 2, 8, true);
  view.setUint16(bpsOffset + 4, 8, true);
  for (let y = 0; y < storedHeight; y += 1) {
    for (let x = 0; x < storedWidth; x += 1) {
      const o = stripOffset + (y * storedWidth + x) * 3;
      out[o] = (x * 7) & 255;
      out[o + 1] = (y * 11) & 255;
      out[o + 2] = 128;
    }
  }
  return out;
}

describe('worker thumbnail rendering', () => {
  it('uses the same fitted snapshot pixels and compresses before reducing dimensions', async () => {
    fitted.mockResolvedValue({ pixels: { width: 320, height: 480, data: new Uint8Array(320 * 480 * 4) } });
    const surface = surfaces(quality => quality === 0.9 ? 'x'.repeat(MAX_LIBRARY_THUMBNAIL_BYTES) : 'bounded');
    const result = await renderProjectThumbnail({ source: { kind: 'snapshot', tileDocumentId: 'local' }, edge: 480 });
    // A stored photo is fitted once at the largest grid edge; this one already fits the tile.
    expect(fitted).toHaveBeenCalledWith('local', 1024);
    expect(surface.putImageData).toHaveBeenCalledOnce();
    expect(surface.sizes).toEqual([[320, 480]]);
    expect(result?.renderedEdge).toBe(480);
    expect(result?.displayUrl.length).toBeGreaterThan(MAX_LIBRARY_THUMBNAIL_BYTES);
    expect(result?.durableUrl).toBe('data:image/webp;base64,Ym91bmRlZA==');
  });

  it('never returns an oversized durable derivative even at the smaller fallback', async () => {
    fitted.mockResolvedValue({ pixels: { width: 640, height: 960, data: new Uint8Array(640 * 960 * 4) } });
    const surface = surfaces(() => 'x'.repeat(MAX_LIBRARY_THUMBNAIL_BYTES));
    const result = await renderProjectThumbnail({ source: { kind: 'snapshot', tileDocumentId: 'dense' }, edge: 960 });
    expect(surface.sizes).toEqual([[640, 960], [213, 320]]);
    expect(result?.durableUrl).toBeNull();
  });

  it('decodes linked photo bytes at the fitted size and releases the bitmap', async () => {
    surfaces(() => 'bounded');
    const close = vi.fn();
    const decode = vi.fn(async () => ({ width: 200, height: 300, close }));
    vi.stubGlobal('createImageBitmap', decode);
    const file = new File(['local'], 'photo.jpg');
    const result = await renderProjectThumbnail({ source: { kind: 'file', file, width: 4000, height: 6000 }, edge: 300 });
    expect(decode).toHaveBeenCalledWith(file, { resizeWidth: 200, resizeHeight: 300, resizeQuality: 'high' });
    expect(close).toHaveBeenCalledOnce();
    expect(result?.renderedEdge).toBe(300);
  });

  it('decodes linked TIFF directly in the worker, applies EXIF orientation, and matches downsamplePixelBuffer exactly without PNG round-trip', async () => {
    const surface = surfaces(() => 'bounded');
    const createBitmap = vi.fn();
    vi.stubGlobal('createImageBitmap', createBitmap);

    const tiffBytes = encodeTiff({ width: 120, height: 80, data: syntheticRgba(120, 80) });
    const file = new File([tiffBytes as Uint8Array<ArrayBuffer>], 'scan.tif', { type: 'image/tiff' });
    const result = await renderProjectThumbnail({ source: { kind: 'file', file, width: 120, height: 80 }, edge: 30 });
    expect(createBitmap).not.toHaveBeenCalled();
    expect(result?.renderedEdge).toBe(30);
    expect(surface.sizes).toEqual([[30, 20]]);
    const expected = downsamplePixelBuffer(decodeTiff(tiffBytes), 30);
    const rendered = surface.putImageData.mock.calls[0]?.[0] as { data: Uint8ClampedArray; width: number; height: number };
    expect(rendered.width).toBe(expected.width);
    expect(rendered.height).toBe(expected.height);
    expect(new Uint8Array(rendered.data)).toEqual(expected.data);

    // EXIF Orientation 6 (90 deg CW): stored 80x40 becomes upright 40x80 -> downsampled to 16x32.
    surface.putImageData.mockClear();
    surface.sizes.length = 0;
    const orientedBytes = syntheticOrientedTiff(80, 40, 6);
    const orientedFile = new File([orientedBytes as Uint8Array<ArrayBuffer>], 'portrait.tiff', { type: 'image/tiff' });
    const orientedResult = await renderProjectThumbnail({ source: { kind: 'file', file: orientedFile, width: 40, height: 80 }, edge: 32 });
    expect(createBitmap).not.toHaveBeenCalled();
    expect(orientedResult?.renderedEdge).toBe(32);
    expect(surface.sizes).toEqual([[16, 32]]);
    const expectedOriented = downsamplePixelBuffer(decodeTiff(orientedBytes), 32);
    const renderedOriented = surface.putImageData.mock.calls[0]?.[0] as { data: Uint8ClampedArray };
    expect(new Uint8Array(renderedOriented.data)).toEqual(expectedOriented.data);
  });

  it('decodes linked HEIC directly in the worker and converts Display P3 ICC to sRGB without a full-size PNG encode', async () => {
    const surface = surfaces(() => 'bounded');
    const createBitmap = vi.fn();
    vi.stubGlobal('createImageBitmap', createBitmap);

    const heicBytes = new Uint8Array(readFileSync(join(import.meta.dirname, '../../../tests/fixtures/formats/heic.heic')));
    const file = new File([heicBytes], 'IMG_0001.heic', { type: 'image/heic' });
    const result = await renderProjectThumbnail({ source: { kind: 'file', file, width: 64, height: 48 }, edge: 32 });
    expect(createBitmap).not.toHaveBeenCalled();
    expect(result?.renderedEdge).toBe(32);
    expect(surface.sizes).toEqual([[32, 24]]);

    // Display P3 ICC profile on decoded HEIC pixels converts via tiffIcc without createImageBitmap or PNG round-trip.
    const p3Profile = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;
    expect(p3Profile).not.toBeNull();
    const rawPixels = syntheticRgba(64, 48);
    const foreignDecode = await import('@/lib/image/foreignImageDecode');
    vi.spyOn(foreignDecode, 'decodeHeic').mockResolvedValueOnce({
      width: 64,
      height: 48,
      data: rawPixels.slice(),
      iccProfile: p3Profile,
    });
    surface.putImageData.mockClear();
    surface.sizes.length = 0;
    const p3Result = await renderProjectThumbnail({ source: { kind: 'file', file, width: 64, height: 48 }, edge: 32 });
    expect(createBitmap).not.toHaveBeenCalled();
    expect(p3Result?.renderedEdge).toBe(32);
    const expectedConverted = rawPixels.slice();
    const resolved = resolveTiffProfile(p3Profile, 'rgb');
    createSrgbConverter(resolved.profile, 255, false).convertRgba8(expectedConverted, 0, 4, 64 * 48, expectedConverted, 0);
    const expectedP3 = downsamplePixelBuffer({ width: 64, height: 48, data: expectedConverted }, 32);
    const renderedP3 = surface.putImageData.mock.calls[0]?.[0] as { data: Uint8ClampedArray };
    expect(new Uint8Array(renderedP3.data)).toEqual(expectedP3.data);

    // Non-matrix/TRC ICC profile falls back to small (<= edge) tagged PNG + createImageBitmap, never full size.
    const lutIcc = new Uint8Array(132);
    lutIcc.set([0x52, 0x47, 0x42, 0x20], 16); // 'RGB '
    lutIcc.set([0x58, 0x59, 0x5a, 0x20], 20); // 'XYZ '
    lutIcc.set([0x61, 0x63, 0x73, 0x70], 36); // 'acsp'
    vi.spyOn(foreignDecode, 'decodeHeic').mockResolvedValueOnce({
      width: 64,
      height: 48,
      data: rawPixels.slice(),
      iccProfile: lutIcc,
    });
    const lutBitmapClose = vi.fn();
    createBitmap.mockResolvedValueOnce({ width: 32, height: 24, close: lutBitmapClose });
    surface.sizes.length = 0;
    const lutResult = await renderProjectThumbnail({ source: { kind: 'file', file, width: 64, height: 48 }, edge: 32 });
    expect(lutResult?.renderedEdge).toBe(32);
    expect(createBitmap).toHaveBeenCalledOnce();
    const taggedBlob = createBitmap.mock.calls[0]?.[0] as Blob;
    expect(taggedBlob).toBeInstanceOf(Blob);
    expect(taggedBlob.type).toBe('image/png');
    expect(lutBitmapClose).toHaveBeenCalledOnce();
  });

  it('decodes linked PSD, ORA and GIMPshop composites directly in the worker and never falls back to createImageBitmap when composite is absent', async () => {
    const surface = surfaces(() => 'bounded');
    const createBitmap = vi.fn();
    vi.stubGlobal('createImageBitmap', createBitmap);

    const pixels = { width: 64, height: 32, data: syntheticRgba(64, 32) };
    const expected = downsamplePixelBuffer(pixels, 32);
    const layer = createRasterLayer({ name: 'Background', width: 64, height: 32 });
    const doc = createDocument({ name: 'Sample', width: 64, height: 32, layers: [layer], activeLayerId: layer.id });

    // 1. PSD
    const psd = createPhotoshopDocument({
      document: doc,
      readLayerPixels: () => pixels,
      readMergedPixels: () => pixels,
    });
    const psdFile = new File([psd.data as Uint8Array<ArrayBuffer>], 'sample.psd');
    const psdResult = await renderProjectThumbnail({ source: { kind: 'file', file: psdFile, width: 64, height: 32 }, edge: 32 });
    expect(psdResult?.renderedEdge).toBe(32);
    expect(new Uint8Array((surface.putImageData.mock.calls[0]?.[0] as { data: Uint8ClampedArray }).data)).toEqual(expected.data);

    // 2. GIMPshop archive
    surface.putImageData.mockClear();
    const gsBytes = await createGimpshopArchive({
      document: doc,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => pixels,
      readMaskPixels: () => null,
      compositePixels: pixels,
    });
    const gsFile = new File([gsBytes as Uint8Array<ArrayBuffer>], 'sample.gimpshop');
    const gsResult = await renderProjectThumbnail({ source: { kind: 'file', file: gsFile, width: 64, height: 32 }, edge: 32 });
    expect(gsResult?.renderedEdge).toBe(32);
    expect(new Uint8Array((surface.putImageData.mock.calls[0]?.[0] as { data: Uint8ClampedArray }).data)).toEqual(expected.data);

    // 3. OpenRaster archive
    surface.putImageData.mockClear();
    const ora = await createOpenRasterArchive({
      document: doc,
      readLayerPixels: () => pixels,
      readMergedPixels: () => pixels,
    });
    const oraFile = new File([ora.archive as Uint8Array<ArrayBuffer>], 'sample.ora');
    const oraResult = await renderProjectThumbnail({ source: { kind: 'file', file: oraFile, width: 64, height: 32 }, edge: 32 });
    expect(oraResult?.renderedEdge).toBe(32);
    expect(new Uint8Array((surface.putImageData.mock.calls[0]?.[0] as { data: Uint8ClampedArray }).data)).toEqual(expected.data);

    // 4. Composite-less .gimpshop returns null without touching createImageBitmap.
    const noCompositeGs = await createGimpshopArchive({
      document: doc,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => pixels,
      readMaskPixels: () => null,
    });
    expect(await renderProjectThumbnail({
      source: { kind: 'file', file: new File([noCompositeGs as Uint8Array<ArrayBuffer>], 'empty.gimpshop'), width: 64, height: 32 },
      edge: 32,
    })).toBeNull();
    expect(createBitmap).not.toHaveBeenCalled();

    // 5. Mislabelled .tif and .heic without matching magic bytes fall through to createImageBitmap.
    const close = vi.fn();
    createBitmap.mockResolvedValue({ width: 32, height: 16, close });
    const fakeTif = new File([new Uint8Array(16)], 'not-a-tiff.tif', { type: 'image/tiff' });
    const fakeHeic = new File([new Uint8Array(16)], 'not-a-heic.heic', { type: 'image/heic' });
    await renderProjectThumbnail({ source: { kind: 'file', file: fakeTif, width: 64, height: 32 }, edge: 32 });
    await renderProjectThumbnail({ source: { kind: 'file', file: fakeHeic, width: 64, height: 32 }, edge: 32 });
    expect(createBitmap).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('uses DCT-scaled ImageDecoder for linked JPEGs and guards rotation, flip, aspect ratio, and frame size before accepting', async () => {
    const surface = surfaces(() => 'bounded');
    interface DecoderInit { data: unknown; type: string; desiredWidth: number; desiredHeight: number }
    const decodedInits: DecoderInit[] = [];
    const decoderClose = vi.fn();
    const frameClose = vi.fn();
    let frame: { displayWidth: number; displayHeight: number; rotation?: number; flip?: boolean } = {
      displayWidth: 500,
      displayHeight: 750,
      rotation: 90,
      flip: false,
    };
    vi.stubGlobal('ImageDecoder', class {
      constructor(readonly init: DecoderInit) { decodedInits.push(init); }
      async decode() { return { image: { ...frame, close: frameClose } }; }
      close() { decoderClose(); }
    });
    const bitmapClose = vi.fn();
    const createBitmap = vi.fn(async (source: unknown, options: { resizeWidth: number; resizeHeight: number; resizeQuality: string }) => ({
      width: options.resizeWidth,
      height: options.resizeHeight,
      close: bitmapClose,
      source,
    }));
    vi.stubGlobal('createImageBitmap', createBitmap);

    // 1. Happy path: EXIF Orientation 6 (stored 6000x4000 -> upright 4000x6000), target 200x300.
    const orientedJpeg = new File([minimalJpegHeader(6000, 4000, { exifOrientation: 6 }) as Uint8Array<ArrayBuffer>], 'portrait.jpg', { type: 'image/jpeg' });
    const result = await renderProjectThumbnail({ source: { kind: 'file', file: orientedJpeg, width: 4000, height: 6000 }, edge: 300 });
    expect(result?.renderedEdge).toBe(300);
    expect(decodedInits).toHaveLength(1);
    expect(decodedInits[0]).toMatchObject({ type: 'image/jpeg', desiredWidth: 200, desiredHeight: 300 });
    expect(decodedInits[0]?.data).toBeInstanceOf(ReadableStream);
    expect(frameClose).toHaveBeenCalledOnce();
    expect(decoderClose).toHaveBeenCalledOnce();
    // Resized from the 500x750 DCT frame canvas, never the raw File.
    expect(createBitmap).toHaveBeenCalledOnce();
    expect(createBitmap.mock.calls[0]?.[0]).not.toBe(orientedJpeg);
    expect(createBitmap.mock.calls[0]?.[1]).toMatchObject({ resizeWidth: 200, resizeHeight: 300, resizeQuality: 'high' });
    expect(bitmapClose).toHaveBeenCalledOnce();

    // 2. Exact-size DCT hit skips createImageBitmap entirely.
    createBitmap.mockClear();
    frame = { displayWidth: 200, displayHeight: 300, rotation: 0, flip: false };
    const exact = await renderProjectThumbnail({ source: { kind: 'file', file: orientedJpeg, width: 4000, height: 6000 }, edge: 300 });
    expect(exact?.renderedEdge).toBe(300);
    expect(createBitmap).not.toHaveBeenCalled();

    // 3. Guard rejections must fall back to createImageBitmap(file, ...) and close frame + decoder.
    const badFrames: Array<{ label: string; frame: typeof frame }> = [
      { label: 'missing rotation', frame: { displayWidth: 500, displayHeight: 750, flip: false } },
      { label: 'missing flip', frame: { displayWidth: 500, displayHeight: 750, rotation: 90 } },
      { label: 'unrotated aspect mismatch', frame: { displayWidth: 750, displayHeight: 500, rotation: 90, flip: false } },
      { label: 'smaller than target', frame: { displayWidth: 100, displayHeight: 150, rotation: 90, flip: false } },
    ];
    for (const bad of badFrames) {
      createBitmap.mockClear();
      frameClose.mockClear();
      decoderClose.mockClear();
      frame = bad.frame;
      const fallback = await renderProjectThumbnail({ source: { kind: 'file', file: orientedJpeg, width: 4000, height: 6000 }, edge: 300 });
      expect(fallback?.renderedEdge, bad.label).toBe(300);
      expect(frameClose, bad.label).toHaveBeenCalledOnce();
      expect(decoderClose, bad.label).toHaveBeenCalledOnce();
      expect(createBitmap, bad.label).toHaveBeenCalledWith(orientedJpeg, { resizeWidth: 200, resizeHeight: 300, resizeQuality: 'high' });
    }

    // 4. XMP-only Orientation 6 JPEG is normalized to Exif before ImageDecoder and fallback see it.
    createBitmap.mockClear();
    frame = { displayWidth: 500, displayHeight: 750, rotation: 90, flip: false };
    const xmpJpeg = new File([minimalJpegHeader(6000, 4000, { xmpOrientation: 6 }) as Uint8Array<ArrayBuffer>], 'xmp.jpg', { type: 'image/jpeg' });
    const xmpResult = await renderProjectThumbnail({ source: { kind: 'file', file: xmpJpeg, width: 4000, height: 6000 }, edge: 300 });
    expect(xmpResult?.renderedEdge).toBe(300);
    expect(surface.drawImage).toHaveBeenCalled();
  });

  it('uses readPhotoshopHandleSummary for multi-layer PSDs and guards oversized PSD/PSB/ORA files before arrayBuffer()', async () => {
    const surface = surfaces(() => 'bounded');
    const bottom = createRasterLayer({ name: 'Bottom', width: 64, height: 32 });
    const top = createRasterLayer({ name: 'Top', width: 64, height: 32, visible: false });
    const doc = createDocument({ name: 'Multi', width: 64, height: 32, layers: [bottom, top], activeLayerId: top.id });
    const bottomPixels = { width: 64, height: 32, data: syntheticRgba(64, 32) };
    const topPixels = { width: 64, height: 32, data: new Uint8Array(64 * 32 * 4).fill(99) };
    const mergedPixels = { width: 64, height: 32, data: syntheticRgba(64, 32) };
    const psd = createPhotoshopDocument({
      document: doc,
      readLayerPixels: (layer) => (layer.id === top.id ? topPixels : bottomPixels),
      readMergedPixels: () => mergedPixels,
    });
    const psdFile = new File([psd.data as Uint8Array<ArrayBuffer>], 'multi-layer.psd');

    const photoshop = await import('@/lib/project/photoshop');
    const summarySpy = vi.spyOn(photoshop, 'readPhotoshopHandleSummary');
    const bufferSpy = vi.spyOn(photoshop, 'parsePhotoshopBuffer');
    const fileSpy = vi.spyOn(photoshop, 'parsePhotoshopFile');

    const result = await renderProjectThumbnail({ source: { kind: 'file', file: psdFile, width: 64, height: 32 }, edge: 32 });
    expect(summarySpy).toHaveBeenCalledOnce();
    expect(bufferSpy).not.toHaveBeenCalled();
    expect(fileSpy).not.toHaveBeenCalled();
    const expected = downsamplePixelBuffer(mergedPixels, 32);
    expect(result?.renderedEdge).toBe(32);
    expect(new Uint8Array((surface.putImageData.mock.calls[0]?.[0] as { data: Uint8ClampedArray }).data)).toEqual(expected.data);

    // Oversized >512 MB PSD, PSB, and ORA files fail safely before arrayBuffer() runs.
    const makeOversized = (name: string, size: number) => {
      const arrayBuffer = vi.fn(async () => { throw new Error(`arrayBuffer should not run for ${name}`); });
      return {
        arrayBuffer,
        file: {
          name,
          size,
          type: '',
          arrayBuffer,
          slice: () => ({ arrayBuffer: async () => new ArrayBuffer(0) }),
        } as unknown as File,
      };
    };

    for (const name of ['huge.psd', 'huge.psb']) {
      const oversized = makeOversized(name, MAX_PHOTOSHOP_FILE_BYTES + 1);
      await expect(
        renderProjectThumbnail({ source: { kind: 'file', file: oversized.file, width: 64, height: 32 }, edge: 32 }),
      ).rejects.toThrow(PhotoshopLimitError);
      expect(oversized.arrayBuffer).not.toHaveBeenCalled();
    }

    const openRaster = await import('@/lib/project/openRaster');
    const oraFileSpy = vi.spyOn(openRaster, 'parseOpenRasterFile');
    const oversizedOra = makeOversized('huge.ora', MAX_ARCHIVE_COMPRESSED_BYTES + 1);
    await expect(
      renderProjectThumbnail({ source: { kind: 'file', file: oversizedOra.file, width: 64, height: 32 }, edge: 32 }),
    ).rejects.toThrow(ArchiveLimitError);
    expect(oraFileSpy).toHaveBeenCalledOnce();
    expect(oversizedOra.arrayBuffer).not.toHaveBeenCalled();
  });
});
