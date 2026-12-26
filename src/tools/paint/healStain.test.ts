import { describe, expect, it } from 'vitest';

import { findStain } from './healStain';

const W = 560;
const H = 260;
const middleAt = (x: number) => 130 + 26 * Math.sin(x / 95);
const way = Array.from({ length: 28 }, (_, i) => ({ x: 20 + i * 19, y: middleAt(20 + i * 19) + Math.sin(i * 2) * 4 }));

/** Posts and grain on paper, and along the way whatever `laid` makes of a tone, `off` pixels from its middle. */
function print(laid: (tone: number, color: number, off: number, grain: number) => number) {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const ground = x % 90 < 24 ? [84, 74, 62] : [186, 172, 146];
    const grain = (x * 7919 + y * 104729) % 17 - 8;
    data.set([...ground.map((tone, color) => laid(tone + grain, color, y - middleAt(x), (x * 31 + y * 57) % 29)), 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
/** Thin in the middle and twice as dense at both rims. */
const coffee = (off: number) => (Math.abs(off) < 17 ? 0.35 : 0) + 0.35 * Math.exp(-(((Math.abs(off) - 15) / 2.5) ** 2));
const stained = print((tone, color, off) => tone * (1 - coffee(off) * [0.3, 0.48, 0.7][color]!));
const whole = print((tone) => tone);

/** How far the tones around a place are off those of the whole print, in the color where that is most. */
function offAt(data: Uint8Array, x: number, off: number): number {
  const sums = [0, 0, 0];
  for (let j = -4; j <= 4; j += 1) for (let i = -4; i <= 4; i += 1) {
    const at = ((Math.round(middleAt(x)) + off + j) * W + x + i) * 4;
    sums.forEach((sum, color) => { sums[color] = sum + data[at + color]! - whole.data[at + color]!; });
  }
  return Math.max(...sums.map(Math.abs)) / 81;
}

describe('findStain', () => {
  it('gives the picture under a coffee ring its colors back', () => {
    const { data } = findStain(stained, way, 28)!;
    // On a post and between two, in the middle and on both rims.
    for (const x of [192, 235]) for (const off of [-15, 0, 15]) {
      expect(offAt(data, x, off), `${x}, ${off} off the middle`).toBeLessThan(5);
      expect(offAt(data, x, off) * 4).toBeLessThan(offAt(stained.data, x, off));
    }
  });

  it('takes a strap of the same color for no stain', () => {
    const strap = print((tone, color, off, weave) => Math.abs(off) < 17 ? [128, 92, 56][color]! + weave : tone);
    expect(findStain(strap, way, 28)).toBeNull();
  });
});
