import { describe, expect, it } from 'vitest';
import { proposeCornerGraphics } from './cornerGraphic';

// A reconstruction, with no photo: a flat red badge in the bottom-right corner, sitting on the product's soft
// shadow rather than on plain backdrop, which is what let the released one through.
const W = 400, H = 300;
function photo(badge: boolean, grain = 0) {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const p = (y * W + x) * 4, shadow = y > 230 && x > 200 ? 40 : 0;
    const on = badge && Math.hypot(x - 360, y - 262) <= 14, bar = on && Math.abs(y - 262) <= 3 && Math.abs(x - 360) <= 9;
    const noise = grain ? ((x * 31 + y * 17) % grain) - grain / 2 : 0;
    const colour = bar ? [255, 255, 255] : on ? [200 + noise, 30, 40] : [200 - shadow, 200 - shadow, 204 - shadow];
    rgba[p] = colour[0]!; rgba[p + 1] = colour[1]!; rgba[p + 2] = colour[2]!; rgba[p + 3] = 255;
  }
  return { width: W, height: H, rgba };
}

describe('corner badge proposal', () => {
  it('finds a flat saturated badge the shadow reaches', () => {
    const found = proposeCornerGraphics(photo(true));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ corner: 'bottom-right' });
    expect(found[0]!.box.x).toBeGreaterThan(340);
  });

  it('finds nothing without one, and leaves a textured red surface alone', () => {
    expect(proposeCornerGraphics(photo(false))).toEqual([]);
    expect(proposeCornerGraphics(photo(true, 60))).toEqual([]);
  });

  it('leaves a thin saturated rule and a product part that leaves the corner alone', () => {
    const rule = photo(false), part = photo(false);
    for (let y = 270; y < 272; y += 1) for (let x = 330; x < 390; x += 1) rule.rgba.set([200, 30, 40], (y * W + x) * 4);
    // A flat red product part that runs out of the corner zone towards the middle of the frame.
    for (let y = 240; y < 280; y += 1) for (let x = 250; x < 390; x += 1) part.rgba.set([200, 30, 40], (y * W + x) * 4);
    expect(proposeCornerGraphics(rule)).toEqual([]);
    expect(proposeCornerGraphics(part)).toEqual([]);
  });
});
