import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeTiff } from '@/lib/image/tiffDecoder';

import { assembleCombinedPdfBlob } from './combinedPdf';
import {
  combinedPdfPageBudgetBytes,
  computeTargetDimensions,
  CONVERT_CAP_QUALITY_FLOOR,
  CONVERT_MAX_WORKERS,
  DEFAULT_CONVERT_SETTINGS,
  fitConvertTargetSize,
  formatByteTransition,
  isConvertiblePhotoFile,
  isNamingOnlySettingsPatch,
  planConvertedFileNames,
  samePixelConvertSettings,
} from './convertPhotosModel';
import {
  buildCombinedPdf,
  buildConvertedZip,
  convertWorkerPoolSize,
  runConvertBatch,
  type ConvertItemOutcome,
  type ConvertWorkerLike,
} from './convertPhotosPool';
import { compositeRgbaOnWhite, decodeTiffToSrgbPixels } from './convertPhotos.worker';
import {
  embedExifInBlob,
  extractNormalizedExif,
  extractNormalizedExifDetailed,
  hasTiffMetadataTags,
} from './exifCarrier';

/** Builds a minimal little-endian TIFF EXIF block containing Orientation + camera Make + GPS tag. */
function makeTiffExif(orientation: number, make = 'TestCam'): Uint8Array {
  const makeBytes = new TextEncoder().encode(`${make}\0`);
  // Header (8) + IFD0 count (2) + 2 entries (24) + nextIFD (4) = 38 bytes; Make string at offset 38.
  const total = 38 + makeBytes.length;
  const buf = new Uint8Array(total);
  const view = new DataView(buf.buffer);
  buf[0] = 0x49; buf[1] = 0x49; // 'II'
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, 2, true);
  // Entry 0: Make (0x010F), ASCII (2), count = makeBytes.length, offset = 38
  view.setUint16(10, 0x010f, true);
  view.setUint16(12, 2, true);
  view.setUint32(14, makeBytes.length, true);
  view.setUint32(18, 38, true);
  // Entry 1: Orientation (0x0112), SHORT (3), count = 1, inline value
  view.setUint16(22, 0x0112, true);
  view.setUint16(24, 3, true);
  view.setUint32(26, 1, true);
  view.setUint16(30, orientation, true);
  view.setUint32(34, 0, true);
  buf.set(makeBytes, 38);
  return buf;
}

function readExifOrientation(tiff: Uint8Array): number | null {
  const little = tiff[0] === 0x49;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const ifd0 = view.getUint32(4, little);
  const count = view.getUint16(ifd0, little);
  for (let i = 0; i < count; i += 1) {
    const entry = ifd0 + 2 + i * 12;
    if (view.getUint16(entry, little) === 0x0112) {
      return view.getUint16(entry + 8, little);
    }
  }
  return null;
}

function makeMinimalJpeg(extraSegments: Uint8Array[] = []): Uint8Array {
  const soi = Uint8Array.from([0xff, 0xd8]);
  const sos = Uint8Array.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xaa, 0xff, 0xd9]);
  const total = soi.length + extraSegments.reduce((s, p) => s + p.length, 0) + sos.length;
  const out = new Uint8Array(total);
  let pos = 0;
  out.set(soi, pos); pos += soi.length;
  for (const seg of extraSegments) { out.set(seg, pos); pos += seg.length; }
  out.set(sos, pos);
  return out;
}

/** Builds a minimal synthetic ISO-BMFF (HEIC-style) container carrying an Exif item via meta/iinf/iloc. */
function makeSyntheticHeicWithExif(tiff: Uint8Array): Uint8Array {
  const enc = new TextEncoder();
  const box = (type: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(8 + body.length);
    new DataView(out.buffer).setUint32(0, out.length, false);
    out.set(enc.encode(type), 4);
    out.set(body, 8);
    return out;
  };
  const ftyp = box('ftyp', enc.encode('heic\0\0\0\0heicmif1'));
  // infe v2: version(1)=2, flags(3)=0, item_id(2)=7, prot(2)=0, item_type(4)='Exif'
  const infeBody = new Uint8Array(12);
  infeBody[0] = 2;
  new DataView(infeBody.buffer).setUint16(4, 7, false);
  infeBody.set(enc.encode('Exif'), 8);
  const infe = box('infe', infeBody);

  // iinf v0: version/flags(4)=0, count(2)=1, infe
  const iinfBody = new Uint8Array(6 + infe.length);
  new DataView(iinfBody.buffer).setUint16(4, 1, false);
  iinfBody.set(infe, 6);
  const iinf = box('iinf', iinfBody);

  // Exif payload inside mdat: 4-byte exif_tiff_header_offset (=6) + 'Exif\0\0' + tiff
  const exifPayload = new Uint8Array(10 + tiff.length);
  new DataView(exifPayload.buffer).setUint32(0, 6, false);
  exifPayload.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 4);
  exifPayload.set(tiff, 10);
  const mdat = box('mdat', exifPayload);

  // iloc v0: version/flags(4)=0, offset_size=4|length_size=4 (0x44), base=0|0 (0x00), count(2)=1,
  // item_id(2)=7, data_ref(2)=0, extent_count(2)=1, offset(4), length(4) -> 22 bytes body
  const ilocBody = new Uint8Array(22);
  const iv = new DataView(ilocBody.buffer);
  ilocBody[4] = 0x44;
  ilocBody[5] = 0x00;
  iv.setUint16(6, 1, false);
  iv.setUint16(8, 7, false);
  iv.setUint16(10, 0, false);
  iv.setUint16(12, 1, false);
  // meta = 8(hdr) + 4(fullbox) + iinf.length + (8 + 22)
  const metaLength = 12 + iinf.length + 30;
  const exifAbsOffset = ftyp.length + metaLength + 8;
  iv.setUint32(14, exifAbsOffset, false);
  iv.setUint32(18, exifPayload.length, false);
  const iloc = box('iloc', ilocBody);

  const metaBody = new Uint8Array(4 + iinf.length + iloc.length);
  metaBody.set(iinf, 4);
  metaBody.set(iloc, 4 + iinf.length);
  const meta = box('meta', metaBody);

  const full = new Uint8Array(ftyp.length + meta.length + mdat.length);
  full.set(ftyp, 0);
  full.set(meta, ftyp.length);
  full.set(mdat, ftyp.length + meta.length);
  return full;
}

describe('convertPhotosModel', () => {
  it('plans original, suffixed, and sequentially numbered names with deduplication', () => {
    const files = [{ name: 'IMG_001.HEIC' }, { name: 'IMG_001.png' }, { name: 'Sunset.webp' }];
    expect(planConvertedFileNames(files, { ...DEFAULT_CONVERT_SETTINGS, format: 'jpeg', namingMode: 'original' }))
      .toEqual(['IMG_001.jpg', 'IMG_001 (2).jpg', 'Sunset.jpg']);

    expect(planConvertedFileNames(files, { ...DEFAULT_CONVERT_SETTINGS, format: 'webp', namingMode: 'suffix', nameSuffix: '_small' }))
      .toEqual(['IMG_001_small.webp', 'IMG_001_small (2).webp', 'Sunset_small.webp']);

    expect(planConvertedFileNames(files, { ...DEFAULT_CONVERT_SETTINGS, format: 'png', namingMode: 'number', namePrefix: 'trip', startNumber: 8 }))
      .toEqual(['trip-08.png', 'trip-09.png', 'trip-10.png']);
  });

  it('computes target dimensions without upscaling on longest-side mode', () => {
    expect(computeTargetDimensions(4000, 3000, { sizeMode: 'longest-side', longestSidePx: 2000, percent: 50 }))
      .toEqual({ width: 2000, height: 1500, resized: true });
    expect(computeTargetDimensions(1200, 800, { sizeMode: 'longest-side', longestSidePx: 2000, percent: 50 }))
      .toEqual({ width: 1200, height: 800, resized: false });
    expect(computeTargetDimensions(2000, 1000, { sizeMode: 'percent', longestSidePx: 2000, percent: 50 }))
      .toEqual({ width: 1000, height: 500, resized: true });
  });

  it('finds best quality before shrinking dimensions for a kB cap, then shrinks only when needed', async () => {
    // Synthetic byte curve: proportional to pixels * (0.2 + 0.8 * (q/100)^2)
    const sizeModel = (w: number, h: number, q: number) => Math.round((w * h) * (0.04 + 0.16 * ((q / 100) ** 2)));

    // Case 1: Fits by lowering quality alone (q=92 is ~526 KB, q=55 is ~265 KB; cap 350 KB needs no resize).
    const fitQuality = await fitConvertTargetSize({
      capBytes: 350_000,
      width: 2000,
      height: 1500,
      lossy: true,
      encode: async ({ quality, width, height }) => {
        const bytes = sizeModel(width, height, quality);
        return { bytes, result: { quality, width, height } };
      },
    });
    expect(fitQuality.overCap).toBe(false);
    expect(fitQuality.resizedForCap).toBe(false);
    expect(fitQuality.width).toBe(2000);
    expect(fitQuality.quality).toBeGreaterThanOrEqual(CONVERT_CAP_QUALITY_FLOOR);
    expect(fitQuality.quality).toBeLessThan(92);
    expect(fitQuality.bytes).toBeLessThanOrEqual(350_000);

    // Case 2: Even quality floor at 4000x3000 exceeds cap -> must shrink dimensions to fit.
    const fitResize = await fitConvertTargetSize({
      capBytes: 200_000,
      width: 4000,
      height: 3000,
      lossy: true,
      encode: async ({ quality, width, height }) => {
        const bytes = sizeModel(width, height, quality);
        return { bytes, result: { quality, width, height } };
      },
    });
    expect(fitResize.overCap).toBe(false);
    expect(fitResize.resizedForCap).toBe(true);
    expect(fitResize.width).toBeLessThan(4000);
    expect(fitResize.bytes).toBeLessThanOrEqual(200_000);
  });

  it('recognizes photo formats and formats total transitions cleanly', () => {
    expect(isConvertiblePhotoFile({ name: 'IMG_1024.HEIC', type: '' })).toBe(true);
    expect(isConvertiblePhotoFile({ name: 'shot.dng', type: '' })).toBe(true);
    expect(isConvertiblePhotoFile({ name: 'layers.psd', type: 'image/vnd.adobe.photoshop' })).toBe(false);
    expect(isConvertiblePhotoFile({ name: 'notes.txt', type: 'text/plain' })).toBe(false);
    expect(formatByteTransition(184_000_000, 21_000_000)).toBe('184 MB → 21 MB');
    expect(isNamingOnlySettingsPatch({ namingMode: 'suffix', nameSuffix: '-web' })).toBe(true);
    expect(isNamingOnlySettingsPatch({ combinedPdfName: 'book' })).toBe(true);
    expect(isNamingOnlySettingsPatch({ quality: 80 })).toBe(false);
    expect(combinedPdfPageBudgetBytes(200_000, 5)).toBeLessThan(40_000);
    expect(combinedPdfPageBudgetBytes(200_000, 5)).toBeGreaterThan(35_000);

    // Reverting a pixel-affecting option back to the converted settings restores up-to-date state;
    // naming changes and inactive sub-fields never mark results stale.
    expect(samePixelConvertSettings(DEFAULT_CONVERT_SETTINGS, { ...DEFAULT_CONVERT_SETTINGS, namingMode: 'suffix', nameSuffix: '-web' })).toBe(true);
    expect(samePixelConvertSettings(DEFAULT_CONVERT_SETTINGS, { ...DEFAULT_CONVERT_SETTINGS, longestSidePx: 800 })).toBe(true);
    expect(samePixelConvertSettings(DEFAULT_CONVERT_SETTINGS, { ...DEFAULT_CONVERT_SETTINGS, format: 'webp' })).toBe(false);
    expect(samePixelConvertSettings(DEFAULT_CONVERT_SETTINGS, { ...DEFAULT_CONVERT_SETTINGS, quality: 70 })).toBe(false);
    expect(samePixelConvertSettings({ ...DEFAULT_CONVERT_SETTINGS, format: 'png', quality: 85 }, { ...DEFAULT_CONVERT_SETTINGS, format: 'png', quality: 50 })).toBe(true);

    // White matte compositing for flattened JPEG/PDF thumbnails turns transparent pixels white and blends semi-alpha cleanly.
    const composited = compositeRgbaOnWhite(new Uint8Array([0, 0, 0, 0, 0, 0, 100, 128, 20, 40, 60, 255]));
    expect(Array.from(composited)).toEqual([255, 255, 255, 255, 127, 127, 177, 255, 20, 40, 60, 255]);
  });
});

/** Builds a minimal matrix/TRC Display P3 ICC profile (sRGB gamma curve + Display P3 D50 colorants). */
function makeDisplayP3Icc(): Uint8Array {
  const s15Fixed16 = (v: number) => Math.round(v * 65536);
  const xyzTag = (x: number, y: number, z: number) => {
    const out = new Uint8Array(20);
    const v = new DataView(out.buffer);
    out.set(new TextEncoder().encode('XYZ '), 0);
    v.setInt32(8, s15Fixed16(x), false);
    v.setInt32(12, s15Fixed16(y), false);
    v.setInt32(16, s15Fixed16(z), false);
    return out;
  };
  const curvGamma22 = new Uint8Array(14);
  curvGamma22.set(new TextEncoder().encode('curv'), 0);
  new DataView(curvGamma22.buffer).setUint32(8, 1, false);
  new DataView(curvGamma22.buffer).setUint16(12, Math.round(2.2 * 256), false);

  const tags: Array<[string, Uint8Array]> = [
    ['rXYZ', xyzTag(0.51512, 0.24120, -0.00105)],
    ['gXYZ', xyzTag(0.29198, 0.69225, 0.04189)],
    ['bXYZ', xyzTag(0.15710, 0.06657, 0.78407)],
    ['rTRC', curvGamma22],
    ['gTRC', curvGamma22],
    ['bTRC', curvGamma22],
  ];
  const headerAndTable = 132 + tags.length * 12;
  let total = headerAndTable;
  for (const [, data] of tags) total += (data.length + 3) & ~3;
  const buf = new Uint8Array(total);
  const view = new DataView(buf.buffer);
  const enc = new TextEncoder();
  view.setUint32(0, total, false);
  buf.set(enc.encode('RGB '), 16);
  buf.set(enc.encode('XYZ '), 20);
  buf.set(enc.encode('acsp'), 36);
  view.setUint32(128, tags.length, false);
  let cursor = headerAndTable;
  tags.forEach(([sig, data], idx) => {
    const at = 132 + idx * 12;
    buf.set(enc.encode(sig), at);
    view.setUint32(at + 4, cursor, false);
    view.setUint32(at + 8, data.length, false);
    buf.set(data, cursor);
    cursor += (data.length + 3) & ~3;
  });
  return buf;
}

/** Builds a minimal uncompressed 8-bit RGB TIFF with an optional embedded ICC profile. */
function makeRgbTiffWithIcc(rgb: readonly [number, number, number], icc: Uint8Array): Uint8Array {
  const entriesCount = 10;
  const ifdOffset = 8;
  const afterIfd = ifdOffset + 2 + entriesCount * 12 + 4;
  const bpsOffset = afterIfd; // 6 bytes
  const pixelOffset = bpsOffset + 6; // 3 bytes
  const iccOffset = (pixelOffset + 3 + 3) & ~3;
  const buf = new Uint8Array(iccOffset + icc.length);
  const view = new DataView(buf.buffer);
  buf[0] = 0x49; buf[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);
  view.setUint16(ifdOffset, entriesCount, true);
  let at = ifdOffset + 2;
  const put = (tag: number, type: number, count: number, value: number) => {
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, count, true);
    if (type === 3 && count === 1) view.setUint16(at + 8, value, true);
    else view.setUint32(at + 8, value, true);
    at += 12;
  };
  put(256, 3, 1, 1); // ImageWidth
  put(257, 3, 1, 1); // ImageLength
  put(258, 3, 3, bpsOffset); // BitsPerSample
  put(259, 3, 1, 1); // Compression = none
  put(262, 3, 1, 2); // Photometric = RGB
  put(273, 4, 1, pixelOffset); // StripOffsets
  put(277, 3, 1, 3); // SamplesPerPixel
  put(278, 3, 1, 1); // RowsPerStrip
  put(279, 4, 1, 3); // StripByteCounts
  put(34675, 7, icc.length, iccOffset); // ICCProfile
  view.setUint32(at, 0, true);
  view.setUint16(bpsOffset, 8, true);
  view.setUint16(bpsOffset + 2, 8, true);
  view.setUint16(bpsOffset + 4, 8, true);
  buf[pixelOffset] = rgb[0];
  buf[pixelOffset + 1] = rgb[1];
  buf[pixelOffset + 2] = rgb[2];
  buf.set(icc, iccOffset);
  return buf;
}

describe('TIFF single-transform color management', () => {
  it('never double-converts a Display P3 TIFF whose ICC profile decodeTiff already applied', async () => {
    const tiff = makeRgbTiffWithIcc([200, 120, 80], makeDisplayP3Icc());
    const reference = decodeTiff(tiff);
    expect(reference.colourProfile).toBe('applied');
    const converted = await decodeTiffToSrgbPixels(tiff);
    expect(Array.from(converted.data)).toEqual(Array.from(reference.data));
  });
});

describe('exifCarrier', () => {
  it('extracts EXIF from HEIC, resets Orientation to 1, and embeds into JPEG and PNG', async () => {
    const tiff = makeTiffExif(6, 'PhonePro');
    const heic = makeSyntheticHeicWithExif(tiff);
    const extracted = extractNormalizedExif(heic);
    expect(extracted).not.toBeNull();
    expect(readExifOrientation(extracted!)).toBe(1);
    expect(new TextDecoder().decode(extracted!)).toContain('PhonePro');

    // Embed into JPEG and re-extract.
    const jpegBlob = new Blob([makeMinimalJpeg() as BlobPart], { type: 'image/jpeg' });
    const withJpegExif = await embedExifInBlob(jpegBlob, 'jpeg', extracted);
    expect(withJpegExif.embedded).toBe(true);
    const reReadJpeg = extractNormalizedExif(new Uint8Array(await withJpegExif.blob.arrayBuffer()));
    expect(reReadJpeg).not.toBeNull();
    expect(readExifOrientation(reReadJpeg!)).toBe(1);
    expect(new TextDecoder().decode(reReadJpeg!)).toContain('PhonePro');

    // Embed into PNG and re-extract.
    const pngBytes = encodeRgba8Png({ width: 2, height: 2, data: new Uint8Array(16).fill(255) });
    const pngBlob = new Blob([pngBytes as BlobPart], { type: 'image/png' });
    const withPngExif = await embedExifInBlob(pngBlob, 'png', extracted);
    expect(withPngExif.embedded).toBe(true);
    const reReadPng = extractNormalizedExif(new Uint8Array(await withPngExif.blob.arrayBuffer()));
    expect(reReadPng).not.toBeNull();
    expect(readExifOrientation(reReadPng!)).toBe(1);
    expect(new TextDecoder().decode(reReadPng!)).toContain('PhonePro');
  });

  it('guards truncated ISO-BMFF iloc v2 / iinf v1 boxes and flags oversized >65 KB EXIF blocks', () => {
    const enc = new TextEncoder();
    const box = (type: string, body: Uint8Array): Uint8Array => {
      const out = new Uint8Array(8 + body.length);
      new DataView(out.buffer).setUint32(0, out.length, false);
      out.set(enc.encode(type), 4);
      out.set(body, 8);
      return out;
    };
    const ftyp = box('ftyp', enc.encode('avif\0\0\0\0avifmif1'));
    // Valid iinf pointing to Exif item 1, paired with truncated iloc v2 (only 8 body bytes, missing 4-byte itemCount).
    const infeBody = new Uint8Array(12);
    infeBody[0] = 2;
    new DataView(infeBody.buffer).setUint16(4, 1, false);
    infeBody.set(enc.encode('Exif'), 8);
    const iinfBody = new Uint8Array(6 + 8 + infeBody.length);
    new DataView(iinfBody.buffer).setUint16(4, 1, false);
    iinfBody.set(box('infe', infeBody), 6);
    const ilocV2Truncated = new Uint8Array(8);
    ilocV2Truncated[0] = 2;
    const metaBody = new Uint8Array(4 + 8 + iinfBody.length + 8 + ilocV2Truncated.length);
    metaBody.set(box('iinf', iinfBody), 4);
    metaBody.set(box('iloc', ilocV2Truncated), 4 + 8 + iinfBody.length);
    const truncatedAvif = new Uint8Array(ftyp.length + 8 + metaBody.length);
    truncatedAvif.set(ftyp, 0);
    truncatedAvif.set(box('meta', metaBody), ftyp.length);

    expect(extractNormalizedExifDetailed(truncatedAvif)).toEqual({ exif: null, hadMetadata: false });

    // Oversized >65 KB EXIF in a PNG eXIf chunk reports hadMetadata: true without embedding.
    const bigTiff = new Uint8Array(70_000);
    bigTiff.set(makeTiffExif(1, 'BigCam'), 0);
    const pngBase = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) });
    const exifChunk = new Uint8Array(12 + bigTiff.length);
    new DataView(exifChunk.buffer).setUint32(0, bigTiff.length, false);
    exifChunk.set(enc.encode('eXIf'), 4);
    exifChunk.set(bigTiff, 8);
    const bigExifPng = new Uint8Array(pngBase.length + exifChunk.length);
    bigExifPng.set(pngBase.subarray(0, 33), 0);
    bigExifPng.set(exifChunk, 33);
    bigExifPng.set(pngBase.subarray(33), 33 + exifChunk.length);
    expect(extractNormalizedExifDetailed(bigExifPng)).toEqual({ exif: null, hadMetadata: true });

    // TIFF camera tag detector distinguishes tagged vs untagged TIFF headers.
    expect(hasTiffMetadataTags(makeTiffExif(1, 'TiffCam'))).toBe(true);
    expect(hasTiffMetadataTags(makeRgbTiffWithIcc([10, 20, 30], makeDisplayP3Icc()))).toBe(false);
  });
});

describe('convertPhotosPool', () => {
  it('bounds worker concurrency to at most 4 and isolates a broken file without stopping the rest', async () => {
    expect(convertWorkerPoolSize({ hardwareConcurrency: 16, deviceMemory: 16 })).toBe(CONVERT_MAX_WORKERS);
    expect(convertWorkerPoolSize({ hardwareConcurrency: 16, deviceMemory: 2 })).toBe(1);

    let inFlight = 0;
    let peakInFlight = 0;
    const files = Array.from({ length: 12 }, (_, i) => new File([`data-${i}`], `photo-${i}.jpg`, { type: 'image/jpeg' }));
    const outcomes: ConvertItemOutcome[] = [];

    const createMockWorker = (): ConvertWorkerLike => {
      const worker: ConvertWorkerLike = {
        onmessage: null,
        onerror: null,
        terminate: () => {},
        postMessage: (req) => {
          inFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          queueMicrotask(() => {
            inFlight -= 1;
            if (req.task === 'convert' && req.file.name === 'photo-3.jpg') {
              worker.onerror?.(new Event('error') as ErrorEvent);
              return;
            }
            worker.onmessage?.({
              data: {
                id: req.id,
                task: 'convert',
                ok: true,
                blob: new Blob(['ok'], { type: 'image/jpeg' }),
                dpi: null,
                thumbBlob: null,
                sourceWidth: 100,
                sourceHeight: 100,
                outputWidth: 100,
                outputHeight: 100,
                hasTransparency: false,
                flattenedTransparency: false,
                fittedQuality: 85,
                resizedForCap: false,
                overCap: false,
                hadExif: false,
                exifPreserved: false,
              },
            } as MessageEvent);
          });
        },
      };
      return worker;
    };

    const run = runConvertBatch({
      files,
      settings: DEFAULT_CONVERT_SETTINGS,
      createWorker: createMockWorker,
      maxWorkers: 8,
      onOutcome: (outcome) => outcomes.push(outcome),
    });
    await run.done;

    expect(peakInFlight).toBeLessThanOrEqual(CONVERT_MAX_WORKERS);
    expect(outcomes).toHaveLength(12);
    expect(outcomes.filter((o) => o.ok)).toHaveLength(11);
    const broken = outcomes.find((o) => !o.ok);
    expect(broken?.index).toBe(3);
  });

  it('packs converted files into a valid ZIP archive and honors AbortSignal cancellation', async () => {
    const zipBlob = await buildConvertedZip([
      { name: 'a.jpg', blob: new Blob(['hello'], { type: 'image/jpeg' }) },
      { name: 'b.jpg', blob: new Blob(['world'], { type: 'image/jpeg' }) },
    ]);
    const unpacked = unzipSync(new Uint8Array(await zipBlob.arrayBuffer()));
    expect(Object.keys(unpacked).sort()).toEqual(['a.jpg', 'b.jpg']);
    expect(new TextDecoder().decode(unpacked['a.jpg'])).toBe('hello');
    expect(new TextDecoder().decode(unpacked['b.jpg'])).toBe('world');

    const controller = new AbortController();
    controller.abort();
    await expect(buildConvertedZip([{ name: 'a.jpg', blob: new Blob(['hello']) }], { signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
  });

  it('assembles a multi-page combined PDF with per-page DPI, JPEG zero-copy, and RGBA alpha SMask', async () => {
    const jpegBlob = new Blob([makeMinimalJpeg() as BlobPart], { type: 'image/jpeg' });
    const alphaPngBytes = encodeRgba8Png({
      width: 2,
      height: 2,
      data: new Uint8Array([
        255, 0, 0, 128, 0, 255, 0, 255,
        0, 0, 255, 255, 255, 255, 0, 64,
      ]),
    });
    const pngBlob = new Blob([alphaPngBytes as BlobPart], { type: 'image/png' });

    const pdfBlob = await buildCombinedPdf([
      { blob: jpegBlob, width: 300, height: 600, kind: 'jpeg', dpi: 300 },
      { blob: pngBlob, width: 2, height: 2, kind: 'rgba', dpi: 72 },
    ]);
    const text = new TextDecoder('latin1').decode(new Uint8Array(await pdfBlob.arrayBuffer()));
    expect(text.startsWith('%PDF-1.7')).toBe(true);
    expect(text).toContain('/Count 2');
    // Page 1 at 300 DPI: 300 px = 72 pt, 600 px = 144 pt. Page 2 at 72 DPI: 2x2 pt with SMask.
    expect(text).toContain('/MediaBox [0 0 72 144]');
    expect(text).toContain('/MediaBox [0 0 2 2]');
    expect(text).toContain('/Filter /DCTDecode');
    expect(text).toContain('/SMask ');
    expect(text).toContain('%%EOF');

    const controller = new AbortController();
    controller.abort();
    await expect(assembleCombinedPdfBlob([{ blob: jpegBlob, width: 10, height: 10, kind: 'jpeg' }], { isLive: () => !controller.signal.aborted }))
      .rejects.toMatchObject({ name: 'AbortError' });
  });
});
