import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '@/lib/marketplace/types';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, extractSurroundContrastMarkMask } from './sceneModel';
import {
  detectStraightStructuralLines,
  detectWholeFrameStructuralLines,
  extractStructuralLineProtectionConstraint,
  isStructuralLineProtectionNoun,
} from './structuralLineProtection';

function makeDoorPanel(width: number, height: number, base = 170): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    data[o] = base;
    data[o + 1] = base;
    data[o + 2] = base - 2;
    data[o + 3] = 255;
  }
  return { width, height, data };
}

function drawStraightGroove(
  img: RgbaImage,
  opts: Readonly<{
    orientation: 'horizontal' | 'vertical';
    start: number;
    end: number;
    intercept: number;
    slope?: number;
    tone?: number;
    thickness?: number;
  }>,
): Uint8Array {
  const { width, height, data } = img;
  const slope = opts.slope ?? 0;
  const tone = opts.tone ?? 62;
  const thickness = opts.thickness ?? 2;
  const mask = new Uint8Array(width * height);
  for (let u = opts.start; u <= opts.end; u++) {
    const center = opts.intercept + slope * u;
    const v0 = Math.floor(center - (thickness - 1) / 2);
    const v1 = v0 + thickness - 1;
    for (let v = v0; v <= v1; v++) {
      const x = opts.orientation === 'horizontal' ? u : v;
      const y = opts.orientation === 'horizontal' ? v : u;
      if (x < 0 || x >= width || y < 0 || y >= height) continue;
      const idx = y * width + x;
      const o = idx * 4;
      data[o] = tone;
      data[o + 1] = tone;
      data[o + 2] = tone;
      data[o + 3] = 255;
      mask[idx] = 255;
    }
  }
  return mask;
}

function drawBrightScratch(
  img: RgbaImage,
  opts: Readonly<{ orientation: 'horizontal' | 'vertical'; u0: number; u1: number; vCenter: number }>,
): Uint8Array {
  const { width, height, data } = img;
  const mask = new Uint8Array(width * height);
  for (let u = opts.u0; u <= opts.u1; u++) {
    const wobble = Math.round(Math.sin((u - opts.u0) * 0.25) * 0.5);
    for (let dv = -1; dv <= 1; dv++) {
      const v = opts.vCenter + wobble + dv;
      const x = opts.orientation === 'horizontal' ? u : v;
      const y = opts.orientation === 'horizontal' ? v : u;
      if (x < 0 || x >= width || y < 0 || y >= height) continue;
      const idx = y * width + x;
      const o = idx * 4;
      const tone = dv === 0 ? 245 : 210;
      data[o] = tone;
      data[o + 1] = tone;
      data[o + 2] = tone - 2;
      data[o + 3] = 255;
      mask[idx] = 255;
    }
  }
  return mask;
}

function countOverlap(a: Uint8Array, b: Uint8Array): number {
  let count = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i]! >= 128 && b[i]! >= 128) count++;
  }
  return count;
}

describe('structuralLineProtection', () => {
  it('recognizes structural line protection nouns and rejects marks/objects', () => {
    expect(isStructuralLineProtectionNoun('door frame lines')).toBe(true);
    expect(isStructuralLineProtectionNoun('the horizontal door gap')).toBe(true);
    expect(isStructuralLineProtectionNoun('cabinet seams')).toBe(true);
    expect(isStructuralLineProtectionNoun('vertical panel lines')).toBe(true);
    expect(isStructuralLineProtectionNoun('door frame line')).toBe(true);

    expect(isStructuralLineProtectionNoun('scratch')).toBe(false);
    expect(isStructuralLineProtectionNoun('red promotional text')).toBe(false);
    expect(isStructuralLineProtectionNoun('yellow price tag')).toBe(false);
    expect(isStructuralLineProtectionNoun('logo badge')).toBe(false);
    expect(isStructuralLineProtectionNoun('')).toBe(false);
  });

  it('compiles follow-up structural-line preservation clauses into host constraints', () => {
    const backoff = extractStructuralLineProtectionConstraint(['Too far, back off. Keep the door frame lines.']);
    expect(backoff).toEqual({ protectStructuralLines: true, backOff: true, strictMarginPx: 1 });

    const preserve = extractStructuralLineProtectionConstraint(['Preserve the panel seams']);
    expect(preserve).toEqual({ protectStructuralLines: true, backOff: false, strictMarginPx: 1 });

    const negated = extractStructuralLineProtectionConstraint(["Don't erase the door gaps!"]);
    expect(negated).toEqual({ protectStructuralLines: true, backOff: false, strictMarginPx: 1 });

    expect(extractStructuralLineProtectionConstraint(['Fix the scratch.'])).toBeNull();
    expect(extractStructuralLineProtectionConstraint(['Remove the yellow price tag.'])).toBeNull();
    expect(extractStructuralLineProtectionConstraint(['Too far, back off.'])).toBeNull();
  });

  it('protects an intact horizontal or gently sloped door gap adjacent to a scratch', () => {
    const img = makeDoorPanel(180, 120);
    const gapMask = drawStraightGroove(img, {
      orientation: 'horizontal',
      start: 10,
      end: 170,
      intercept: 36,
      slope: 0.06,
      thickness: 2,
    });
    const scratchMask = drawBrightScratch(img, {
      orientation: 'horizontal',
      u0: 54,
      u1: 120,
      vCenter: 47,
    });
    const roi = { x: 48, y: 34, width: 84, height: 22 };

    const detected = detectStraightStructuralLines(img, roi, {
      requireTwoSidedExterior: true,
      requireIntactAcrossRoi: true,
      marginPx: 1,
    });
    expect(detected.reached).toBe(1);
    expect(detected.lines.length).toBe(1);
    expect(detected.lines[0]!.orientation).toBe('horizontal');
    expect(Math.abs(detected.lines[0]!.slope - 0.06)).toBeLessThan(0.02);
    expect(detected.protectedPixels).toBeGreaterThan(100);

    // Every pixel of the door gap inside ROI is protected; zero scratch pixels are protected.
    let gapInRoi = 0;
    for (let y = roi.y; y < roi.y + roi.height; y++) {
      for (let x = roi.x; x < roi.x + roi.width; x++) {
        if (gapMask[y * img.width + x]) gapInRoi++;
      }
    }
    expect(countOverlap(detected.mask, gapMask)).toBe(gapInRoi);
    expect(countOverlap(detected.mask, scratchMask)).toBe(0);

    // First-pass mark extraction isolates only the scratch and excludes the intact door gap line.
    const extracted = extractSurroundContrastMarkMask(img, roi);
    expect(extracted).not.toBeNull();
    expect(countOverlap(extracted!.mask, gapMask)).toBe(0);
    expect(countOverlap(extracted!.core, gapMask)).toBe(0);
    expect(countOverlap(extracted!.mask, scratchMask)).toBeGreaterThan(120);
  });

  it('protects a vertical door gap beside a vertical scratch and resists grazing bright halos', () => {
    const img = makeDoorPanel(120, 180);
    const gapMask = drawStraightGroove(img, {
      orientation: 'vertical',
      start: 10,
      end: 170,
      intercept: 60,
      slope: 0,
      thickness: 2,
    });
    // Plant a bright scratch right next to the vertical groove (only 2 px from groove center).
    const scratchMask = drawBrightScratch(img, {
      orientation: 'vertical',
      u0: 54,
      u1: 124,
      vCenter: 56,
    });
    const roi = { x: 48, y: 46, width: 24, height: 88 };

    const detected = detectStraightStructuralLines(img, roi, {
      requireTwoSidedExterior: true,
      requireIntactAcrossRoi: true,
      marginPx: 1,
    });
    expect(detected.lines.length).toBe(1);
    expect(detected.lines[0]!.orientation).toBe('vertical');
    expect(countOverlap(detected.mask, scratchMask)).toBe(0);

    const extracted = extractSurroundContrastMarkMask(img, roi);
    expect(extracted).not.toBeNull();
    expect(countOverlap(extracted!.mask, gapMask)).toBe(0);
    expect(countOverlap(extracted!.mask, scratchMask)).toBeGreaterThan(100);
  });

  it('does not protect a solid coloured sticker covering a seam (preserves default mark removal)', () => {
    const img = makeDoorPanel(180, 120);
    drawStraightGroove(img, {
      orientation: 'horizontal',
      start: 10,
      end: 170,
      intercept: 55,
      thickness: 2,
    });
    // Paint an orange stock sticker completely covering the seam across the ROI.
    const roi = { x: 56, y: 40, width: 64, height: 32 };
    for (let y = roi.y; y < roi.y + roi.height; y++) {
      for (let x = roi.x; x < roi.x + roi.width; x++) {
        const o = (y * img.width + x) * 4;
        img.data[o] = 234;
        img.data[o + 1] = 103;
        img.data[o + 2] = 52;
        img.data[o + 3] = 255;
      }
    }

    const detected = detectStraightStructuralLines(img, roi, {
      requireTwoSidedExterior: true,
      requireIntactAcrossRoi: true,
      marginPx: 1,
    });
    expect(detected.protectedPixels).toBe(0);
    expect(detected.lines.length).toBe(0);
  });

  it('returns zero protected pixels on a clean sham panel without structural lines', () => {
    const img = makeDoorPanel(160, 120);
    const detected = detectStraightStructuralLines(img, { x: 40, y: 30, width: 80, height: 40 });
    expect(detected.reached).toBe(1);
    expect(detected.protectedPixels).toBe(0);
    expect(detected.lines.length).toBe(0);
  });

  it('supports one-sided continuation for corner frame lines only when requireTwoSidedExterior is false', () => {
    const img = makeDoorPanel(180, 120);
    // Groove enters from left exterior and terminates inside ROI (a door corner).
    drawStraightGroove(img, {
      orientation: 'horizontal',
      start: 10,
      end: 100,
      intercept: 50,
      thickness: 2,
    });
    const roi = { x: 50, y: 36, width: 70, height: 30 };

    const firstPass = detectStraightStructuralLines(img, roi, {
      requireTwoSidedExterior: true,
      requireIntactAcrossRoi: true,
    });
    expect(firstPass.protectedPixels).toBe(0);

    const followup = detectStraightStructuralLines(img, roi, {
      requireTwoSidedExterior: false,
      requireIntactAcrossRoi: false,
    });
    expect(followup.protectedPixels).toBeGreaterThan(80);
    expect(followup.lines.length).toBe(1);
  });

  it('grounds find "door frame lines" both with and without near via SceneModel without swallowing a scratch', async () => {
    const img = makeDoorPanel(180, 140);
    const gapMask = drawStraightGroove(img, {
      orientation: 'horizontal',
      start: 10,
      end: 170,
      intercept: 44,
      thickness: 2,
    });
    const scratchMask = drawBrightScratch(img, {
      orientation: 'horizontal',
      u0: 54,
      u1: 120,
      vCenter: 52,
    });
    const pixels = encodeGeneralImagePixels(img.width, img.height, img.data)!;
    const scene = buildTier0SceneModel({
      pixels,
      nativeSize: { width: img.width, height: img.height },
      documentRevision: 'test-structural-find',
    })!;
    const signal = new AbortController().signal;

    // 1. Boxed `find` with `near` covering both the door gap line and the scratch.
    const near = {
      left: Math.floor((48 / img.width) * 10_000),
      top: Math.floor((38 / img.height) * 10_000),
      right: Math.ceil((132 / img.width) * 10_000),
      bottom: Math.ceil((62 / img.height) * 10_000),
    };
    const boxed = await scene.groundPartQuery(
      'door-frame-lines-boxed',
      { kind: 'find', noun: 'door frame lines', count: 'all', near },
      signal,
    );
    expect(boxed.status).toBe('resolved');
    if (boxed.status === 'resolved') {
      const part = boxed.parts[0]!;
      expect(part.kind).toBe('product-subpart');
      const alpha = part.mask.resolveWorkingMask();
      expect(countOverlap(alpha, gapMask)).toBeGreaterThan(100);
      expect(countOverlap(alpha, scratchMask)).toBe(0);
    }

    // 2. Unboxed `find` without `near` resolves via whole-frame structural line detection.
    const unboxed = await scene.groundPartQuery(
      'door-frame-lines-whole',
      { kind: 'find', noun: 'door frame lines', count: 'all' },
      signal,
    );
    expect(unboxed.status).toBe('resolved');
    if (unboxed.status === 'resolved') {
      const alpha = unboxed.parts[0]!.mask.resolveWorkingMask();
      expect(countOverlap(alpha, gapMask)).toBeGreaterThan(200);
      expect(countOverlap(alpha, scratchMask)).toBe(0);
    }

    // 3. Direct whole-frame helper ignores localized scratches.
    const whole = detectWholeFrameStructuralLines(img);
    expect(whole.lines.length).toBeGreaterThanOrEqual(1);
    expect(countOverlap(whole.mask, scratchMask)).toBe(0);
  });

  it('returns missing for find "door frame lines" on a clean panel instead of falling through to a nearby scratch', async () => {
    const img = makeDoorPanel(180, 140);
    drawBrightScratch(img, {
      orientation: 'horizontal',
      u0: 60,
      u1: 110,
      vCenter: 60,
    });
    const pixels = encodeGeneralImagePixels(img.width, img.height, img.data)!;
    const scene = buildTier0SceneModel({
      pixels,
      nativeSize: { width: img.width, height: img.height },
      documentRevision: 'test-no-lines',
    })!;
    const near = {
      left: Math.floor((50 / img.width) * 10_000),
      top: Math.floor((48 / img.height) * 10_000),
      right: Math.ceil((120 / img.width) * 10_000),
      bottom: Math.ceil((74 / img.height) * 10_000),
    };
    const res = await scene.groundPartQuery(
      'door-frame-lines-missing',
      { kind: 'find', noun: 'door frame lines', count: 'all', near },
      new AbortController().signal,
    );
    expect(res.status).toBe('missing');
  });
});
