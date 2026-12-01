import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '@/lib/marketplace/types';
import { detectNeutralOverlayStrokes } from './neutralOverlayGrounding';

function makeShadedPanel(width: number, height: number, base = 115, slopeX = 0.22, slopeY = 0.14): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const v = Math.max(0, Math.min(255, Math.round(base + slopeX * x + slopeY * y)));
      data.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function blendPixel(data: Uint8Array, width: number, x: number, y: number, rgb: readonly [number, number, number], alpha: number): void {
  const o = (y * width + x) * 4;
  for (let c = 0; c < 3; c += 1) {
    data[o + c] = Math.max(0, Math.min(255, Math.round(data[o + c]! * (1 - alpha) + rgb[c]! * alpha)));
  }
}

function drawBlockWord(
  image: RgbaImage,
  startX: number,
  startY: number,
  rgb: readonly [number, number, number],
  opacity: number,
): Uint8Array {
  const truth = new Uint8Array(image.width * image.height);
  let left = startX;
  for (const letter of ['H', 'E', 'L', 'L', 'O']) {
    for (let r = 0; r < 24; r += 1) {
      for (let c = 0; c < 16; c += 1) {
        const on = c < 4
          || (letter === 'H' && (c >= 12 || (r >= 10 && r < 14)))
          || (letter === 'E' && (r < 4 || (r >= 10 && r < 14) || r >= 20))
          || (letter === 'L' && r >= 20)
          || (letter === 'O' && (c >= 12 || r < 4 || r >= 20));
        if (!on) continue;
        const x = left + c;
        const y = startY + r;
        blendPixel(image.data, image.width, x, y, rgb, opacity);
        truth[y * image.width + x] = 255;
      }
    }
    left += 22;
  }
  return truth;
}

describe('detectNeutralOverlayStrokes twin-rail high-pass grounding', () => {
  it.each([
    ['white semi-transparent', [248, 248, 248] as const, 0.45],
    ['dark grey semi-transparent', [28, 28, 28] as const, 0.48],
  ])('detects %s text across a shaded gradient panel with high recall and non-zero execution counters', (_label, rgb, opacity) => {
    const image = makeShadedPanel(240, 140, 95, 0.28, 0.16);
    const truth = drawBlockWord(image, 56, 56, rgb, opacity);
    const box = { x: 44, y: 44, width: 132, height: 48 };
    const res = detectNeutralOverlayStrokes(image, { box, allowChromatic: false });
    expect(res).not.toBeNull();
    expect(res!.stats.reached).toBeGreaterThan(0);
    expect(res!.stats.twinRailPairs).toBeGreaterThan(0);
    expect(res!.stats.keptComponents).toBeGreaterThanOrEqual(1);

    let truthPx = 0;
    let covered = 0;
    let corePx = 0;
    for (let i = 0; i < truth.length; i += 1) {
      if (res!.core[i]! >= 128) corePx += 1;
      if (!truth[i]) continue;
      truthPx += 1;
      if (res!.alpha[i]! >= 128) covered += 1;
    }
    expect(covered / truthPx).toBeGreaterThanOrEqual(0.9);
    // Core stays tight around the strokes rather than flooding the shaded gradient box.
    expect(corePx).toBeLessThan(box.width * box.height * 0.45);
  });

  it('detects embossed/beveled neutral lettering via bipolar twin-rail step pairs', () => {
    const image = makeShadedPanel(240, 140, 130, 0.12, 0.08);
    const truth = new Uint8Array(image.width * image.height);
    // Plant embossed "H E L" with light upper-right highlight bevel, dark lower-left bevel, and faint grey core.
    const mask = new Uint8Array(image.width * image.height);
    let left = 60;
    for (const letter of ['H', 'E', 'L']) {
      for (let r = 0; r < 24; r += 1) {
        for (let c = 0; c < 16; c += 1) {
          const on = c < 4
            || (letter === 'H' && (c >= 12 || (r >= 10 && r < 14)))
            || (letter === 'E' && (r < 4 || (r >= 10 && r < 14) || r >= 20))
            || (letter === 'L' && r >= 20);
          if (on) mask[(56 + r) * image.width + left + c] = 255;
        }
      }
      left += 24;
    }
    for (let y = 48; y < 92; y += 1) {
      for (let x = 50; x < 145; x += 1) {
        const hi = mask[(y + 2) * image.width + (x - 2)]! > 0;
        const lo = mask[(y - 2) * image.width + (x + 2)]! > 0;
        const core = mask[y * image.width + x]! > 0;
        if (lo) { blendPixel(image.data, image.width, x, y, [15, 15, 15], 0.55); truth[y * image.width + x] = 255; }
        if (hi) { blendPixel(image.data, image.width, x, y, [252, 252, 252], 0.72); truth[y * image.width + x] = 255; }
        if (core) { blendPixel(image.data, image.width, x, y, [42, 42, 42], 0.42); truth[y * image.width + x] = 255; }
      }
    }

    const box = { x: 44, y: 44, width: 108, height: 48 };
    const res = detectNeutralOverlayStrokes(image, { box, allowChromatic: false });
    expect(res).not.toBeNull();
    expect(res!.stats.reached).toBeGreaterThan(0);
    expect(res!.stats.embossPairs).toBeGreaterThan(0);
    let truthPx = 0;
    let covered = 0;
    for (let i = 0; i < truth.length; i += 1) {
      if (!truth[i]) continue;
      truthPx += 1;
      if (res!.alpha[i]! >= 128) covered += 1;
    }
    expect(covered / truthPx).toBeGreaterThanOrEqual(0.88);
  });

  it('rejects saturated chromatic logos, single-sided panel seams, solid blocks, and clean gradient shams', () => {
    // 1. Saturated blue wordmark must be rejected when allowChromatic is false.
    const blueCase = makeShadedPanel(240, 140, 150, 0, 0);
    drawBlockWord(blueCase, 56, 56, [20, 65, 225], 1.0);
    expect(detectNeutralOverlayStrokes(blueCase, {
      box: { x: 44, y: 44, width: 132, height: 48 },
      allowChromatic: false,
    })).toBeNull();

    // 2. Single-sided panel seam crossing the box has no opposing twin-rail step pair.
    const seamCase = makeShadedPanel(200, 120, 110, 0, 0);
    for (let y = 0; y < 120; y += 1) {
      for (let x = 100; x < 200; x += 1) seamCase.data.set([175, 175, 175, 255], (y * 200 + x) * 4);
    }
    expect(detectNeutralOverlayStrokes(seamCase, {
      box: { x: 60, y: 30, width: 80, height: 60 },
      allowChromatic: false,
    })).toBeNull();

    // 3. Clean shaded gradient sham (no mark).
    const shamCase = makeShadedPanel(200, 120, 90, 0.35, 0.25);
    expect(detectNeutralOverlayStrokes(shamCase, {
      box: { x: 40, y: 30, width: 120, height: 60 },
      allowChromatic: false,
    })).toBeNull();

    // 4. Edge-to-edge thin neutral rail spanning full box width is rejected as product geometry.
    const railCase = makeShadedPanel(200, 120, 150, 0, 0);
    for (let y = 58; y < 63; y += 1) {
      for (let x = 20; x < 180; x += 1) railCase.data.set([55, 55, 55, 255], (y * 200 + x) * 4);
    }
    expect(detectNeutralOverlayStrokes(railCase, {
      box: { x: 40, y: 30, width: 120, height: 60 },
      allowChromatic: false,
    })).toBeNull();
  });

  it('reports non-zero reached, triggered, and adversarialRejected counters when neutral strokes sit beside a saturated product bar', () => {
    const image = makeShadedPanel(260, 150, 125, 0.14, 0.08);
    drawBlockWord(image, 48, 52, [246, 246, 246], 0.55);
    const blueBar = new Uint8Array(image.width * image.height);
    for (let y = 52; y < 76; y += 1) {
      for (let x = 166; x < 176; x += 1) {
        image.data.set([20, 65, 225, 255], (y * image.width + x) * 4);
        blueBar[y * image.width + x] = 255;
      }
    }
    const res = detectNeutralOverlayStrokes(image, {
      box: { x: 38, y: 42, width: 146, height: 46 },
      allowChromatic: false,
    });
    expect(res).not.toBeNull();
    expect(res!.stats.reached).toBeGreaterThan(0);
    expect(res!.stats.twinRailPairs).toBeGreaterThan(0);
    expect(res!.stats.adversarialRejected).toBeGreaterThan(0);
    let blueHits = 0;
    for (let i = 0; i < blueBar.length; i += 1) {
      if (blueBar[i] && res!.core[i]! >= 128) blueHits += 1;
    }
    expect(blueHits).toBe(0);
  });
});
