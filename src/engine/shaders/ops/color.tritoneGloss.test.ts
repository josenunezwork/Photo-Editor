import { describe, expect, it } from 'vitest';

import { tritoneFragmentShader } from './color';

/**
 * The two-layer recolour rolls gloss off toward white with tanh. GLSL leaves tanh of a large argument to the
 * driver, and one that evaluates it as (e^x - e^-x) / (e^x + e^-x) returns inf / inf = NaN once e^x overflows
 * (x near 89 in a 32-bit float). This suite pins the bound in the shader source. It does not prove the shader
 * compiles; that still needs a browser.
 */

/** tanh the way a driver without a guarded implementation evaluates it, in 32-bit floats. */
function naiveTanh(x: number): number {
  const up = Math.fround(Math.exp(x));
  const down = Math.fround(Math.exp(-x));
  return Math.fround((up - down) / (up + down));
}

describe('tritone two-layer gloss roll-off', () => {
  it('bounds the argument where tanh is already 1.0 in a float, so no pixel changes', () => {
    expect(tritoneFragmentShader).toContain('tanh(min((lit - 0.8) / 0.2, 10.0))');
    expect(tritoneFragmentShader.match(/tanh\(/gu)).toHaveLength(1);
    expect(Math.fround(Math.tanh(10))).toBe(1);
    expect(naiveTanh(10)).toBe(1);
  });
});
