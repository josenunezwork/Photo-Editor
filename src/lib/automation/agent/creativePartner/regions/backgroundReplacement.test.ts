import { describe, expect, it } from 'vitest';
import {
  describeColorFillLabelV1,
  extractProductContactShadowAlpha8V1,
  readBackgroundReplacementRequestV1,
  tightenReplacementEdgeSpillV1,
} from './backgroundReplacement';

describe('backgroundReplacement', () => {
  it.each([
    ['make the background white', 'solid', [255, 255, 255], 'White', true],
    ['pure white background', 'solid', [255, 255, 255], 'White', true],
    ['plain background', 'solid', [255, 255, 255], 'White', true],
    ['clean studio background', 'solid', [255, 255, 255], 'White', true],
    ['make the background black', 'solid', [0, 0, 0], 'Black', false],
    ['make the background grey', 'solid', [158, 162, 168], 'Grey', false],
    ['light grey background', 'solid', [226, 228, 231], 'Light grey', false],
    ['make the background blue', 'solid', [45, 114, 210], 'Blue', false],
    ['put the product on a pastel pink background', 'solid', [245, 195, 216], 'Pastel pink', false],
    ['make the background transparent', 'transparent', [0, 0, 0], 'Transparent', false],
    ['transparent background', 'transparent', [0, 0, 0], 'Transparent', false],
    ['remove the background', 'transparent', [0, 0, 0], 'Transparent', false],
  ] as const)('parses "%s" cleanly', (wording, kind, rgb, label, isWhiteStudio) => {
    const parsed = readBackgroundReplacementRequestV1(wording);
    expect(parsed).toEqual({ kind, rgb, label, isWhiteStudio });
  });

  it('leaves gentle whiten/clean-up, blur, and black-and-white desaturation requests untouched', () => {
    for (const wording of [
      'make the background whiter',
      'clean up the background',
      'make the background black and white',
      'blur the background',
      'brighter background',
    ]) {
      expect(readBackgroundReplacementRequestV1(wording)).toBeNull();
    }
    expect(describeColorFillLabelV1(255, 255, 255, 0)).toBe('White');
    expect(describeColorFillLabelV1(226, 228, 231, 0)).toBe('Light grey');
    expect(describeColorFillLabelV1(0, 0, 0, 1000)).toBe('Transparent');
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
    const tightened = tightenReplacementEdgeSpillV1(width, height, rgba, alpha);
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
    const shadow = extractProductContactShadowAlpha8V1(width, height, rgba, alpha, { hasFace: false });
    expect(shadow).not.toBeNull();
    expect(shadow![60 * width + 40]).toBeGreaterThan(30);
    expect(shadow![10 * width + 10]).toBe(0);

    // Portraits (`hasFace: true`) never invent a floor contact shadow.
    expect(extractProductContactShadowAlpha8V1(width, height, rgba, alpha, { hasFace: true })).toBeNull();
  });
});
