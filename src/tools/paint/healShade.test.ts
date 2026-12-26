import { describe, expect, it } from 'vitest';

import { findFold } from './healShade';

const W = 620;
const H = 220;
const lineAt = (x: number) => 100 + x * 0.05;
const way = Array.from({ length: 31 }, (_, i) => ({ x: 20 + i * 19, y: lineAt(20 + i * 19) + Math.sin(i) * 3 }));

/** Posts and grain, each tone times `light` for how far a place lies below the line, and where it is `white` a scratch 6 px wide. */
function print(light: (below: number, x: number) => number, white = (_x: number) => true) {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const below = y - lineAt(x);
    const ground = x % 90 < 24 ? [70, 58, 50] : [165, 150, 128];
    const grain = (x * 7919 + y * 104729) % 13 - 6;
    const scratched = white(x) && Math.abs(below) < 3;
    data.set([...(scratched ? [240, 236, 228] : ground.map((tone) => (tone + grain) * light(below, x))), 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
const shade = (below: number) => 1 + (below < 0 ? 0.11 : -0.18) * Math.max(0, 1 - Math.abs(below) / 42) ** 2;

/** How far the tones around a place, `below` the line, are off those of the whole print. */
const whole = print(() => 1).data;
const offAt = (data: Uint8Array, x: number, below: number, reach = 7) => {
  let sum = 0;
  for (let j = -reach; j <= reach; j += 1) for (let i = -7; i <= 7; i += 1) {
    const at = ((Math.round(lineAt(x)) + below + j) * W + x + i) * 4;
    sum += data[at]! - whole[at]!;
  }
  return Math.abs(sum) / (15 * (reach * 2 + 1));
};

describe('findFold', () => {
  it('evens out the shade beside a fold and leaves the picture under it', () => {
    const fold = print(shade);
    const { evened } = findFold(fold, way, 20)!;
    // On a post and between two, on both sides, close to the line and where the shade ends.
    for (const x of [192, 235]) for (const below of [-40, -12, 12, 40]) {
      expect(offAt(evened!.data, x, below), `${x}, ${below} below`).toBeLessThan(4);
    }
    // Right beside the line, where a rest of the shade would show as a seam.
    for (const below of [-6, 6]) expect(offAt(evened!.data, 235, below, 1), `235, ${below} below`).toBeLessThan(3);
    expect(offAt(fold.data, 235, 12)).toBeGreaterThan(12);
  });

  it('evens the shade out up to the edge of the photo, for a stroke from beyond one edge to just before the other', () => {
    const across = [{ x: -12, y: lineAt(-12) }, ...way, { x: W - 4, y: lineAt(W - 4) }];
    const { evened } = findFold(print(shade), across, 20)!;
    for (const x of [8, W - 9]) for (const below of [-12, 12]) expect(offAt(evened!.data, x, below), `${x}, ${below} below`).toBeLessThan(3);
  });

  it('leaves alone what an earlier stroke has healed, where this one begins a little before the rest of the fold', () => {
    // A bit of white was left over at 40.
    const rest = print((below, x) => x < 120 ? 1 : shade(below), (x) => x >= 120 || (x > 33 && x < 47));
    const { evened } = findFold(rest, way, 20)!;
    for (const below of [-12, 12]) {
      expect(offAt(evened!.data, 235, below), `the rest, ${below} below`).toBeLessThan(4);
      expect(offAt(evened!.data, 80, below), `healed before, ${below} below`).toBeLessThan(1);
    }
  });

  it('keeps the light on something round when a scratch runs down its middle', () => {
    const found = findFold(print((below) => 0.82 + 0.18 * Math.exp(-((below / 50) ** 2))), way, 20)!;
    expect(found.line).toBeDefined();
    expect(found.evened).toBeUndefined();
  });
});
