import { describe, expect, it } from 'vitest';

import { mulberry32 } from '@/lib/patchMatch';

import { findSpecks } from '@/lib/specks/findSpecks';
import { leastSpeckScore, USUAL_SPECK_AMOUNT } from '@/lib/specks/speckAmount';
import { keepToPlainSurround } from './plainSurround';
import { setThingsAside } from './thingsAside';
import { fillSmooth } from './smoothFill';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, fillTexture, type TextureFillImage } from './textureFill';

type Fill = typeof fillTexture;

function picture(width: number, height: number, at: (x: number, y: number) => readonly [number, number, number]): TextureFillImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set([...at(x, y), 255], (y * width + x) * 4);
  return { width, height, data };
}

function hole(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const state = new Uint8Array(width * height);
  for (let y = y0; y < y1; y += 1) state.fill(FILL_HOLE, y * width + x0, y * width + x1);
  return state;
}

/** Grain strength: spread of each green value about the mean of its four neighbours. */
function grain(image: TextureFillImage, data: Uint8ClampedArray, within: (p: number) => boolean): number {
  const { width, height } = image;
  let sum = 0, n = 0;
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const p = y * width + x;
    if (!within(p)) continue;
    const at = (q: number): number => data[q * 4 + 1]!;
    sum += (at(p) - (at(p - 1) + at(p + 1) + at(p - width) + at(p + width)) / 4) ** 2;
    n += 1;
  }
  return Math.sqrt(sum / n);
}

function mean(data: Uint8ClampedArray, width: number, x0: number, y0: number, x1: number, y1: number): number {
  let sum = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) sum += data[(y * width + x) * 4 + 1]!;
  return sum / ((x1 - x0) * (y1 - y0));
}

const SIZE = 600;
/** Grain on a gradient, with a black object in the hole so any leak of it shows. */
function grainyPhoto(slope = 0.1): { image: TextureFillImage; state: Uint8Array } {
  const random = mulberry32(7);
  const state = hole(SIZE, SIZE, 180, 200, 420, 400);
  const image = picture(SIZE, SIZE, (x, y) => {
    if (state[y * SIZE + x] === FILL_HOLE) return [0, 0, 0];
    const v = 90 + slope * x + (random() - 0.5) * 30;
    return [v + 10, v, v - 10];
  });
  return { image, state };
}

describe.each<[string, Fill]>([['texture', fillTexture], ['smooth', fillSmooth]])('full-size %s fill', (_name, fill) => {
  it('keeps the grain of its surround and shows no step at the edge, on a photo past the old working size', () => {
    const { image, state } = grainyPhoto();
    const out = fill(image, state)!;
    const inside = grain(image, out, (p) => state[p] === FILL_HOLE);
    const around = grain(image, image.data, (p) => state[p] === FILL_KNOWN && state[p - 1] === FILL_KNOWN && state[p + 1] === FILL_KNOWN
      && state[p - SIZE] === FILL_KNOWN && state[p + SIZE] === FILL_KNOWN);
    expect(inside / around).toBeGreaterThan(0.7);
    expect(inside / around).toBeLessThan(1.3);
    for (let y = 200; y < 400; y += 50) {
      expect(Math.abs(mean(out, SIZE, 180, y, 188, y + 50) - mean(out, SIZE, 172, y, 180, y + 50))).toBeLessThan(5);
      expect(Math.abs(mean(out, SIZE, 412, y, 420, y + 50) - mean(out, SIZE, 420, y, 428, y + 50))).toBeLessThan(5);
    }
  });

  it('changes hole pixels only, leaves alpha alone, and repeats exactly', () => {
    const { image, state } = grainyPhoto();
    const before = image.data.slice();
    const out = fill(image, state)!;
    expect(image.data).toEqual(before);
    let wrong = 0, alpha = 0;
    for (let p = 0; p < state.length; p += 1) {
      if (out[p * 4 + 3] !== 255) alpha += 1;
      if (state[p] !== FILL_HOLE && (out[p * 4] !== before[p * 4] || out[p * 4 + 1] !== before[p * 4 + 1] || out[p * 4 + 2] !== before[p * 4 + 2])) wrong += 1;
    }
    expect([wrong, alpha]).toEqual([0, 0]);
    expect(fill(image, state)).toEqual(out);
  });

  it('never takes colour from ignored pixels', () => {
    const { image, state } = grainyPhoto(0);
    for (let y = 150; y < 450; y += 1) for (let x = 440; x < SIZE; x += 1) {
      state[y * SIZE + x] = FILL_IGNORED;
      image.data.set([255, 0, 255], (y * SIZE + x) * 4);
    }
    const out = fill(image, state)!;
    let pink = 0;
    for (let p = 0; p < state.length; p += 1) if (state[p] === FILL_HOLE && out[p * 4]! - out[p * 4 + 1]! > 60) pink += 1;
    expect(pink).toBe(0);
  });

  it('fills a hole in the corner of the photo', () => {
    const random = mulberry32(9);
    const image = picture(SIZE, SIZE, () => { const v = 90 + (random() - 0.5) * 30; return [v, v, v]; });
    const state = hole(SIZE, SIZE, 0, 0, 200, 420);
    const out = fill(image, state)!;
    expect(Math.abs(mean(out, SIZE, 0, 0, 60, 60) - 90)).toBeLessThan(8);
  });

  it('reports rising progress that ends at one', () => {
    const { image, state } = grainyPhoto();
    const seen: number[] = [];
    fill(image, state, { onProgress: (fraction) => seen.push(fraction) });
    expect(seen.length).toBeGreaterThan(2);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen[seen.length - 1]).toBe(1);
  });

  it('returns null when nothing around the hole is known', () => {
    const image = picture(40, 40, () => [10, 20, 30]);
    expect(fill(image, new Uint8Array(1600).fill(FILL_HOLE))).toBeNull();
  });
});

describe('full-size texture fill', () => {
  it('carries a straight edge across the hole without softening it', () => {
    const state = hole(SIZE, SIZE, 200, 220, 400, 380);
    const random = mulberry32(3);
    const image = picture(SIZE, SIZE, (x, y) => {
      if (state[y * SIZE + x] === FILL_HOLE) return [0, 200, 0];
      const v = (x < 300 ? 50 : 200) + (random() - 0.5) * 6;
      return [v, v, v];
    });
    const out = fillTexture(image, state)!;
    for (let y = 225; y < 375; y += 10) {
      const row = Array.from({ length: 200 }, (_, n) => out[(y * SIZE + 200 + n) * 4 + 1]!);
      const crossing = row.findIndex((v) => v > 125);
      expect(Math.abs(crossing - 100)).toBeLessThan(6);
      expect(row[crossing + 4]! - row[crossing - 5]!).toBeGreaterThan(120);
    }
  });

  it('leaves a product elsewhere on the backdrop out of the hole', () => {
    const random = mulberry32(5);
    const state = hole(SIZE, SIZE, 180, 200, 380, 400);
    const image = picture(SIZE, SIZE, (x, y) => {
      if (state[y * SIZE + x] === FILL_HOLE) return [0, 0, 0];
      if (x > 440 && y > 150 && y < 450) return (x + y) % 20 < 10 ? [200, 30, 30] : [30, 30, 200];
      const v = 225 + (random() - 0.5) * 6;
      return [v, v, v];
    });
    const out = fillTexture(image, state)!;
    let low = 255;
    for (let p = 0; p < state.length; p += 1) if (state[p] === FILL_HOLE) low = Math.min(low, out[p * 4 + 1]!);
    expect(low).toBeGreaterThan(205);
  });

  it('carries a faint edge between wall and floor straight through the hole', () => {
    const random = mulberry32(5);
    const image = picture(500, 400, (x, y) => {
      const n = (random() - 0.5) * 8;
      const [r, g, b] = x >= 190 && x < 310 && y >= 100 && y < 325 ? [170, 40, 50] : y >= 240 ? [196, 190, 180] : [222, 218, 210];
      return [r! + n, g! + n, b! + n];
    });
    const out = fillTexture(image, hole(500, 400, 180, 88, 320, 336))!;
    const mean = (y0: number, y1: number, c: number) => {
      let sum = 0;
      for (let y = y0; y < y1; y += 1) for (let x = 210; x < 290; x += 1) sum += out[(y * 500 + x) * 4 + c]!;
      return sum / (y1 - y0) / 80;
    };
    const off = [Math.abs(mean(195, 230, 0) - 222), Math.abs(mean(250, 285, 0) - 196)];
    expect(Math.max(...off)).toBeLessThan(2);
  });

  it('goes on with small cobbles stone by stone', () => {
    const random = mulberry32(5);
    const tone = (u: number, v: number): number => (((Math.imul((u * 73856093) ^ (v * 19349663), 0x9e3779b1) >>> 7) % 1000) / 1000 - 0.5) * 30;
    const image = picture(640, 480, (x, y) => {
      const v = Math.floor(y / 30), along = x + (v % 2) * 15, u = Math.floor(along / 30);
      const a = along / 15 - 2 * u - 1, b = y / 15 - 2 * v - 1;
      const out = Math.max(Math.abs(a), Math.abs(b)) * 0.6 + Math.hypot(a, b) * 0.4;
      const lit = (out > 0.9 ? 46 : 128 - 34 * out - 12 * b + tone(u, v)) + (random() - 0.5) * 18;
      return [lit + 4, lit, lit - 6];
    });
    const state = hole(640, 480, 250, 140, 410, 340);
    const filled = fillTexture(image, state)!;
    let sum = 0, n = 0;
    for (let p = 0; p < state.length; p += 1) if (state[p] === FILL_HOLE) { sum += (filled[p * 4 + 1]! - image.data[p * 4 + 1]!) ** 2; n += 1; }
    // Joints that break off or stones cut in half, as when the first copy was too small to show them, give 20 and more.
    expect(Math.sqrt(sum / n)).toBeLessThan(17);
  });

  it('Find Specks takes the dust off a grainy wall and leaves the stitches and the print alone', () => {
    const random = mulberry32(11);
    const dust = [[120, 90], [430, 150], [300, 420]] as const;
    const isStitch = (x: number, y: number) => y >= 300 && y < 304 && x >= 60 && x < 540 && x % 30 < 14;
    const isPrint = (x: number, y: number) => x >= 80 && x < 260 && y >= 480 && y < 540 && (x % 12 < 3 || y % 15 < 3);
    const image = picture(600, 600, (x, y) => {
      const grain = (random() - 0.5) * 8;
      const speck = dust.some(([u, v]) => (x - u) ** 2 + 1.7 * (y - v) ** 2 < 12);
      const v = (isStitch(x, y) || isPrint(x, y) ? 60 : speck ? 215 : 160) + grain;
      return [v, v, v];
    });
    const { finds } = findSpecks(image);
    expect(finds.map(({ x, y }) => [Math.round(x / 10) * 10, Math.round(y / 10) * 10]).sort((a, b) => a[1]! - b[1]!)).toEqual(dust.map((at) => [...at]));
  });

  it('Find Specks leaves the rivets of a cabinet, the hole in a printed letter and a lock alone', () => {
    const random = mulberry32(12);
    const dust = [[330, 90], [420, 260], [250, 510]] as const;
    // Uneven pairs down one seam, too far apart to be neighbours.
    const rivets = [30, 52, 210, 232, 395, 417, 560] as const;
    const image = picture(600, 600, (x, y) => {
      const grain = (random() - 0.5) * 6;
      const near = (u: number, v: number, r: number) => (x - u) ** 2 + (y - v) ** 2 < r * r;
      if (dust.some(([u, v]) => near(u, v, 2.6))) return [185 + grain, 185 + grain, 185 + grain];
      if (rivets.some((v) => near(500, v, 2.2))) return [178 + grain, 178 + grain, 178 + grain];
      // A bold letter on a pale label: the label shows again through its square hole.
      const label = x >= 60 && x < 220 && y >= 120 && y < 280;
      const v = label ? (near(140, 200, 45) && !(Math.abs(x - 140) < 3 && Math.abs(y - 200) < 5) ? 60 : 235) : Math.abs(x - 300) < 3 && Math.abs(y - 380) < 5 ? 40 : 155;
      return [v + grain, v + grain, v + grain];
    });
    const { finds } = findSpecks(image);
    const usual = finds.filter(({ score }) => score >= leastSpeckScore(USUAL_SPECK_AMOUNT));
    expect(usual.map(({ x, y }) => [Math.round(x / 10) * 10, Math.round(y / 10) * 10]).sort((a, b) => a[1]! - b[1]!)).toEqual(dust.map((at) => [...at]));
  });
});

describe('a selection on plain ground', () => {
  const dark = (x: number, y: number, x0: number, y0: number, x1: number, y1: number): boolean => x >= x0 && x < x1 && y >= y0 && y < y1;
  // An object in the hole, one the selection grazes by 6 px, and one that only stands near.
  const image = picture(400, 400, (x, y) => (dark(x, y, 130, 130, 220, 220) || dark(x, y, 150, 254, 210, 330) || dark(x, y, 290, 120, 360, 240) ? [40, 60, 50] : [250, 250, 250]));
  const state = hole(400, 400, 100, 100, 260, 260);

  it('is not filled with other objects, and leaves the edge of one it only grazes', () => {
    const plain = keepToPlainSurround(image, state)!;
    const out = fillTexture(image, plain)!;
    let dirty = 0;
    for (let y = 100; y < 250; y += 1) for (let x = 100; x < 260; x += 1) if (out[(y * 400 + x) * 4]! < 245) dirty += 1;
    expect(dirty).toBe(0);
    expect(out[(257 * 400 + 180) * 4]).toBe(40);
  });

  it('is rid of a hair that a narrow selection follows', () => {
    const hair = picture(400, 400, (x, y) => (dark(x, y, 199, 120, 201, 330) ? [40, 60, 50] : [250, 250, 250]));
    const narrow = hole(400, 400, 197, 100, 203, 260);
    const out = fillTexture(hair, keepToPlainSurround(hair, narrow)!)!;
    let left = 0;
    for (let p = 0; p < narrow.length; p += 1) if (narrow[p] === FILL_HOLE && out[p * 4]! < 200) left += 1;
    expect(left).toBe(0);
  });

  it('is left to the ordinary fill when a line runs on behind it, unless the line itself is what goes', () => {
    const line = (covered: boolean) => picture(400, 400, (x, y) => (
      covered && dark(x, y, 120, 120, 240, 240) ? [170, 40, 50] : dark(x, y, 0, 176, 400, 184) ? [40, 60, 50] : [250, 250, 250]));
    expect(keepToPlainSurround(line(true), state)).toBeNull();
    expect(keepToPlainSurround(line(false), state)).not.toBeNull();
  });

  it('keeps a rail when something else in the selection is what goes', () => {
    const rail = (sign: readonly [number, number, number], y0: number, y1: number) => picture(400, 400, (x, y) => (
      dark(x, y, 130, y0, 230, y1) ? sign : dark(x, y, 0, 200, 400, 208) ? [70, 66, 62] : [226, 222, 214]));
    expect(keepToPlainSurround(rail([170, 40, 50], 120, 180), state)).toBeNull();
    expect(keepToPlainSurround(rail([170, 40, 50], 120, 204), state)).toBeNull();
    expect(keepToPlainSurround(rail([60, 60, 64], 150, 240), state)).toBeNull();
  });

  it('scales to high-resolution regions so grazed neighbors stay protected and scaled patterns are not treated as plain', () => {
    const W = 1320, H = 300;
    const paintRect = (buf: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
        const o = (y * W + x) * 4; buf[o] = 45; buf[o + 1] = 55; buf[o + 2] = 65;
      }
    };
    const data = new Uint8ClampedArray(W * H * 4);
    for (let p = 0; p < W * H * 4; p += 4) { data[p] = 230; data[p + 1] = 226; data[p + 2] = 220; data[p + 3] = 255; }
    // A grazed neighbor (10 px into a 220x200 hole) stays untouched, an interior object stays hole,
    // and a separate 80x80 part grazing 3 px into a neighbor still protects that neighbor at f > 2.
    const bigHole = hole(W, H, 160, 50, 380, 250);
    for (let y = 100; y < 180; y += 1) bigHole.fill(FILL_HOLE, y * W + 980, y * W + 1060);
    paintRect(data, 220, 10, 320, 60);
    paintRect(data, 230, 120, 310, 190);
    paintRect(data, 1000, 40, 1040, 103);
    const plain = keepToPlainSurround({ width: W, height: H, data }, bigHole)!;
    expect(plain).not.toBeNull();
    expect(plain[55 * W + 270]).toBe(FILL_IGNORED);
    expect(plain[155 * W + 270]).toBe(FILL_HOLE);
    expect(plain[101 * W + 1020]).toBe(FILL_IGNORED);
    // Softly varying floorboard bands at high-res scale are patterned, not plain ground.
    const boards = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y += 1) {
      const v = 175 + Math.round(18 * Math.sin(y / 4));
      for (let x = 0; x < W; x += 1) { const o = (y * W + x) * 4; boards[o] = v; boards[o + 1] = v - 15; boards[o + 2] = v - 30; boards[o + 3] = 255; }
    }
    expect(keepToPlainSurround({ width: W, height: H, data: boards }, bigHole)).toBeNull();
  });

  it('keeps setThingsAside off speckled or split surrounds while still catching thin high-res cables', () => {
    // Hard 2x2 speck on a textured surround does not trigger setThingsAside.
    const oneSpeck = picture(400, 400, (x, y) => (
      x >= 120 && x < 122 && y >= 98 && y < 100 ? [15, 15, 15] : [140 + ((x + y) % 16) * 2, 125, 105]
    ));
    expect(setThingsAside(oneSpeck, state)).toBeNull();
    // Speckled surround (3x3 flecks plus a 24 px object) exceeds MOST_STRAY and returns null.
    const speckled = picture(400, 400, (x, y) => (
      (x >= 150 && x < 174 && y >= 76 && y < 106) || (x % 14 < 3 && y % 14 < 3) ? [20, 20, 20] : [180 + ((x + y) % 16), 160, 140]
    ));
    expect(setThingsAside(speckled, state)).toBeNull();
    // Two-surface surround with < 55% single ground remaining is rejected by LEAST_GROUND.
    const split = picture(400, 400, (x, y) => (
      x < 210 ? [185 + ((x + y) % 12), 165, 140] : [55 + ((x + y) % 12), 65, 85]
    ));
    expect(setThingsAside(split, hole(400, 400, 40, 120, 180, 280))).toBeNull();
    // Thin 6 px cable at high-res scale (f = 4) is still detected.
    const W = 1320, H = 260;
    const cable = picture(W, H, (x, y) => {
      const grain = ((x * 7 + y * 13) % 30) - 15;
      return Math.abs(x - 660) < 3 ? [15, 15, 15] : [170 + grain, 155 + grain, 135 + grain];
    });
    expect(setThingsAside(cable, hole(W, H, 460, 70, 860, 190))).not.toBeNull();
  });
});
