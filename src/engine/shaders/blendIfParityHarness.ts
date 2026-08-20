/**
 * The GPU↔CPU Blend If parity harness — the case table, the epsilon model, and the runner.
 *
 * Split out of `blendIf.parity.test.ts` for the same reason as `blendParityHarness.ts`: the pixel
 * assertions used to sit behind `describe.skipIf(no WebGL)` inside a Node-only suite and had
 * therefore never executed. They now live in `tests/e2e/blend.parity.browser.spec.ts`, driving
 * this exact table on a real GPU, while the Node test keeps the source pins and the epsilon model.
 *
 * Why Blend If is a separate canary from the blend modes: it is not a blend mode. It never
 * reaches `blend_rgba`'s `f` dispatch — it produces a single coverage scalar that is folded into
 * the `opacity` argument. Proving the scalar in isolation is both a tighter assertion and a
 * cleaner error budget than proving it through a composite, because the ramp introduces a
 * genuinely new error term that a blend-mode budget does not model.
 *
 * That new term is **ramp amplification**. Inside a split stop the factor is `(v - a) / (b - a)`,
 * so an error of ε in the tested value `v` emerges as `ε / (b - a)`. A narrow ramp is therefore an
 * error multiplier, and the epsilon has to name the narrowest ramp the cases actually exercise
 * rather than inherit a number derived without one.
 *
 * Nothing in the application imports this module; it is reached only by the two runners.
 */

import {
  blendIfFactorReference,
  srgbToLinear,
  type Rgb,
} from '@/engine/blendReference';
import { Framebuffer } from '@/engine/gl/framebuffer';
import { Program } from '@/engine/gl/program';
import { FullscreenQuad } from '@/engine/gl/quad';
import {
  blendIfChannelIndex,
  blendIfRangeStops,
  normalizeBlendIfRange,
  OPEN_BLEND_IF_RANGE,
} from '@/model/Layer';

import { blendIfGLSL, blendIfUniformsGLSL, colorManagementGLSL, fullscreenVertexShader } from './common';

/** Largest absolute error from rounding a value in [0, 1] to the nearest binary16. */
export const OUTPUT_QUANTIZATION = 2 ** -12;

/** GLSL ES 3.0 `pow` = `exp2(y * log2(x))` at 3 ULP each, amplified by the sRGB encode. */
export const TRANSCENDENTAL_SLOP = 8 * 2 ** -20;

/**
 * The narrowest ramp any case below uses, in encoded 0..1. Every case's split stops are at least
 * this far apart, so the worst-case slope of `(v - a) / (b - a)` is its reciprocal.
 */
export const MIN_RAMP_WIDTH = 64 / 255;

/** A narrow ramp multiplies input error by its slope. This is the term a blend budget lacks. */
export const RAMP_AMPLIFICATION = 1 / MIN_RAMP_WIDTH;

/** The full modelled error budget for one parity case. */
export const MODELLED_WORST_CASE = OUTPUT_QUANTIZATION + TRANSCENDENTAL_SLOP * RAMP_AMPLIFICATION;

/** One 8-bit display code value — the point past which an epsilon stops being invisible. */
export const DISPLAY_CODE_VALUE = 1 / 255;

/** Headroom over the model, covering drivers looser than the GLSL ES spec on `pow`. */
export const EPSILON_HEADROOM = 3;

export const PARITY_EPSILON = 1e-3;

/** Stops on a 1/255 grid at multiples of 32, so every stop is an exact 8-bit display code. */
export const HARD_LOW = normalizeBlendIfRange({ blackFull: 96, blackFade: 96, whiteFade: 255, whiteFull: 255 });
export const SPLIT_LOW = normalizeBlendIfRange({ blackFull: 64, blackFade: 128, whiteFade: 255, whiteFull: 255 });
export const SPLIT_HIGH = normalizeBlendIfRange({ blackFull: 0, blackFade: 0, whiteFade: 128, whiteFull: 192 });
export const SPLIT_BOTH = normalizeBlendIfRange({ blackFull: 32, blackFade: 96, whiteFade: 160, whiteFull: 224 });

export interface FactorCase {
  readonly label: string;
  readonly channel: 0 | 1 | 2 | 3;
  readonly thisStops: readonly [number, number, number, number];
  readonly underStops: readonly [number, number, number, number];
  /** Encoded 0..1 per channel; converted to the linear values the shader actually receives. */
  readonly layerSrgb: Rgb;
  readonly baseSrgb: Rgb;
}

export const FACTOR_CASES: readonly FactorCase[] = [
  {
    label: 'open bands pass everything',
    channel: 0,
    thisStops: blendIfRangeStops(OPEN_BLEND_IF_RANGE),
    underStops: blendIfRangeStops(OPEN_BLEND_IF_RANGE),
    layerSrgb: [0.25, 0.5, 0.75],
    baseSrgb: [0.75, 0.5, 0.25],
  },
  {
    label: 'hard cut below the black stop excludes the layer',
    channel: 0,
    thisStops: blendIfRangeStops(HARD_LOW),
    underStops: blendIfRangeStops(OPEN_BLEND_IF_RANGE),
    layerSrgb: [0.125, 0.125, 0.125],
    baseSrgb: [0.5, 0.5, 0.5],
  },
  {
    label: 'inside the black ramp, partially covered',
    channel: 0,
    thisStops: blendIfRangeStops(SPLIT_LOW),
    underStops: blendIfRangeStops(OPEN_BLEND_IF_RANGE),
    layerSrgb: [96 / 255, 96 / 255, 96 / 255],
    baseSrgb: [0.5, 0.5, 0.5],
  },
  {
    label: 'inside the white ramp, partially covered',
    channel: 0,
    thisStops: blendIfRangeStops(SPLIT_HIGH),
    underStops: blendIfRangeStops(OPEN_BLEND_IF_RANGE),
    layerSrgb: [160 / 255, 160 / 255, 160 / 255],
    baseSrgb: [0.25, 0.25, 0.25],
  },
  {
    label: 'both bands ramp and multiply together',
    channel: 0,
    thisStops: blendIfRangeStops(SPLIT_BOTH),
    underStops: blendIfRangeStops(SPLIT_BOTH),
    layerSrgb: [64 / 255, 64 / 255, 64 / 255],
    baseSrgb: [192 / 255, 192 / 255, 192 / 255],
  },
  {
    label: 'a single channel is tested, not the luma',
    channel: 3,
    thisStops: blendIfRangeStops(SPLIT_LOW),
    underStops: blendIfRangeStops(OPEN_BLEND_IF_RANGE),
    // Red and green sit outside the ramp; only blue's 96/255 lands inside it.
    layerSrgb: [1, 1, 96 / 255],
    baseSrgb: [0.5, 0.5, 0.5],
  },
];

export function toLinear(srgb: Rgb): Rgb {
  return [srgbToLinear(srgb[0]), srgbToLinear(srgb[1]), srgbToLinear(srgb[2])];
}

export const factorFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'in vec2 vUv;',
  blendIfUniformsGLSL,
  'uniform vec3 uLayerRgb;',
  'uniform vec3 uBaseRgb;',
  'out vec4 outColor;',
  colorManagementGLSL,
  blendIfGLSL,
  'void main() {',
  '  float factor = blend_if_factor(uHasBlendIf, uBlendIfChannel, uBlendIfThis, uBlendIfUnder, uLayerRgb, uBaseRgb);',
  '  outColor = vec4(factor, factor, factor, 1.0);',
  '}',
].join('\n');

export function webgl2ForParity(): WebGL2RenderingContext | null {
  try {
    // `globalThis.document` rather than the bare global: Node's test environment has no DOM at all,
    // so a bare reference would throw a ReferenceError instead of returning undefined.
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

    return gl && gl.getExtension('EXT_color_buffer_float') ? gl : null;
  } catch {
    return null;
  }
}


export interface BlendIfMeasurement {
  readonly label: string;
  readonly gpu: number;
  readonly cpu: number;
  readonly delta: number;
}

/**
 * Renders every Blend If case through the shipped `blend_if_factor` and returns it beside the CPU
 * reference. Exported so the browser runner drives the same table without duplicating it.
 */
export function runBlendIfParity(gl: WebGL2RenderingContext): BlendIfMeasurement[] {
  const program = new Program(gl, fullscreenVertexShader, factorFragmentShader);
  const quad = new FullscreenQuad(gl);
  const target = Framebuffer.create(gl, {
    width: 1,
    height: 1,
    internalFormat: gl.RGBA16F,
    format: gl.RGBA,
    type: gl.HALF_FLOAT,
  });
  const readback = new Float32Array(4);
  const measurements: BlendIfMeasurement[] = [];

  try {
    for (const parityCase of FACTOR_CASES) {
      const layerLinear = toLinear(parityCase.layerSrgb);
      const baseLinear = toLinear(parityCase.baseSrgb);

      target.bind();
      program.use();
      program.setUniform('uHasBlendIf', { kind: 'int', value: 1 });
      program.setUniform('uBlendIfChannel', { kind: 'int', value: parityCase.channel });
      program.setUniform('uBlendIfThis', [...parityCase.thisStops]);
      program.setUniform('uBlendIfUnder', [...parityCase.underStops]);
      program.setUniform('uLayerRgb', [...layerLinear]);
      program.setUniform('uBaseRgb', [...baseLinear]);
      quad.drawFullscreen(program);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, readback);

      const gpu = readback[0] ?? Number.NaN;
      const cpu = blendIfFactorReference(parityCase.channel, parityCase.thisStops, parityCase.underStops, baseLinear, layerLinear);

      measurements.push({ cpu, delta: Math.abs(gpu - cpu), gpu, label: parityCase.label });
    }
  } finally {
    target.destroy();
    quad.destroy();
    program.destroy();
  }

  return measurements;
}

/**
 * The factor with the feature switched off, whatever the stops say. A separate call because it is
 * a different claim from parity: the disabled path must return exactly 1, not approximately 1.
 */
export function runBlendIfDisabled(gl: WebGL2RenderingContext): number {
  const program = new Program(gl, fullscreenVertexShader, factorFragmentShader);
  const quad = new FullscreenQuad(gl);
  const target = Framebuffer.create(gl, {
    width: 1,
    height: 1,
    internalFormat: gl.RGBA16F,
    format: gl.RGBA,
    type: gl.HALF_FLOAT,
  });
  const readback = new Float32Array(4);

  try {
    target.bind();
    program.use();
    program.setUniform('uHasBlendIf', { kind: 'int', value: 0 });
    program.setUniform('uBlendIfChannel', { kind: 'int', value: blendIfChannelIndex('gray') });
    // Stops that would otherwise exclude everything.
    program.setUniform('uBlendIfThis', [1, 1, 1, 1]);
    program.setUniform('uBlendIfUnder', [0, 0, 0, 0]);
    program.setUniform('uLayerRgb', [0.5, 0.5, 0.5]);
    program.setUniform('uBaseRgb', [0.5, 0.5, 0.5]);
    quad.drawFullscreen(program);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, readback);

    return readback[0] ?? Number.NaN;
  } finally {
    target.destroy();
    quad.destroy();
    program.destroy();
  }
}
