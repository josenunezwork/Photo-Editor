import { devPhotosPath } from '@/test/devPhotos';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { askSetFrameLayout } from '@/lib/automation/generalImage/methodLocalFraming';
import { renderLocalBackground } from '@/lib/automation/generalImage/methodLocalPixels';
import { deriveLocalSubjectEvidence, localMethodWorkingSource, STUDIO_GLASS_SUBJECT_ROUTE } from '@/lib/automation/generalImage/methodLocalSubject';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { labelComponents } from '@/lib/marketplace/morphology';
import { traceAlphaBaseSupports } from './groundedContactShadow';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { nearestBackgroundColourLabel, resolveBackgroundColourName } from './subjectBackgroundColours';
import {
  addSubjectContactShadow,
  buildRebuiltShadowField,
  extractGroundedContactShadowAlpha8,
  tightenSubjectEdgeSpill,
  upsampleAlpha8Bilinear,
  frameSubjectOnBackground,
  parseHexBackgroundColor,
  replaceSubjectBackground,
  wholeProductBounds,
} from './subjectBackgroundFill';

describe('subjectBackgroundFill', () => {
  it('adds contact to an existing floor without replacing a corner mark or the subject', () => {
    const width = 80, height = 100;
    const alpha = new Uint8Array(width * height);
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < alpha.length; i++) {
      const x = i % width, y = Math.floor(i / width);
      const product = x >= 25 && x < 55 && y >= 20 && y < 75;
      alpha[i] = product ? 255 : 0;
      rgba.set(product ? [50, 60, 65, 255] : x < 15 && y < 15 ? [40, 30, 90, 255] : [232, 230, 230, 255], i * 4);
    }
    const result = addSubjectContactShadow(width, height, rgba, alpha, 1);
    const at = (data: Uint8Array, x: number, y: number) => data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4);
    expect(at(result, 10, 10)).toEqual(at(rgba, 10, 10));
    expect(at(result, 40, 74)).toEqual(at(rgba, 40, 74));
    expect(at(result, 40, 76)[0]).toBeLessThan(at(rgba, 40, 76)[0]!);
  });

  it('keeps an explicit shadow below product feet near the bottom of a replaced backdrop', () => {
    const width = 120, height = 200;
    const rgba = new Uint8Array(width * height * 4).fill(240);
    const alpha = new Uint8Array(width * height);
    for (let i = 0; i < alpha.length; i++) rgba[i * 4 + 3] = 255;
    for (let y = 15; y < 194; y++) alpha.fill(255, y * width + 40, y * width + 80);
    const result = replaceSubjectBackground({ width, height, rgba, subjectAlpha: alpha,
      background: [255, 255, 255], shadow: 'rebuild', allowNearBottomShadow: true });
    expect(result.rgba[(194 * width + 60) * 4]).toBeLessThan(240);
    expect(result.rgba[(194 * width + 100) * 4]).toBe(255);
    expect(result.shadowFootprint[194 * width + 60]).toBe(1);
  });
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
    // A person may type either spelling; the name shown back is the US one.
    for (const words of ['light grey', 'light gray']) {
      expect(resolveBackgroundColourName(words)).toMatchObject({ kind: 'solid', rgb: [226, 228, 231], label: 'Light gray' });
    }
    expect(resolveBackgroundColourName('transparent')).toMatchObject({ kind: 'transparent', label: 'Transparent' });
    expect(resolveBackgroundColourName('pale blue')?.label).toBe('Light blue');
    expect(resolveBackgroundColourName('blurry')).toBeNull();
    expect(nearestBackgroundColourLabel(254, 254, 254, false)).toBe('White');
    expect(nearestBackgroundColourLabel(0, 0, 0, true)).toBe('Transparent');
  });

  it('never copies grey text as studio shadow above the product, against its base, or bridged by shadow, and flags adjacent stroke structure', () => {
    const FONT: Record<string, readonly number[]> = {
      ' ': [0, 0, 0, 0, 0, 0, 0],
      A: [14, 17, 17, 31, 17, 17, 17],
      E: [31, 16, 16, 30, 16, 16, 31],
      L: [16, 16, 16, 16, 16, 16, 31],
      N: [17, 25, 21, 19, 17, 17, 17],
      O: [14, 17, 17, 17, 17, 17, 14],
      S: [15, 16, 16, 14, 1, 1, 30],
      W: [17, 17, 17, 21, 21, 27, 17],
    };
    const paintText = (rgba: Uint8Array, w: number, h: number, x0: number, y0: number, text: string, grey: number, scale = 2) => {
      let cx = x0;
      for (const ch of text) {
        const glyph = FONT[ch] ?? FONT[' ']!;
        for (let gy = 0; gy < 7; gy++) {
          for (let gx = 0; gx < 5; gx++) {
            if ((glyph[gy]! & (1 << (4 - gx))) === 0) continue;
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) {
                const px = cx + gx * scale + sx;
                const py = y0 + gy * scale + sy;
                if (px < 0 || py < 0 || px >= w || py >= h) continue;
                const p = (py * w + px) * 4;
                rgba[p] = grey;
                rgba[p + 1] = grey;
                rgba[p + 2] = grey;
                rgba[p + 3] = 255;
              }
            }
          }
        }
        cx += 6 * scale;
      }
    };

    const buildScene = (placement: 'above' | 'base' | 'bridged-bottom') => {
      const width = 320, height = 320;
      const rgba = new Uint8Array(width * height * 4);
      const subjectAlpha = new Uint8Array(width * height);
      const bg = 248;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x, p = i * 4;
          const inProd = x >= 88 && x < 232 && y >= 56 && y < 252;
          if (inProd) {
            rgba.set([76, 108, 142, 255], p);
            subjectAlpha[i] = 255;
          } else {
            // Smooth grounded studio shadow beneath the base (y=252..276).
            const shadowRamp = placement === 'bridged-bottom' && y >= 252 && y <= 278 && x >= 76 && x <= 244
              ? Math.round(24 * Math.max(0, 1 - (y - 252) / 28) * Math.max(0, 1 - Math.abs(x - 160) / 110))
              : 0;
            const v = bg - shadowRamp;
            rgba.set([v, v, v, 255], p);
          }
        }
      }
      // Paint neutral grey "SALE NOW" (width ~94px, height 14px) within `maxReach` (~13px of product).
      if (placement === 'above') {
        paintText(rgba, width, height, 112, 41, 'SALE NOW', 188, 2);
      } else if (placement === 'base') {
        paintText(rgba, width, height, 112, 252, 'SALE NOW', 184, 2);
      } else {
        paintText(rgba, width, height, 112, 256, 'SALE NOW', 176, 2);
      }
      const sweep = estimateStudioSweepField({ width, height, data: rgba });
      return { width, height, rgba, subjectAlpha, sweep };
    };

    for (const placement of ['above', 'base', 'bridged-bottom'] as const) {
      const scene = buildScene(placement);
      expect(scene.sweep).not.toBeNull();
      const framed = frameSubjectOnBackground({
        width: scene.width,
        height: scene.height,
        rgba: scene.rgba,
        subjectAlpha: scene.subjectAlpha,
        sweep: scene.sweep,
        targetSize: { width: scene.width, height: scene.height },
        targetFill: 0.85,
        shadow: 'keep',
        filterStudioShadowStrokes: true,
      });
      const replaced = replaceSubjectBackground({
        width: scene.width,
        height: scene.height,
        rgba: scene.rgba,
        subjectAlpha: scene.subjectAlpha,
        sweep: scene.sweep,
        shadow: 'keep',
        filterStudioShadowStrokes: true,
      });
      const defaultReplaced = replaceSubjectBackground({
        width: scene.width,
        height: scene.height,
        rgba: scene.rgba,
        subjectAlpha: scene.subjectAlpha,
        sweep: scene.sweep,
        shadow: 'keep',
      });
      // Opt-in stroke filtering flags the adjacent stroke structure; default callers leave stroke filtering off.
      expect(framed.shadowStrokeDetected, `framed ${placement}`).toBe(true);
      expect(replaced.shadowStrokeDetected, `replaced ${placement}`).toBe(true);
      expect(defaultReplaced.shadowStrokeDetected, `default replaced ${placement}`).toBeUndefined();
      if (placement === 'above') {
        // Above the product's top: zero shadow pixels copied above placedBox.top.
        let aboveShadow = 0;
        for (let y = 0; y < Math.floor(framed.transform.placedBox.top); y++) {
          for (let x = 0; x < framed.width; x++) {
            if (framed.shadowFootprint[y * framed.width + x]) aboveShadow++;
          }
        }
        expect(aboveShadow).toBe(0);
      }
    }
  });

  it('does not alter glass contours or refuse on scattered tiny specks or grounded refractive caustics', () => {
    // 1) A product on a studio sweep with a sharp vertical contour edge (refraction rim) and 4 tiny 2x2 shadow-edge specks
    //    must NOT be mistaken for text-like glyphs along a baseline, and alpha > 0 pixels must stay untouched.
    const width = 400, height = 400;
    const rgba = new Uint8Array(width * height * 4);
    const subjectAlpha = new Uint8Array(width * height);
    const bg = 248;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x, p = i * 4;
        const inCore = x >= 140 && x < 260 && y >= 50 && y < 340;
        const inSoftRim = !inCore && x >= 137 && x < 263 && y >= 50 && y < 340;
        const inOuterEdge = !inCore && !inSoftRim && (x === 134 || x === 135 || x === 264 || x === 265) && y >= 60 && y < 330;
        if (inCore) {
          rgba.set([185, 185, 185, 255], p);
          subjectAlpha[i] = 255;
        } else if (inSoftRim) {
          rgba.set([152, 152, 152, 255], p);
          subjectAlpha[i] = 24; // low-alpha refractive glass contour (< 0.15)
        } else if (inOuterEdge) {
          rgba.set([186, 186, 186, 255], p); // sharp dark glass refraction edge beside silhouette
        } else {
          const shadow = y >= 332 && y <= 354 && x >= 128 && x <= 272
            ? Math.round(24 * Math.max(0, 1 - (y - 332) / 26))
            : 0;
          const v = bg - shadow;
          rgba.set([v, v, v, 255], p);
        }
      }
    }
    // Add 4 tiny 2x2 shadow-edge specks (like mailboxes/15 or smirnoff at native size).
    for (const [sx, sy] of [[150, 344], [180, 346], [210, 345], [240, 348]] as const) {
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        rgba.set([192, 192, 192, 255], ((sy + dy) * width + (sx + dx)) * 4);
      }
    }
    const sweep = estimateStudioSweepField({ width, height, data: rgba });
    expect(sweep).not.toBeNull();

    const replaced = replaceSubjectBackground({ width, height, rgba, subjectAlpha, sweep, shadow: 'keep', filterStudioShadowStrokes: true });
    expect(replaced.shadowStrokeDetected).toBeFalsy();
    // Soft rim (alpha > 0) along the glass contour must keep its darkened contour instead of being wiped out.
    const rimIdx = 200 * width + 138;
    expect(replaced.alpha[rimIdx]).toBeGreaterThan(0);
    expect(replaced.rgba[rimIdx * 4]!).toBeLessThan(240);

    const framed = frameSubjectOnBackground({
      width, height, rgba, subjectAlpha, sweep, targetSize: { width, height }, targetFill: 0.85, shadow: 'keep',
      filterStudioShadowStrokes: true,
    });
    expect(framed.shadowStrokeDetected).toBeFalsy();

    // 2) With refractiveTrimap: true, sharp refraction caustic ridges inside the grounded glass base region
    //    must NEVER trigger shadowStrokeDetected in either frameSubjectOnBackground or replaceSubjectBackground.
    const glassRgba = rgba.slice();
    // Paint sharp caustic ridges right inside the grounded foot band (bottom 8% of bottle, y=316..350).
    for (let k = 0; k < 5; k++) {
      for (let dy = 0; dy < 10; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          const px = 148 + k * 20 + dx;
          const py = 342 + dy;
          glassRgba.set([172, 172, 172, 255], (py * width + px) * 4);
        }
      }
    }
    const glassSweep = estimateStudioSweepField({ width, height, data: glassRgba });
    expect(glassSweep).not.toBeNull();
    const glassFramed = frameSubjectOnBackground({
      width, height, rgba: glassRgba, subjectAlpha, sweep: glassSweep, refractiveTrimap: true,
      targetSize: { width, height }, targetFill: 0.85, shadow: 'keep', filterStudioShadowStrokes: true,
    });
    const glassReplaced = replaceSubjectBackground({
      width, height, rgba: glassRgba, subjectAlpha, sweep: glassSweep, refractiveTrimap: true, shadow: 'keep',
      filterStudioShadowStrokes: true,
    });
    expect(glassFramed.shadowStrokeDetected).toBeFalsy();
    expect(glassReplaced.shadowStrokeDetected).toBeFalsy();
  });

  it('keeps non-look callers (Ask replace/frame and direct background fill) at their recorded pixels on six real photos including full-res Smirnoff', async () => {
    const photoRoot = [
      resolve(process.cwd(), 'tests/fixtures/photos'),
      devPhotosPath(),
    ].find(dir => existsSync(join(dir, 'open/product/smirnoff-vodka-bottle-front.jpg'))
      && existsSync(join(dir, 'smb/mailboxes/15-4b-horizontal-mailbox-5-door-high-unit-15-a-doors-14-usable-.jpg'))
      && existsSync(join(dir, 'smb/lockers/01-61362GY-A_f1.jpg')));
    if (!photoRoot) return;

    const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

    // Expected SHA-256 digests produced directly from merge-base commit 80521934e41b61860049fa9601dca68c2fc36c66
    // (`git show 80521934e41b61860049fa9601dca68c2fc36c66:src/lib/selection/subjectBackgroundFill.ts`) on
    // `localMethodWorkingSource` of each photo (plus full-resolution 3352x5363 Smirnoff below) with
    // `deriveLocalSubjectEvidence`, `estimateStudioSweepField`, `shadow: 'keep'`, white background, and
    // `askSetFrameLayout(..., margin: 0.08)` without `filterStudioShadowStrokes`.
    // Smirnoff and the locker still match that merge base. The other four were recorded again for 4cc52d1288
    // ("Keep name plates and clear backdrop left at the edges"); each changed pixel count below is on the working grid.
    const expected = [
      {
        rel: 'open/product/smirnoff-vodka-bottle-front.jpg',
        repRgba: '07fcb200617d896464c144b1664d3a9e7ac7d300f07c139a11e7924c10921bb1',
        repShadow: '55e996363e50173cf66273638fb7ae0b0f7b27a3f5824250320f9ffc358eeaf1',
        frmRgba: '0bca7edf860babd05d83c7376158a2d52d9fce14b34c549fc98125e4b28bb741',
        frmShadow: 'e35bebc594a822be65c15f7e2abd14f948cf1d8a287cab4cf75f63a096cda6a9',
      },
      {
        // The one off-white backdrop of the six (border about 239, 237, 234). Its digests were recorded again
        // when the rim band began to be re-measured on backdrops that differ from the new background: 828 of
        // 393,216 working-grid pixels moved, all on the product outline. 4cc52d1288 then moved 25 more: the backdrop
        // darkens to about 221 under the bottle, so the grey flecks its outline kept there show on white and are cleared.
        rel: 'open/product/bottle-of-emros-groundnuts-from-nigeria.jpg',
        repRgba: 'ee42b80184e1559b80dfacc9dae011ae646944fc99a09e9ab6839ab632e9128c',
        repShadow: 'dca9964a52442273fe2445b9f8794492e167f88f34e6d85d855d7fb06c48a6aa',
        frmRgba: '3391555faf3ccd05982aa827340ced0f6964bcfcbb6bdb60c78a9193419c6e64',
        frmShadow: '0671837233d096f1e921d599d774ceac42f6cfa98565ea3dc750ab5895d84119',
      },
      {
        // 4cc52d1288 gives enclosed pale patches back to the product: 105 pixels, each now the photo's own.
        rel: 'open/product/chaussure-moisie-1.jpg',
        repRgba: 'd645ab97204e0cc11a7c5152274c48ecd020ef6ec0073414c59306db6ec27b4b',
        repShadow: '0b37a63e54aec8245a5da61a87a8e877dfc715afbe03b0169444dd1df5ff1128',
        frmRgba: '884ce7074ec490b7a551863f028c30de77accfc71807cbefe2e0a9316c801bb9',
        frmShadow: '8dd666f53bd369ee3557551818f40233d60d35474138356cc88ad0f5f49e75ec',
      },
      {
        // 4cc52d1288 gives a name plate back: 40 pixels, each now the photo's own.
        rel: 'smb/mailboxes/05-vertical-mailbox-3-doors-surface-mounted-usps-access.jpg',
        repRgba: '536b041defa90536af8d4e5ead9b0b118040e9d2ef4d5f32a51cfbf4835d3f40',
        repShadow: '48e8ee009709612cd8fb46bedf7a283af3330f561566fb6fd4550702e4275300',
        frmRgba: 'b2734fd8db35a0178a96924571b27e89e6b3b54fa10dba7e5f04096dc5ef4a87',
        frmShadow: 'd42b65b26f534ea3ec06e757fbbedd2251cebb31b471d43b63038c83ddfe50e7',
      },
      {
        // 4cc52d1288 gives name plates back: 81 pixels, each now the photo's own.
        rel: 'smb/mailboxes/15-4b-horizontal-mailbox-5-door-high-unit-15-a-doors-14-usable-.jpg',
        repRgba: '464cb1886908da65ded4c8c2bf3caaa4e526ffb5c8ff8cca93a0f03da137ff66',
        repShadow: '4987e44bacc60bf8980b75236521be18fe1d2c38ec61af8fcd977b95bbf6de01',
        frmRgba: '699216b3c08eb16329e3fa8c53923cdceac7e30984ff53cba4bf91d894199bf5',
        frmShadow: 'd2d7867d2a640cc549804cf292d33116d4776d2393d50b10ee78d85521f9bd0a',
      },
      {
        rel: 'smb/lockers/01-61362GY-A_f1.jpg',
        repRgba: '0dc32d00ff5d41598b6f3b7659932285233e258c346736e2756305fafd382480',
        repShadow: '7c0af2ea06ec19c9fd1045738c34349da1549c8b11103cd85477cd8c6c582517',
        frmRgba: 'e2d0fe1477cceecb1425e6124315ae92f6b70d2894f105eee05d568e8621efd0',
        frmShadow: 'dffd55043030dba083ee9ad8e4e758e2a9b226b269d74e6fe9bd0b200053275e',
      },
    ] as const;

    const bg: [number, number, number] = [255, 255, 255];
    const fill = { rgb: bg, hex: '#ffffff', label: 'White', transparent: false, frameSubject: true, margin: 0.08, shadow: 'keep' as const };
    for (const item of expected) {
      const buf = await readFile(join(photoRoot, item.rel));
      const decoded = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 1024, maxResolutionInMP: 100 });
      const raw = { width: decoded.width, height: decoded.height, rgba: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength) };
      const ws = localMethodWorkingSource(raw);
      const src = { width: ws.width, height: ws.height, rgba: ws.data };
      const subj = deriveLocalSubjectEvidence(src, undefined, false);
      expect(subj.alpha, item.rel).not.toBeNull();
      const sweep = estimateStudioSweepField(ws);
      const refractiveTrimap = subj.route === STUDIO_GLASS_SUBJECT_ROUTE;

      // Direct replaceSubjectBackground and Ask unframed renderLocalBackground
      const rep = replaceSubjectBackground({ width: src.width, height: src.height, rgba: src.rgba, subjectAlpha: subj.alpha!, refractiveTrimap, background: bg, shadow: 'keep', sweep });
      expect(sha256(rep.rgba), `${item.rel} replace rgba`).toBe(item.repRgba);
      expect(sha256(rep.shadowFootprint), `${item.rel} replace shadow`).toBe(item.repShadow);
      expect(rep.shadowStrokeDetected).toBeUndefined();

      const askUnframed = await renderLocalBackground({
        width: src.width, height: src.height, rgba: src.rgba, subjectAlpha: subj.alpha!, refractiveTrimap, sweep,
        fill: { ...fill, frameSubject: false }, hasFace: false, sourceBorderContact: subj.borderContact, matteConfidence: 'high',
      });
      expect(sha256(askUnframed.rgba), `${item.rel} ask unframed rgba`).toBe(item.repRgba);

      // Direct frameSubjectOnBackground (catalogue/export caller) and Ask framed renderLocalBackground
      const layout = askSetFrameLayout(src.width, src.height, fill, subj.alpha!);
      const frm = frameSubjectOnBackground({ width: src.width, height: src.height, rgba: src.rgba, subjectAlpha: subj.alpha!, refractiveTrimap, background: bg, shadow: 'keep', sweep, ...layout });
      expect(sha256(frm.rgba), `${item.rel} frame rgba`).toBe(item.frmRgba);
      expect(sha256(frm.shadowFootprint), `${item.rel} frame shadow`).toBe(item.frmShadow);
      expect(frm.shadowStrokeDetected).toBeUndefined();

      const askFramed = await renderLocalBackground({
        width: src.width, height: src.height, rgba: src.rgba, subjectAlpha: subj.alpha!, refractiveTrimap, sweep,
        fill, hasFace: false, sourceBorderContact: subj.borderContact, matteConfidence: 'high',
      });
      expect(sha256(askFramed.rgba), `${item.rel} ask framed rgba`).toBe(item.frmRgba);

      // Full-resolution Smirnoff (3352x5363) through Ask's unframed replace path must match merge-base bit-for-bit.
      if (item.rel === 'open/product/smirnoff-vodka-bottle-front.jpg') {
        const fullSubj = deriveLocalSubjectEvidence(raw, undefined, false);
        expect(fullSubj.alpha).not.toBeNull();
        const fullAsk = await renderLocalBackground({
          width: raw.width, height: raw.height, rgba: raw.rgba, subjectAlpha: fullSubj.alpha!,
          refractiveTrimap: fullSubj.route === STUDIO_GLASS_SUBJECT_ROUTE, sweep,
          fill: { ...fill, frameSubject: false }, hasFace: false, sourceBorderContact: fullSubj.borderContact, matteConfidence: 'high',
        });
        expect(sha256(fullAsk.rgba), 'full-res Smirnoff Ask replace rgba').toBe('e73ac5e5da1077aba9affeaa2d69d3adb8f05f7908fca7d7cbdbf9522997fa64');
        expect('shadowFootprint' in fullAsk ? sha256(fullAsk.shadowFootprint) : '', 'full-res Smirnoff shadow').toBe('a300a578b9571fedf9583526cbf56f86e09eb33a23a4d657fef245d5117deae3');
      }
    }
    // Six decodes and an 18 MP render: measured past 40 s when other suites share the machine.
  }, 240_000);
});


describe('per-foot rebuilt contact', () => {
  it('grounds all perspective feet without shadow across their raised rail', () => {
    const width = 440, height = 500;
    const alpha = new Uint8Array(width * height);
    const rgba = new Uint8Array(width * height * 4).fill(255);
    const feet = [[50, 70, 440], [150, 170, 425], [250, 270, 405], [350, 370, 390]];
    for (let y = 40; y <= 440; y++) for (let x = 50; x < 370; x++) {
      if (y <= 340 || feet.some(([left, right, bottom]) => x >= left! && x < right! && y <= bottom!)) {
        alpha[y * width + x] = 255;
        rgba.set([70, 90, 110, 255], (y * width + x) * 4);
      }
    }
    const result = addSubjectContactShadow(width, height, rgba, alpha, 1);
    for (const [left, right, bottom] of feet) {
      let contact = 0;
      for (let y = bottom! + 1; y <= bottom! + 5; y++) for (let x = left!; x < right!; x++) {
        if (result[(y * width + x) * 4]! < 255) contact++;
      }
      expect(contact, `foot at ${left}`).toBeGreaterThan(0);
    }
    let productWrites = 0, gapWrites = 0;
    for (let i = 0; i < alpha.length; i++) {
      const changed = result[i * 4] !== rgba[i * 4];
      if (alpha[i] === 255 && changed) productWrites++;
      const x = i % width;
      if (changed && feet.every(([left, right]) => x < left! - 20 || x >= right! + 20)) gapWrites++;
    }
    expect(productWrites).toBe(0);
    expect(gapWrites).toBe(0);
  });
});

describe('per-foot rebuilt contact boundaries', () => {
  const legged = (width: number, height: number, feet: readonly (readonly [number, number, number])[], railBottom: number,
    footBottomAt: (foot: readonly [number, number, number], x: number) => number = foot => foot[2]) => {
    const alpha = new Float32Array(width * height);
    const left = feet[0]![0], right = feet[feet.length - 1]![1];
    for (let x = left; x < right; x++) {
      const foot = feet.find(([a, z]) => x >= a && x < z);
      const bottom = foot ? footBottomAt(foot, x) : railBottom;
      for (let y = 40; y <= bottom; y++) alpha[y * width + x] = 1;
    }
    return alpha;
  };

  it('keeps the floor midway between close feet clear', () => {
    const width = 300, height = 500;
    const feet = [[60, 80, 440], [110, 130, 440], [160, 180, 440]] as const;
    const alpha = legged(width, height, feet, 400);
    const stats = { multiSupportComponents: 0 };
    const field = buildRebuiltShadowField(alpha, width, height, 1, true, stats);
    expect(stats.multiSupportComponents).toBe(1);
    for (const middle of [95, 145]) {
      for (let y = 0; y < height; y++) expect(field[y * width + middle], `x ${middle} y ${y}`).toBe(0);
    }
  });

  it('lays the shadow beside a rounded foot on the floor, not up its side', () => {
    const width = 440, height = 500;
    const feet = [[50, 70, 440], [150, 170, 425], [250, 270, 405], [350, 370, 390]] as const;
    // Each foot is lowest at its centre and rises seven pixels toward its edges, as a turned or receding foot does.
    const alpha = legged(width, height, feet, 340, ([a, z, bottom], x) => bottom - Math.round(7 * Math.abs(x + 0.5 - (a + z) / 2) / ((z - a) / 2)));
    const stats = { multiSupportComponents: 0 };
    const field = buildRebuiltShadowField(alpha, width, height, 1, true, stats);
    expect(stats.multiSupportComponents).toBe(1);
    let raised = 0;
    for (const [a, z, bottom] of feet) {
      for (let x = 0; x < width; x++) {
        if (x >= a && x < z) continue;
        const nearest = feet.reduce((best, foot) => Math.min(best, Math.abs(x - foot[0]), Math.abs(x - (foot[1] - 1))), Infinity);
        if (nearest !== Math.min(Math.abs(x - a), Math.abs(x - (z - 1)))) continue;
        for (let y = 0; y < bottom - 3; y++) if (field[y * width + x]! > 0) raised++;
      }
    }
    expect(raised).toBe(0);
  });

  it('gives a detached part beside the feet the shadow it has on its own', () => {
    const width = 440, height = 500;
    const feet = [[50, 70, 440], [150, 170, 425], [250, 270, 405], [350, 370, 390]] as const;
    const base = legged(width, height, feet, 340);
    // A separate cabinet standing just right of the last foot; it is taller, so it is met first in scan order.
    const block = new Float32Array(width * height);
    for (let y = 20; y <= 392; y++) for (let x = 375; x < 420; x++) block[y * width + x] = 1;
    const both = Float32Array.from(base, (value, i) => Math.max(value, block[i]!));
    const together = buildRebuiltShadowField(both, width, height, 1, true);
    const alone = buildRebuiltShadowField(block, width, height, 1, true);
    const legs = buildRebuiltShadowField(base, width, height, 1, true);
    let overlap = 0;
    for (let i = 0; i < together.length; i++) {
      // Each part on its own would also shade where the other part stands; those pixels are product here.
      if (both[i]! >= 0.5) continue;
      if (alone[i]! > 0 && legs[i]! > 0) overlap++;
      expect(together[i], `pixel ${i}`).toBe(Math.max(alone[i]!, legs[i]!));
    }
    expect(overlap).toBeGreaterThan(0);
  });
});

// Frozen arithmetic from 9726d017c proves that single-support shadows keep their exact pixels.
function baselineShadowField(
  alpha: Float32Array,
  width: number,
  height: number,
  shadowStrength = 1,
  allowNearBottom = false,
): Float32Array {
  const peak = Math.max(0.05, Math.min(0.65, 0.26 * (Number.isFinite(shadowStrength) ? shadowStrength : 1)));
  const n = width * height;
  const half = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (alpha[i]! >= 0.5) half[i] = 1;
  const { labels, components } = labelComponents(half, width, height, 8);
  const darkening = new Float32Array(n);
  if (components.length === 0) return darkening;
  const maxPixels = components.reduce((best, part) => Math.max(best, part.pixels), 0);
  const borderBand = Math.max(8, Math.round(Math.min(width, height) * 0.045));
  const bottomSkipBand = allowNearBottom ? Math.min(borderBand, 4) : borderBand;

  for (const part of components) {
    if (part.pixels < maxPixels * 0.02) continue;
    const bottom = part.box.y + part.box.height - 1;
    if (bottom >= height - bottomSkipBand) continue;
    const slabHeight = Math.max(3, Math.round(part.box.height * 0.035));
    const slabTop = Math.max(part.box.y, bottom - slabHeight);
    let minCol = width, maxCol = -1;
    for (let y = slabTop; y <= bottom; y += 1) {
      for (let x = part.box.x; x < part.box.x + part.box.width; x += 1) {
        if (labels[y * width + x] === part.id) {
          if (x < minCol) minCol = x;
          if (x > maxCol) maxCol = x;
        }
      }
    }
    if (maxCol < minCol) continue;
    const soft = Math.max(4, Math.min(48, part.box.height * 0.016));
    const reachX = Math.ceil(soft * 3.2), reachY = Math.ceil(soft * 2.2);
    const y0 = Math.max(borderBand, Math.floor(slabTop - soft));
    const y1 = Math.min(height - 1 - (allowNearBottom ? 0 : borderBand), bottom + reachY);
    const x0 = Math.max(borderBand, minCol - reachX), x1 = Math.min(width - 1 - borderBand, maxCol + reachX);
    const cx = (minCol + maxCol) / 2, halfSpan = Math.max(2, (maxCol - minCol) / 2);
    for (let y = y0; y <= y1; y += 1) {
      const climb = y < slabTop ? Math.max(0, 1 - (slabTop - y) / soft) : 1;
      const dy = (y - bottom) / soft;
      for (let x = x0; x <= x1; x += 1) {
        const i = y * width + x;
        if (alpha[i]! >= 0.5) continue;
        const dx = Math.max(0, Math.abs(x - cx) - halfSpan * 0.85) / (soft * 1.6);
        const d2 = dx * dx + dy * dy;
        const val = peak * Math.exp(-0.5 * d2) * climb * (1 - alpha[i]!);
        if (val > darkening[i]!) darkening[i] = val;
      }
    }
  }
  return darkening;
}


describe('grounded shadow preservation', () => {
  it.each(['flush', 'diagonal', 'pedestal'])('keeps the frozen field byte-identical for %s', shape => {
    const width = 440, height = 500;
    const alpha = new Float32Array(width * height);
    for (let x = 50; x < 370; x++) {
      const bottom = shape === 'diagonal' ? 390 + Math.floor(x / 10) : shape === 'pedestal' && (x < 200 || x >= 220) ? 330 : 440;
      for (let y = 40; y <= bottom; y++) alpha[y * width + x] = 1;
    }
    const stats = { multiSupportComponents: -1 };
    const result = buildRebuiltShadowField(alpha, width, height, 1, true, stats);
    expect(stats.multiSupportComponents).toBe(0);
    expect(new Uint8Array(result.buffer)).toEqual(new Uint8Array(baselineShadowField(alpha, width, height, 1, true).buffer));
  });
  it.each([1, 2])('preserves protected product and outside pixels at scale %s', scale => {
    const width = 440 * scale, height = 500 * scale;
    const alpha = new Uint8Array(width * height), rgba = new Uint8Array(width * height * 4).fill(255);
    for (let y = 40 * scale; y <= 440 * scale; y++) for (let x = 50 * scale; x < 370 * scale; x++) {
      const sx = x / scale, sy = y / scale;
      const on = sy <= 340 || (sx < 70 && sy <= 440) || (sx >= 150 && sx < 170 && sy <= 425)
        || (sx >= 250 && sx < 270 && sy <= 405) || (sx >= 350 && sy <= 390);
      if (on) { alpha[y * width + x] = 255; rgba.set([55, 55, 55, 255], (y * width + x) * 4); }
    }
    // Thin protected neighbours touch the feet without turning the raised rail into a plinth.
    for (let y = 430 * scale; y <= 440 * scale; y++) {
      alpha[y * width + 70 * scale] = 255;
      rgba.set([55, 55, 55, 255], (y * width + 70 * scale) * 4);
    }
    const trace = traceAlphaBaseSupports(Float32Array.from(alpha, v => v / 255), width, height);
    expect(trace.multiSupportComponents).toBe(1);
    const opts = { width, height, rgba, subjectAlpha: alpha, sourceHasStraightAlpha: true, allowNearBottomShadow: true };
    const replaced = replaceSubjectBackground({ ...opts, shadow: 'rebuild' });
    const plain = replaceSubjectBackground({ ...opts, shadow: 'none' });
    const framed = frameSubjectOnBackground({ ...opts, shadow: 'rebuild', targetSize: { width, height }, targetFill: 0.8 });
    const flat = frameSubjectOnBackground({ ...opts, shadow: 'none', targetSize: { width, height }, targetFill: 0.8 });
    const ask = addSubjectContactShadow(width, height, rgba, alpha, 1);
    let productWrites = 0, outsideWrites = 0;
    for (let i = 0; i < alpha.length; i++) {
      for (let c = 0; c < 4; c++) {
        const p = i * 4 + c;
        if (alpha[i] === 255 && ask[p] !== rgba[p]) productWrites++;
        if (replaced.alpha[i] === 1 && replaced.rgba[p] !== plain.rgba[p]) productWrites++;
        if (framed.alpha[i] === 1 && framed.rgba[p] !== flat.rgba[p]) productWrites++;
        if (!replaced.shadowFootprint[i] && replaced.rgba[p] !== plain.rgba[p]) outsideWrites++;
        if (!framed.shadowFootprint[i] && framed.rgba[p] !== flat.rgba[p]) outsideWrites++;
      }
    }
    expect(productWrites).toBe(0);
    expect(outsideWrites).toBe(0);
  });
});
