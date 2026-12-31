import { describe, expect, it } from 'vitest';

import { clearCover } from './clearMask';
import { Mask, maskOf } from './maskOf';
import type { Picture } from './pictures';

const W = 240, H = 200, MIDDLE = [110, 100] as const;
/** A round red thing with a handle of 6 pixels, its rim one pixel soft, on gray ground with some grain. */
const truth = (x: number, y: number): number => { const at = Math.hypot(x + 0.5 - MIDDLE[0], y + 0.5 - MIDDLE[1]), ring = 3 - Math.abs(Math.hypot(x + 0.5 - 180, y + 0.5 - 100) - 24); return Math.min(1, Math.max(0, Math.max(50.5 - at, ring + 0.5))); };
function scene(): { readonly photo: Picture; readonly cover: Uint8Array } {
  const data = new Uint8ClampedArray(W * H * 4), cover = new Uint8Array(W * H);
  for (let p = 0; p < cover.length; p += 1) { const share = truth(p % W, Math.floor(p / W)), grain = (p * 7919) % 5 - 2; cover[p] = Math.round(share * 255); [170, 50, 40].forEach((c, n) => { data[p * 4 + n] = c * share + 190 * (1 - share) + grain; }); data[p * 4 + 3] = 255; }
  return { photo: { width: W, height: H, left: 0, top: 0, data }, cover };
}
const { cover, photo } = scene(), good = new Mask(photo, cover);
const off = (one: Mask): number => one.data.reduce((sum, value, p) => sum + Math.abs(value - cover[p]!), 0) / 255;

describe('a mask is mended with small tools', () => {
  it('takes off crumbs and thin bits, fills a flaw, and leaves the opening of the handle and the soft rim as they were', () => {
    const bad = good.join([[5, 5, 15, 15], [60, 20, 63, 60]]).without([100, 90, 108, 98]);
    expect(off(bad)).toBeGreaterThan(200);
    expect(off(bad.biggest().withoutThin(4).fillHoles())).toBeLessThan(3);
    expect(good.withoutThin(4).data).toEqual(cover);
  });
  it('moves a soft rim without making it hard, and back', () => {
    const wide = good.grow(4), soft = wide.data.filter((value) => value > 20 && value < 235).length;
    expect(wide.size - good.size).toBeGreaterThan(1200);
    expect(soft).toBeGreaterThan(200);
    expect(off(wide.shrink(4))).toBeLessThan(200);
  });
  it('pulls a line that runs up to five pixels off back to the edge, with the handle', () => {
    for (const rough of [good.grow(4), good.shrink(2), good.join(good.line([[62, 78], [80, 58]], 8))]) { const before = off(rough); expect(before).toBeGreaterThan(60); expect(off(rough.toEdge(6))).toBeLessThan(before / 5); }
    expect(off(good.toEdge(6))).toBeLessThan(30);
  });
  it('leaves a line that lies right where it is, also where the thing is dark in a shadow and all is grain', () => {
    const data = new Uint8ClampedArray(W * H * 4);
    let seed = 7;
    for (let p = 0; p < cover.length; p += 1) { const share = cover[p]! / 255; seed = (seed * 16807) % 2147483647; const grain = seed % 17 - 8; for (let c = 0; c < 3; c += 1) data[p * 4 + c] = 44 * share + 58 * (1 - share) + grain; data[p * 4 + 3] = 255; }
    const right = new Mask({ ...photo, data }, cover);
    // It went 345 pixels astray when it moved for every larger step.
    expect(off(right.toEdge(4))).toBeLessThan(80);
    expect(off(good.toEdge(6))).toBeLessThan(5);
  });
  it('finds an even ground from a spot up to the thing, and a color', () => {
    const box = maskOf(photo, [0, 0, W, H]);
    expect(off(box.without(box.flood([5, 100])).without(box.flood([180, 100])))).toBeLessThan(200);
    expect(off(maskOf(photo).color([110, 100], { apart: 30 }))).toBeLessThan(150);
    // The ground inside of the handle has the same color, and hangs together with none of the rest.
    expect(box.color([5, 100], { all: true }).size - box.color([5, 100]).size).toBeGreaterThan(1000);
  });
  it('joins a list as it joins two: no line stays between a jar and its lid', () => {
    const part = (at: (y: number) => number): Mask => new Mask(photo, Uint8Array.from({ length: W * H }, (_, p) => at(Math.floor(p / W)))), lid = part((y) => (y < 20 ? 255 : y === 20 ? 128 : 0)), jar = part((y) => (y > 20 ? 255 : y === 20 ? 127 : 0));
    expect(maskOf(photo, [lid, jar]).data).toEqual(lid.join(jar).data);
    expect(maskOf(photo, [lid, jar]).data[20 * W + 9]).toBe(255);
  });
  it('floods from the edge of the photo without going round to its other side', () => {
    const wall = { ...photo, data: photo.data.map((one, n) => (n % 4 === 3 ? one : (n >> 2) % W > 80 && (n >> 2) % W < 140 ? 30 : 240)) };
    expect(maskOf(wall).flood([0, 90]).box.right).toBeLessThan(90);
  });
  it('takes clear ground for no color, whatever lies under it, and cuts nothing solid out of it', () => {
    const dark = { ...photo, data: photo.data.map((one, n) => (n % 4 === 3 ? cover[n >> 2]! : cover[n >> 2] ? one / 6 : 0)) };
    expect(off(maskOf(dark).color([110, 100], { apart: 20 }))).toBeLessThan(200);
    const thing = maskOf(dark, [50, 40, 210, 160]).cut('the mug');
    expect(thing.data[3]).toBe(0);
    expect(off(maskOf(dark, thing))).toBe(0);
  });
  it('clears by a mask up to what is kept, and leaves clear ground clear', () => {
    const beside: Picture = { ...photo, data: photo.data.map((_, n) => { const x = (n >> 2) % W; return n % 4 === 3 ? (x < 30 ? 0 : 255) : x < 30 ? 0 : x >= 70 ? [20, 60, 210][n % 4]! : x >= 62 ? [200, 40, 40][n % 4]! : 190; }) }, mark = maskOf(beside, [62, 0, 70, H]), blue = maskOf(beside, [70, 0, W, H]);
    const made = clearCover(beside, mark.data, mark.box, blue.data), at = (x: number, y: number): number[] => [...made.data.slice((y * W + x) * 4, (y * W + x) * 4 + 4)];
    expect(at(71, 60)).toEqual([20, 60, 210, 255]);
    expect(at(66, 60)[2]).toBeGreaterThan(180);
    const gone = clearCover({ ...photo, data: photo.data.map((one, n) => (n % 4 === 3 ? cover[n >> 2]! : one)) }, good.data, good.box);
    expect(gone.data.some((one, n) => n % 4 === 3 && one > 0)).toBe(false);
  });
  it('takes the old ground out of the rim, and says where the thing lies', () => {
    const thing = good.grow(1).cut('the mug');
    expect(thing).toMatchObject({ left: 59, top: 49, foot: 151, cutOff: [], name: 'the mug' });
    let green = 0;
    for (let at = 0; at < thing.data.length; at += 4) if (thing.data[at + 3]! > 20) green = Math.max(green, thing.data[at + 1]!);
    // The ground has 190 there, the thing 50.
    expect(green).toBeLessThan(75);
  });
  it('takes a cut thing, an outline and a list, and says what it cannot take', () => {
    expect(off(maskOf(photo, good.cut('the mug')))).toBe(0);
    expect(maskOf(photo, [[[10, 10], [20, 10], [20, 20], [10, 20]], [30, 30, 40, 40]]).size).toBe(200);
    expect(() => maskOf(photo, 'the mug')).toThrow('outline');
    expect(() => good.withoutThin(300)).toThrow('smaller');
  });
  it('takes letters off a ground that changes, and leaves what shows between them', () => {
    const W = 260, H = 120, data = new Uint8ClampedArray(W * H * 4), isLetter = (x: number, y: number): boolean => y > 40 && y < 80 && x > 30 && x < 230 && (x % 20 < 5 || (y > 56 && y < 62)), ground = (x: number, y: number, c: number): number => 150 + x * 0.3 - y * 0.2 + c * 10 + (Math.abs(x - y - 60) < 3 ? 25 : 0);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) for (let c = 0; c < 4; c += 1) data[(y * W + x) * 4 + c] = c === 3 ? 255 : isLetter(x, y) ? [90, 50, 30][c]! : ground(x, y, c);
    const photo: Picture = { width: W, height: H, left: 0, top: 0, data }, letters = maskOf(photo, [20, 30, 240, 90]).letters(), clean = clearCover(photo, letters.data, letters.box);
    let missed = 0, off = 0, all = 0;
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (isLetter(x, y)) { all += 1; missed += Number(!letters.data[y * W + x]); off += Math.abs(clean.data[(y * W + x) * 4]! - ground(x, y, 0)); }
    expect(missed).toBe(0);
    expect(off / all).toBeLessThan(5);
    expect(letters.size).toBeLessThan(all * 1.6);
    expect(clean.data[(10 * W + 10) * 4]).toBe(data[(10 * W + 10) * 4]);
    expect(() => maskOf(photo, [0, 95, 20, 118]).letters()).toThrow('no letters');
  });
});

/** A photo with a color for each pixel, and a cover for each. */
const drawn = (width: number, height: number, color: (x: number, y: number) => number, cover: (x: number, y: number) => number): { photo: Picture; mask: Mask } => {
  const data = new Uint8ClampedArray(width * height * 4), of = new Uint8Array(width * height);
  for (let p = 0; p < of.length; p += 1) { const x = p % width, y = (p - x) / width, c = color(x, y); data.set([c, c, c, 255], p * 4); of[p] = cover(x, y); }
  const photo = { width, height, left: 0, top: 0, data } as Picture;
  return { photo, mask: new Mask(photo, of) };
};

it('joins two pieces that share a line without a seam, and leaves a rim they both have as soft as it was', () => {
  const { photo, mask: left } = drawn(60, 40, () => 90, (x, y) => (y < 5 || y > 34 || x < 5 ? 0 : x < 30 ? 255 : x === 30 ? 110 : 0)), right = drawn(60, 40, () => 90, (x, y) => (y < 5 || y > 34 || x > 54 ? 0 : x > 30 ? 255 : x === 30 ? 145 : 0)).mask;
  expect(left.join(right).data[20 * 60 + 30]).toBe(255);
  const soft = drawn(60, 40, () => 90, (x) => (x < 30 ? 255 : x === 30 ? 128 : 0)).mask;
  expect(soft.join(new Mask(photo, soft.data.slice())).data[20 * 60 + 30]).toBe(128);
});

it('floods from the last rows of a photo of 1920 by 1080 as from any other', () => {
  const { mask } = drawn(1920, 1080, (x, y) => (x > 700 && x < 1200 && y > 300 && y < 800 ? 215 : 240), () => 0);
  for (const y of [1020, 1072, 1079]) expect(mask.flood([200, y]).size / (1920 * 1080)).toBeCloseTo(1 - 499 * 499 / (1920 * 1080), 1);
});

it('keeps a thin border of the thing its own color when the old ground goes out of the rim', () => {
  for (const [thing, border, ground] of [[250, 40, 185], [60, 235, 200]] as const) for (const wide of [1, 2, 3]) {
    const inside = (x: number, y: number, by: number): boolean => x >= 20 + by && y >= 20 + by && x < 80 - by && y < 80 - by, { mask } = drawn(100, 100, (x, y) => (inside(x, y, wide) ? thing : inside(x, y, 0) ? border : ground), (x, y) => (inside(x, y, 0) ? 255 : 0)), cut = mask.cut('the card');
    expect(cut.data[(30 * cut.width + 0) * 4]).toBe(border);
  }
});

it('gives a rim beside a dark hole the light wood it is of, not the hole behind it', () => {
  // Before a light ground, holes of 4 pixels in a row two pixels inside of the upper rim; the rim itself is half ground.
  const wood = 150, hole = 30, ground = 240, at = (x: number, y: number): number => (x < 20 || x > 80 || y < 20 || y > 80 ? ground : x === 20 || x === 80 || y === 20 || y === 80 ? (wood + ground) / 2 : y >= 22 && y < 28 && x % 10 < 4 ? hole : wood);
  const cut = drawn(100, 100, at, (x, y) => (at(x, y) === ground ? 0 : at(x, y) === (wood + ground) / 2 ? 128 : 255)).mask.cut('the board');
  for (let x = 5; x < cut.width - 5; x += 1) expect(Math.abs(cut.data[x * 4]! - wood)).toBeLessThan(25);
});
