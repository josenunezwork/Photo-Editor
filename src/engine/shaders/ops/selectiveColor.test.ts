import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import {
  createAdjustmentNode,
  createNewAdjustmentNode,
  SELECTIVE_COLOR_CHANNEL_BOUND_PARAM,
  SMOOTH_HUE_RANGES_PARAM,
  usesChannelBoundSelectiveColor,
  usesSmoothHueRanges,
  SMOOTH_RGB_SHIFT_PARAM,
  usesSmoothRgbShift,
} from '@/engine/ops/registry';
import { getPreset } from '@/engine/ops/presets';
import { programsForNode } from '@/engine/ops/programPreparation';
import {
  selectiveColorChannelBoundFragmentShader, selectiveColorChannelBoundPixel, selectiveColorFragmentShader, selectiveColorWeights,
} from './color';
import { OpExecutor } from '@/engine/ops/executor';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { lensCorrectionFragmentShader } from './distort';

/**
 * Selective Color: the channel-bound rule behind the hidden `channelBound: 1` setting, and the older rule nodes
 * without it keep. The shaders are run on real WebGL2 in `src/engine/ops/shaderMaths.browser.test.ts`; this suite
 * checks the TypeScript twin, which nodes take which rule, and pins the older shader's text to main's.
 */
const WHITES = 6, NEUTRALS = 7, BLACKS = 8;
const nine = (entries: Record<number, number>) => Array.from({ length: 9 }, (_, k) => entries[k] ?? 0);
const inks = (rows: Partial<Record<'cyan' | 'magenta' | 'yellow' | 'black', Record<number, number>>>) => ({
  cyan: nine(rows.cyan ?? {}), magenta: nine(rows.magenta ?? {}), yellow: nine(rows.yellow ?? {}), black: nine(rows.black ?? {}),
});

describe('which Selective Color nodes use the channel-bound rule', () => {
  it('nodes a person adds now carry it; rebuilt and stored nodes do not', () => {
    expect(createNewAdjustmentNode('selective-color').params[SELECTIVE_COLOR_CHANNEL_BOUND_PARAM]).toBe(1);
    expect(createAdjustmentNode('selective-color').params).not.toHaveProperty(SELECTIVE_COLOR_CHANNEL_BOUND_PARAM);
    expect(usesChannelBoundSelectiveColor({ channelBound: 1 })).toBe(true);
    expect(usesChannelBoundSelectiveColor({})).toBe(false);
    expect(usesChannelBoundSelectiveColor({ channelBound: 2 })).toBe(false);
  });

  it('old nodes compile the old shader; new nodes the channel-bound one', () => {
    const keys = (node: ReturnType<typeof createAdjustmentNode>) => programsForNode(node, 64, 64).map(recipe => recipe.key);
    expect(keys(createAdjustmentNode('selective-color'))).toEqual(['selective-color']);
    expect(keys(createNewAdjustmentNode('selective-color'))).toEqual(['selective-color-channel-bound']);
  });

  it("keeps the older shader's text byte for byte as on main (67cd00b795)", () => {
    expect(createHash('sha256').update(selectiveColorFragmentShader).digest('hex')).toBe('9c2b81ca9d00074579b51426bb4520a3528b723f101925af2ade0acbcf32e6ff');
  });
});

describe('channel-bound range weights', () => {
  it('give a tinted highlight to Whites and a tinted shadow to Blacks, with a one-level chromatic weight', () => {
    const highlight = selectiveColorWeights(1, 0.99, 0.99);
    expect(highlight[WHITES]).toBeCloseTo(0.98, 10);
    expect(highlight[0]).toBeCloseTo(0.01, 10);
    const shadow = selectiveColorWeights(0.01, 0, 0);
    expect(shadow[BLACKS]).toBeCloseTo(0.98, 10);
    expect(shadow[0]).toBeCloseTo(0.01, 10);
  });

  it('apply a range only where its channel is the largest (R, G, B) or smallest (C, M, Y)', () => {
    // (0.8, 0.5, 0.2): red is largest, blue smallest -> Reds max - mid, Yellows mid - min, nothing else chromatic.
    expect(selectiveColorWeights(0.8, 0.5, 0.2).slice(0, 6).map(v => +v.toFixed(10))).toEqual([0.3, 0.3, 0, 0, 0, 0]);
    expect(selectiveColorWeights(0.5, 0.5, 0.5)[NEUTRALS]).toBe(1);
    const pure: Array<[number, number, number]> = [[1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1], [1, 0, 1]];
    pure.forEach(([r, g, b], k) => expect(selectiveColorWeights(r, g, b)[k]).toBe(1));
  });

  it('sum to 1 everywhere in the RGB cube', () => {
    for (let r = 0; r <= 16; r++) for (let g = 0; g <= 16; g++) for (let b = 0; b <= 16; b++) {
      const w = selectiveColorWeights(r / 16, g / 16, b / 16);
      expect(w.every(v => v >= 0)).toBe(true);
      expect(w.reduce((total, v) => total + v, 0)).toBeCloseTo(1, 10);
    }
  });
});

describe('channel-bound slider maths', () => {
  // (0.8, 0.2, 0.2): Reds weight 0.6, Neutrals 0.4.
  const red = [0.8, 0.2, 0.2] as const;

  it('combines Black with each ink as (-1 - ink) * black - ink, clipped per range', () => {
    // Cyan +0.5, Black -0.5: red shift 0.25 clipped to 0.2, green shift 0.5; both weighted by 0.6.
    const out = selectiveColorChannelBoundPixel(red, inks({ cyan: { 0: 0.5 }, black: { 0: -0.5 } }), false);
    expect(out[0]).toBeCloseTo(0.92, 10);
    expect(out[1]).toBeCloseTo(0.5, 10);
    // Cyan +0.5, Black +0.5 on pure red: shift -1.25 clipped to -1, so red goes to 0, not past it.
    expect(selectiveColorChannelBoundPixel([1, 0, 0], inks({ cyan: { 0: 0.5 }, black: { 0: 0.5 } }), false)[0]).toBe(0);
  });

  it('scales the shift by the channel ink (1 - v) in Relative mode and not in Absolute', () => {
    expect(selectiveColorChannelBoundPixel(red, inks({ cyan: { 0: 0.5 } }), true)[0]).toBeCloseTo(0.74, 10);
    expect(selectiveColorChannelBoundPixel(red, inks({ cyan: { 0: 0.5 } }), false)[0]).toBeCloseTo(0.5, 10);
  });

  it('is the identity at zero sliders', () => {
    for (const rgb of [[0, 0, 0], [1, 1, 1], [0.3, 0.6, 0.9], [0.999, 0.5, 0.001]] as const) {
      expect(selectiveColorChannelBoundPixel(rgb, inks({}), true)).toEqual([...rgb]);
    }
  });

  it('pins the same expressions in the shader', () => {
    for (const line of [
      'float shift = (-1.0 - ink) * k - ink;',
      'if (relative) shift *= 1.0 - v;',
      'return clamp(shift, -v, 1.0 - v);',
      'w[0] = rgb.r == mx ? mx - md : 0.0;',
      'w[6] = max(0.0, 2.0 * mn - 1.0);',
      'w[7] = max(0.0, 1.0 - abs(mx - 0.5) - abs(mn - 0.5));',
      'w[8] = max(0.0, 1.0 - 2.0 * mx);',
    ]) expect(selectiveColorChannelBoundFragmentShader).toContain(line);
  });
});

describe('stylizeAlpha', () => {
  /**
   * Glitch and Scanlines smooth-shift selection, without a GPU: which nodes carry the setting and
   * which uniform the executor sends. The real WebGL2 pixels are in `stylizeAlpha.browser.test.ts`.
   */
  describe('Glitch and Scanlines keep hidden RGB out of cut-out edges and shift smoothly', () => {
    it('only nodes made now carry the smooth-shift setting', () => {
      for (const op of ['glitch', 'scanlines'] as const) {
        expect(createNewAdjustmentNode(op).params[SMOOTH_RGB_SHIFT_PARAM]).toBe(1);
        expect(createAdjustmentNode(op).params).not.toHaveProperty(SMOOTH_RGB_SHIFT_PARAM);
        expect(usesSmoothRgbShift(op, { smoothShift: 1 })).toBe(true);
        expect(usesSmoothRgbShift(op, {})).toBe(false);
        expect(usesSmoothRgbShift(op, { smoothShift: 2 })).toBe(false);
      }
      expect(usesSmoothRgbShift('chromatic-aberration', { smoothShift: 1 })).toBe(false);
    });

    it('the executor selects the rule from the node: stored nodes draw with uSmoothShift 0', () => {
      const smoothShiftFor = (type: 'glitch' | 'scanlines', params: AdjustmentNode['params']) => {
        const texture = { bind: vi.fn(), width: 8, height: 8 };
        const framebuffer = { bind: vi.fn(), texture };
        const setUniform = vi.fn();
        const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
          pool: { acquire: () => framebuffer, release: vi.fn() },
          program: vi.fn(() => ({ use: vi.fn(), setUniform })),
          quad: { drawFullscreen: vi.fn() },
        }) as unknown as OpExecutor;
        executor.applyEffects(texture as never, [{ ...createAdjustmentNode(type), params }], 8, 8);
        const calls = setUniform.mock.calls.filter(([name]) => name === 'uSmoothShift');
        expect(calls).toHaveLength(1);
        return calls[0]![1];
      };
      for (const op of ['glitch', 'scanlines'] as const) {
        expect(smoothShiftFor(op, createNewAdjustmentNode(op).params)).toEqual({ kind: 'int', value: 1 });
        expect(smoothShiftFor(op, createAdjustmentNode(op).params)).toEqual({ kind: 'int', value: 0 });
        expect(smoothShiftFor(op, { ...createAdjustmentNode(op).params, smoothShift: 2 })).toEqual({ kind: 'int', value: 0 });
      }
    });
  });
});

describe('Hue-Saturation smooth range borders', () => {
  it('only nodes made now and the Vivid and Tilt-Shift Mini presets carry smoothRanges', () => {
    expect(createNewAdjustmentNode('hue-saturation').params[SMOOTH_HUE_RANGES_PARAM]).toBe(1);
    expect(createAdjustmentNode('hue-saturation').params).not.toHaveProperty(SMOOTH_HUE_RANGES_PARAM);
    expect(usesSmoothHueRanges({ smoothRanges: 1 })).toBe(true);
    expect(usesSmoothHueRanges({})).toBe(false);
    expect(usesSmoothHueRanges({ smoothRanges: 2 })).toBe(false);
    for (const id of ['vivid', 'tilt-shift-mini'] as const) {
      expect(getPreset(id)!.nodes.find((node) => node.type === 'hue-saturation')!.params?.[SMOOTH_HUE_RANGES_PARAM]).toBe(1);
    }
  });

  it('the executor sets uSmoothRanges from the node so stored nodes keep the older rule', () => {
    const smoothUniformFor = (params: AdjustmentNode['params']) => {
      const texture = { bind: vi.fn(), width: 8, height: 8 };
      const framebuffer = { bind: vi.fn(), texture };
      const setUniform = vi.fn();
      const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
        pool: { acquire: () => framebuffer, release: vi.fn() },
        program: vi.fn(() => ({ use: vi.fn(), setUniform })),
        quad: { drawFullscreen: vi.fn() },
      }) as unknown as OpExecutor;
      executor.applyEffects(texture as never, [{ ...createAdjustmentNode('hue-saturation'), params }], 8, 8);
      const calls = setUniform.mock.calls.filter(([name]) => name === 'uSmoothRanges');
      expect(calls).toHaveLength(1);
      return calls[0]![1];
    };
    expect(smoothUniformFor(createNewAdjustmentNode('hue-saturation').params)).toEqual({ kind: 'int', value: 1 });
    expect(smoothUniformFor(createAdjustmentNode('hue-saturation').params)).toEqual({ kind: 'int', value: 0 });
    expect(smoothUniformFor({ ...createAdjustmentNode('hue-saturation').params, smoothRanges: 2 })).toEqual({ kind: 'int', value: 0 });
  });
});

describe('lensCorrection', () => {
/**
 * GLSL is invisible to tsc and to `vite build` — a shader only fails when it links in a
 * real browser, and a *wrong* shader never fails at all. This suite is the substitute
 * gate that a headless machine can run: a CPU mirror of the remap polynomial in
 * GIMP_ALGORITHMS.md §7.1/§7.2 evaluated against hand-checkable fixture coordinates,
 * plus source pins that make the GLSL and the mirror diverge loudly instead of quietly.
 *
 * It does NOT prove the shader compiles or that sampling/blending behave; the Red/Blue Fringe
 * recombination is checked on real WebGL2 in lensCorrection.browser.test.ts.
 */

interface LensCorrectionParams {
  main: number;
  edge: number;
  zoom: number;
  xShift: number;
  yShift: number;
  brighten: number;
  caRed: number;
  caBlue: number;
}

const NEUTRAL: LensCorrectionParams = {
  main: 0,
  edge: 0,
  zoom: 0,
  xShift: 0,
  yShift: 0,
  brighten: 0,
  caRed: 0,
  caBlue: 0,
};

interface LensCorrectionConstants {
  norm: number;
  centreX: number;
  centreY: number;
  multSqGreen: number;
  multSqRed: number;
  multSqBlue: number;
  multQd: number;
  rescale: number;
  brightenFactor: number;
}

/** GIMP_ALGORITHMS.md §7.1 "Derived constants" + §7.2 per-channel r² terms. */
function lensCorrectionConstants(
  width: number,
  height: number,
  params: LensCorrectionParams,
): LensCorrectionConstants {
  return {
    norm: 4 / (width * width + height * height),
    centreX: (width * (100 + params.xShift)) / 200,
    centreY: (height * (100 + params.yShift)) / 200,
    multSqGreen: params.main / 200,
    multSqRed: (params.main + params.caRed) / 200,
    multSqBlue: (params.main + params.caBlue) / 200,
    multQd: params.edge / 200,
    rescale: 2 ** (-params.zoom / 100),
    brightenFactor: -params.brighten / 10,
  };
}

interface RemapResult {
  srcX: number;
  srcY: number;
  mag: number;
  /** Linear-light RGB multiplier, i.e. the perceptual factor raised to the sRGB exponent. */
  brighten: number;
}

/** GIMP_ALGORITHMS.md §7.1 "Backward remap" — destination pixel centre → source pixel. */
function remap(
  destX: number,
  destY: number,
  constants: LensCorrectionConstants,
  multSq: number,
): RemapResult {
  const offX = destX - constants.centreX;
  const offY = destY - constants.centreY;
  const r2 = (offX * offX + offY * offY) * constants.norm;
  const mag = r2 * multSq + r2 * r2 * constants.multQd;
  const rm = constants.rescale * (1 + mag);

  return {
    srcX: constants.centreX + rm * offX,
    srcY: constants.centreY + rm * offY,
    mag,
    brighten: Math.max(0, 1 + mag * constants.brightenFactor) ** 2.4,
  };
}

// 800×600 makes every fixture exact by hand: the half-diagonal is 500 px and
// norm = 4 / (800² + 600²) = 4e-6, so an offset of 500 px lands on r² = 1 exactly.
const WIDTH = 800;
const HEIGHT = 600;

describe('lens correction remap (CPU mirror of GIMP_ALGORITHMS.md §7.1)', () => {
  it('normalizes r² to exactly 1 at half the frame diagonal', () => {
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 200 });
    // main = 200 ⇒ mult_sq = 1, so mag reads back r² directly.
    expect(remap(800, 600, constants, constants.multSqGreen).mag).toBeCloseTo(1, 12);
    expect(remap(0, 0, constants, constants.multSqGreen).mag).toBeCloseTo(1, 12);
    expect(remap(400, 300, constants, constants.multSqGreen).mag).toBe(0);
  });

  it('is an exact identity at the neutral defaults', () => {
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, NEUTRAL);
    for (const [x, y] of [[0, 0], [400, 300], [800, 600], [123.5, 456.5]] as const) {
      const result = remap(x, y, constants, constants.multSqGreen);
      expect(result.srcX).toBe(x);
      expect(result.srcY).toBe(y);
      expect(result.mag).toBe(0);
      expect(result.brighten).toBe(1);
    }
  });

  it('pins the quadratic term against a hand-computed fixture', () => {
    // main = 50 ⇒ mult_sq = 0.25; at r² = 1 that is mag = 0.25, rm = 1.25.
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 50 });
    const result = remap(800, 600, constants, constants.multSqGreen);
    expect(result.mag).toBeCloseTo(0.25, 12);
    expect(result.srcX).toBeCloseTo(900, 9);
    expect(result.srcY).toBeCloseTo(675, 9);
  });

  it('pins the quartic edge term against a hand-computed fixture', () => {
    // off = (300, 0) ⇒ r² = 0.36. main 50 ⇒ 0.36 × 0.25 = 0.09;
    // edge 100 ⇒ 0.36² × 0.5 = 0.0648; mag = 0.1548, rm = 1.1548.
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 50, edge: 100 });
    const result = remap(700, 300, constants, constants.multSqGreen);
    expect(result.mag).toBeCloseTo(0.1548, 12);
    expect(result.srcX).toBeCloseTo(746.44, 9);
    expect(result.srcY).toBeCloseTo(300, 12);
  });

  it('samples outward for positive main and inward for negative main', () => {
    // Backward map: reading the source at a LARGER radius pulls content inward, which is a
    // pincushion effect on the output and therefore the barrel CORRECTION. The direction
    // inverts twice, so it is worth pinning rather than reasoning about at each edit.
    const dest = [700, 450] as const;
    const outward = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 40 });
    const inward = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: -40 });
    const radius = (result: RemapResult): number => Math.hypot(result.srcX - 400, result.srcY - 300);

    expect(radius(remap(dest[0], dest[1], outward, outward.multSqGreen))).toBeGreaterThan(Math.hypot(300, 150));
    expect(radius(remap(dest[0], dest[1], inward, inward.multSqGreen))).toBeLessThan(Math.hypot(300, 150));
  });

  it('rescales by 2^(-zoom/100) about the optical centre', () => {
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, zoom: 100 });
    expect(constants.rescale).toBeCloseTo(0.5, 12);
    const result = remap(800, 600, constants, constants.multSqGreen);
    // Sampling closer to the centre magnifies the image, which is how a correction's
    // transparent corners get cropped away.
    expect(result.srcX).toBeCloseTo(600, 9);
    expect(result.srcY).toBeCloseTo(450, 9);
    expect(lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, zoom: -100 }).rescale).toBeCloseTo(2, 12);
  });

  it('moves the optical centre across the full x/y shift range', () => {
    expect(lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, xShift: 100 }).centreX).toBe(WIDTH);
    expect(lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, xShift: -100 }).centreX).toBe(0);
    expect(lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, yShift: 100 }).centreY).toBe(HEIGHT);
    expect(lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, yShift: -100 }).centreY).toBe(0);
    // A shifted centre is a fixed point of the remap.
    const shifted = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 60, xShift: 50, yShift: -50 });
    const result = remap(shifted.centreX, shifted.centreY, shifted, shifted.multSqGreen);
    expect(result.srcX).toBe(shifted.centreX);
    expect(result.srcY).toBe(shifted.centreY);
  });

  it('brightens by (1 + mag · brighten_factor)^2.4 in linear light', () => {
    // brighten = -10 ⇒ brighten_factor = +1, so b = 1 + mag; at r² = 1 with main = 50,
    // mag = 0.25 and the linear-light multiplier is 1.25^2.4.
    const lift = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 50, brighten: -10 });
    expect(lift.brightenFactor).toBeCloseTo(1, 12);
    expect(remap(800, 600, lift, lift.multSqGreen).brighten).toBeCloseTo(1.25 ** 2.4, 9);

    // The centre is never touched by the vignette term, whatever brighten says.
    expect(remap(400, 300, lift, lift.multSqGreen).brighten).toBe(1);

    // Positive brighten darkens the corners, and the factor is floored at zero so the
    // GLSL `pow` can never see a negative base.
    const crush = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 200, brighten: 100 });
    expect(crush.brightenFactor).toBeCloseTo(-10, 12);
    expect(remap(800, 600, crush, crush.multSqGreen).brighten).toBe(0);
  });

  it('gives red and blue their own r² term and leaves green as the reference', () => {
    const params = { ...NEUTRAL, main: 50, caRed: 10, caBlue: -10 };
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, params);
    expect(constants.multSqRed).toBeCloseTo(0.3, 12);
    expect(constants.multSqGreen).toBeCloseTo(0.25, 12);
    expect(constants.multSqBlue).toBeCloseTo(0.2, 12);

    const red = remap(800, 600, constants, constants.multSqRed);
    const green = remap(800, 600, constants, constants.multSqGreen);
    const blue = remap(800, 600, constants, constants.multSqBlue);
    expect(red.srcX).toBeCloseTo(920, 9);
    expect(green.srcX).toBeCloseTo(900, 9);
    expect(blue.srcX).toBeCloseTo(880, 9);
    // Every channel stays on the same ray through the optical centre — a pure
    // differential radial scale, which is the shape of lateral CA.
    for (const result of [red, green, blue]) {
      expect((result.srcX - 400) / (result.srcY - 300)).toBeCloseTo(400 / 300, 9);
    }
  });

  it('collapses to a single evaluation when both CA terms are zero', () => {
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 37.5, edge: -12.25, zoom: 8 });
    expect(constants.multSqRed).toBe(constants.multSqGreen);
    expect(constants.multSqBlue).toBe(constants.multSqGreen);
  });
});

describe('lens correction shader source', () => {
  const source = lensCorrectionFragmentShader;

  it('implements the exact expressions the CPU mirror above evaluates', () => {
    // These are the load-bearing lines. If the shader is edited so one of them changes,
    // this test fails rather than the mirror silently ceasing to describe the GPU.
    for (const expression of [
      'float norm = 4.0 / (uResolution.x * uResolution.x + uResolution.y * uResolution.y);',
      'vec2 centre = vec2(uResolution.x * (100.0 + uXShift) / 200.0, uResolution.y * (100.0 + uYShift) / 200.0);',
      'float multQd = uEdge / 200.0;',
      'float rescale = pow(2.0, -uZoom / 100.0);',
      'float brightenFactor = -uBrighten / 10.0;',
      'float r2 = dot(off, off) * norm;',
      'float mag = r2 * multSq + r2 * r2 * multQd;',
      'vec2 src = centre + (rescale * (1.0 + mag)) * off;',
      'float b = max(0.0, 1.0 + mag * brightenFactor);',
      'texel.rgb *= pow(b, 2.4);',
      'uMain / 200.0',
      '(uMain + uCaRed) / 200.0',
      '(uMain + uCaBlue) / 200.0',
      'if (green.a <= 0.000001) { outColor = green; return; }',
      'float r = red.a >= 1.0 ? red.r : mix(green.r, red.r, red.a);',
      'float b = blue.a >= 1.0 ? blue.b : mix(green.b, blue.b, blue.a);',
      'outColor = vec4(r, green.g, b, green.a);',
    ]) {
      expect(source, 'missing pinned expression: ' + expression).toContain(expression);
    }
  });

  it('keeps the Distort family transparent-black edge policy', () => {
    expect(source).toContain('if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { return vec4(0.0); }');
  });

  it('short-circuits to a byte-stable identity when nothing is set', () => {
    expect(source).toContain('if (uIdentity == 1) { outColor = texture(uSource, vUv); return; }');
  });

  it('declares exactly the uniforms the executor sets, and no GLSL reserved word', () => {
    const declared = [...source.matchAll(/^uniform\s+\w+\s+(\w+);$/gm)].map((match) => match[1]).sort();
    expect(declared).toEqual([
      'uBrighten',
      'uCaBlue',
      'uCaRed',
      'uEdge',
      'uIdentity',
      'uMain',
      'uResolution',
      'uSource',
      'uTexel',
      'uXShift',
      'uYShift',
      'uZoom',
    ]);

    // GLSL ES 3.00 reserved words that read as innocuous identifiers in TypeScript and
    // therefore pass every compile gate in this repo before failing to link in a browser.
    for (const reserved of ['sample', 'filter', 'input', 'output', 'resource', 'patch', 'subroutine']) {
      expect(source, 'reserved word used as an identifier: ' + reserved)
        .not.toMatch(new RegExp('\\b' + reserved + '\\b(?!\\w)\\s*[;,)=]'));
    }
  });
});
});
