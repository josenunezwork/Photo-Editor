import { describe, expect, it } from 'vitest';
import { restorePunchedLabels, subjectMatteInteriorHoleFraction } from './subjectCutoutRefinement';

const W = 240, H = 240;
type Patch = { readonly cx: number; readonly cy: number; readonly inside: (dx: number, dy: number) => boolean };

/** A cabinet on a plain backdrop with patches of the backdrop's colour, each drawn at 8x8 samples a pixel and cut out of the matte. */
function scene(patches: readonly Patch[], backdrop: number, body: number) {
  const rgba = new Uint8Array(W * H * 4).fill(255), alpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, product = x >= 20 && x < 220 && y >= 20 && y < 220;
    let cover = 0;
    for (const { cx, cy, inside } of patches) for (let s = 0; s < 64; s++) if (inside(x + (s % 8 + 0.5) / 8 - cx, y + (Math.floor(s / 8) + 0.5) / 8 - cy)) cover += 1 / 64;
    // Every fifth patch pixel is off the backdrop's colour, as JPEG leaves it: the strict backdrop test then refuses the hole.
    const value = product ? Math.round(body + (backdrop - body) * Math.min(cover, (x + 2 * y) % 5 ? 1 : 0.8)) : backdrop;
    rgba.fill(value, i * 4, i * 4 + 3);
    alpha[i] = product && cover < 0.75 ? 255 : 0;
  }
  return { rgba, alpha };
}
const plate = (cx: number, cy: number, w: number, h: number, skew = 0): Patch => ({ cx, cy, inside: (x, y) => Math.abs(x) < w / 2 && Math.abs(y - x * skew) < h / 2 });
const disc = (cx: number, cy: number, r: number): Patch => ({ cx, cy, inside: (x, y) => x * x + y * y < r * r });
const diamond = (cx: number, cy: number, r: number): Patch => ({ cx, cy, inside: (x, y) => Math.abs(x) + Math.abs(y) < r });

describe.each([['white', 255, 190], ['grey', 200, 110], ['dark', 40, 140]] as const)('punched patches on a %s backdrop', (_name, backdrop, body) => {
  it.each([['level', plate(80.2, 60.4, 6, 3)], ['in perspective', plate(80.2, 60.4, 5, 3, -0.2)]])('gives back a name plate drawn %s', (_shape, patch) => {
    const { rgba, alpha } = scene([patch], backdrop, body);
    expect(subjectMatteInteriorHoleFraction(W, H, alpha, rgba)).toBeGreaterThanOrEqual(0.0002);
    const restored = restorePunchedLabels(W, H, alpha, rgba)!;
    expect(subjectMatteInteriorHoleFraction(W, H, restored, rgba)).toBe(0);
    expect(restored[60 * W + 80]).toBe(255);
  });

  it.each([
    ['a round opening', [disc(80.3, 60.2, 2.6)]],
    ['a drilled hole', [disc(80, 60, 2.2)]],
    ['a lattice opening', [diamond(80.3, 60.2, 3.2)]],
    ['a rectangular gap too large to be a plate', [plate(120, 120, 30, 20)]],
  ])('changes nothing for %s', (_name2, patches) => {
    const { rgba, alpha } = scene(patches, backdrop, body);
    expect(subjectMatteInteriorHoleFraction(W, H, alpha, rgba)).toBeGreaterThan(0);
    expect(restorePunchedLabels(W, H, alpha, rgba)).toBeNull();
  });

  it('gives back every plate of a bank of doors', () => {
    const { rgba, alpha } = scene(Array.from({ length: 4 }, (_, i) => plate(40.2 + i * 25, 60.4, 9, 4)), backdrop, body);
    expect(subjectMatteInteriorHoleFraction(W, H, restorePunchedLabels(W, H, alpha, rgba)!, rgba)).toBe(0);
  });

  it('changes nothing for the openings of a rack, rectangular but close together', () => {
    const { rgba, alpha } = scene(Array.from({ length: 12 }, (_, i) => plate(60.5 + i % 4 * 10, 60.5 + Math.floor(i / 4) * 10, 7, 7)), backdrop, body);
    expect(restorePunchedLabels(W, H, alpha, rgba)).toBeNull();
  });

  it('gives back a plate and leaves the round opening beside it open', () => {
    const { rgba, alpha } = scene([plate(60.2, 60.4, 5, 3), disc(100.3, 60.2, 2.6)], backdrop, body);
    const restored = restorePunchedLabels(W, H, alpha, rgba)!;
    expect([restored[60 * W + 60], restored[60 * W + 100]]).toEqual([255, 0]);
  });

  it('changes nothing for a gap beside the exterior, which the matte closing pinched off', () => {
    const { rgba, alpha } = scene([plate(80.2, 216.5, 5, 3)], backdrop, body);
    expect(restorePunchedLabels(W, H, alpha, rgba)).toBeNull();
  });
});

it('reads a hole with its soft edge: one 4 px across and off the pixel grid is still round', () => {
  const { rgba, alpha } = scene([disc(80.5, 60.25, 1.9)], 255, 190);
  expect(subjectMatteInteriorHoleFraction(W, H, alpha, rgba)).toBeGreaterThan(0);
  expect(restorePunchedLabels(W, H, alpha, rgba)).toBeNull();
});
