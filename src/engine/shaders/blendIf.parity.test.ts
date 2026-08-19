/**
 * GPU↔CPU parity canary for Blend If, in the tradition of `blend.parity.test.ts`.
 *
 * Why this file is separate from that one: Blend If is not a blend mode. It never reaches
 * `blend_rgba`'s `f` dispatch — it produces a single coverage scalar that is folded into the
 * `opacity` argument. Proving the scalar in isolation is both a tighter assertion and a cleaner
 * error budget than proving it through a composite, because the ramp introduces a genuinely new
 * error term that a blend-mode budget does not model.
 *
 * The new term is **ramp amplification**. Inside a split stop the factor is `(v - a) / (b - a)`, so
 * an error of ε in the tested value `v` emerges as `ε / (b - a)`. A narrow ramp is therefore an
 * error multiplier, and the epsilon has to name the narrowest ramp the cases actually exercise
 * rather than inherit a number that was derived without one.
 *
 * As in the blend canary, the source-pin assertions run everywhere (they are the ones CI actually
 * executes) and the GPU block is skipped wherever a float-renderable WebGL2 context is unavailable.
 */

import { describe, expect, it } from 'vitest';

import {
  blendIfFactorReference,
  blendIfRangeReference,
  blendIfValueReference,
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
const OUTPUT_QUANTIZATION = 2 ** -12;

/** GLSL ES 3.0 `pow` = `exp2(y * log2(x))` at 3 ULP each, amplified by the sRGB encode. */
const TRANSCENDENTAL_SLOP = 8 * 2 ** -20;

/**
 * The narrowest ramp any case below uses, in encoded 0..1. Every case's split stops are at least
 * this far apart, so the worst-case slope of `(v - a) / (b - a)` is its reciprocal.
 */
const MIN_RAMP_WIDTH = 64 / 255;

/** A narrow ramp multiplies input error by its slope. This is the term a blend budget lacks. */
const RAMP_AMPLIFICATION = 1 / MIN_RAMP_WIDTH;

/** The full modelled error budget for one parity case. */
const MODELLED_WORST_CASE = OUTPUT_QUANTIZATION + TRANSCENDENTAL_SLOP * RAMP_AMPLIFICATION;

/** One 8-bit display code value — the point past which an epsilon stops being invisible. */
const DISPLAY_CODE_VALUE = 1 / 255;

/** Headroom over the model, covering drivers looser than the GLSL ES spec on `pow`. */
const EPSILON_HEADROOM = 3;

const PARITY_EPSILON = 1e-3;

/** Stops on a 1/255 grid at multiples of 32, so every stop is an exact 8-bit display code. */
const HARD_LOW = normalizeBlendIfRange({ blackFull: 96, blackFade: 96, whiteFade: 255, whiteFull: 255 });
const SPLIT_LOW = normalizeBlendIfRange({ blackFull: 64, blackFade: 128, whiteFade: 255, whiteFull: 255 });
const SPLIT_HIGH = normalizeBlendIfRange({ blackFull: 0, blackFade: 0, whiteFade: 128, whiteFull: 192 });
const SPLIT_BOTH = normalizeBlendIfRange({ blackFull: 32, blackFade: 96, whiteFade: 160, whiteFull: 224 });

interface FactorCase {
  readonly label: string;
  readonly channel: 0 | 1 | 2 | 3;
  readonly thisStops: readonly [number, number, number, number];
  readonly underStops: readonly [number, number, number, number];
  /** Encoded 0..1 per channel; converted to the linear values the shader actually receives. */
  readonly layerSrgb: Rgb;
  readonly baseSrgb: Rgb;
}

const FACTOR_CASES: readonly FactorCase[] = [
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

function toLinear(srgb: Rgb): Rgb {
  return [srgbToLinear(srgb[0]), srgbToLinear(srgb[1]), srgbToLinear(srgb[2])];
}

const factorFragmentShader = [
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

function webgl2ForParity(): WebGL2RenderingContext | null {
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

const parityGl = webgl2ForParity();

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

describe.skipIf(parityGl === null)('blend if GPU parity', () => {
  it('matches the CPU reference for every case within the modelled epsilon', () => {
    const gl = parityGl as WebGL2RenderingContext;
    let program: Program | null = null;
    let quad: FullscreenQuad | null = null;
    let target: Framebuffer | null = null;

    try {
      program = new Program(gl, fullscreenVertexShader, factorFragmentShader);
      quad = new FullscreenQuad(gl);
      target = Framebuffer.create(gl, {
        width: 1,
        height: 1,
        internalFormat: gl.RGBA16F,
        format: gl.RGBA,
        type: gl.HALF_FLOAT,
      });

      const readback = new Float32Array(4);
      let sawNonTrivial = false;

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

        const expected = blendIfFactorReference(
          parityCase.channel,
          parityCase.thisStops,
          parityCase.underStops,
          baseLinear,
          layerLinear,
        );

        expect(Math.abs(readback[0] - expected), parityCase.label).toBeLessThan(PARITY_EPSILON);

        if (expected > 0.01 && expected < 0.99) {
          sawNonTrivial = true;
        }
      }

      // Liveness: a failed link or an all-zero readback must not be able to pass as agreement.
      expect(sawNonTrivial).toBe(true);
    } finally {
      target?.destroy();
      quad?.destroy();
      program?.destroy();
    }
  });

  it('returns exactly 1 when the feature is disabled, whatever the stops say', () => {
    const gl = parityGl as WebGL2RenderingContext;
    let program: Program | null = null;
    let quad: FullscreenQuad | null = null;
    let target: Framebuffer | null = null;

    try {
      program = new Program(gl, fullscreenVertexShader, factorFragmentShader);
      quad = new FullscreenQuad(gl);
      target = Framebuffer.create(gl, {
        width: 1,
        height: 1,
        internalFormat: gl.RGBA16F,
        format: gl.RGBA,
        type: gl.HALF_FLOAT,
      });
      const readback = new Float32Array(4);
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

      expect(readback[0]).toBe(1);
    } finally {
      target?.destroy();
      quad?.destroy();
      program?.destroy();
    }
  });
});
