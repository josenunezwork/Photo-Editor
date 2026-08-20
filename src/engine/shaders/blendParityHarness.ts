/**
 * The GPU↔CPU blend parity harness: the case table, the epsilon model, and the runner.
 *
 * It lives in a shipped module rather than inside the test so that **two** runners can drive the
 * identical table — the Node unit test (`blend.parity.test.ts`), which can only check the source
 * pins and the epsilon model, and the Chromium spec (`tests/e2e/blend.parity.browser.spec.ts`),
 * which runs the pixels on a real GPU. Before that split the pixel assertions existed but were
 * behind `describe.skipIf(no WebGL)` in a Node-only suite, so they had never once executed.
 *
 * Nothing in the application imports this module; it is reached only by the two runners, so it
 * costs no shipped bytes.
 *
 * ## Which modes are in the table, and why the rest are not
 * `blendModeGLSL` ships 39 `f` branches. A mode is admitted here when its CPU reference is a
 * closed form with **no `safe_div`** and **no discontinuity a sample could land on**:
 *
 *   - Multiply, Screen, Darken, Lighten — products and pure per-channel selections.
 *   - Overlay, Hard light, Linear light, Pin light — piecewise, but each pair of arms agrees
 *     exactly where they meet, so the branch point is not a cliff (asserted, not assumed).
 *   - Difference, Exclusion, Addition, Subtract, Soft light, Grain extract, Grain merge,
 *     Linear burn — single closed forms.
 *   - Luma darken / Luma lighten — whole-pixel selection on `lumY`; the only cliff is at equal
 *     luma, and the samples are asserted to stay clear of it.
 *
 * Deliberately excluded, each for a stated reason: Divide / Dodge / Burn / Vivid light are built
 * on `safe_div`, whose behaviour near zero needs its own tolerance story; Hard mix is a step
 * function with a real cliff; the HSV/HSL/LCh component family needs a hue-crossover budget; and
 * Dissolve's coverage comes from a per-fragment hash with no deterministic CPU counterpart.
 * Growing the set is a per-mode job with its own proof, not a sweep.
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
 * 2. **sRGB toe → avoided by construction.** Several modes blend in perceptual space, and the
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
 */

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

/**
 * Largest absolute error from storing a value in [0, 1] as binary16.
 *
 * **Corrected by measurement.** This was `2 ** -12` — half of one binary16 step in the [0.5, 1)
 * binade — on the assumption that the RGBA16F write rounds to nearest. The first run of this
 * canary on a real GPU (the run this milestone made possible; the pixel assertions had never
 * executed before) showed otherwise. Chromium returned `0.735840` where the reference had
 * `0.736310`, and `0.735840` is the *lower* neighbour: `0.736328` is nearer by a factor of 26.
 * The write truncates toward zero, so the honest term is a **full** step rather than half of
 * one, and the model was 2x optimistic for the whole time it went unrun.
 *
 * binary16 keeps 10 mantissa bits, so the step in [0.5, 1) — the widest binade a value in [0, 1]
 * can occupy — is `2 ** -11`.
 */
export const OUTPUT_QUANTIZATION = 2 ** -11;

/** GLSL ES 3.0 `pow` = `exp2(y * log2(x))` at 3 ULP each, amplified by the sRGB round trip. */
export const TRANSCENDENTAL_SLOP = 8 * 2 ** -20;

/** The full modelled error budget for one channel of one parity case. */
export const MODELLED_WORST_CASE = OUTPUT_QUANTIZATION + TRANSCENDENTAL_SLOP;

/** One 8-bit display code value — the point past which an epsilon stops being invisible. */
export const DISPLAY_CODE_VALUE = 1 / 255;

/**
 * Headroom over the model, covering drivers that are looser than the GLSL ES spec on `pow`.
 *
 * Lowered from 3 alongside the `OUTPUT_QUANTIZATION` correction above. Three was margin for a
 * dominant term nobody had ever observed; now that the term is measured rather than estimated,
 * the multiplier only has to absorb driver variation in the transcendentals, which the model
 * puts three orders of magnitude below it. The product (7.32e-4) still sits under
 * `PARITY_EPSILON`, so the window the epsilon lives in did not move.
 */
export const EPSILON_HEADROOM = 1.5;

export const PARITY_EPSILON = 1e-3;

/**
 * The tolerance for one case.
 *
 * `PARITY_EPSILON` is an *absolute* budget built for a result in [0, 1], where it is under half
 * an 8-bit display code value and therefore invisible. binary16's step is not constant, though —
 * it doubles with every binade — and several modes in this table (Addition, Subtract, Grain
 * merge, Linear burn, Linear light) deliberately do not clamp, so a composited value can leave
 * [0, 1]. Scaling by the binade keeps the epsilon meaning exactly what it always meant for every
 * displayable value, instead of widening it globally to accommodate the few that overshoot.
 */
export function parityTolerance(cpu: Rgba): number {
  const magnitude = Math.max(1, Math.abs(cpu[0]), Math.abs(cpu[1]), Math.abs(cpu[2]), Math.abs(cpu[3]));

  return PARITY_EPSILON * 2 ** Math.ceil(Math.log2(magnitude));
}

/**
 * Every mode admitted by the closed-form / no-`safe_div` / no-cliff test in the module doc,
 * ordered so the list reads as the four original modes followed by the family this milestone
 * added. `blendRgbaReference` throws for anything without a CPU reference, so an id added here
 * without one fails loudly rather than silently comparing against a guess.
 */
export const PARITY_MODE_IDS: readonly BlendMode[] = [
  'multiply',
  'screen',
  'darken',
  'lighten',
  'overlay',
  'difference',
  'exclusion',
  'addition',
  'subtract',
  'hard-light',
  'soft-light',
  'grain-extract',
  'grain-merge',
  'linear-burn',
  'linear-light',
  'pin-light',
  'luma-darken',
  'luma-lighten',
];

/**
 * Every component below is `k / 64` with `k` an integer in [4, 64]: at most 7 significant bits,
 * so exactly representable in binary16, and at or above 1/16 so no operand sits in the sRGB toe.
 */
export const SAMPLE_GRID_DENOMINATOR = 64;
export const SAMPLE_GRID_MINIMUM = 1 / 16;

export interface ParityCase {
  readonly label: string;
  readonly base: Rgba;
  readonly layer: Rgba;
  readonly opacity: number;
}

export const PARITY_SAMPLES: readonly ParityCase[] = [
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

export const parityFragmentShader = `#version 300 es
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
  /** `parityTolerance(cpu)` — carried alongside so a runner cannot quietly apply a different one. */
  readonly tolerance: number;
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
      measurements.push({ label: `${mode.id}: ${sample.label}`, gpu, cpu, maxDelta, tolerance: parityTolerance(cpu) });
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
export function applyFBranchBody(fIndex: number): string {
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

export function webgl2ForParity(): WebGL2RenderingContext | null {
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

