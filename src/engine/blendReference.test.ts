import { describe, expect, it } from 'vitest';

import { BLEND_F, getBlendModeDefinition } from './blendModes';
import {
  BLEND_EPSILON,
  antiEraseReference,
  blendF,
  blendRgbaReference,
  channelHardLight,
  channelLinearLight,
  channelOverlay,
  channelPinLight,
  channelSoftLight,
  colorEraseReference,
  compositeAtop,
  compositeUnion,
  eraseReference,
  linearToSrgb,
  lumY,
  mergeReference,
  safeDiv,
  splitReference,
  srgbToLinear,
} from './blendReference';
import type { Rgb, Rgba } from './blendReference';
import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Selection } from '@/model/Selection';
import { histogramFromPixels, selectionSampleWeights } from './histogram';

// These assertions exercise `blendReference.ts` against hand-computed
// constants, and that same module is what the GPU parity canary
// (src/engine/shaders/blend.parity.test.ts) compares the real shader output against.

describe('sRGB transfer functions mirror colorManagementGLSL', () => {
  it('round-trips linear values through the perceptual encoding', () => {
    // The knee itself is deliberately absent: sRGB's published constants (12.92 / 0.0031308 /
    // 0.055) are only approximately continuous there, so a round trip across the join differs by
    // ~1e-7 by design and would make an exact-round-trip assertion a false alarm.
    for (const linear of [0, 0.0005, 0.001, 0.05, 0.25, 0.5, 0.75, 1]) {
      expect(srgbToLinear(linearToSrgb(linear))).toBeCloseTo(linear, 12);
    }
  });

  it('uses the piecewise knee rather than a pure power law', () => {
    // Below the knee the encoding is the 12.92 linear segment; a pure 1/2.4 power law would
    // return ~0.1233 for 0.002, which is the classic off-by-a-segment port bug.
    expect(linearToSrgb(0.002)).toBeCloseTo(0.02584, 10);
    expect(srgbToLinear(0.02584)).toBeCloseTo(0.002, 10);
    expect(linearToSrgb(1)).toBeCloseTo(1, 12);
    expect(srgbToLinear(1)).toBeCloseTo(1, 12);
    expect(linearToSrgb(0.25)).toBeCloseTo(0.5370987, 6);
    expect(linearToSrgb(0.5)).toBeCloseTo(0.7353569, 6);
  });
});

describe('safe_div reference', () => {
  it('zeroes a negligible numerator and clamps the quotient to ±1e6', () => {
    expect(safeDiv(BLEND_EPSILON, 0)).toBe(0);
    expect(safeDiv(0.5, 0)).toBe(1e6);
    expect(safeDiv(-0.5, 0)).toBe(-1e6);
    expect(safeDiv(0.5, 0.25)).toBe(2);
  });
});

describe('blendF per-channel references', () => {
  const base: Rgb = [0.2, 0.5, 0.8];
  const layer: Rgb = [0.6, 0.4, 0.1];

  it('matches GIMP_ALGORITHMS.md §1.1 for the modes with a CPU reference', () => {
    expect(blendF(BLEND_F.NORMAL, base, layer)).toEqual(layer);

    const multiply = blendF(BLEND_F.MULTIPLY, base, layer);
    expect(multiply[0]).toBeCloseTo(0.12, 12);
    expect(multiply[1]).toBeCloseTo(0.2, 12);
    expect(multiply[2]).toBeCloseTo(0.08, 12);

    const screen = blendF(BLEND_F.SCREEN, base, layer);
    expect(screen[0]).toBeCloseTo(0.68, 12);
    expect(screen[1]).toBeCloseTo(0.7, 12);
    expect(screen[2]).toBeCloseTo(0.82, 12);

    // Darken / Lighten are pure selections, so they must return the operand values untouched.
    expect(blendF(BLEND_F.DARKEN, base, layer)).toEqual([0.2, 0.4, 0.1]);
    expect(blendF(BLEND_F.LIGHTEN, base, layer)).toEqual([0.6, 0.5, 0.8]);
  });

  it('refuses to guess at a mode without a proven reference', () => {
    // The admission test is "closed form, no safe_div, no cliff a sample could land on".
    // Divide is built on safe_div, Hard mix is a step, and the LCh family needs a hue budget.
    expect(() => blendF(BLEND_F.DIVIDE, base, layer)).toThrow(/no CPU reference/);
    expect(() => blendF(BLEND_F.HARD_MIX, base, layer)).toThrow(/f-index 22/);
    expect(() => blendF(BLEND_F.LCH_HUE, base, layer)).toThrow(/f-index 28/);
  });

  it('mirrors the arithmetic family branch for branch', () => {
    // Each expectation is the GLSL formula evaluated by hand, so a transliteration slip in
    // blendReference cannot be hidden by reusing blendReference's own arithmetic.
    expect(blendF(BLEND_F.DIFFERENCE, base, layer)).toEqual([
      Math.abs(0.2 - 0.6), Math.abs(0.5 - 0.4), Math.abs(0.8 - 0.1),
    ]);
    expect(blendF(BLEND_F.ADDITION, base, layer)).toEqual([0.2 + 0.6, 0.5 + 0.4, 0.8 + 0.1]);
    expect(blendF(BLEND_F.SUBTRACT, base, layer)).toEqual([0.2 - 0.6, 0.5 - 0.4, 0.8 - 0.1]);

    // Overlay switches on the *base*: 0.2 takes the multiply arm, 0.5 and 0.8 the screen arm —
    // and the two arms agree at exactly 0.5, which is what makes the branch safe to sample.
    const overlay = blendF(BLEND_F.OVERLAY, base, layer);
    expect(overlay[0]).toBeCloseTo(2 * 0.2 * 0.6, 12);
    expect(overlay[1]).toBeCloseTo(1 - 2 * (1 - 0.4) * (1 - 0.5), 12);
    expect(channelOverlay(0.5, 0.37)).toBeCloseTo(0.37, 12);

    // Hard light switches on the *layer*, and clamps inside f.
    expect(channelHardLight(0.5, 0.5)).toBeCloseTo(0.5, 12);
    expect(channelHardLight(0.9, 0.95)).toBeCloseTo(0.99, 12);
    // The clamp only bites on an out-of-range operand, which linear blend space can produce.
    expect(channelHardLight(1.5, 0.4)).toBe(1);

    // Linear light and Pin light are likewise continuous where their pieces meet.
    expect(channelLinearLight(0.4, 0.5)).toBeCloseTo(0.4, 12);
    expect(channelPinLight(0.4, 0.5)).toBeCloseTo(0.4, 12);

    // Soft light is the multiply/screen interpolation, weighted by the base.
    expect(channelSoftLight(0.25, 0.75)).toBeCloseTo((1 - 0.25) * (0.25 * 0.75) + 0.25 * (1 - 0.75 * 0.25), 12);
  });

  // Whole-pixel luma selection (§1.2): the shader picks the darker/lighter *triple*, and a
  // channel-wise regression would produce [0.1, 0.1, 0.1] instead of an intact operand.
  it('selects the darker / lighter whole triple at a known luma crossover', () => {
    // A bright red with a LOW luma versus a dim green with a HIGHER one, so the selection cannot
    // be confused with a per-channel comparison.
    const red: Rgb = [0.9, 0.1, 0.1];
    const green: Rgb = [0.1, 0.6, 0.1];
    expect(lumY(red)).toBeCloseTo(0.278, 9);
    expect(lumY(green)).toBeCloseTo(0.45845, 9);
    expect(blendF(BLEND_F.LUMA_DARKEN, red, green)).toEqual(red);
    expect(blendF(BLEND_F.LUMA_LIGHTEN, red, green)).toEqual(green);
    expect(blendF(BLEND_F.LUMA_DARKEN, green, red)).toEqual(red);
    expect(blendF(BLEND_F.LUMA_LIGHTEN, green, red)).toEqual(green);
  });
});

describe('compositing equations (GIMP_ALGORITHMS.md §1.3)', () => {
  it('CLIP_TO_BACKDROP mixes toward comp by coverage and never changes backdrop alpha', () => {
    const result = compositeAtop([0.2, 0.2, 0.2], [0.8, 0.8, 0.8], 0.4, 1, 0.25);
    expect(result[0]).toBeCloseTo(0.35, 12);
    expect(result[3]).toBe(0.4);
  });

  it('UNION reveals the raw layer over a transparent backdrop, not the blend result', () => {
    const overNothing = compositeUnion([0, 0, 0], [0.7, 0.6, 0.5], [0.01, 0.01, 0.01], 0, 1, 1);
    expect(overNothing).toEqual([0.7, 0.6, 0.5, 1]);
  });

  it('UNION keeps the backdrop untouched when the layer contributes no coverage', () => {
    expect(compositeUnion([0.3, 0.4, 0.5], [1, 1, 1], [1, 1, 1], 0.6, 0, 1))
      .toEqual([0.3, 0.4, 0.5, 0.6]);
  });

  it('UNION over an opaque backdrop shows comp at the layer coverage', () => {
    const result = compositeUnion([0.2, 0.2, 0.2], [0.9, 0.9, 0.9], [0.5, 0.5, 0.5], 1, 0.5, 1);
    expect(result[0]).toBeCloseTo(0.35, 12);
    expect(result[3]).toBe(1);
  });
});

describe('structural blend modes (Erase / Merge / Split / Anti-erase)', () => {
  // opacity folds layer opacity × mask × clipping-base coverage, exactly as `uOpacity` does.
  const opacity = 0.8;
  const base: Rgba = [0.2, 0.4, 0.6, 0.6];
  const layer: Rgba = [0.9, 0.9, 0.9, 0.5];

  it('Erase subtracts coverage from backdrop alpha and passes colour through', () => {
    const erased = eraseReference(base, layer, opacity);
    expect(erased.slice(0, 3)).toEqual([0.2, 0.4, 0.6]);
    expect(erased[3]).toBeCloseTo(0.36, 12); // 0.6 * (1 - 0.4)
  });

  it('Merge unions coverage with the backdrop capped at 1 - layerAlpha', () => {
    // compA = 0.5 * 0.8 = 0.4; inAlpha = min(0.6, 0.6) = 0.6; out.a = 1.0.
    expect(mergeReference(base, layer, opacity)[3]).toBeCloseTo(1, 12);
    // Over an opaque backdrop Merge stays opaque and lerps colour by coverage — this is a clamped
    // additive union, not Porter-Duff src-over.
    const opaque = mergeReference([0.2, 0.2, 0.2, 1], [0.9, 0.9, 0.9, 1], 0.4);
    expect(opaque[3]).toBeCloseTo(1, 12);
    expect(opaque[0]).toBeCloseTo(0.48, 12);
  });

  it('Split is the alpha-difference inverse of Merge and saturates at zero', () => {
    expect(splitReference(base, layer, opacity)[3]).toBeCloseTo(0.2, 12);
    expect(splitReference([0.2, 0.4, 0.6, 0.3], layer, opacity)[3]).toBeCloseTo(0, 12);
    expect(splitReference(base, layer, opacity).slice(0, 3)).toEqual([0.2, 0.4, 0.6]);
  });

  it('Anti-erase unions coverage back into the transparent region', () => {
    expect(antiEraseReference(base, layer, opacity)[3]).toBeCloseTo(0.76, 12);
    expect(antiEraseReference([0, 0, 0, 0], layer, 1)[3]).toBeCloseTo(0.5, 12);
  });
});

describe('Color erase (GIMP_ALGORITHMS.md §1.5.1)', () => {
  it('unmixes known linear RGB triples and scales the result through partial coverage', () => {
    expect(colorEraseReference([0.5, 0, 0.5, 1], [1, 0, 0, 1])).toEqual([0, 0, 1, 0.5]);
    expect(colorEraseReference([0, 1, 0, 1], [1, 0, 0, 1])).toEqual([0, 1, 0, 1]);

    const partial = colorEraseReference([0.5, 0, 0.5, 0.8], [1, 0, 0, 0.5], 0.5);
    expect(partial[0]).toBeCloseTo(3 / 7, 12);
    expect(partial[1]).toBeCloseTo(0, 12);
    expect(partial[2]).toBeCloseTo(4 / 7, 12);
    expect(partial[3]).toBeCloseTo(0.7, 12);
  });

  it('handles zero eraser alpha and a transparent base without changing the straight RGBA payload', () => {
    expect(colorEraseReference([0.2, 0.4, 0.8, 0.75], [0.9, 0.1, 0.3, 0])).toEqual([0.2, 0.4, 0.8, 0.75]);
    expect(colorEraseReference([0.2, 0.4, 0.8, 0], [0.9, 0.1, 0.3, 1])).toEqual([0.2, 0.4, 0.8, 0]);
    expect(colorEraseReference([0.2, 0.4, 0.8, 0.75], [0.9, 0.1, 0.3, 1], 0)).toEqual([0.2, 0.4, 0.8, 0.75]);
  });

  it('fully erases exact and epsilon-equal colors without dividing zero or producing NaN', () => {
    expect(colorEraseReference([0.2, 0.4, 0.8, 1], [0.2, 0.4, 0.8, 1])).toEqual([0.2, 0.4, 0.8, 0]);
    const exactPartial = colorEraseReference([0.2, 0.4, 0.8, 0.6], [0.2, 0.4, 0.8, 1], 0.25);
    expect(exactPartial.slice(0, 3)).toEqual([0.2, 0.4, 0.8]);
    expect(exactPartial[3]).toBeCloseTo(0.45, 12);
    const epsilonEqual = colorEraseReference([0, 1, 0.4, 1], [5e-7, 1 - 5e-7, 0.4, 1]);
    expect(epsilonEqual).toEqual([0, 1, 0.4, 0]);
    expect(epsilonEqual.every(Number.isFinite)).toBe(true);
  });

  it('keeps near-black and near-white division branches finite through GIMP\'s clamp and epsilon geometry', () => {
    const nearEndpoints = colorEraseReference([1, 0, 0.5, 1], [1 - 2e-6, 2e-6, 0.5, 1]);
    expect(nearEndpoints[0]).toBeCloseTo(1, 12);
    expect(nearEndpoints[1]).toBeCloseTo(0, 12);
    expect(nearEndpoints[2]).toBeCloseTo(0.5, 12);
    expect(nearEndpoints[3]).toBeCloseTo(1, 12);
    expect(nearEndpoints.every(Number.isFinite)).toBe(true);
  });

  it('derives retained alpha from clamped channels while preserving original float RGB payloads', () => {
    expect(colorEraseReference([-0.2, 1.2, 0.5, 0.6], [0, 1, 0.5, 1])).toEqual([-0.2, 1.2, 0.5, 0]);
  });
});

describe('blendRgbaReference drives the full blend_rgba pipeline', () => {
  const base: Rgba = [0.25, 0.5, 0.75, 0.5];
  const layer: Rgba = [0.5, 0.25, 0.125, 1];

  it('runs a linear-space Default mode with CLIP_TO_BACKDROP alpha preservation', () => {
    const result = blendRgbaReference(base, layer, 1, getBlendModeDefinition('multiply'));
    expect(result[0]).toBeCloseTo(0.125, 12);
    expect(result[1]).toBeCloseTo(0.125, 12);
    expect(result[2]).toBeCloseTo(0.09375, 12);
    // CLIP_TO_BACKDROP: the layer never extends the backdrop's silhouette.
    expect(result[3]).toBe(0.5);
  });

  it('converts into the perceptual blend space for Screen and back out to linear', () => {
    const result = blendRgbaReference(base, layer, 1, getBlendModeDefinition('screen'));
    // Hand-computed anchor: linear 0.25/0.5 encode to sRGB 0.5370987/0.7353570, screen there
    // gives 0.8774964, which decodes back to ≈0.7436 linear. A Screen mistakenly run in LINEAR
    // space would return 1 - 0.75 * 0.5 = 0.625, so this constant separates the two wirings.
    expect(result[0]).toBeCloseTo(0.7436, 3);
    for (let channel = 0; channel < 3; channel += 1) {
      const expected = srgbToLinear(
        1 - (1 - linearToSrgb(base[channel]!)) * (1 - linearToSrgb(layer[channel]!)),
      );
      expect(result[channel]!).toBeCloseTo(expected, 12);
    }
    expect(result[0]).toBeGreaterThan(base[0]);
  });

  it('scales toward the backdrop as coverage falls', () => {
    const half = blendRgbaReference(base, layer, 0.5, getBlendModeDefinition('multiply'));
    expect(half[0]).toBeCloseTo(0.1875, 12);
    const none = blendRgbaReference(base, layer, 0, getBlendModeDefinition('multiply'));
    expect(none.slice(0, 3)).toEqual([0.25, 0.5, 0.75]);
  });

  it('routes Legacy modes through the perceptual composite with clamping', () => {
    const legacy = blendRgbaReference(base, layer, 1, getBlendModeDefinition('legacy-multiply'));
    // Hand-computed anchor: 0.5370987 × 0.7353570 = 0.3949593 in sRGB, decoding to ≈0.1294 linear
    // — measurably above the Default linear answer of 0.125.
    expect(legacy[0]).toBeCloseTo(0.1294, 3);
    for (let channel = 0; channel < 3; channel += 1) {
      const expected = srgbToLinear(linearToSrgb(base[channel]!) * linearToSrgb(layer[channel]!));
      expect(legacy[channel]!).toBeCloseTo(expected, 12);
    }
    // The Legacy family blends and composites in perceptual RGB, so it does NOT agree with the
    // Default linear result — that divergence is the whole point of shipping both families.
    const modern = blendRgbaReference(base, layer, 1, getBlendModeDefinition('multiply'));
    expect(legacy[0]).not.toBeCloseTo(modern[0]!, 3);
  });

  it('dispatches structural and Color-erase modes to their alpha-only references', () => {
    expect(blendRgbaReference(base, layer, 1, getBlendModeDefinition('erase')))
      .toEqual(eraseReference(base, layer, 1));
    expect(blendRgbaReference(base, layer, 1, getBlendModeDefinition('merge')))
      .toEqual(mergeReference(base, layer, 1));
    expect(blendRgbaReference(base, layer, 1, getBlendModeDefinition('split')))
      .toEqual(splitReference(base, layer, 1));
    expect(blendRgbaReference(base, layer, 1, getBlendModeDefinition('anti-erase')))
      .toEqual(antiEraseReference(base, layer, 1));
    expect(blendRgbaReference(base, layer, 1, getBlendModeDefinition('color-erase')))
      .toEqual(colorEraseReference(base, layer, 1));
  });

  it('refuses the two modes it cannot mirror instead of returning a plausible wrong number', () => {
    expect(() => blendRgbaReference(base, layer, 1, getBlendModeDefinition('dissolve')))
      .toThrow(/per-pixel hash/);
    expect(() => blendRgbaReference(base, layer, 1, getBlendModeDefinition('lch-color')))
      .toThrow(/CIE Lab/);
  });
});

describe('histogram', () => {
  describe('histogramFromPixels', () => {
    it('yields zero sampleCount for an all-transparent buffer', () => {
      const pixels = new Uint8Array([
        255, 0, 0, 0,
        0, 255, 0, 0,
        0, 0, 255, 0,
      ]);
      const histogram = histogramFromPixels(pixels, 256);

      expect(histogram.sampleCount).toBe(0);
      expect(histogram.max).toBe(0);
      expect(histogram.red.every((count) => count === 0)).toBe(true);
      expect(histogram.green.every((count) => count === 0)).toBe(true);
      expect(histogram.blue.every((count) => count === 0)).toBe(true);
      expect(histogram.luminance.every((count) => count === 0)).toBe(true);
    });

    it('places a single opaque red pixel in the correct red and luminance bins', () => {
      const pixels = new Uint8Array([255, 0, 0, 255]);
      const histogram = histogramFromPixels(pixels, 256);

      expect(histogram.sampleCount).toBe(1);
      // Pure red maps to the last red bin.
      expect(histogram.red[255]).toBe(1);
      // Luminance of pure red = round(0.2126 * 255) = 54.
      const expectedLum = Math.round(0.2126 * 255);
      expect(histogram.luminance[expectedLum]).toBe(1);
      // Zero-valued green/blue land in bin 0.
      expect(histogram.green[0]).toBe(1);
      expect(histogram.blue[0]).toBe(1);
      expect(histogram.max).toBe(1);
    });

    it('maps channel value 0 to the first bin and 255 to the last bin', () => {
      const pixels = new Uint8Array([
        0, 0, 0, 255,
        255, 255, 255, 255,
      ]);
      const bins = 256;
      const histogram = histogramFromPixels(pixels, bins);

      expect(histogram.sampleCount).toBe(2);
      // Black pixel -> bin 0 across every channel.
      expect(histogram.red[0]).toBe(1);
      expect(histogram.green[0]).toBe(1);
      expect(histogram.blue[0]).toBe(1);
      expect(histogram.luminance[0]).toBe(1);
      // White pixel -> last bin across every channel.
      expect(histogram.red[bins - 1]).toBe(1);
      expect(histogram.green[bins - 1]).toBe(1);
      expect(histogram.blue[bins - 1]).toBe(1);
      expect(histogram.luminance[bins - 1]).toBe(1);
      expect(histogram.max).toBe(1);
    });

    it('clamps to the last bin when using a small bin count', () => {
      const pixels = new Uint8Array([255, 255, 255, 255]);
      const bins = 4;
      const histogram = histogramFromPixels(pixels, bins);

      expect(histogram.red[bins - 1]).toBe(1);
      expect(histogram.green[bins - 1]).toBe(1);
      expect(histogram.blue[bins - 1]).toBe(1);
      expect(histogram.luminance[bins - 1]).toBe(1);
      expect(histogram.sampleCount).toBe(1);
    });
  });

  function topHalfSelection(width: number, height: number, coverage = 1): Selection {
    const data = new Float32Array(width * height);
    data.fill(coverage, 0, width * (height / 2));
    return { id: 'sel', width, height, data, bounds: null, feather: 0 };
  }

  function grid(width: number, height: number, offset = { x: 0, y: 0 }) {
    return prepareSourceToDocumentPoint({
      offset,
      size: { w: width, h: height },
      sourceSize: { w: width, h: height },
      rotation: 0,
    });
  }

  describe('selection-weighted histograms', () => {
    // 2x2 sample: top row white, bottom row black, all opaque (top-left row order).
    const topWhite = new Uint8Array([
      255, 255, 255, 255, 255, 255, 255, 255,
      0, 0, 0, 255, 0, 0, 0, 255,
    ]);

    it('counts only pixels at least half selected', () => {
      const weights = selectionSampleWeights(topHalfSelection(2, 2, 0.5), 2, 2, grid(2, 2));
      const histogram = histogramFromPixels(topWhite, 256, weights);

      expect(histogram.luminance[255]).toBe(2);
      expect(histogram.luminance[0]).toBe(0);
      expect(histogram.sampleCount).toBe(2);
    });

    it('reads bottom-up readback rows from the right selection rows', () => {
      const bottomUpTopWhite = new Uint8Array([...topWhite.subarray(8), ...topWhite.subarray(0, 8)]);
      const weights = selectionSampleWeights(topHalfSelection(2, 2), 2, 2, grid(2, 2), true);
      const histogram = histogramFromPixels(bottomUpTopWhite, 256, weights);

      expect(histogram.luminance[255]).toBe(2);
      expect(histogram.luminance[0]).toBe(0);
    });

    it('follows the layer offset into document space', () => {
      // Layer moved down by 2 rows in a 2x6 document; selection over document rows 2-3 is the layer's top row.
      const data = new Float32Array(12);
      data.fill(1, 4, 6);
      const weights = selectionSampleWeights({ id: 's', width: 2, height: 6, data, bounds: null, feather: 0 }, 2, 2, grid(2, 2, { x: 0, y: 2 }));

      expect(Array.from(weights ?? [])).toEqual([1, 1, 0, 0]);
      // Nothing selected in a 2x3 document: the row of the layer that a crop left outside does not count.
      const cropped = selectionSampleWeights({ id: 'canvas', width: 2, height: 3, data: new Float32Array(0), bounds: null, feather: 0 }, 2, 2, grid(2, 2, { x: 0, y: 2 }));
      expect(Array.from(cropped ?? [])).toEqual([1, 1, 0, 0]);
    });

    it('keeps transparent selected pixels out and reports zero when nothing opaque is selected', () => {
      const transparentTop = new Uint8Array(topWhite);
      transparentTop[3] = 0;
      transparentTop[7] = 0;
      const weights = selectionSampleWeights(topHalfSelection(2, 2), 2, 2, grid(2, 2));
      const histogram = histogramFromPixels(transparentTop, 256, weights);

      expect(histogram.sampleCount).toBe(0);
      expect(histogram.max).toBe(0);
    });

    it('is unchanged without weights', () => {
      expect(histogramFromPixels(topWhite, 256, null).sampleCount).toBe(4);
    });
  });

  describe('selection histogram review fixes', () => {
    it('keeps the unselected sample scale: a full selection counts each pixel once', () => {
      const pixels = new Uint8Array(4 * 4).fill(200);
      const weights = selectionSampleWeights(topHalfSelection(2, 4), 2, 2, grid(2, 2));
      expect(histogramFromPixels(pixels, 256, weights).sampleCount).toBe(4);
    });

    it('falls back to the whole layer when the selection falls between sample centres', () => {
      // 1-px-wide column at document x=1 of a 4x4 document, sampled on a 2x2 grid (centres at x=1, 3 in document px).
      const data = new Float32Array(16);
      for (let y = 0; y < 4; y += 1) data[y * 4 + 2] = 1;
      const sel: Selection = { id: 'thin', width: 4, height: 4, data, bounds: null, feather: 0 };
      const toDocument = prepareSourceToDocumentPoint({ offset: { x: 0, y: 0 }, size: { w: 4, h: 4 }, sourceSize: { w: 2, h: 2 }, rotation: 0 });
      expect(selectionSampleWeights(sel, 2, 2, toDocument)).toBeNull();
    });
  });
});
