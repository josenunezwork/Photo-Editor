import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { nearestBackgroundColourLabel, resolveBackgroundColourName } from './subjectBackgroundColours';
import {
  extractGroundedContactShadowAlpha8,
  tightenSubjectEdgeSpill,
  upsampleAlpha8Bilinear,
  frameSubjectOnBackground,
  parseHexBackgroundColor,
  replaceSubjectBackground,
  wholeProductBounds,
} from './subjectBackgroundFill';

describe('subjectBackgroundFill', () => {
  it('unmixes sweep transmission at a faint glass rim while preserving enclosed opaque detail', () => {
    const width = 200, height = 240;
    const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const left = y < 70 ? 82 : Math.max(55, 82 - Math.floor((y - 70) / 2));
      const on = y >= 22 && y < 210 && x >= left && x < width - left;
      const rim = x === left || x === width - left - 1 || y === 22 || y === 209;
      const light = 230 + Math.round(y / 24);
      const value = light - (on ? (rim ? 10 : 3) : 0);
      rgba.set(on && y >= 155 && y < 185 && x >= 75 && x < 125 ? [249, 249, 249, 255] : [value, value, value, 255], i * 4);
      subjectAlpha[i] = on ? (rim ? 128 : 255) : 0;
    }
    const sweep = estimateStudioSweepField({ width, height, data: rgba });
    expect(sweep?.noiseSigma).toBeLessThanOrEqual(2);
    const options = { width, height, rgba, subjectAlpha, sweep, shadow: 'none' as const, refractiveTrimap: true };
    const result = replaceSubjectBackground(options);
    const edge = (120 * width + 57) * 4;
    const expected = encodeLinear(SRGB8_TO_LINEAR[225]! / SRGB8_TO_LINEAR[235]!);
    expect(Math.abs(result.rgba[edge]! - expected)).toBeLessThanOrEqual(1);
    const label = (170 * width + 100) * 4;
    expect(result.rgba.slice(label, label + 4)).toEqual(rgba.slice(label, label + 4));
    expect(result.rgba[(220 * width + 100) * 4]).toBe(255);
  });

  it('fades a kept studio-glass shadow into the foot without a straight cutoff', () => {
    const width = 240, height = 240;
    const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const on = x >= 80 && x < 160 && y >= 20 && y < 212;
      const shadow = 27 * Math.max(0, 1 - Math.hypot((x - 154) / 36, (y - 212) / 34));
      const value = Math.round(on ? 193 : 238 - shadow);
      rgba.set([value, value, value, 255], i * 4);
      subjectAlpha[i] = on ? 255 : 0;
    }
    const sweep = estimateStudioSweepField({ width, height, data: rgba });
    expect(sweep).not.toBeNull();
    const framed = frameSubjectOnBackground({ width, height, rgba, subjectAlpha, sweep, refractiveTrimap: true,
      targetSize: { width, height }, targetFill: 0.8, shadow: 'keep' });
    const { scale, translateX, translateY } = framed.transform;
    const x = Math.round(165 * scale + translateX);
    const at = (y: number) => framed.rgba[(Math.round(y * scale + translateY) * width + x) * 4]!;
    expect(at(211)).toBeLessThan(248);
    expect(Math.abs(at(207) - at(205))).toBeLessThanOrEqual(5);
  });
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

  it('tightens background-coloured low-alpha spill outside crisp edges while preserving genuine hair strands', () => {
    const width = 60, height = 40;
    const rgba = new Uint8Array(width * height * 4);
    const alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = y * width + x;
        const o = idx * 4;
        if (x < 26) {
          // Dark subject interior
          rgba.set([35, 28, 24, 255], o);
          alpha[idx] = 255;
        } else if (x === 26 || x === 27) {
          if (y === 20) {
            // Genuine dark hair wisp extending into teal background
            rgba.set([95, 110, 105, 255], o);
            alpha[idx] = 42;
          } else {
            // Pure teal background pixel accidentally given low alpha spill by feathering
            rgba.set([64, 210, 190, 255], o);
            alpha[idx] = 36;
          }
        } else {
          rgba.set([64, 210, 190, 255], o);
          alpha[idx] = 0;
        }
      }
    }
    const tightened = tightenSubjectEdgeSpill(width, height, rgba, alpha);
    expect(tightened[10 * width + 26]).toBe(0);
    expect(tightened[20 * width + 26]).toBe(42);
    expect(tightened[10 * width + 10]).toBe(255);
  });

  it('extracts a grounded neutral contact shadow under tabletop products and skips portraits or dark backdrops', () => {
    const width = 80, height = 80;
    const rgba = new Uint8Array(width * height * 4);
    const alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = y * width + x;
        const o = idx * 4;
        const inBottle = x >= 28 && x <= 52 && y >= 14 && y <= 58;
        const shadowDist = Math.hypot((x - 40) / 15, (y - 60) / 5);
        if (inBottle) {
          rgba.set([165, 92, 38, 255], o);
          alpha[idx] = 255;
        } else if (y >= 56 && shadowDist <= 1) {
          const shade = Math.round(220 * (0.62 + 0.35 * shadowDist));
          rgba.set([shade, shade, shade - 2, 255], o);
          alpha[idx] = 0;
        } else {
          rgba.set([220, 220, 218, 255], o);
          alpha[idx] = 0;
        }
      }
    }
    const shadow = extractGroundedContactShadowAlpha8(width, height, rgba, alpha, { hasFace: false });
    expect(shadow).not.toBeNull();
    expect(shadow![60 * width + 40]).toBeGreaterThan(30);
    expect(shadow![10 * width + 10]).toBe(0);

    // Portraits (`hasFace: true`) never invent a floor contact shadow.
    expect(extractGroundedContactShadowAlpha8(width, height, rgba, alpha, { hasFace: true })).toBeNull();
  });
  it('upsamples a working matte bilinearly and names colours in words', () => {
    const up = upsampleAlpha8Bilinear(new Uint8Array([0, 255]), 2, 1, 4, 1);
    expect([...up]).toEqual([0, 64, 191, 255]);
    expect(resolveBackgroundColourName('light grey')).toMatchObject({ kind: 'solid', rgb: [226, 228, 231], label: 'Light grey' });
    expect(resolveBackgroundColourName('transparent')).toMatchObject({ kind: 'transparent', label: 'Transparent' });
    expect(resolveBackgroundColourName('pale blue')?.label).toBe('Light blue');
    expect(resolveBackgroundColourName('blurry')).toBeNull();
    expect(nearestBackgroundColourLabel(254, 254, 254, false)).toBe('White');
    expect(nearestBackgroundColourLabel(0, 0, 0, true)).toBe('Transparent');
  });
});
