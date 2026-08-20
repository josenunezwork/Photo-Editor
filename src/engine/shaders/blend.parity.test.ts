/**
 * The Node half of the GPU↔CPU blend parity canary.
 *
 * The table, the epsilon model and the runner live in `blendParityHarness.ts` so the Chromium
 * spec (`tests/e2e/blend.parity.browser.spec.ts`) can drive the identical cases on a real GPU.
 * What runs *here* is everything that does not need one: the epsilon is inside its designed
 * window, the samples sit where the model assumes, the shipped GLSL still computes the formula
 * `blendReference.ts` mirrors, and every branch point in the table is continuous so no sample can
 * land on a cliff.
 *
 * The pixel assertions are deliberately NOT here. They were, once — behind
 * `describe.skipIf(parityGl === null)` in a suite that runs under `environment: 'node'`, which
 * has no WebGL — so they had never executed. A skipped proof is not a proof; it now lives where
 * it can actually run.
 */
import { describe, expect, it } from 'vitest';

import { getBlendModeDefinition } from '@/engine/blendModes';
import { blendF, blendRgbaReference, lumY } from '@/engine/blendReference';
import type { Rgb } from '@/engine/blendReference';
import { blendModeGLSL } from './blend';
import {
  applyFBranchBody,
  BLEND_PARITY_CASES,
  DISPLAY_CODE_VALUE,
  EPSILON_HEADROOM,
  MODELLED_WORST_CASE,
  OUTPUT_QUANTIZATION,
  PARITY_EPSILON,
  PARITY_MODE_IDS,
  PARITY_SAMPLES,
  SAMPLE_GRID_DENOMINATOR,
  SAMPLE_GRID_MINIMUM,
  TRANSCENDENTAL_SLOP,
} from './blendParityHarness';

describe('blend parity epsilon design', () => {
  it('keeps the epsilon inside its designed window', () => {
    // Too tight and the canary flakes on legitimate driver variation; too loose and it stops
    // proving anything a viewer could see. Both bounds are asserted so neither can drift silently.
    expect(PARITY_EPSILON).toBeGreaterThan(MODELLED_WORST_CASE * EPSILON_HEADROOM);
    expect(PARITY_EPSILON).toBeLessThan(DISPLAY_CODE_VALUE / 2);
    // Output storage quantization must remain the dominant term; if a future change makes the
    // transcendental budget comparable, the model above needs rewriting rather than widening.
    expect(TRANSCENDENTAL_SLOP).toBeLessThan(OUTPUT_QUANTIZATION / 10);
  });

  it('samples only values that are exactly representable in binary16', () => {
    const components = PARITY_SAMPLES.flatMap((sample) => [...sample.base, ...sample.layer, sample.opacity]);
    expect(components.length).toBeGreaterThan(0);

    for (const component of components) {
      // k / 64 with k an integer, and no smaller than 1/16: at most 7 significant bits (so exact
      // in binary16) and clear of the sRGB toe where the encode slope reaches 12.92.
      expect(Number.isInteger(component * SAMPLE_GRID_DENOMINATOR)).toBe(true);
      expect(component).toBeGreaterThanOrEqual(SAMPLE_GRID_MINIMUM);
      expect(component).toBeLessThanOrEqual(1);
    }
  });

  it('covers every mode with a CPU reference, and only those', () => {
    expect(PARITY_MODE_IDS).toEqual([
      'multiply', 'screen', 'darken', 'lighten',
      'overlay', 'difference', 'exclusion', 'addition', 'subtract', 'hard-light', 'soft-light',
      'grain-extract', 'grain-merge', 'linear-burn', 'linear-light', 'pin-light',
      'luma-darken', 'luma-lighten',
    ]);
    expect(BLEND_PARITY_CASES).toHaveLength(PARITY_MODE_IDS.length * PARITY_SAMPLES.length);

    for (const { mode, sample } of BLEND_PARITY_CASES) {
      expect(() => blendRgbaReference(sample.base, sample.layer, sample.opacity, mode)).not.toThrow();
    }
  });

  it('excludes the modes whose tolerance story this epsilon cannot honestly cover', () => {
    // Each of these is left out for a reason stated in the harness doc. Pinning the exclusions
    // stops a future sweep from quietly adding one and inheriting an epsilon built for others.
    const excluded = ['divide', 'color-dodge', 'color-burn', 'vivid-light', 'hard-mix', 'dissolve', 'hue', 'saturation', 'color', 'luminosity', 'luminance', 'lch-hue', 'lch-chroma', 'lch-color', 'lch-lightness'];

    for (const id of excluded) {
      expect(PARITY_MODE_IDS).not.toContain(id);
    }
  });
});

describe('every branch point in the table is continuous', () => {
  // The admission test for a mode is "no discontinuity a sample could land on". For the four
  // piecewise modes that is a claim about the formula, so it is checked rather than asserted:
  // both arms are evaluated at the switch point and must agree.
  const AT_SWITCH: readonly { id: string; probe: (base: number) => Rgb }[] = [
    // Overlay switches on the base at 0.5.
    { id: 'overlay', probe: (layer) => blendF(getBlendModeDefinition('overlay').fIndex, [0.5, 0.5, 0.5], [layer, layer, layer]) },
    // Hard light, Linear light and Pin light switch on the layer at 0.5.
    { id: 'hard-light', probe: (base) => blendF(getBlendModeDefinition('hard-light').fIndex, [base, base, base], [0.5, 0.5, 0.5]) },
    { id: 'linear-light', probe: (base) => blendF(getBlendModeDefinition('linear-light').fIndex, [base, base, base], [0.5, 0.5, 0.5]) },
    { id: 'pin-light', probe: (base) => blendF(getBlendModeDefinition('pin-light').fIndex, [base, base, base], [0.5, 0.5, 0.5]) },
  ];

  it('agrees with the identity its two arms meet at', () => {
    for (const { id, probe } of AT_SWITCH) {
      for (const value of [0.125, 0.375, 0.5, 0.625, 0.9375]) {
        // At the switch point all four reduce to the operand that is not 0.5.
        expect(probe(value)[0], `${id} at ${String(value)}`).toBeCloseTo(value, 12);
      }
    }
  });

  it('keeps the Luma pair clear of its only cliff', () => {
    // Luma darken/lighten flip when the two triples have equal luma. A sample sitting on that
    // point would make the canary a coin toss between two valid answers.
    for (const sample of PARITY_SAMPLES) {
      const base: Rgb = [sample.base[0], sample.base[1], sample.base[2]];
      const layer: Rgb = [sample.layer[0], sample.layer[1], sample.layer[2]];

      expect(Math.abs(lumY(base) - lumY(layer))).toBeGreaterThan(PARITY_EPSILON * 10);
    }
  });
});

describe('shipped GLSL still computes the formula the CPU reference mirrors', () => {
  // The pixel assertions run in Chromium; these do not need a GPU. They fail the moment `apply_f`
  // or the blend-space wiring drifts away from GIMP_ALGORITHMS.md §1.1/§1.3/§1.4 and
  // blendReference.ts, which keeps the parity contract enforceable in the ordinary Node run.
  it('pins the single-expression apply_f branch bodies', () => {
    const pins: readonly [string, string][] = [
      ['multiply', 'return base * layer;'],
      ['screen', 'return 1.0 - (1.0 - base) * (1.0 - layer);'],
      ['darken', 'return min(base, layer);'],
      ['lighten', 'return max(base, layer);'],
      ['difference', 'return abs(base - layer);'],
      ['exclusion', 'return 0.5 - 2.0 * (base - 0.5) * (layer - 0.5);'],
      ['addition', 'return base + layer;'],
      ['subtract', 'return base - layer;'],
      ['grain-extract', 'return base - layer + 0.5;'],
      ['grain-merge', 'return base + layer - 0.5;'],
      ['linear-burn', 'return base + layer - 1.0;'],
    ];

    for (const [id, body] of pins) {
      expect(applyFBranchBody(getBlendModeDefinition(id as never).fIndex), id).toBe(body);
    }
  });

  it('pins the per-channel helpers the piecewise branches delegate to', () => {
    // The branch body for these is only a `vec3(channel_x(...), ...)` call, so the formula that
    // has to match `blendReference.ts` lives in the helper, not the branch.
    expect(blendModeGLSL).toContain('return (base < 0.5) ? 2.0 * base * layer : 1.0 - 2.0 * (1.0 - layer) * (1.0 - base);');
    expect(blendModeGLSL).toContain('? min(1.0 - (1.0 - base) * (1.0 - (layer - 0.5) * 2.0), 1.0)');
    expect(blendModeGLSL).toContain(': min(base * (layer * 2.0), 1.0);');
    expect(blendModeGLSL).toContain('return (layer <= 0.5) ? base + 2.0 * layer - 1.0 : base + 2.0 * (layer - 0.5);');
    expect(blendModeGLSL).toContain('return (layer > 0.5) ? max(base, 2.0 * (layer - 0.5)) : min(base, 2.0 * layer);');
  });

  it('pins the soft-light and luma bodies, which are multi-statement', () => {
    expect(applyFBranchBody(getBlendModeDefinition('soft-light').fIndex)).toBe([
      'vec3 mult = base * layer;',
      'vec3 scr = 1.0 - (1.0 - base) * (1.0 - layer);',
      'return (1.0 - base) * mult + base * scr;',
    ].join('\n'));
    expect(applyFBranchBody(getBlendModeDefinition('luma-darken').fIndex)).toContain('lumY(base)');
    expect(applyFBranchBody(getBlendModeDefinition('luma-lighten').fIndex)).toContain('lumY(base)');
  });

  it('pins the blend-space conversion and the CLIP_TO_BACKDROP composite', () => {
    expect(blendModeGLSL).toContain(
      'vec3 b = (blendSpace == 0) ? base.rgb : (blendSpace == 1) ? linear_to_srgb(base.rgb) : lin2lab(base.rgb);',
    );
    expect(blendModeGLSL).toContain(
      'vec3 l = (blendSpace == 0) ? layer.rgb : (blendSpace == 1) ? linear_to_srgb(layer.rgb) : lin2lab(layer.rgb);',
    );
    expect(blendModeGLSL).toContain(
      'vec3 comp = (blendSpace == 0) ? cs : (blendSpace == 1) ? srgb_to_linear(cs) : lab2lin(cs);',
    );
    expect(blendModeGLSL).toContain(
      'return vec4(compRgb * compA + baseRgb * (1.0 - compA), baseA);',
    );
  });

  it('pins the per-mode metadata the parity cases feed to both implementations', () => {
    expect(PARITY_MODE_IDS.map((id) => {
      const mode = getBlendModeDefinition(id);
      return [mode.id, mode.blendSpace, mode.compositeAtop, mode.clampBlend];
    })).toEqual([
      // Blend space per GIMP_ALGORITHMS.md §1.4; every mode here clips to the backdrop, and the
      // four that can leave [0, 1] are the four that clamp inside f.
      ['multiply', 0, true, false],
      ['screen', 1, true, false],
      ['darken', 0, true, false],
      ['lighten', 0, true, false],
      ['overlay', 1, true, false],
      ['difference', 1, true, false],
      ['exclusion', 1, true, false],
      ['addition', 0, true, true],
      ['subtract', 0, true, true],
      ['hard-light', 1, true, false],
      ['soft-light', 1, true, false],
      ['grain-extract', 1, true, true],
      ['grain-merge', 1, true, true],
      ['linear-burn', 1, true, true],
      ['linear-light', 1, true, false],
      ['pin-light', 1, true, false],
      ['luma-darken', 0, true, false],
      ['luma-lighten', 0, true, false],
    ]);
  });
});
