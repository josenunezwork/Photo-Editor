import { describe, expect, it } from 'vitest';

import { Mask, maskOf } from '@/lib/automation/programBox/kit/maskOf';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { SHADING, SHADING_ALSO } from './pixelShading';

type Paint = (x: number, y: number) => readonly number[];
function painted(width: number, height: number, paint: Paint): Picture {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) { const [r, g, b, a = 255] = paint(x, y); data.set([r!, g!, b!, a], at); }
  return { width, height, left: 0, top: 0, data };
}
/** The same numbers each time, from -1 to 1. */
function throws(seed: number): () => number {
  let now = seed;
  return () => { now = (Math.imul(now, 1_103_515_245) + 12_345) & 0x7fffffff; return (now >>> 8) / 0x7fffff * 2 - 1; };
}
const WIDE = 160, HIGH = 120;
/** The light on a cloth that lies in soft folds: 1 on its lit side, down to 0.44 in a fold. */
const fold = (x: number, y: number): number => 0.72 + 0.28 * Math.sin(x / 23) * Math.cos(y / 31);
/** A red cloth in those folds with the grain of a photo, and what is printed on it where `print` gives a color. */
function cloth(print: (x: number, y: number) => readonly number[] | null = () => null): Picture {
  const next = throws(5);
  return painted(WIDE, HIGH, (x, y) => { const light = fold(x, y), grain = next() * 3; return (print(x, y) ?? [190, 70, 60]).map((one) => one * light + grain); });
}
/** The light that half of the cloth lies under. */
const USUAL = 0.72;
const plain = cloth(), flat = painted(16, 16, () => [180, 60, 70]);
const farthest = (one: Picture, other: Picture): number => one.data.reduce((most, value, at) => Math.max(most, Math.abs(value - other.data[at]!)), 0);
const reds = (picture: Picture): number[] => Array.from({ length: picture.width * picture.height }, (_, p) => picture.data[p * 4]!);
const spread = (all: readonly number[]): number => { const mean = all.reduce((sum, one) => sum + one, 0) / all.length; return Math.sqrt(all.reduce((sum, one) => sum + (one - mean) ** 2, 0) / all.length); };

describe('shadingOf', () => {
  it('is 128 all over a surface in one light', () => {
    const light = SHADING.shadingOf(flat);
    expect(light).toBeInstanceOf(Mask);
    expect(new Set(light.data)).toEqual(new Set([128]));
  });
  it('follows the folds of a cloth and not its grain: each step of it is the same share of light, and its usual light is 128', () => {
    const light = SHADING.shadingOf(plain).data, shares = Array.from(light, (one, p) => one / fold(p % WIDE, Math.floor(p / WIDE))), usual = shares.reduce((sum, one) => sum + one, 0) / shares.length;
    expect(spread(shares) / usual).toBeLessThan(0.012);
    expect(Math.abs(usual - 128 / USUAL)).toBeLessThan(6);
    // The folds leave 0.44 of the light at their deepest, and the lit side has all of it.
    expect(Math.abs(Math.min(...light) - 128 * 0.44 / USUAL)).toBeLessThan(5);
    expect(Math.abs(Math.max(...light) - 128 / USUAL)).toBeLessThan(6);
  });
  it('takes a thin crease for light, as it does a wide fold', () => {
    const isCrease = (x: number, y: number): boolean => Math.abs((x + y) % 60 - 30) < 2, next = throws(5), creased = painted(WIDE, HIGH, (x, y) => { const light = fold(x, y) * (isCrease(x, y) ? 0.75 : 1), grain = next() * 3; return [190 * light + grain, 70 * light + grain, 60 * light + grain]; });
    const light = SHADING.shadingOf(creased).data, even = SHADING.flatColor(creased), mean = (all: readonly number[]): number => all.reduce((sum, one) => sum + one, 0) / all.length, at = (isIn: boolean, of: (p: number) => number): number => mean(Array.from({ length: WIDE * HIGH }, (_, p) => p).filter((p) => isCrease(p % WIDE, Math.floor(p / WIDE)) === isIn).map(of));
    const share = (p: number): number => light[p]! / fold(p % WIDE, Math.floor(p / WIDE));
    // A quarter of each color is missing in the crease: most of that is told as light, and the color under it is nearly that of the cloth beside it.
    expect(at(true, share) / at(false, share)).toBeLessThan(0.85);
    expect(at(true, (p) => even.data[p * 4]!) / at(false, (p) => even.data[p * 4]!)).toBeGreaterThan(0.9);
  });
  it('does not take a print for light: under it lies the light of the cloth around it', () => {
    const isPrint = (x: number, y: number): boolean => x % 24 < 6 || Math.hypot(x - 100, y - 50) < 12, bare = SHADING.shadingOf(plain).data, printed = SHADING.shadingOf(cloth((x, y) => (isPrint(x, y) ? [235, 235, 225] : null))).data;
    const off = Array.from(printed, (one, p) => (isPrint(p % WIDE, Math.floor(p / WIDE)) ? Math.abs(one - bare[p]!) : 0));
    // The print is more than twice as light as the cloth: taken for light it would stand a hundred steps above it.
    expect(off.reduce((sum, one) => sum + one, 0) / off.filter(Boolean).length).toBeLessThan(4);
    expect(Math.max(...off)).toBeLessThan(16);
  });
  it('tells the light of what a mask covers, and 128 beside it', () => {
    const light = SHADING.shadingOf(plain, [40, 30, 120, 90]).data, inside = Array.from(light).filter((_, p) => p % WIDE >= 40 && p % WIDE < 120 && Math.floor(p / WIDE) >= 30 && Math.floor(p / WIDE) < 90);
    expect(light[0]).toBe(128);
    expect(light[35 * WIDE + 39]).toBe(128);
    expect(Math.abs(inside.sort((one, other) => one - other)[inside.length >> 1]! - 128)).toBeLessThan(3);
    expect(inside.at(-1)! - inside[0]!).toBeGreaterThan(40);
  });
  it('reads a surface of more than 1536 pixels on a smaller copy, and still tells its folds and gives the picture back', () => {
    const wide = 1600, high = 1540, data = new Uint8ClampedArray(wide * high * 4), next = throws(7), light = (x: number, y: number): number => fold(x / 10, y / 10);
    for (let y = 0, at = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1, at += 4) { const by = light(x, y), grain = next() * 3; data[at] = 190 * by + grain; data[at + 1] = 70 * by + grain; data[at + 2] = 60 * by + grain; data[at + 3] = 255; }
    const large: Picture = { width: wide, height: high, left: 0, top: 0, data }, told = SHADING.shadingOf(large), shares: number[] = [];
    for (let p = 0; p < wide * high; p += 53) shares.push(told.data[p]! / light(p % wide, Math.floor(p / wide)));
    expect(spread(shares) / (shares.reduce((sum, one) => sum + one, 0) / shares.length)).toBeLessThan(0.012);
    const back = SHADING.relit(SHADING.flatColor(large), told).data;
    let most = 0;
    for (let at = 0; at < data.length; at += 1) most = Math.max(most, Math.abs(back[at]! - data[at]!));
    expect(most).toBeLessThanOrEqual(1);
  });
  it('refuses a mask of another picture, and one that covers nothing', () => {
    expect(() => SHADING.shadingOf(flat, maskOf(plain, [0, 0, 9, 9]))).toThrow('shadingOf(picture, mask): this mask is 160 by 120 pixels and the picture 16 by 16 pixels. A mask belongs to the picture it was made of: make it of this picture, or bring both to one size first.');
    expect(() => SHADING.shadingOf(flat, maskOf(flat))).toThrow('shadingOf(picture, mask): nothing of the picture is painted there, so there is no light to read. Give a mask that covers a part of it, or leave the mask out for all of it.');
  });
});

describe('flatColor', () => {
  it('leaves a surface in one light as it is', () => {
    expect(SHADING.flatColor(flat).data).toEqual(flat.data);
  });
  it('takes the folds out of a cloth: what is left is its own color, as in its usual light, with its grain', () => {
    const even = SHADING.flatColor(plain);
    expect(spread(reds(plain))).toBeGreaterThan(20);
    expect(spread(reds(even))).toBeLessThan(3);
    expect(Math.abs(reds(even).reduce((sum, one) => sum + one, 0) / (WIDE * HIGH) - 190 * USUAL)).toBeLessThan(6);
  });
  it('changes nothing beside its mask', () => {
    const even = SHADING.flatColor(plain, [40, 30, 120, 90]), isBeside = (at: number): boolean => { const p = at >> 2, x = p % WIDE, y = Math.floor(p / WIDE); return x < 40 || x >= 120 || y < 30 || y >= 90; };
    expect(even.data.every((one, at) => !isBeside(at) || one === plain.data[at])).toBe(true);
    expect(farthest(even, plain)).toBeGreaterThan(20);
  });
  it('refuses what is no picture, under its own name', () => {
    expect(() => SHADING.flatColor(maskOf(flat) as never)).toThrow('This is no picture, but a mask');
    expect(() => SHADING.flatColor(flat, maskOf(flat))).toThrow('flatColor(picture, mask): nothing of the picture is painted there');
  });
});

describe('relit', () => {
  const color = painted(3, 1, () => [100, 50, 200, 200]);
  it('makes each color as many times lighter or darker as the shading says', () => {
    const lit = SHADING.relit(color, new Mask(color, Uint8Array.of(64, 128, 192)));
    expect([...lit.data]).toEqual([50, 25, 100, 200, 100, 50, 200, 200, 150, 75, 255, 200]);
    expect(lit.left).toBe(0);
  });
  it('takes a grid of a program for a shading, shares for bytes', () => {
    expect([...SHADING.relit(color, { width: 3, height: 1, data: [0.25, 0.5, 0.6] }).data.filter((_, at) => at % 4 === 0)]).toEqual([50, 100, 120]);
  });
  it('gives the picture back when the light that was taken out is laid on again, to one step', () => {
    for (const picture of [plain, cloth((x) => (x % 24 < 6 ? [120, 150, 90] : null))]) expect(farthest(SHADING.relit(SHADING.flatColor(picture), SHADING.shadingOf(picture)), picture)).toBeLessThanOrEqual(1);
    expect(farthest(SHADING.relit(SHADING.flatColor(plain, [40, 30, 120, 90]), SHADING.shadingOf(plain, [40, 30, 120, 90])), plain)).toBeLessThanOrEqual(1);
  });
  it('gives a thing back whose lit side is nearly white in one color, and burns nothing out on the way', () => {
    // Clay in strong light: red reaches 250 on the lit side, and there is white glaze on it.
    const clay = painted(WIDE, HIGH, (x, y) => (Math.hypot(x - 110, y - 40) < 9 ? [255, 252, 246] : [250, 150, 105]).map((one) => one * fold(x, y))), flatly = SHADING.flatColor(clay);
    expect(farthest(SHADING.relit(flatly, SHADING.shadingOf(clay)), clay)).toBeLessThanOrEqual(1);
    expect(Math.abs(reds(flatly).sort((one, other) => one - other)[WIDE * HIGH >> 1]! - reds(clay).sort((one, other) => one - other)[WIDE * HIGH >> 1]!)).toBeLessThan(4);
  });
  it('keeps the folds in a light cloth where the light is more than usual, and holds it under white', () => {
    const dressed = SHADING.relit(painted(WIDE, HIGH, () => [236, 230, 218]), SHADING.shadingOf(plain)), at = (light: number): number => { const all = Array.from({ length: WIDE * HIGH }, (_, p) => p).filter((p) => Math.abs(fold(p % WIDE, Math.floor(p / WIDE)) - light) < 0.01).map((p) => dressed.data[p * 4]!); return all.reduce((sum, one) => sum + one, 0) / all.length; };
    expect(at(0.98)).toBeLessThan(255);
    expect(at(0.98) - at(0.85)).toBeGreaterThan(5);
    expect(at(0.85) - at(0.72)).toBeGreaterThan(10);
    expect(at(0.72)).toBeGreaterThan(195);
  });
  it('lays the folds of one cloth on another, in the usual light of the first in its own color', () => {
    const light = SHADING.shadingOf(plain), dressed = SHADING.relit(painted(WIDE, HIGH, () => [60, 120, 160]), light), shares = Array.from({ length: WIDE * HIGH }, (_, p) => dressed.data[p * 4 + 1]! / fold(p % WIDE, Math.floor(p / WIDE)));
    expect(spread(shares) / (shares.reduce((sum, one) => sum + one, 0) / shares.length)).toBeLessThan(0.015);
    expect(Math.abs(Array.from(dressed.data.filter((_, at) => at % 4 === 1)).sort((one, other) => one - other)[WIDE * HIGH >> 1]! - 120)).toBeLessThan(3);
  });
  it('refuses a shading of another size, and a picture where a shading is meant', () => {
    expect(() => SHADING.relit(flat, SHADING.shadingOf(plain))).toThrow('relit(colorPicture, shading): the color picture is 16 by 16 pixels and the shading 160 by 120 pixels. They must be of one size: bring the color picture to the size of the shading first.');
    for (const call of [() => SHADING.relit(flat, SHADING.shadingOf(flat), { strength: 0.5 } as never), () => SHADING.shadingOf(flat, null, { strength: 0.5 } as never), () => SHADING.flatColor(flat, null, { strength: 0.5 } as never), () => SHADING.splitDetail(flat, 2, { strength: 0.5 } as never)]) expect(call).toThrow('knows no strength: it takes no options.');
    expect(() => SHADING.relit(SHADING.shadingOf(flat) as never, flat)).toThrow('relit(colorPicture, shading): the picture of color comes first and the shading second; here a mask comes first.');
    expect(() => SHADING.relit(flat, flat)).toThrow('relit(colorPicture, shading): the shading is a mask as shadingOf gives it, or a grid {width, height, data} with one number for each pixel, 128 where the color stays as it is; this is a picture.');
  });
});

describe('splitDetail and joinDetail', () => {
  const ofRed = (picture: Picture): number[] => [...picture.data.filter((_, at) => at % 4 === 0)];
  it('spreads one light pixel over those beside it, and keeps half of what that took as the fine part', () => {
    // By one pixel, twice: a ninth, two and three ninths of 90. What is left of the 90 in the middle is 60, half of it 30 above the gray.
    const { coarse, fine } = SHADING.splitDetail(painted(5, 1, (x) => (x === 2 ? [90, 90, 90] : [0, 0, 0])), 1);
    expect(ofRed(coarse)).toEqual([10, 20, 30, 20, 10]);
    expect(ofRed(fine)).toEqual([123, 118, 158, 118, 123]);
  });
  it('lets the last pixel go on past the edge of a picture that is narrower than the radius', () => {
    // Two pixels, 0 and 90, by a radius of 2: 36 and 54 after one pass along the row, 43 and 47 after the second; then one step toward the picture, so that the rest is even.
    const { coarse, fine } = SHADING.splitDetail(painted(2, 2, (x) => (x ? [90, 90, 90] : [0, 0, 0])), 2);
    expect(ofRed(coarse)).toEqual([42, 48, 42, 48]);
    expect(ofRed(fine)).toEqual([107, 149, 107, 149]);
  });
  it('finds nothing fine in one color', () => {
    const { coarse, fine } = SHADING.splitDetail(flat, 3);
    expect(coarse.data).toEqual(flat.data);
    expect(new Set(ofRed(fine))).toEqual(new Set([128]));
  });
  it('puts the two together again to the byte, at every radius and with clear parts', () => {
    const next = throws(9), wild = painted(61, 47, () => [128 + next() * 127, 128 + next() * 127, 128 + next() * 127]), thing = painted(40, 40, (x, y) => (Math.hypot(x - 20, y - 20) < 15 ? [200, 50, 50, Math.min(255, (15 - Math.hypot(x - 20, y - 20)) * 120)] : [0, 0, 0, 0]));
    for (const picture of [plain, wild, thing, painted(2, 3, (x, y) => [x * 200, y * 100, 40]), painted(1, 1, () => [7, 8, 9])]) for (const by of [0.5, 1, 2.5, 7, 30, 120]) { const { coarse, fine } = SHADING.splitDetail(picture, by); expect(SHADING.joinDetail(coarse, fine).data, `by ${by.toString()}`).toEqual(picture.data); }
  });
  it('keeps the grain in the fine part and the folds in the coarse one', () => {
    const { coarse, fine } = SHADING.splitDetail(plain, 6);
    expect(spread(ofRed(coarse))).toBeGreaterThan(20);
    expect(spread(ofRed(fine))).toBeLessThan(1.5);
    // A thing on clear ground keeps its own color up to its rim: the clear beside it gives none.
    expect([...SHADING.splitDetail(painted(40, 40, (x) => (x > 9 ? [200, 50, 50, 255] : [0, 0, 0, 0])), 3).coarse.data.subarray((20 * 40 + 10) * 4, (20 * 40 + 10) * 4 + 4)]).toEqual([200, 50, 50, 255]);
  });
  it('adds twice what the fine part lies off its gray, and stops at black and white', () => {
    const coarse = painted(3, 1, () => [100, 10, 250]), fine = painted(3, 1, (x) => [[138, 128, 128], [128, 0, 128], [128, 128, 255]][x]!);
    expect([...SHADING.joinDetail(coarse, fine).data]).toEqual([120, 10, 250, 255, 100, 0, 250, 255, 100, 10, 255, 255]);
    expect(SHADING.joinDetail({ coarse, fine }).data).toEqual(SHADING.joinDetail(coarse, fine).data);
  });
  it('refuses a radius that is none, and two pictures of two sizes', () => {
    expect(() => SHADING.splitDetail(flat, 0)).toThrow('splitDetail(picture, by): by goes from 0.5 to 500, not 0. It is the radius in pixels below which a thing counts as fine grain.');
    expect(() => SHADING.joinDetail(flat, plain)).toThrow('joinDetail(coarse, fine): the coarse picture is 16 by 16 pixels and the fine one 160 by 120 pixels. They must be of one size, as splitDetail gave them: bring both to it first.');
  });
});

it('changes nothing of what it is given, and knows every second name', () => {
  const before = plain.data.slice(), light = SHADING.shadingOf(plain), was = light.data.slice();
  SHADING.flatColor(plain); SHADING.relit(plain, light); SHADING.joinDetail(plain, SHADING.splitDetail(plain, 4).fine);
  expect(plain.data).toEqual(before);
  expect(light.data).toEqual(was);
  for (const first of Object.values(SHADING_ALSO)) expect(SHADING[first]).toBeTypeOf('function');
});
