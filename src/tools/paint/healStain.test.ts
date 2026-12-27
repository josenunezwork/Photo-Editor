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

  it('finds wide, narrow, neighbor-bordered and sparsely semi-transparent rings at radius 150, and rejects a wide strap', () => {
    const wideW = 540, wideH = 420;
    const mid = (x: number) => wideH / 2 + 12 * Math.sin(x / 110);
    const wideWay = Array.from({ length: 17 }, (_, i) => ({ x: 110 + i * 20, y: mid(110 + i * 20) }));
    const makeWide = (
      laid: (tone: number, color: number, off: number, weave: number) => number,
      alphaAt: (x: number, y: number, off: number) => number = () => 255,
    ) => {
      const data = new Uint8Array(wideW * wideH * 4);
      for (let y = 0; y < wideH; y += 1) for (let x = 0; x < wideW; x += 1) {
        const ground = x % 90 < 24 ? [84, 74, 62] : [186, 172, 146];
        const grain = (x * 7919 + y * 104729) % 17 - 8;
        const off = y - mid(x);
        const weave = (x * 31 + y * 57) % 29;
        data.set([...ground.map((tone, color) => Math.min(255, laid(tone + grain, color, off, weave))), alphaAt(x, y, off)], (y * wideW + x) * 4);
      }
      return { width: wideW, height: wideH, data };
    };
    const wideCoffee = (off: number) => (Math.abs(off) < 75 ? 0.35 : 0) + 0.35 * Math.exp(-(((Math.abs(off) - 65) / 10) ** 2));
    const narrowCoffee = (off: number) => (Math.abs(off) < 22 ? 0.35 : 0) + 0.35 * Math.exp(-(((Math.abs(off) - 18) / 3) ** 2));
    const neighborTint = (tone: number, color: number, off: number) =>
      Math.abs(off) > 172 ? tone * [0.65, 0.85, 1.35][color]! : tone;

    // Wide ring with a transparent left edge and a hue-shifted neighbor starting 22 px outside radius 150.
    const borderedStained = makeWide(
      (tone, color, off) => neighborTint(tone, color, off) * (1 - wideCoffee(off) * [0.3, 0.48, 0.7][color]!),
      (x) => (x < 24 ? 0 : 255),
    );
    const borderedWhole = makeWide((tone, color, off) => neighborTint(tone, color, off), (x) => (x < 24 ? 0 : 255));
    const healed = findStain(borderedStained, wideWay, 150);
    expect(healed).not.toBeNull();
    const wideOffAt = (data: Uint8Array, x: number, off: number) => {
      const sums = [0, 0, 0];
      for (let j = -4; j <= 4; j += 1) for (let i = -4; i <= 4; i += 1) {
        const at = ((Math.round(mid(x)) + off + j) * wideW + x + i) * 4;
        sums.forEach((sum, color) => { sums[color] = sum + data[at + color]! - borderedWhole.data[at + color]!; });
      }
      return Math.max(...sums.map(Math.abs)) / 81;
    };
    for (const x of [220, 310]) for (const off of [-60, 0, 60]) {
      expect(wideOffAt(healed!.data, x, off)).toBeLessThan(6);
      expect(wideOffAt(healed!.data, x, off) * 4).toBeLessThan(wideOffAt(borderedStained.data, x, off));
    }

    // Narrow ring (~0.15 * radius) inside a wide brush must not be dropped.
    const narrowStained = makeWide((tone, color, off) => tone * (1 - narrowCoffee(off) * [0.3, 0.48, 0.7][color]!));
    expect(findStain(narrowStained, wideWay, 150)).not.toBeNull();

    // Sparse semi-transparency (1-in-9 pixels inside the ring at alpha=254) must still heal.
    const sparseAlphaStained = makeWide(
      (tone, color, off) => tone * (1 - wideCoffee(off) * [0.3, 0.48, 0.7][color]!),
      (x, y, off) => (Math.abs(off) < 120 && x % 3 === 0 && y % 3 === 0 ? 254 : 255),
    );
    expect(findStain(sparseAlphaStained, wideWay, 150)).not.toBeNull();

    // Wide solid strap is still rejected.
    const wideStrap = makeWide((tone, color, off, weave) => Math.abs(off) < 75 ? [128, 92, 56][color]! + weave : tone);
    expect(findStain(wideStrap, wideWay, 150)).toBeNull();
  });
});
