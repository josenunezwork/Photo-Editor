import { describe, expect, it } from 'vitest';

import { BLEND_F, getBlendModeDefinition } from './blendModes';
import {
  BLEND_EPSILON,
  antiEraseReference,
  blendF,
  blendRgbaReference,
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

// Most of these assertions were previously inline arithmetic inside blendModes.test.ts: the test
// computed each expected value with the same expression it then asserted, so no drift in the
// shipped code could ever fail them. They now exercise `blendReference.ts` against hand-computed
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
    expect(() => blendF(BLEND_F.SOFT_LIGHT, base, layer)).toThrow(/no CPU reference/);
    expect(() => blendF(BLEND_F.LCH_HUE, base, layer)).toThrow(/f-index 28/);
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
