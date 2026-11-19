import { afterEach, describe, expect, it, vi } from 'vitest';
import { bytesToBase64 } from '@/lib/automation/generalImage/pixels';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { GENERAL_IMAGE_METHOD_MARK_LIMITS } from '@/lib/automation/generalImage/methodBrandMarks';
import * as pngDecoder from '@/lib/image/pngDecoder';
import {
  decodeReplacementLogoFile,
  decodeReplacementMarkRgba,
  LOGO_FRAME_PREVIEW_EDGE,
  logoFramePreviewKey,
  renderReplacementLogoFramePreview,
  replacementMarkPlacementBox,
  replacementMarkPlacementIssue,
  withReplacementMarkInset,
} from './projectMethodBrandMarkUi';
import { formatMethodResultCardMarks, PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

function makeSolidPngFile(
  width: number,
  height: number,
  rgba: readonly [number, number, number, number],
  name = 'shop-logo.png',
): File {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  const png = encodeRgba8Png({ width, height, data });
  return new File([png], name, { type: 'image/png' });
}

function makeNoisyPngFile(width: number, height: number, name = 'noisy.png'): File {
  const data = new Uint8Array(width * height * 4);
  let seed = 0x12345678;
  for (let i = 0; i < data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed & 0xff;
    data[i + 1] = (seed >>> 8) & 0xff;
    data[i + 2] = (seed >>> 16) & 0xff;
    data[i + 3] = 255;
  }
  const png = encodeRgba8Png({ width, height, data });
  return new File([png], name, { type: 'image/png' });
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < data.length + 8; i += 1) crc = CRC_TABLE[(crc ^ out[i]!) & 0xff]! ^ (crc >>> 8);
  view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0, false);
  return out;
}

function concatBytes(...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.byteLength, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.byteLength; }
  return out;
}

function makeJpegHeaderOnly(width: number, height: number): Uint8Array<ArrayBuffer> {
  // SOI + SOF0 (precision=8, height, width, 1 component) + EOI
  const buf = new Uint8Array(2 + 2 + 11 + 2);
  const view = new DataView(buf.buffer);
  buf[0] = 0xff; buf[1] = 0xd8;
  buf[2] = 0xff; buf[3] = 0xc0;
  view.setUint16(4, 11, false);
  buf[6] = 8;
  view.setUint16(7, height, false);
  view.setUint16(9, width, false);
  buf[11] = 1; buf[12] = 1; buf[13] = 0x11; buf[14] = 0;
  buf[15] = 0xff; buf[16] = 0xd9;
  return buf;
}

function makeWebpVp8xHeader(width: number, height: number, animated = false): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(12 + 8 + 10);
  const view = new DataView(buf.buffer);
  buf.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, buf.byteLength - 8, true);
  buf.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  buf.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  view.setUint32(16, 10, true);
  buf[20] = animated ? 0x02 : 0x00;
  const wm1 = width - 1;
  const hm1 = height - 1;
  buf[24] = wm1 & 0xff; buf[25] = (wm1 >>> 8) & 0xff; buf[26] = (wm1 >>> 16) & 0xff;
  buf[27] = hm1 & 0xff; buf[28] = (hm1 >>> 8) & 0xff; buf[29] = (hm1 >>> 16) & 0xff;
  return buf;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('projectMethodBrandMarkUi', () => {
  it('decodes a valid straight-alpha PNG on device and round-trips its pixels', async () => {
    const file = makeSolidPngFile(80, 20, [20, 60, 140, 200]);
    const result = await decodeReplacementLogoFile(file, {
      corner: 'bottom-right',
      inset: 0.02,
      targetSize: { width: 1200, height: 1200 },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.mark.width).toBe(80);
    expect(result.mark.height).toBe(20);
    expect(result.mark.corner).toBe('bottom-right');
    expect(result.mark.size).toBe(GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultSizeFraction);
    expect(result.mark.inset).toBe(0.02);
    expect(result.byteLength).toBeLessThanOrEqual(GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes);

    const roundTrip = await decodeReplacementMarkRgba(result.mark);
    expect(roundTrip).not.toBeNull();
    expect(roundTrip?.width).toBe(80);
    expect(roundTrip?.height).toBe(20);
    expect([roundTrip?.rgba[0], roundTrip?.rgba[1], roundTrip?.rgba[2], roundTrip?.rgba[3]]).toEqual([20, 60, 140, 200]);
  });

  it('refuses oversized dimensions, oversized PNG bytes, blank images, and unsupported files with plain copy', async () => {
    const tooWide = makeSolidPngFile(1025, 40, [10, 10, 10, 255], 'wide.png');
    const wideResult = await decodeReplacementLogoFile(tooWide);
    expect(wideResult.ok).toBe(false);
    if (!wideResult.ok) {
      expect(wideResult.error).toBe('too-large-dimensions');
      expect(wideResult.message).toContain('1,024');
      expect(wideResult.message).toContain('32 KB');
    }

    const noisy = makeNoisyPngFile(220, 120, 'heavy.png');
    const heavyResult = await decodeReplacementLogoFile(noisy);
    expect(heavyResult.ok).toBe(false);
    if (!heavyResult.ok) {
      expect(heavyResult.error).toBe('too-large-bytes');
      expect(heavyResult.message).toContain('32 KB');
    }

    const blank = makeSolidPngFile(40, 20, [0, 0, 0, 0], 'blank.png');
    const blankResult = await decodeReplacementLogoFile(blank);
    expect(blankResult.ok).toBe(false);
    if (!blankResult.ok) {
      expect(blankResult.error).toBe('blank');
      expect(blankResult.message).toBe(COPY.logoBlankError);
    }

    const badType = new File(['hello'], 'logo.txt', { type: 'text/plain' });
    const badResult = await decodeReplacementLogoFile(badType);
    expect(badResult.ok).toBe(false);
    if (!badResult.ok) {
      expect(badResult.error).toBe('unsupported');
      expect(badResult.message).toBe(COPY.logoUnreadableError);
    }
  });

  it('refuses oversized PNGs with >512 KiB text chunks, oversized JPEG/WebP, and animated PNG/WebP BEFORE any pixel decode', async () => {
    const decodePngSpy = vi.spyOn(pngDecoder, 'decodePngPixels');
    const createBitmapSpy = vi.fn(async () => { throw new Error('bitmap decode must not be reached'); });
    vi.stubGlobal('createImageBitmap', createBitmapSpy);

    // Reviewer construction: valid 2,048 × 4 PNG with a 512 KiB tEXt chunk before IDAT.
    const baseWide = encodeRgba8Png({ width: 2048, height: 4, data: new Uint8Array(2048 * 4 * 4).fill(255) });
    const bigTextPayload = new Uint8Array(512 * 1024);
    bigTextPayload.set(new TextEncoder().encode('Comment\0'), 0);
    bigTextPayload.fill(0x41, 8);
    const wideWithBigText = concatBytes(baseWide.subarray(0, 33), pngChunk('tEXt', bigTextPayload), baseWide.subarray(33));
    const wideRes = await decodeReplacementLogoFile(new File([wideWithBigText], 'wide-text.png', { type: 'image/png' }));
    expect(wideRes.ok).toBe(false);
    if (!wideRes.ok) expect(wideRes.error).toBe('too-large-dimensions');

    // Oversized JPEG must be refused from header before createImageBitmap.
    const bigJpeg = new File([makeJpegHeaderOnly(2048, 64)], 'wide.jpg', { type: 'image/jpeg' });
    const jpegRes = await decodeReplacementLogoFile(bigJpeg);
    expect(jpegRes.ok).toBe(false);
    if (!jpegRes.ok) expect(jpegRes.error).toBe('too-large-dimensions');

    // Oversized WebP must be refused from header before createImageBitmap.
    const bigWebp = new File([makeWebpVp8xHeader(2048, 64, false)], 'wide.webp', { type: 'image/webp' });
    const webpRes = await decodeReplacementLogoFile(bigWebp);
    expect(webpRes.ok).toBe(false);
    if (!webpRes.ok) expect(webpRes.error).toBe('too-large-dimensions');

    // Animated PNG (APNG with acTL chunk) must be refused before decode.
    const smallPng = encodeRgba8Png({ width: 40, height: 20, data: new Uint8Array(40 * 20 * 4).fill(255) });
    const actlData = new Uint8Array(8);
    new DataView(actlData.buffer).setUint32(0, 2, false);
    const apng = concatBytes(smallPng.subarray(0, 33), pngChunk('acTL', actlData), smallPng.subarray(33));
    const apngRes = await decodeReplacementLogoFile(new File([apng], 'anim.png', { type: 'image/png' }));
    expect(apngRes.ok).toBe(false);

    // Animated WebP must be refused before createImageBitmap.
    const animWebp = new File([makeWebpVp8xHeader(64, 64, true)], 'anim.webp', { type: 'image/webp' });
    const animWebpRes = await decodeReplacementLogoFile(animWebp);
    expect(animWebpRes.ok).toBe(false);

    // Unrecognized bytes claiming image/png must be refused before createImageBitmap.
    const fakePng = new File([new TextEncoder().encode('GIF89a\x01\x00\x01\x00')], 'fake.png', { type: 'image/png' });
    const fakeRes = await decodeReplacementLogoFile(fakePng);
    expect(fakeRes.ok).toBe(false);

    // Embedded mark pre-draw check refuses a PNG carrying an ancillary text chunk before pixel decode.
    const withText = concatBytes(smallPng.subarray(0, 33), pngChunk('tEXt', new TextEncoder().encode('Comment\0hi')), smallPng.subarray(33));
    const predraw = await decodeReplacementMarkRgba({
      pngBase64: bytesToBase64(withText),
      sha256: 'a'.repeat(64),
      width: 40,
      height: 20,
      corner: 'bottom-right',
      size: 0.2,
    });
    expect(predraw).toBeNull();

    expect(decodePngSpy).not.toHaveBeenCalled();
    expect(createBitmapSpy).not.toHaveBeenCalled();
  });

  it('computes corner placement boxes, inset clamping, and height/bounds checks', async () => {
    const file = makeSolidPngFile(100, 100, [12, 34, 56, 255]);
    const decoded = await decodeReplacementLogoFile(file, {
      corner: 'top-left',
      size: 0.2,
      inset: 0.03,
      targetSize: { width: 1000, height: 1000 },
    });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;

    expect(replacementMarkPlacementBox(decoded.mark, { width: 1000, height: 1000 })).toEqual({
      x: 30, y: 30, width: 200, height: 200,
    });
    expect(replacementMarkPlacementIssue(decoded.mark, { width: 1000, height: 1000 })).toBeNull();

    const tall = { ...decoded.mark, size: 0.3 };
    expect(replacementMarkPlacementIssue(tall, { width: 1000, height: 1000 })).toBe('too-tall');

    const clamped = withReplacementMarkInset(decoded.mark, 0.5);
    expect(clamped.inset).toBe(GENERAL_IMAGE_METHOD_MARK_LIMITS.maxInsetFraction);
    expect(clamped.insetX).toBe(GENERAL_IMAGE_METHOD_MARK_LIMITS.maxInsetFraction);
    expect(clamped.insetY).toBe(GENERAL_IMAGE_METHOD_MARK_LIMITS.maxInsetFraction);

    // Asymmetric insetX/insetY are read into placement and overridden cleanly when the single slider writes an inset.
    const asymmetric = { ...decoded.mark, insetX: 0.015, insetY: 0.045 };
    expect(replacementMarkPlacementBox(asymmetric, { width: 1000, height: 1000 })).toEqual({
      x: 15, y: 45, width: 200, height: 200,
    });
    const updated = withReplacementMarkInset(asymmetric, 0.06);
    expect(updated.insetX).toBe(0.06);
    expect(updated.insetY).toBe(0.06);
    expect(replacementMarkPlacementBox(updated, { width: 1000, height: 1000 })).toEqual({
      x: 60, y: 60, width: 200, height: 200,
    });
  });

  it('renders a whole-frame ~220 px preview with the framed sample and live logo placement that updates on corner, width, and distance changes', () => {
    const logoRgba = new Uint8Array(40 * 10 * 4);
    for (let i = 0; i < logoRgba.length; i += 4) {
      logoRgba[i] = 10;
      logoRgba[i + 1] = 20;
      logoRgba[i + 2] = 220;
      logoRgba[i + 3] = 255;
    }
    const sampleRgba = new Uint8Array(100 * 100 * 4);
    for (let i = 0; i < sampleRgba.length; i += 4) {
      sampleRgba[i] = 255;
      sampleRgba[i + 1] = 255;
      sampleRgba[i + 2] = 255;
      sampleRgba[i + 3] = 255;
    }
    // Paint a centered green product in the sample.
    for (let y = 20; y < 80; y++) {
      for (let x = 35; x < 65; x++) {
        const p = (y * 100 + x) * 4;
        sampleRgba[p] = 40;
        sampleRgba[p + 1] = 160;
        sampleRgba[p + 2] = 60;
      }
    }
    // Paint a bright red old badge in bottom-right of the sample.
    for (let y = 80; y < 95; y++) {
      for (let x = 70; x < 95; x++) {
        const p = (y * 100 + x) * 4;
        sampleRgba[p] = 255;
        sampleRgba[p + 1] = 0;
        sampleRgba[p + 2] = 0;
      }
    }

    const baseInput = {
      target: { width: 1000, height: 1000 },
      backgroundHex: '#ffffff',
      margin: 0.05,
      logoPixels: { width: 40, height: 10, rgba: logoRgba },
      sample: {
        pixels: { width: 100, height: 100, rgba: sampleRgba },
        sourceSize: { width: 1000, height: 1000 },
        oldMarkBox: { x: 70, y: 80, width: 25, height: 15 },
        subjectAlpha: null,
        subjectBounds: null,
      },
    };

    const bottomRight = renderReplacementLogoFramePreview({
      ...baseInput,
      mark: { width: 40, height: 10, corner: 'bottom-right', size: 0.2, inset: 0.02 },
    });
    expect(bottomRight.width).toBe(LOGO_FRAME_PREVIEW_EDGE);
    expect(bottomRight.height).toBe(LOGO_FRAME_PREVIEW_EDGE);

    // Center of frame shows the green product.
    const center = (110 * bottomRight.width + 110) * 4;
    expect(bottomRight.rgba[center + 1]).toBeGreaterThan(120);

    // Bottom-right logo sits at ~x=[172..216], y=[205..216].
    const brPixel = (210 * bottomRight.width + 194) * 4;
    expect(bottomRight.rgba[brPixel + 2]).toBeGreaterThan(180);

    // Changing corner to top-left moves the blue logo to top-left and clears bottom-right.
    const topLeft = renderReplacementLogoFramePreview({
      ...baseInput,
      mark: { width: 40, height: 10, corner: 'top-left', size: 0.2, inset: 0.02 },
    });
    const tlPixel = (10 * topLeft.width + 24) * 4;
    expect(topLeft.rgba[tlPixel + 2]).toBeGreaterThan(180);
    expect([topLeft.rgba[brPixel], topLeft.rgba[brPixel + 1], topLeft.rgba[brPixel + 2]]).toEqual([255, 255, 255]);

    // Changing width and distance changes the rendered pixels.
    const widerFarther = renderReplacementLogoFramePreview({
      ...baseInput,
      mark: { width: 40, height: 10, corner: 'top-left', size: 0.3, inset: 0.08 },
    });
    expect(Buffer.compare(Buffer.from(widerFarther.rgba), Buffer.from(topLeft.rgba))).not.toBe(0);

    // Portrait 4:5 result preserves aspect ratio within 220 px.
    const portrait = renderReplacementLogoFramePreview({
      ...baseInput,
      target: { width: 1600, height: 2000 },
      mark: { width: 40, height: 10, corner: 'bottom-right', size: 0.2, inset: 0.02 },
    });
    expect(portrait.width).toBe(176);
    expect(portrait.height).toBe(220);
  });

  it('formats card marks with at most two visible marks and moves extras behind details', () => {
    expect(formatMethodResultCardMarks({})).toEqual({ visible: [], overflow: [], details: [] });

    expect(formatMethodResultCardMarks({
      markAction: 'replaced',
      enlargementLabel: '1.2x',
      marginAdjusted: true,
    })).toEqual({
      visible: [COPY.logoReplaced, COPY.productEnlarged('1.2×')],
      overflow: [COPY.keptOriginalSize],
      details: [],
    });

    expect(formatMethodResultCardMarks({
      markAction: 'not-checked',
    })).toEqual({
      visible: [COPY.logoNotChecked],
      overflow: [],
      details: [COPY.logoNotCheckedDetail],
    });

    expect(formatMethodResultCardMarks({
      markNotFound: true,
    })).toEqual({
      visible: [COPY.logoNotFound],
      overflow: [],
      details: [],
    });

    expect(formatMethodResultCardMarks({
      markAction: 'replaced',
      marginTextLeftOut: true,
      enlargementLabel: '1.1x',
    })).toEqual({
      visible: [COPY.logoReplaced, COPY.marginTextLeftOut],
      overflow: [COPY.productEnlarged('1.1×')],
      details: [],
    });
  });

  it('changes logoFramePreviewKey whenever any frame-affecting setting, logo byte, or sample content version changes', () => {
    const sampleA = {
      id: 'sample-1',
      title: 'Locker 1',
      width: 1000,
      height: 1000,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      revisionAtAdd: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: 'tile-v1' },
    };
    const markA = {
      pngBase64: 'logo-bytes-A',
      sha256: 'a'.repeat(64),
      width: 120,
      height: 30,
      corner: 'bottom-right' as const,
      size: 0.22,
      inset: 0.02,
    };
    const markSetA = {
      photos: 4,
      distinctPhotos: 4,
      templates: [{
        id: 'tmpl-br',
        corner: 'bottom-right' as const,
        witnesses: 4,
        members: 4,
        patchRgba: new Uint8Array(4),
        patchInk: new Uint8Array(1),
        scaleAnchors: [],
        sample: { width: 1, height: 1, rgba: new Uint8Array(4) },
      }],
    };
    const base = {
      target: { width: 1200, height: 1200 },
      backgroundHex: '#ffffff',
      margin: 0.08,
      maxEnlargement: 1.25,
      whenTooSmall: 'needs-check' as const,
      mark: markA,
      sample: sampleA,
      markSet: markSetA,
      hasLoadedSample: true,
    };
    const baseKey = logoFramePreviewKey(base);
    expect(logoFramePreviewKey({ ...base })).toBe(baseKey);
    expect(logoFramePreviewKey({ ...base, mark: { ...markA, corner: 'top-left' } })).not.toBe(baseKey);
    expect(logoFramePreviewKey({ ...base, mark: { ...markA, size: 0.28 } })).not.toBe(baseKey);
    expect(logoFramePreviewKey({ ...base, mark: { ...markA, inset: 0.05 } })).not.toBe(baseKey);
    expect(logoFramePreviewKey({ ...base, mark: { ...markA, insetX: 0.04, insetY: 0.02 } })).not.toBe(baseKey);
    expect(logoFramePreviewKey({ ...base, mark: { ...markA, insetX: 0.02, insetY: 0.04 } })).not.toBe(baseKey);
    expect(logoFramePreviewKey({ ...base, target: { width: 1600, height: 2000 } })).not.toBe(baseKey);
    expect(logoFramePreviewKey({ ...base, margin: 0.12 })).not.toBe(baseKey);
    expect(logoFramePreviewKey({ ...base, backgroundHex: '#f2f2f2' })).not.toBe(baseKey);
    expect(logoFramePreviewKey({ ...base, mark: { ...markA, pngBase64: 'logo-bytes-B' } })).not.toBe(baseKey);
    expect(logoFramePreviewKey({ ...base, sample: { ...sampleA, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-v2' } } })).not.toBe(baseKey);
    expect(logoFramePreviewKey({ ...base, sample: { ...sampleA, revisionAtAdd: 2 } })).not.toBe(baseKey);
    expect(logoFramePreviewKey({
      ...base,
      markSet: { ...markSetA, templates: [{ ...markSetA.templates[0]!, id: 'tmpl-tl', corner: 'top-left' as const }] },
    })).not.toBe(baseKey);
  });
});
