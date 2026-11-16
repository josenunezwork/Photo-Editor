import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import {
  frameSubjectOnBackground,
  parseHexBackgroundColor,
  replaceSubjectBackground,
  wholeProductBounds,
} from './subjectBackgroundFill';

describe('subjectBackgroundFill', () => {
  it('parses policy hex colours and rejects invalid forms', () => {
    expect(parseHexBackgroundColor('#ffffff')).toEqual([255, 255, 255]);
    expect(parseHexBackgroundColor('#F5F2EB')).toEqual([245, 242, 235]);
    expect(() => parseHexBackgroundColor('white')).toThrow();
    expect(() => parseHexBackgroundColor('#fff')).toThrow();
  });

  it('decontaminates coloured background spill from soft cutout edges without altering core pixels', () => {
    const width = 40, height = 40;
    const rgba = new Uint8Array(width * height * 4);
    const alpha = new Uint8Array(width * height);
    const fgRgb = [210, 45, 35] as const;
    const bgRgb = [20, 60, 220] as const;

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x, p = i * 4;
        const a = x >= 12 && x < 28 && y >= 12 && y < 28 ? 1
          : x >= 11 && x < 29 && y >= 11 && y < 29 ? 0.5 : 0;
        alpha[i] = Math.round(a * 255);
        for (let c = 0; c < 3; c += 1) {
          const mixed = a * SRGB8_TO_LINEAR[fgRgb[c]!]! + (1 - a) * SRGB8_TO_LINEAR[bgRgb[c]!]!;
          rgba[p + c] = encodeLinear(mixed);
        }
        rgba[p + 3] = 255;
      }
    }

    const white = replaceSubjectBackground({ width, height, rgba, subjectAlpha: alpha, background: [255, 255, 255], shadow: 'none' });
    // Exterior is exact white; core is byte-identical to source; edge unmixed out the blue background spill.
    expect(Array.from(white.rgba.slice(0, 4))).toEqual([255, 255, 255, 255]);
    const coreIdx = (20 * width + 20) * 4;
    expect(Array.from(white.rgba.slice(coreIdx, coreIdx + 3))).toEqual([rgba[coreIdx], rgba[coreIdx + 1], rgba[coreIdx + 2]]);
    const edgeIdx = (20 * width + 11) * 4;
    const expectedEdgeRed = encodeLinear(0.5 * SRGB8_TO_LINEAR[fgRgb[0]]! + 0.5 * 1);
    const expectedEdgeBlue = encodeLinear(0.5 * SRGB8_TO_LINEAR[fgRgb[2]]! + 0.5 * 1);
    expect(Math.abs(white.rgba[edgeIdx]! - expectedEdgeRed)).toBeLessThanOrEqual(2);
    expect(Math.abs(white.rgba[edgeIdx + 2]! - expectedEdgeBlue)).toBeLessThanOrEqual(3);
  });

  it('frames the whole product including thin straps at 85% fill without cropping and supports shadow policies', () => {
    const width = 220, height = 220;
    const rgba = new Uint8Array(width * height * 4);
    const alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x, p = i * 4;
        const bg = 242;
        const shadow = y >= 168 && y <= 178 && x >= 78 && x <= 142 ? 22 : 0;
        const body = x >= 80 && x < 140 && y >= 80 && y < 170;
        // Thin handle strap above the bag with partial coverage (`alpha = 90/255 ≈ 0.35`).
        const strap = (x === 95 || x === 124 || (y === 40 && x >= 95 && x <= 124)) && y >= 40 && y <= 80;
        if (body) {
          rgba.set([120, 60, 40, 255], p);
          alpha[i] = 255;
        } else if (strap) {
          rgba.set([150, 110, 95, 255], p);
          alpha[i] = 90;
        } else {
          const v = bg - shadow;
          rgba.set([v, v, v, 255], p);
          alpha[i] = 0;
        }
      }
    }

    const bounds = wholeProductBounds(alpha, { width, height })!;
    expect(bounds.y).toBeLessThanOrEqual(40);
    expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(170);

    const sweep = estimateStudioSweepField({ width, height, data: rgba });
    expect(sweep).not.toBeNull();

    const kept = frameSubjectOnBackground({
      width, height, rgba, subjectAlpha: alpha, targetSize: { width: 200, height: 200 }, targetFill: 0.85, shadow: 'keep', sweep,
    });
    const rebuilt = frameSubjectOnBackground({
      width, height, rgba, subjectAlpha: alpha, targetSize: { width: 200, height: 200 }, targetFill: 0.85, shadow: 'rebuild', sweep,
    });
    const noShadow = frameSubjectOnBackground({
      width, height, rgba, subjectAlpha: alpha, targetSize: { width: 200, height: 200 }, targetFill: 0.85, shadow: 'none', sweep,
      background: [248, 246, 242],
    });

    expect(kept.shadowFootprint.some(v => v === 1)).toBe(true);
    expect(rebuilt.shadowFootprint.some(v => v === 1)).toBe(true);
    expect(noShadow.shadowFootprint.some(v => v === 1)).toBe(false);
    expect(Array.from(noShadow.rgba.slice(0, 3))).toEqual([248, 246, 242]);

    // Outer border of `kept` remains exact white and the thin strap at top is not cropped.
    expect(Array.from(kept.rgba.slice(0, 3))).toEqual([255, 255, 255]);
    let minAlphaY = 200, maxAlphaY = -1;
    for (let y = 0; y < 200; y += 1) {
      for (let x = 0; x < 200; x += 1) {
        if (kept.alpha[y * 200 + x]! > 0.05) {
          if (y < minAlphaY) minAlphaY = y;
          if (y > maxAlphaY) maxAlphaY = y;
        }
      }
    }
    expect(minAlphaY).toBeGreaterThanOrEqual(12);
    expect(maxAlphaY).toBeLessThanOrEqual(188);
    expect((maxAlphaY - minAlphaY + 1) / 200).toBeCloseTo(0.85, 1);
  });
});
