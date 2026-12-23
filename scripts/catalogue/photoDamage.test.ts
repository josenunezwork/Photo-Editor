import { describe, expect, it } from 'vitest';

import { findPhotoDamage } from './photoDamage';

const W = 300, H = 300, FIT = { scale: 1, translateX: 0, translateY: 0 };
type Paint = (x: number, y: number) => readonly [number, number, number];
const draw = (paint: Paint) => {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rgba.set([...paint(x, y), 255], (y * W + x) * 4);
  return { width: W, height: H, rgba };
};
const inside = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
const boxed = (x: number, y: number) => inside(x, y, 90, 60, 210, 210);
/** A short line of dark letters near the bottom of the photo. */
const lettering = (x: number, y: number) => inside(x, y, 60, 270, 240, 282) && x % 12 < 6;
const shade = (x: number, y: number) => Math.max(0, 1 - Math.hypot((x - 150) / 110, (y - 212) / 26));
const scene = (backdrop: number, product: readonly [number, number, number]): Paint => (x, y) => {
  if (boxed(x, y)) return product;
  if (lettering(x, y)) return [30, 30, 30];
  const v = Math.round(backdrop * (1 - 0.35 * shade(x, y)));
  return [v, v, v];
};
const BLUE = [40, 80, 150] as const, CREAM = [238, 226, 206] as const;
const kinds = (source: Paint, result: Paint, transform = FIT) => findPhotoDamage({ source: draw(source), result: draw(result), transform }).map(item => item.kind);

describe('findPhotoDamage', () => {
  it('lets a whitened backdrop with its own soft shadow through', () => {
    expect(kinds(scene(215, BLUE), scene(255, BLUE))).toEqual([]);
  });

  it('finds a line of text that vanished or fell outside the frame', () => {
    const cleared: Paint = (x, y) => (lettering(x, y) ? [255, 255, 255] : scene(255, BLUE)(x, y));
    expect(kinds(scene(215, BLUE), cleared)).toContain('part-gone');
    expect(kinds(scene(215, BLUE), (x, y) => scene(255, BLUE)(x, y - 40), { ...FIT, translateY: 40 })).toContain('part-gone');
  });

  it('finds a patch of the old backdrop beside the product, with its place in the source', () => {
    const patched: Paint = (x, y) => (inside(x, y, 215, 70, 255, 130) ? [215, 215, 215] : scene(255, BLUE)(x, y));
    const [damage] = findPhotoDamage({ source: draw(scene(215, BLUE)), result: draw(patched), transform: FIT });
    expect(damage!.kind).toBe('backdrop-left');
    expect(damage!.box.x).toBeGreaterThan(205);
    expect(damage!.box.x + damage!.box.width).toBeLessThan(265);
  });

  it('finds a pale product that turned white in places', () => {
    const blotched: Paint = (x, y) => (inside(x, y, 110, 90, 190, 190) ? [255, 255, 255] : scene(255, CREAM)(x, y));
    expect(kinds(scene(215, CREAM), blotched)).toContain('pale-turned-white');
  });

  it('finds a white lid on white that a cutout dropped, not a soft shadow it dropped', () => {
    const lid = (x: number, y: number) => inside(x, y, 110, 20, 190, 60);
    const lidded: Paint = (x, y) => (lid(x, y) ? [246, 246, 246] : boxed(x, y) ? BLUE : [255, 255, 255]);
    const shaded: Paint = (x, y) => { const v = Math.round(255 - 60 * shade(x, y)); return boxed(x, y) ? BLUE : [v, v, v]; };
    const bare: Paint = (x, y) => (boxed(x, y) ? BLUE : [255, 255, 255]);
    const check = (source: Paint) => findPhotoDamage({ source: draw(source), result: draw(bare), transform: FIT, cutOut: true }).map(item => item.measure.name);
    expect(check(lidded)).toEqual(['thinOutlineLost']);
    expect(check(shaded)).toEqual([]);
  });

  it('finds a hole a cutout tore in a label of the backdrop color, not an opening the source has', () => {
    const label: Paint = (x, y) => (inside(x, y, 110, 80, 190, 190) ? [215, 215, 215] : scene(215, BLUE)(x, y));
    const cut = (x0: number, y0: number, x1: number, y1: number): Paint => (x, y) => {
      if (inside(x, y, x0, y0, x1, y1)) return [255, 255, 255];
      return boxed(x, y) ? label(x, y) : scene(255, BLUE)(x, y);
    };
    const check = (result: Paint) => findPhotoDamage({ source: draw(label), result: draw(result), transform: FIT, cutOut: true }).map(item => item.measure.name);
    expect(check(cut(125, 100, 175, 160))).toContain('holeOutline');
    expect(check(cut(110, 80, 190, 190))).toEqual([]);
  });
});
