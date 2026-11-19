import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { GENERAL_IMAGE_METHOD_MARK_LIMITS } from '@/lib/automation/generalImage/methodBrandMarks';
import {
  decodeReplacementLogoFile,
  decodeReplacementMarkRgba,
  LOGO_FRAME_PREVIEW_EDGE,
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
  });
});
