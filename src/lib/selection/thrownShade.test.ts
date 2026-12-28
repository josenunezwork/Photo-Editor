import { describe, expect, it } from 'vitest';
import { withoutShadeDrawnIn, withoutThrownShade } from './thrownShade';

const W = 480, H = 360;

/** A clay pot with a dark foot on warm paper, lit from the left; `shade` is how much light its shadow takes. */
function drawn(shade: number): { photo: { width: number; height: number; data: Uint8Array }; pot: Uint8Array; shadow: Float32Array } {
  const data = new Uint8Array(W * H * 4), pot = new Uint8Array(W * H), shadow = new Float32Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x, inside = Math.abs(x - 200) < 60 && y > 90 && y < 270, foot = inside && y > 255;
    const far = Math.hypot(Math.max(0, x - 330) / 60, (y - 252) / 26);
    shadow[i] = x > 200 ? Math.max(0, Math.min(1, 1.4 - far)) : 0;
    const light = 1 - shade * shadow[i], grain = (x * 7 + y * 13) % 3 - 1;
    const color = foot ? [38, 28, 24] : inside ? [176 - (x - 200) * 0.4, 96 - (x - 200) * 0.2, 66] : [226 * light, 208 * light, 184 * light];
    if (inside) { pot[i] = 255; shadow[i] = 0; }
    for (let c = 0; c < 3; c += 1) data[i * 4 + c] = color[c]! + grain;
    data[i * 4 + 3] = 255;
  }
  return { photo: { width: W, height: H, data }, pot, shadow };
}

describe('the shadow a thing throws', () => {
  it('goes from the mark, while the thing keeps its dark foot', () => {
    const { photo, pot, shadow } = drawn(0.5), got = withoutThrownShade(pot.map((v, i) => v || shadow[i]! > 0.3 ? 255 : 0), W, H, photo);
    expect(got).not.toBeNull();
    let lost = 0, left = 0, all = 0;
    pot.forEach((v, i) => { if (v && !got!.alpha[i]) lost += 1; if (!v && shadow[i]! > 0.3) { all += 1; left += Number(got!.alpha[i]! > 0); } });
    expect(all).toBeGreaterThan(3000);
    expect(left).toBeLessThan(all * 0.1);
    expect(lost).toBeLessThan(120);
  });

  it('is not looked for in the dark foot of a thing without one', () => {
    const { photo, pot } = drawn(0);
    expect(withoutThrownShade(pot, W, H, photo)).toBeNull();
  });

  it('does not come back with the redrawn edge, nor leave a crumb', () => {
    const { photo, pot, shadow } = drawn(0.5), shaded = pot.map((v, i) => v || shadow[i]! > 0.3 ? 255 : 0);
    const count = (mask: Uint8Array) => mask.reduce((sum, v, i) => sum + Number(v > 0 && !pot[i]), 0);
    expect(count(withoutShadeDrawnIn(shaded, pot, pot, W, H, photo))).toBeLessThan(count(shaded) * 0.1);
    const crumb = pot.map((v, i) => v || (shaded[i] && i % W > 330 && i % W < 345) ? 255 : 0);
    expect(count(withoutShadeDrawnIn(crumb, pot, shaded, W, H, photo))).toBe(0);
    expect(withoutShadeDrawnIn(pot, pot, pot, W, H, photo)).toBe(pot);
  });
});
