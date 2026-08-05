/**
 * GPU↔CPU blend parity canary — Multiply, Screen, Darken, Lighten.
 *
 * ## Why only four modes
 * `blendModeGLSL` ships ~40 Default-family formulas and the editor has exactly one real pixel
 * proof for any of them (`tests/e2e/color-erase.editor-canary.spec.ts`). This canary starts the
 * ladder with the four modes whose GIMP definition is unambiguous and whose CPU reference is a
 * closed form with no branch cliffs: Multiply and Screen are smooth products, Darken and Lighten
 * are pure per-channel selections. Modes built on `safe_div` (Dodge/Burn/Divide/Vivid light), the
 * component/LCh family, and Dissolve all need their own tolerance story — a division near zero or
 * a hue crossover is a discontinuity, and a single global epsilon cannot honestly cover it.
 * Growing this set is a per-mode job with its own proof, not a sweep.
 *
 * ## The epsilon design (this is the substance of the canary)
 * A parity epsilon is only meaningful if you can name every term it is paying for. This harness
 * is built to make the list short and each term computable:
 *
 * 1. **Input quantization → eliminated.** The samples are fed to the shader as `vec4` *uniforms*,
 *    not textures, so no sampler, filter, or texture-format conversion sits between the two
 *    implementations. Every sample component is a multiple of 1/64 in [1/16, 1], which needs at
 *    most 7 significant bits and so is *exactly* representable in binary16, binary32 and
 *    binary64 alike. The CPU reference and the GPU therefore start from bit-identical numbers,
 *    and the input term of the budget is exactly zero rather than "small".
 * 2. **sRGB toe → avoided by construction.** Screen blends in perceptual space, and the
 *    linear→sRGB slope is 12.92 below the knee (linear 0.0031308): a perturbation there is
 *    amplified an order of magnitude. Keeping every operand at or above 1/16 caps the forward
 *    slope near 2.5 and the reverse slope near 2.3, so no term in this budget is multiplied by
 *    more than ~4 on its way through the round trip.
 * 3. **Output quantization → the dominant term.** The draw target is RGBA16F, matching the
 *    compositor's real intermediate storage, so the answer the canary reads back is the answer
 *    the editor actually composites. Rounding a value in [0, 1] to the nearest binary16 costs at
 *    most 2^-12 ≈ 2.44e-4 — about 96% of the whole modelled budget.
 * 4. **Transcendental slop.** GLSL ES 3.0 specifies `log2`/`exp2` to 3 ULP and defines `pow` in
 *    terms of them, so each sRGB conversion carries ~1e-6 relative error; two conversions,
 *    amplified by the ≤4 round-trip gain from (2), stay under 1e-5. Real drivers are sometimes
 *    looser than spec here, which is what the headroom multiplier below is for.
 * 5. **fp32 arithmetic.** The fragment shader is `precision highp float` and the blend is a
 *    handful of operations, so ~2^-24 per operation is three orders of magnitude below (3) and
 *    is absorbed rather than modelled separately.
 *
 * That yields `MODELLED_WORST_CASE ≈ 2.5e-4`. `PARITY_EPSILON` is 1e-3 — just under 4× the model,
 * and deliberately squeezed from both sides by an assertion that runs even without a GPU:
 * *too tight* and the canary flakes on driver `pow` differences; *too loose* and it stops being a
 * proof. The upper bound is half of one 8-bit display code value (1/255 ≈ 3.92e-3), so any
 * divergence this canary is willing to tolerate cannot be seen on screen.
 *
 * ## What runs where
 * The **source-pin and epsilon-model** assertions run everywhere, including the default Node test
 * environment: they prove the shipped GLSL still computes the formula `blendReference.ts`
 * mirrors, and that the epsilon is inside its designed window. The **pixel** assertions need a
 * real WebGL2 context with `EXT_color_buffer_float` and are skipped when one cannot be created
 * (Node and jsdom both lack WebGL entirely). `BLEND_PARITY_CASES`, `PARITY_EPSILON` and
 * `runBlendParity` are exported so a browser-side runner can drive the identical table.
 */

import { describe, expect, it } from 'vitest';

import { getBlendModeDefinition } from '@/engine/blendModes';
import type { BlendModeDefinition } from '@/engine/blendModes';
import { blendRgbaReference } from '@/engine/blendReference';
import type { Rgba } from '@/engine/blendReference';
import { Framebuffer } from '@/engine/gl/framebuffer';
import { Program } from '@/engine/gl/program';
import { FullscreenQuad } from '@/engine/gl/quad';
import type { BlendMode } from '@/model/types';
import { blendModeGLSL } from './blend';
import { colorManagementGLSL, fullscreenVertexShader } from './common';

/** Largest absolute error from rounding a value in [0, 1] to the nearest binary16. */
const OUTPUT_QUANTIZATION = 2 ** -12;

/** GLSL ES 3.0 `pow` = `exp2(y * log2(x))` at 3 ULP each, amplified by the sRGB round trip. */
const TRANSCENDENTAL_SLOP = 8 * 2 ** -20;

/** The full modelled error budget for one channel of one parity case. */
const MODELLED_WORST_CASE = OUTPUT_QUANTIZATION + TRANSCENDENTAL_SLOP;

/** One 8-bit display code value — the point past which an epsilon stops being invisible. */
const DISPLAY_CODE_VALUE = 1 / 255;

/** Headroom over the model, covering drivers that are looser than the GLSL ES spec on `pow`. */
const EPSILON_HEADROOM = 3;

export const PARITY_EPSILON = 1e-3;

export const PARITY_MODE_IDS: readonly BlendMode[] = ['multiply', 'screen', 'darken', 'lighten'];

/**
 * Every component below is `k / 64` with `k` an integer in [4, 64]: at most 7 significant bits,
 * so exactly representable in binary16, and at or above 1/16 so no operand sits in the sRGB toe.
 */
const SAMPLE_GRID_DENOMINATOR = 64;
const SAMPLE_GRID_MINIMUM = 1 / 16;

export interface ParityCase {
  readonly label: string;
  readonly base: Rgba;
  readonly layer: Rgba;
  readonly opacity: number;
}

const PARITY_SAMPLES: readonly ParityCase[] = [
  {
    label: 'opaque backdrop, opaque layer, full coverage',
    base: [0.0625, 0.375, 0.875, 1],
    layer: [0.9375, 0.5, 0.1875, 1],
    opacity: 1,
  },
  {
    label: 'semi-transparent backdrop and layer at half coverage',
    base: [0.5, 0.5, 0.5, 0.5],
    layer: [0.25, 0.75, 0.0625, 0.75],
    opacity: 0.5,
  },
  {
    label: 'inverted operand ordering with a sparse layer',
    base: [0.875, 0.0625, 0.6875, 0.75],
    layer: [0.0625, 0.9375, 0.5, 0.25],
    opacity: 0.875,
  },
  {
    label: 'near-zero coverage barely disturbs the backdrop',
    base: [0.375, 0.375, 0.375, 1],
    layer: [0.4375, 0.3125, 0.5, 1],
    opacity: 0.0625,
  },
  {
    label: 'near-transparent backdrop under an opaque layer',
    base: [0.9375, 0.9375, 0.9375, 0.0625],
    layer: [0.0625, 0.0625, 0.0625, 1],
    opacity: 1,
  },
];

export const BLEND_PARITY_CASES: readonly { mode: BlendModeDefinition; sample: ParityCase }[] =
  PARITY_MODE_IDS.flatMap((id) => PARITY_SAMPLES.map((sample) => ({
    mode: getBlendModeDefinition(id),
    sample,
  })));

const parityFragmentShader = `#version 300 es
precision highp float;

uniform vec4 uBaseColor;
uniform vec4 uLayerColor;
uniform float uOpacity;
uniform int uFIndex;
uniform int uBlendSpace;
uniform int uCompositeAtop;
uniform int uLegacyComposite;
uniform int uClampBlend;
out vec4 outColor;

${colorManagementGLSL}
${blendModeGLSL}

void main() {
  outColor = blend_rgba(
    uBaseColor,
    uLayerColor,
    uOpacity,
    uFIndex,
    uBlendSpace,
    uCompositeAtop,
    uLegacyComposite,
    uClampBlend,
    gl_FragCoord.xy
  );
}
`;

export interface ParityMeasurement {
  readonly label: string;
  readonly gpu: Rgba;
  readonly cpu: Rgba;
  readonly maxDelta: number;
}

/**
 * Renders every parity case through the shipped `blend_rgba` and returns it beside the CPU
 * reference. Exported so a browser-side runner can drive the same table without duplicating it.
 */
export function runBlendParity(
  gl: WebGL2RenderingContext,
  cases: readonly { mode: BlendModeDefinition; sample: ParityCase }[] = BLEND_PARITY_CASES,
): ParityMeasurement[] {
  const program = new Program(gl, fullscreenVertexShader, parityFragmentShader);
  const quad = new FullscreenQuad(gl);
  const framebuffer = Framebuffer.create(gl, {
    width: 1,
    height: 1,
    internalFormat: gl.RGBA16F,
    format: gl.RGBA,
    type: gl.HALF_FLOAT,
  });
  const readback = new Float32Array(4);
  const measurements: ParityMeasurement[] = [];

  try {
    for (const { mode, sample } of cases) {
      framebuffer.bind();
      program.use();
      program.setUniform('uBaseColor', sample.base);
      program.setUniform('uLayerColor', sample.layer);
      program.setUniform('uOpacity', sample.opacity);
      program.setUniform('uFIndex', { kind: 'int', value: mode.fIndex });
      program.setUniform('uBlendSpace', { kind: 'int', value: mode.blendSpace });
      program.setUniform('uCompositeAtop', { kind: 'int', value: mode.compositeAtop ? 1 : 0 });
      program.setUniform('uLegacyComposite', { kind: 'int', value: mode.family === 'legacy' ? 1 : 0 });
      program.setUniform('uClampBlend', { kind: 'int', value: mode.clampBlend ? 1 : 0 });
      quad.drawFullscreen(program);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, readback);

      const gpu: Rgba = [readback[0]!, readback[1]!, readback[2]!, readback[3]!];
      const cpu = blendRgbaReference(sample.base, sample.layer, sample.opacity, mode);
      const maxDelta = Math.max(
        Math.abs(gpu[0] - cpu[0]),
        Math.abs(gpu[1] - cpu[1]),
        Math.abs(gpu[2] - cpu[2]),
        Math.abs(gpu[3] - cpu[3]),
      );
      measurements.push({ label: `${mode.id}: ${sample.label}`, gpu, cpu, maxDelta });
    }
  } finally {
    framebuffer.destroy();
    quad.destroy();
    program.destroy();
  }

  return measurements;
}

/**
 * Extracts one flat `if (fIndex == N) { … }` branch body from `apply_f`, normalized to trimmed
 * non-empty lines. Only single-statement branches are supported — the four modes this canary
 * covers are exactly those, and a branch that grows a nested block should get its own proof
 * rather than a looser extractor.
 */
function applyFBranchBody(fIndex: number): string {
  const marker = `if (fIndex == ${String(fIndex)}) {`;
  const start = blendModeGLSL.indexOf(marker);

  if (start < 0) {
    throw new Error(`apply_f has no branch for f-index ${String(fIndex)}.`);
  }

  const bodyStart = start + marker.length;
  const bodyEnd = blendModeGLSL.indexOf('\n  }', bodyStart);

  if (bodyEnd < 0) {
    throw new Error(`The apply_f branch for f-index ${String(fIndex)} is unterminated.`);
  }

  return blendModeGLSL
    .slice(bodyStart, bodyEnd)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

function webgl2ForParity(): WebGL2RenderingContext | null {
  try {
    // `globalThis.document` rather than the bare global: Node's test environment has no DOM at
    // all, so a bare reference would throw a ReferenceError instead of returning undefined.
    const host: Document | undefined = globalThis.document;

    if (!host || typeof host.createElement !== 'function') {
      return null;
    }

    const canvas = host.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      stencil: false,
    });

    // Without EXT_color_buffer_float an RGBA16F target is not color-renderable, and an RGBA8
    // fallback would quantize the result to 1/255 — coarser than the epsilon being proved.
    return gl && gl.getExtension('EXT_color_buffer_float') ? gl : null;
  } catch {
    return null;
  }
}

const parityGl = webgl2ForParity();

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

  it('covers exactly the four unambiguous modes with a CPU reference for each', () => {
    expect(PARITY_MODE_IDS).toEqual(['multiply', 'screen', 'darken', 'lighten']);
    expect(BLEND_PARITY_CASES).toHaveLength(PARITY_MODE_IDS.length * PARITY_SAMPLES.length);

    for (const { mode, sample } of BLEND_PARITY_CASES) {
      expect(() => blendRgbaReference(sample.base, sample.layer, sample.opacity, mode)).not.toThrow();
    }
  });
});

describe('shipped GLSL still computes the formula the CPU reference mirrors', () => {
  // The pixel assertions below need a GPU; these do not. They fail the moment `apply_f` or the
  // blend-space wiring drifts away from GIMP_ALGORITHMS.md §1.1/§1.3/§1.4 and blendReference.ts,
  // which keeps the parity contract enforceable in the ordinary Node unit run.
  it('pins the four apply_f branch bodies', () => {
    expect(applyFBranchBody(getBlendModeDefinition('multiply').fIndex))
      .toBe('return base * layer;');
    expect(applyFBranchBody(getBlendModeDefinition('screen').fIndex))
      .toBe('return 1.0 - (1.0 - base) * (1.0 - layer);');
    expect(applyFBranchBody(getBlendModeDefinition('darken').fIndex))
      .toBe('return min(base, layer);');
    expect(applyFBranchBody(getBlendModeDefinition('lighten').fIndex))
      .toBe('return max(base, layer);');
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
      return [mode.id, mode.blendSpace, mode.compositeAtop, mode.clampBlend, mode.family];
    })).toEqual([
      // Multiply blends in RGB linear, Screen in RGB perceptual (GIMP_ALGORITHMS.md §1.4); all
      // four clip to the backdrop and none clamps inside f.
      ['multiply', 0, true, false, 'default'],
      ['screen', 1, true, false, 'default'],
      ['darken', 0, true, false, 'default'],
      ['lighten', 0, true, false, 'default'],
    ]);
  });
});

describe.skipIf(parityGl === null)('GPU↔CPU blend parity (real WebGL2)', () => {
  it('matches the CPU reference within the designed epsilon for every case', () => {
    const measurements = runBlendParity(parityGl!);
    expect(measurements).toHaveLength(BLEND_PARITY_CASES.length);

    for (const measurement of measurements) {
      expect(measurement.maxDelta, `${measurement.label} — gpu ${measurement.gpu.join(', ')} vs cpu ${measurement.cpu.join(', ')}`)
        .toBeLessThanOrEqual(PARITY_EPSILON);
    }
  });

  it('is a real measurement, not a pair of zeroes agreeing with each other', () => {
    // A shader that silently failed to link, or a target that never got drawn to, would read back
    // all-zero and "match" a reference that also returned zero. Requiring the two implementations
    // to agree on a *non-trivial* value keeps the parity claim honest.
    const measurements = runBlendParity(parityGl!);
    const distinct = new Set(measurements.map((measurement) => measurement.gpu.join(',')));
    expect(distinct.size).toBeGreaterThan(1);
    expect(measurements.some((measurement) => measurement.gpu.some((channel) => channel > 0.01))).toBe(true);
  });
});
