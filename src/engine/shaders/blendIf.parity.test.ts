/**
 * The Node half of the Blend If parity canary.
 *
 * The case table, the epsilon model and the runner live in `blendIfParityHarness.ts`; the pixel
 * assertions run in `tests/e2e/blend.parity.browser.spec.ts` on a real GPU. They used to sit here
 * behind `describe.skipIf(parityGl === null)` in a suite that runs under `environment: 'node'`,
 * which has no WebGL — so they had never executed. A skipped proof is not a proof.
 *
 * What remains here is everything that does not need a GPU: the epsilon is inside its designed
 * window, the reference behaves as GIMP_ALGORITHMS.md describes, and the shipped GLSL still
 * computes the formula `blendReference.ts` mirrors.
 */

import { describe, expect, it } from 'vitest';

import {
  blendIfFactorReference,
  blendIfRangeReference,
  blendIfValueReference,
  srgbToLinear,
  type Rgb,
} from '@/engine/blendReference';
import {
  blendIfChannelIndex,
  blendIfRangeStops,
  normalizeBlendIfRange,
  OPEN_BLEND_IF_RANGE,
} from '@/model/Layer';

import { blendIfGLSL, blendIfUniformsGLSL } from './common';
import {
  DISPLAY_CODE_VALUE,
  EPSILON_HEADROOM,
  FACTOR_CASES,
  HARD_LOW,
  MIN_RAMP_WIDTH,
  MODELLED_WORST_CASE,
  OUTPUT_QUANTIZATION,
  PARITY_EPSILON,
  RAMP_AMPLIFICATION,
  SPLIT_BOTH,
  SPLIT_HIGH,
  SPLIT_LOW,
  TRANSCENDENTAL_SLOP,
  toLinear,
} from './blendIfParityHarness';

describe('blend if epsilon design', () => {
  it('keeps the epsilon inside its designed window', () => {
    expect(PARITY_EPSILON).toBeGreaterThan(MODELLED_WORST_CASE * EPSILON_HEADROOM);
    expect(PARITY_EPSILON).toBeLessThan(DISPLAY_CODE_VALUE / 2);
  });

  it('models ramp amplification rather than inheriting the blend-mode budget', () => {
    // The whole reason this canary has its own epsilon. If a future case narrows a ramp past
    // MIN_RAMP_WIDTH without widening the budget, the amplification term stops being honest.
    expect(RAMP_AMPLIFICATION).toBeGreaterThan(1);

    for (const parityCase of FACTOR_CASES) {
      for (const stops of [parityCase.thisStops, parityCase.underStops]) {
        const [a, b, c, d] = stops;
        for (const width of [b - a, d - c]) {
          expect(width === 0 || width >= MIN_RAMP_WIDTH - 1e-9).toBe(true);
        }
      }
    }
  });
});

describe('blend if reference', () => {
  const open = blendIfRangeStops(OPEN_BLEND_IF_RANGE);

  it('passes everything through a fully open band', () => {
    for (const v of [0, 0.25, 0.5, 0.75, 1]) {
      expect(blendIfRangeReference(open, v)).toBe(1);
    }
  });

  it('hard-cuts at an un-split stop without dividing by a zero width', () => {
    const stops = blendIfRangeStops(HARD_LOW);
    expect(blendIfRangeReference(stops, 95 / 255)).toBe(0);
    // Exactly at the stop the layer is already fully covered — the branch order reaches the
    // `1` case before it can reach the quotient, so a hard cut can never produce NaN.
    expect(blendIfRangeReference(stops, 96 / 255)).toBe(1);
    expect(Number.isNaN(blendIfRangeReference(stops, 96 / 255))).toBe(false);
  });

  it('ramps linearly between split halves', () => {
    const stops = blendIfRangeStops(SPLIT_LOW);
    expect(blendIfRangeReference(stops, 64 / 255)).toBeCloseTo(0, 12);
    expect(blendIfRangeReference(stops, 96 / 255)).toBeCloseTo(0.5, 12);
    expect(blendIfRangeReference(stops, 128 / 255)).toBeCloseTo(1, 12);
  });

  it('ramps back down at the white end', () => {
    const stops = blendIfRangeStops(SPLIT_HIGH);
    expect(blendIfRangeReference(stops, 128 / 255)).toBeCloseTo(1, 12);
    expect(blendIfRangeReference(stops, 160 / 255)).toBeCloseTo(0.5, 12);
    expect(blendIfRangeReference(stops, 192 / 255)).toBeCloseTo(0, 12);
    expect(blendIfRangeReference(stops, 200 / 255)).toBe(0);
  });

  it('tests Rec.709 luma on encoded values for Gray, not linear luminance', () => {
    // Pure red at full linear intensity. Encoded it is 1.0, so the luma is exactly the red weight.
    expect(blendIfValueReference(0, [1, 0, 0])).toBeCloseTo(0.2126, 6);
    // A single channel reads that channel's ENCODED value: 0.5 linear encodes to ~0.7354.
    expect(blendIfValueReference(1, [0.5, 0, 0])).toBeCloseTo(0.735357, 5);
  });

  it('multiplies the two bands', () => {
    const stops = blendIfRangeStops(SPLIT_LOW);
    const layer: Rgb = toLinear([96 / 255, 96 / 255, 96 / 255]);
    const factor = blendIfFactorReference(0, stops, stops, layer, layer);
    expect(factor).toBeCloseTo(0.25, 4);
  });
});

describe('shipped GLSL still computes the formula the CPU reference mirrors', () => {
  it('declares the uniforms the compositor sets, by name', () => {
    for (const name of ['uHasBlendIf', 'uBlendIfChannel', 'uBlendIfThis', 'uBlendIfUnder']) {
      expect(blendIfUniformsGLSL).toContain(name);
    }
  });

  it('pins the ramp expressions', () => {
    const normalized = blendIfGLSL.split('\n').map((line) => line.trim()).join('\n');
    expect(normalized).toContain('return width > BLEND_IF_EPSILON ? (v - stops.x) / width : 0.0;');
    expect(normalized).toContain('return width > BLEND_IF_EPSILON ? (stops.w - v) / width : 0.0;');
  });

  it('pins the out-of-range test as the FIRST branch', () => {
    // Branch order is what makes an un-split stop safe: reaching `v < stops.y` already implies
    // `v >= stops.x`, so a zero-width ramp is unreachable rather than merely guarded.
    const rangeBody = blendIfGLSL.slice(blendIfGLSL.indexOf('float blend_if_range'));
    expect(rangeBody.indexOf('v < stops.x || v > stops.w')).toBeLessThan(rangeBody.indexOf('v < stops.y'));
  });

  it('pins the Rec.709 LUMA weights and the encode that precedes them', () => {
    expect(blendIfGLSL).toContain('linear_to_srgb(clamp(linearRgb, 0.0, 1.0))');
    expect(blendIfGLSL).toContain('dot(s, vec3(0.2126, 0.7152, 0.0722))');
    // GIMP's Luma-mode weights must never appear here — a different quantity entirely.
    expect(blendIfGLSL).not.toContain('0.2225');
  });

  it('short-circuits when the feature is disabled', () => {
    expect(blendIfGLSL).toContain('if (enabled != 1) {');
  });
});
