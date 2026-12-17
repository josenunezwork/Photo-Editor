import { describe, expect, it } from 'vitest';
import { cornerGraphicRendered, proposeCornerGraphics } from './cornerGraphic';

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

  it('tells a badge drawn in the framed render from one the outline left out', () => {
    const source = photo(true), transform = { scale: 0.5, translateX: 10, translateY: 20 };
    const out = { width: 220, height: 180, rgba: new Uint8Array(220 * 180 * 4).fill(255) };
    expect(cornerGraphicRendered(source, transform, out)).toBe(false);
    for (let y = 0; y < out.height; y += 1) for (let x = 0; x < out.width; x += 1) {
      const sx = Math.round((x - 10) / 0.5), sy = Math.round((y - 20) / 0.5);
      if (sx >= 0 && sy >= 0 && sx < W && sy < H) out.rgba.set(source.rgba.subarray((sy * W + sx) * 4, (sy * W + sx) * 4 + 4), (y * out.width + x) * 4);
    }
    expect(cornerGraphicRendered(source, transform, out)).toBe(true);
    expect(cornerGraphicRendered(photo(false), transform, out)).toBe(false);
  });

  it('does not take a saturated new backdrop for the badge, and still finds the badge drawn on it', () => {
    const source = photo(true), transform = { scale: 0.5, translateX: 10, translateY: 20 };
    const teal = [0, 150, 136] as const;
    const out = { width: 220, height: 180, rgba: new Uint8Array(220 * 180 * 4) };
    for (let p = 0; p < out.rgba.length; p += 4) out.rgba.set([...teal, 255], p);
    // Without the backdrop colour every pixel of the badge's box reads as ink.
    expect(cornerGraphicRendered(source, transform, out)).toBe(true);
    expect(cornerGraphicRendered(source, transform, out, teal)).toBe(false);
    for (let y = 0; y < out.height; y += 1) for (let x = 0; x < out.width; x += 1) {
      const sx = Math.round((x - 10) / 0.5), sy = Math.round((y - 20) / 0.5);
      if (Math.hypot(sx - 360, sy - 262) <= 14) out.rgba.set(source.rgba.subarray((sy * W + sx) * 4, (sy * W + sx) * 4 + 4), (y * out.width + x) * 4);
    }
    expect(cornerGraphicRendered(source, transform, out, teal)).toBe(true);
  });
});
