import { describe, expect, it } from 'vitest';

import { selectiveColorFragmentShader, selectiveColorWeights } from './color';

/**
 * Selective Color range weights (Reds..Magentas, Whites, Neutrals, Blacks). The shader is checked on real WebGL2 in
 * `src/engine/ops/shaderMaths.browser.test.ts`; this suite checks the TypeScript twin and pins the shader lines.
 */
const WHITES = 6, NEUTRALS = 7, BLACKS = 8;

describe('Selective Color range weights', () => {
  it('give a tinted highlight to Whites and a tinted shadow to Blacks, with a one-level chromatic weight', () => {
    const highlight = selectiveColorWeights(1, 0.99, 0.99);
    expect(highlight[WHITES]).toBeCloseTo(0.98, 10);
    expect(highlight[0]).toBeCloseTo(0.01, 10);
    const shadow = selectiveColorWeights(0.01, 0, 0);
    expect(shadow[BLACKS]).toBeCloseTo(0.98, 10);
    expect(shadow[0]).toBeCloseTo(0.01, 10);
  });

  it('put mid-grey wholly in Neutrals and each pure primary or secondary wholly in its range', () => {
    expect(selectiveColorWeights(0.5, 0.5, 0.5)[NEUTRALS]).toBe(1);
    const pure: Array<[number, number, number]> = [[1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1], [1, 0, 1]];
    pure.forEach(([r, g, b], k) => {
      const w = selectiveColorWeights(r, g, b);
      expect(w[k]).toBe(1);
      expect(w.reduce((total, v) => total + v, 0)).toBe(1);
    });
  });

  it("equal Photoshop's channel-bound weights: max - mid for a primary, mid - min for a secondary", () => {
    const [mx, mid, mn] = [0.8, 0.5, 0.2];
    const w = selectiveColorWeights(mx, mid, mn);
    expect(w[0]).toBeCloseTo(mx - mid, 10);
    expect(w[1]).toBeCloseTo(mid - mn, 10);
  });

  it('sum to 1 everywhere in the RGB cube and keep exact greys on their old lightness split', () => {
    for (let r = 0; r <= 16; r++) for (let g = 0; g <= 16; g++) for (let b = 0; b <= 16; b++) {
      const w = selectiveColorWeights(r / 16, g / 16, b / 16);
      expect(w.every(v => v >= 0)).toBe(true);
      expect(w.reduce((total, v) => total + v, 0)).toBeCloseTo(1, 10);
    }
    for (const v of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
      const w = selectiveColorWeights(v, v, v);
      expect([w[WHITES], w[NEUTRALS], w[BLACKS]]).toEqual([Math.max(0, 2 * v - 1), 1 - Math.max(0, 2 * v - 1) - Math.max(0, 1 - 2 * v), Math.max(0, 1 - 2 * v)]);
    }
  });

  it('pins the same expressions in the shader', () => {
    expect(selectiveColorFragmentShader).toContain('w[k] = max(0.0, 1.0 - hexDist(h6, float(k))) * chroma;');
    expect(selectiveColorFragmentShader).toContain('w[6] = max(0.0, 2.0 * mn - 1.0);');
    expect(selectiveColorFragmentShader).toContain('w[7] = max(0.0, 1.0 - abs(mx - 0.5) - abs(mn - 0.5));');
    expect(selectiveColorFragmentShader).toContain('w[8] = max(0.0, 1.0 - 2.0 * mx);');
    expect(selectiveColorFragmentShader).not.toContain('achroma');
  });
});
