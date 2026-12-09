import { describe, expect, it } from 'vitest';

import { tritoneFragmentShader } from './color';

/**
 * The two-layer recolour rolls gloss off toward white with tanh. GLSL leaves tanh of a large argument to the
 * driver, and one that evaluates it as (e^x - e^-x) / (e^x + e^-x) returns inf / inf = NaN once e^x overflows
 * (x near 89 in a 32-bit float). This suite mirrors the branch's arithmetic on the CPU to show such arguments are
 * reachable from an ordinary 8-bit photo, and pins the bound in the shader source. It does not prove the shader
 * compiles; that still needs a browser.
 */

const W = [0.2126, 0.7152, 0.0722] as const;
const srgbToLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (rgb: readonly number[]) => rgb.reduce((sum, v, i) => sum + srgbToLinear(v) * W[i]!, 0);

/** The unbounded tanh argument of the brightest channel, as the shader computes it. */
function glossArgument(sourceFinish: readonly number[], midtone: readonly number[], pixelLinearLuma: number): number {
  const reference = Math.min(1, Math.max(1e-6, luminance(sourceFinish)));
  const mid = Math.max(...midtone.map(srgbToLinear));
  const gain = Math.max(luminance(midtone), 1e-6) / reference;
  const diffuse = pixelLinearLuma <= reference ? pixelLinearLuma : reference + 0.15 * (pixelLinearLuma - reference);
  const shade = (diffuse / reference) ** (gain ** -0.05);
  return (mid * shade + (pixelLinearLuma - diffuse) - 0.8) / 0.2;
}

/** tanh the way a driver without a guarded implementation evaluates it, in 32-bit floats. */
function naiveTanh(x: number): number {
  const up = Math.fround(Math.exp(x));
  const down = Math.fround(Math.exp(-x));
  return Math.fround((up - down) / (up + down));
}

describe('tritone two-layer gloss roll-off', () => {
  it('reaches arguments where an exponential-ratio tanh is NaN: white paint, black finish, a white glint', () => {
    const black = [0.02, 0.02, 0.02];
    const pureBlack = [0, 0, 0];
    const white = [1, 1, 1];
    // A near-black finish with a clipped glint is not yet past the overflow, but the reference floor is.
    expect(glossArgument(black, white, 1)).toBeGreaterThan(40);
    const floor = glossArgument(pureBlack, white, 1);
    expect(floor).toBeGreaterThan(89);
    expect(Number.isNaN(naiveTanh(floor))).toBe(true);
  });

  it('bounds the argument where tanh is already 1.0 in a float, so no pixel changes', () => {
    expect(tritoneFragmentShader).toContain('tanh(min((lit - 0.8) / 0.2, 10.0))');
    expect(tritoneFragmentShader.match(/tanh\(/gu)).toHaveLength(1);
    expect(Math.fround(Math.tanh(10))).toBe(1);
    expect(naiveTanh(10)).toBe(1);
  });
});
