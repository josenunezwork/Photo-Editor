import { describe, expect, it } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import { rimPlaces, rimView } from './rimPlaces';

const W = 700, H = 500;
/** A red round thing on gray; `ground` is laid behind it, with a line of the old gray left where `isLeft` says. */
function picture(ground: readonly [number, number, number], isLeft: (x: number, y: number) => boolean = () => false, reach = 150): Pixels {
  const out = blank(W, H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const far = Math.hypot(x - 350, y - 250), is = far < reach ? [190, 40, 40] : far < reach + 4 && isLeft(x, y) ? [128, 128, 128] : ground;
    out.data.set([...is, 255], (y * W + x) * 4);
  }
  return out;
}

describe('the rim of what was made', () => {
  it('names the side on which a line of the old ground stayed, first', () => {
    const photo = picture([128, 128, 128]), now = picture([240, 240, 235], (x) => x > 480), view = rimView(now, { left: 0, top: 0 }, photo);
    expect(view?.shows).toMatch(/1 \[4\d\d, \d+, 5\d\d, \d+\] a line/u);
  });
  it('sees a bite in a cut, and names nothing on a clean one', () => {
    const maskOf = (isBitten: boolean): Pixels => { const out = blank(W, H); for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (Math.hypot(x - 350, y - 250) < 150 && !(isBitten && Math.hypot(x - 200, y - 250) < 9)) out.data.set([255, 255, 255, 255], (y * W + x) * 4); return out; };
    const photo = picture([128, 128, 128]), seen = (mask: Pixels): Pixels => ({ ...photo, data: photo.data.map((one, at) => (at % 4 === 3 ? mask.data[at]! : one)) }), clean = rimPlaces(seen(maskOf(false)), maskOf(false)), bitten = rimPlaces(seen(maskOf(true)), maskOf(true));
    expect(clean.every(({ why }) => why === 'plain')).toBe(true);
    expect(clean.length).toBeGreaterThan(5);
    expect(bitten[0]).toMatchObject({ why: 'step' });
    expect(bitten[0]!.box.left).toBeLessThan(200);
    expect(bitten[0]!.box.right).toBeGreaterThan(200);
  });
  it('shows nothing where nothing or all was changed', () => {
    const photo = picture([128, 128, 128]), light = { ...photo, data: photo.data.map((one, at) => (at % 4 === 3 ? 255 : one + 40)) };
    expect(rimView(photo, { left: 0, top: 0 }, photo)).toBeNull();
    expect(rimView(light, { left: 0, top: 0 }, photo)).toBeNull();
  });
});
