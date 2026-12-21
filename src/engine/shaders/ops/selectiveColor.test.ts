import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { createAdjustmentNode, createNewAdjustmentNode, SELECTIVE_COLOR_CHANNEL_BOUND_PARAM, usesChannelBoundSelectiveColor } from '@/engine/ops/registry';
import { programsForNode } from '@/engine/ops/programPreparation';
import {
  selectiveColorChannelBoundFragmentShader, selectiveColorChannelBoundPixel, selectiveColorFragmentShader, selectiveColorWeights,
} from './color';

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
