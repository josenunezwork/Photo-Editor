import { describe, expect, it } from 'vitest';

import { buildQuickSelectMap, QuickSelectStroke, refineQuickSelectMask, type QuickSelectPixels } from './quickSelectKernel';

type Color = readonly [number, number, number];
type Point = readonly [number, number];

function picture(width: number, height: number, at: (x: number, y: number) => Color): QuickSelectPixels {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = at(x, y), out = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) data[out + channel] = Math.round(Math.min(255, Math.max(0, color[channel]!)));
      data[out + 3] = 255;
    }
  }
  return { width, height, data };
}

/** How much of a pixel a disc covers; `ramp` is the width of its edge in pixels. */
const disc = (cx: number, cy: number, radius: number, ramp = 1) => (x: number, y: number): number => (
  Math.min(1, Math.max(0, (radius - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)) / ramp + 0.5))
);
const over = (cover: number, front: Color, back: Color): Color => [
  back[0] + (front[0] - back[0]) * cover, back[1] + (front[1] - back[1]) * cover, back[2] + (front[2] - back[2]) * cover,
];

function paint(pixels: QuickSelectPixels, points: readonly Point[], radius: number): Float32Array {
  const map = buildQuickSelectMap(pixels);
  const stroke = new QuickSelectStroke(map);
  for (const [x, y] of points) stroke.dab(x, y, radius);
  const { data, bounds } = stroke.mask(true);
  return refineQuickSelectMask(map, pixels, data, bounds);
}

/** Pixels of coverage the mask has wrong, as a share of the object's own area. */
function wrong(mask: Float32Array, width: number, truth: (x: number, y: number) => number): number {
  let off = 0, area = 0;
  mask.forEach((value, at) => {
    const wanted = truth(at % width, Math.floor(at / width));
    off += Math.abs(value - wanted);
    area += wanted;
  });
  return off / area;
}

const RED: Color = [200, 70, 50];
const sky = (x: number, y: number): Color => [60 + x / 3, 90 + y / 4, 140];

describe('Quick Selection on constructed pictures', () => {
  it('grows one press to the whole disc and stops at its edge on a gradient', () => {
    const inside = disc(200, 150, 70);
    const pixels = picture(400, 300, (x, y) => over(inside(x, y), RED, sky(x, y)));
    const mask = paint(pixels, [[200, 150]], 15);
    expect(wrong(mask, 400, inside)).toBeLessThan(0.005);
    expect(mask[150 * 400 + 200]).toBe(1);
    expect(mask[150 * 400 + 272]).toBe(0);
  });

  it('does the same through film grain', () => {
    const inside = disc(200, 150, 70);
    let seed = 7;
    const grain = () => { seed = seed * 16807 % 2147483647; return (seed / 2147483647 - 0.5) * 24; };
    const pixels = picture(400, 300, (x, y) => {
      const lift = grain();
      return over(inside(x, y), RED, sky(x, y)).map((value) => value + lift) as unknown as Color;
    });
    expect(wrong(paint(pixels, [[180, 150], [200, 150], [220, 150]], 15), 400, inside)).toBeLessThan(0.02);
  });

  it('takes one of two touching objects and leaves the other', () => {
    const left = disc(170, 150, 70), right = disc(309, 150, 70);
    const pixels = picture(480, 300, (x, y) => over(right(x, y), [190, 120, 50], over(left(x, y), RED, [230, 230, 232])));
    const mask = paint(pixels, [[150, 150], [170, 150], [190, 150]], 15);
    expect(wrong(mask, 480, left)).toBeLessThan(0.01);
    expect(mask[150 * 480 + 309]).toBe(0);
    // Painting on into the second one takes both.
    const both = paint(pixels, [[170, 150], [309, 150]], 15);
    expect(both[150 * 480 + 309]).toBe(1);
  });

  it('keeps a soft edge soft, with its middle where the edge is half way', () => {
    const inside = disc(200, 150, 70, 8);
    const pixels = picture(400, 300, (x, y) => over(inside(x, y), RED, [230, 230, 232]));
    const mask = paint(pixels, [[180, 150], [200, 150], [220, 150]], 15);
    expect(wrong(mask, 400, inside)).toBeLessThan(0.05);
    const edge = Array.from({ length: 13 }, (_, step) => mask[150 * 400 + 264 + step]!);
    for (let step = 1; step < edge.length; step += 1) expect(edge[step]!).toBeLessThanOrEqual(edge[step - 1]! + 0.02);
    expect(edge.filter((value) => value > 0.05 && value < 0.95).length).toBeGreaterThanOrEqual(4);
    expect(Math.abs(mask[150 * 400 + 269]! + mask[150 * 400 + 270]! - 1)).toBeLessThan(0.35);
  });

  it('stops a little past the ring on even color, so more painting takes more', () => {
    const pixels = picture(600, 600, () => [120, 130, 140]);
    const small = paint(pixels, [[300, 300]], 20);
    expect(small[300 * 600 + 325]).toBe(1);
    expect(small[300 * 600 + 550]).toBe(0);
    const count = (mask: Float32Array) => mask.reduce((sum, value) => sum + value, 0);
    expect(count(paint(pixels, [[300, 300], [400, 300]], 20))).toBeGreaterThan(count(small) * 1.2);
  });

  it('separates a cutout from clear pixels by opacity', () => {
    const inside = disc(100, 100, 50);
    const pixels = picture(200, 200, () => RED);
    const data = Uint8Array.from(pixels.data);
    for (let at = 0; at < 200 * 200; at += 1) data[at * 4 + 3] = Math.round(inside(at % 200, Math.floor(at / 200)) * 255);
    expect(wrong(paint({ ...pixels, data }, [[100, 100]], 12), 200, inside)).toBeLessThan(0.02);
  });

  it('claims nothing for a press beside the picture', () => {
    const pixels = picture(40, 40, () => RED);
    expect(paint(pixels, [[-10, 20], [60, 20]], 8).some((value) => value > 0)).toBe(false);
  });

  it('gives the same mask twice', () => {
    const inside = disc(120, 90, 40);
    const pixels = picture(240, 180, (x, y) => over(inside(x, y), RED, sky(x, y)));
    expect(paint(pixels, [[110, 90], [130, 95]], 12)).toEqual(paint(pixels, [[110, 90], [130, 95]], 12));
  });
});

/** FNV-1a over the bytes, so one value in the last bit shows. */
function checksum(values: Float32Array): string {
  let hash = 0x811c9dc5;
  for (const byte of new Uint8Array(values.buffer, values.byteOffset, values.byteLength)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash.toString(16);
}

/** Grain that needs no random numbers. */
const speck = (x: number, y: number): number => ((Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 24) / 255 - 0.5) * 14;

describe('Quick Selection to the last bit', () => {
  // Written down from the plain version, which looked at every cell again on every pass. Settling only near a change, and
  // the running sums, must not move a single value.
  const grainy = (width: number, height: number, inside: (x: number, y: number) => number) => picture(width, height, (x, y) => (
    over(inside(x, y), RED, sky(x, y)).map((value) => value + speck(x, y)) as unknown as Color
  ));
  const cases: readonly { readonly name: string; readonly run: () => Float32Array; readonly sum: string }[] = [
    { name: 'a wide soft edge, settled over many passes', sum: '79df73b7', run: () => paint(grainy(400, 300, disc(200, 150, 70, 30)), [[190, 150], [210, 150]], 12) },
    {
      name: 'the same turned half round', sum: '910c597', run: () => {
        const pixels = grainy(400, 300, disc(200, 150, 70, 30)), data = new Uint8Array(pixels.data.length);
        for (let at = 0; at < 400 * 300; at += 1) data.set(pixels.data.slice(at * 4, at * 4 + 4), (400 * 300 - 1 - at) * 4);
        return paint({ ...pixels, data }, [[209, 149], [189, 149]], 12);
      },
    },
    { name: 'an object cut by two borders', sum: '467a8bc0', run: () => paint(grainy(300, 220, disc(20, 30, 90, 24)), [[12, 12], [40, 40]], 10) },
    { name: 'an object cut by the far corner', sum: '2b7fe790', run: () => paint(grainy(300, 220, disc(280, 200, 90, 24)), [[290, 210], [260, 180]], 10) },
    { name: 'a picture of two pixels to the cell', sum: 'b38243fa', run: () => paint(grainy(1500, 500, disc(700, 250, 160, 40)), [[660, 250], [740, 250]], 30) },
    {
      name: 'a soft cutout', sum: '9ef07f4', run: () => {
        const inside = disc(150, 120, 60, 20), pixels = grainy(300, 240, () => 1), data = Uint8Array.from(pixels.data);
        for (let at = 0; at < 300 * 240; at += 1) data[at * 4 + 3] = Math.round(inside(at % 300, Math.floor(at / 300)) * 255);
        return paint({ ...pixels, data }, [[140, 120], [160, 120]], 12);
      },
    },
    {
      name: 'many small pictures with soft shapes at every side', sum: 'abbfe084', run: () => {
        let seed = 11;
        const next = (most: number) => { seed = seed * 16807 % 2147483647; return seed / 2147483647 * most; };
        const sums = new Float32Array(90 * 80);
        for (let round = 0; round < 60; round += 1) {
          const cx = next(90), cy = next(80), first = disc(cx, cy, 12 + next(25), 4 + next(26)), second = disc(next(90), next(80), 5 + next(20), 1 + next(12));
          const pixels = grainy(90, 80, (x, y) => Math.max(0, first(x, y) - second(x, y)));
          paint(pixels, [[cx, cy], [cx + next(6), cy + next(6)]], 3 + next(8)).forEach((value, at) => { sums[at] = Math.max(value, sums[at]! * 0.75 + value * 0.5); });
        }
        return sums;
      },
    },
  ];
  it.each(cases)('$name', ({ run, sum }) => {
    const mask = run();
    expect(mask.some((value) => value === 1)).toBe(true);
    expect(checksum(mask)).toBe(sum);
  });
});

describe('Quick Selection on a 24 MP picture', () => {
  it('keeps each dab within a frame and lands the edge on the pixel', () => {
    const width = 6000, height = 4000;
    const inside = disc(3000, 2000, 1000);
    const pixels = picture(width, height, (x, y) => over(inside(x, y), RED, [60 + x / 40, 90 + y / 50, 140]));
    const map = buildQuickSelectMap(pixels);
    expect(Math.max(map.width, map.height)).toBeLessThanOrEqual(1200);
    const stroke = new QuickSelectStroke(map);
    const times: number[] = [];
    for (let x = 2300; x <= 3700; x += 40) {
      const started = performance.now();
      stroke.dab(x, 2000, 120);
      stroke.mask();
      times.push(performance.now() - started);
    }
    for (const y of [1500, 2500]) for (let x = 2600; x <= 3400; x += 40) stroke.dab(x, y, 120);
    times.sort((a, b) => a - b);
    // About 3 ms on an idle machine; the bound leaves room for a busy one.
    expect(times[times.length >> 1]!).toBeLessThan(40);
    const { data, bounds } = stroke.mask(true);
    const started = performance.now();
    const mask = refineQuickSelectMask(map, pixels, data, bounds);
    expect(performance.now() - started).toBeLessThan(3000);
    expect(wrong(mask, width, inside)).toBeLessThan(0.002);
  });
});
