import { createHash } from 'node:crypto';

import { expect, it } from 'vitest';

import { recolor, recolorInside } from './recolor';
import type { Named } from './setting';

type Color = readonly [number, number, number];
const pictureOf = (width: number, height: number, at: (x: number, y: number) => readonly [...Color, number]): Named => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(at(x, y), (y * width + x) * 4);
  return { width, height, left: 0, top: 0, data };
};
const at = ({ data, width }: Named, x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
const PINK: Color = [171, 131, 157], WOOD: Color = [169, 137, 98], UNDERSIDE: Color = [105, 70, 38];

it('leaves the wooden hanger as it is that came along with a pink cardigan, also where it is dark', () => {
  // Shade on the cardigan, in the same mask as the wood above it.
  const thing = pictureOf(90, 90, (x, y) => [...(y < 12 ? WOOD : y < 16 ? UNDERSIDE : PINK.map((value) => Math.round(value * (0.75 + x / 300))) as unknown as Color), 255]), made = recolor(thing, thing, '#a9cfe8');
  expect([at(made, 40, 6), at(made, 40, 14)]).toEqual([WOOD, UNDERSIDE]);
  for (const x of [5, 45, 85]) { const [r, , b] = at(made, x, 60); expect(b! - r!).toBeGreaterThan(30); }
});

it('lets the light of a new color end nowhere in a straight line beside the foot of a mug and under its handle', () => {
  const clay: Color = [178, 96, 60], table: Color = [230, 226, 218], left = 60, top = 40, wide = 110, high = 110;
  // Its handle, on the right, ends well above its foot; its reddish light falls off softly to all sides.
  const isMug = (x: number, y: number): boolean => (x >= 60 && x < 120 && y >= 40 && y < 150) || (x >= 120 && x < 170 && y >= 60 && y < 100), light = (x: number, y: number): number => 0.12 * Math.max(0, 1 - Math.hypot(Math.max(0, 60 - x, x - 120), Math.max(0, 40 - y, y - 149)) / 60);
  const photo = pictureOf(320, 320, (x, y) => [...(isMug(x, y) ? clay : table.map((one, c) => Math.round(one * (1 - light(x, y)) + clay[c]! * light(x, y))) as unknown as Color), 255]);
  const mug: Named = { ...pictureOf(wide, high, (x, y) => [...clay, isMug(x + left, y + top) ? 255 : 0]), left, top }, made = recolor(photo, mug, '#1f3a5f');
  const given = (x: number, y: number): number => at(made, x, y)[0]! - at(photo, x, y)[0]!;
  let most = 0, step = 0;
  for (let y = 105; y < 200; y += 1) for (let x = 126; x < 190; x += 1) { most = Math.max(most, -given(x, y)); step = Math.max(step, Math.abs(given(x, y + 1) - given(x, y)), Math.abs(given(x + 1, y) - given(x, y))); }
  expect(most).toBeGreaterThan(5);
  expect(step).toBeLessThanOrEqual(2);
});

const SIZE = 60, GROUND: Color = [118, 117, 113];
/** A thing from 19, half there, to 39; its cut goes on over two pixels more on the right, where only ground is. */
const wideCut = (its: Color, color: string): Named => {
  const half = its.map((one, c) => Math.round((one + GROUND[c]!) / 2)) as unknown as Color, cover = (x: number): number => (x === 19 ? 128 : x === 40 ? 170 : x === 41 ? 85 : x > 19 && x < 40 ? 255 : 0);
  return recolor(pictureOf(SIZE, SIZE, (x) => [...(x === 19 ? half : x > 19 && x < 40 ? its : GROUND), 255]), pictureOf(SIZE, SIZE, (x) => [...its, cover(x)]), color);
};

it('leaves a brown shade on the wall as it is that is weaker beside the clay bowl than farther off, and goes on beyond its light', () => {
  const clay: Color = [178, 96, 60], wall: Color = [230, 226, 218], left = 80, top = 110, wide = 90, high = 90, isBowl = (x: number, y: number): boolean => x >= left && x < left + wide && y >= top && y < top + high;
  // Its own light falls off to all sides; the shade of a curtain comes in from the right.
  const light = (x: number, y: number): number => 0.12 * Math.max(0, 1 - Math.hypot(Math.max(0, left - x, x - left - wide + 1), Math.max(0, top - y, y - top - high + 1)) / 15), shade = (x: number): number => 0.1 * Math.min(1, Math.max(0, (x - 187) / 14));
  const photo = pictureOf(320, 320, (x, y) => { const share = light(x, y) + shade(x); return [...(isBowl(x, y) ? clay : wall.map((one, c) => Math.round(one * (1 - share) + clay[c]! * share)) as unknown as Color), 255]; });
  const made = recolor(photo, { ...pictureOf(wide, high, () => [...clay, 255]), left, top }, '#2f6b46'), given = (x: number, y: number): number => Math.max(...at(made, x, y).map((value, c) => Math.abs(value - at(photo, x, y)[c]!)));
  // Beside it on the left its light is green now; on the wall nothing has changed.
  expect(given(77, 150)).toBeGreaterThan(5);
  for (let y = 60; y < 240; y += 4) for (let x = 188; x < 236; x += 2) expect(given(x, y)).toBeLessThanOrEqual(2);
});

it('leaves no green rim where the cut is wider than the pink cardigan, and takes a half covered pixel for half', () => {
  const made = wideCut(PINK, '#a9cfe8'), inside = at(made, 30, 30);
  // Before, both were green: 118 168 158.
  for (const x of [40, 41]) { const [r, g, b] = at(made, x, 30); expect(g! - (r! + b!) / 2).toBeLessThanOrEqual(6); }
  for (const [c, value] of at(made, 19, 30).entries()) expect(Math.abs(value - (inside[c]! + GROUND[c]!) / 2)).toBeLessThanOrEqual(3);
});

it('leaves the ground as it is where the cut is wider than a thing of a strong color', () => {
  const made = wideCut([200, 110, 60], '#1f3a5f');
  for (const x of [40, 41]) for (const [c, value] of at(made, x, 30).entries()) expect(Math.abs(value - GROUND[c]!)).toBeLessThanOrEqual(3);
});

it('covers a cream thing on white to its edge, for so faint a color does not tell how much of it is there', () => {
  // The outermost threads are nearly as white as the ground.
  const photo = pictureOf(SIZE, SIZE, (x) => [...(x > 19 && x < 40 ? (x > 36 ? [244, 243, 240] : [240, 230, 212]) as unknown as Color : [240, 240, 240] as const), 255]);
  const made = recolor(photo, pictureOf(SIZE, SIZE, (x) => [240, 230, 212, x > 19 && x < 37 ? 255 : x > 36 && x < 40 ? 250 : 0]), '#1f3a5f');
  for (const x of [37, 38, 39]) expect(at(made, x, 30)[0]).toBeLessThan(80);
});

it('draws no line of the new color around the foot of a lamp that is kept, though its cut ends a little further in and both are soft at the ground', () => {
  const size = 120, ground: Color = [240, 170, 150], shade: Color = [220, 205, 180], foot: Color = [190, 160, 120];
  const cover = (x: number, by: number): number => Math.min(1, Math.max(0, (40 - by - Math.abs(x + 0.5 - 60)) / 2 + 0.5)), isFoot = (y: number): boolean => y >= 60;
  const colorAt = (y: number): Color => (isFoot(y) ? foot : shade), isIn = (y: number): boolean => y >= 20 && y < 100;
  const photo = pictureOf(size, size, (x, y) => { const much = isIn(y) ? cover(x, 0) : 0; return [...ground.map((value, c) => value + (colorAt(y)[c]! - value) * much) as unknown as Color, 255]; });
  const lamp = pictureOf(size, size, (x, y) => [...colorAt(y), isIn(y) ? cover(x, 0) * 255 : 0]), kept = pictureOf(size, size, (x, y) => [...foot, isIn(y) && isFoot(y) ? cover(x, 2) * 255 : 0]);
  const made = recolor(photo, lamp, '#2f5d9b', { keep: kept });
  expect(at(made, 60, 40)[2]! - at(made, 60, 40)[0]!).toBeGreaterThan(60);
  for (let y = 64; y < 98; y += 3) for (let x = 14; x < 106; x += 1) for (const [c, value] of at(made, x, y).entries()) expect(Math.abs(value - at(photo, x, y)[c]!)).toBeLessThanOrEqual(3);
});

it('leaves the rim and the outside of a clay bowl clay when only its inside becomes white, for they are no light that the inside throws', () => {
  const size = 200, table: Color = [200, 206, 212], clay: Color = [190, 110, 70], isBowl = (x: number, y: number): boolean => x >= 40 && x < 160 && y >= 60 && y < 140, isInside = (x: number, y: number): boolean => isBowl(x, y) && y < 95;
  const photo = pictureOf(size, size, (x, y) => [...(isBowl(x, y) ? clay : table), 255]), made = recolor(photo, pictureOf(size, size, (x, y) => [...clay, isInside(x, y) ? 255 : 0]), '#f1ece2');
  expect(at(made, 100, 75)[2]!).toBeGreaterThan(200);
  for (let y = 96; y < 140; y += 3) for (let x = 42; x < 158; x += 4) expect(at(made, x, y)).toEqual([...clay]);
});

it('keeps the white sole and the small white letters of a red shoe, and not the gleams of its knit and laces', () => {
  const RED: Color = [225, 74, 70], SOLE: Color = [244, 243, 242], isLetter = (x: number, y: number): boolean => y >= 30 && y < 42 && x >= 60 && x < 90 && x % 6 < 3;
  // Each gleam goes more than half of the way to white, some of them on several pixels side by side.
  const gleam = (x: number, y: number): Color => { const way = [0.3, 0.45, 0.6][(x + y) % 3]!; return RED.map((value) => Math.round(value + (250 - value) * way)) as unknown as Color; }, isKnit = (x: number, y: number): boolean => y >= 60 && y < 120 && x % 5 < 2 && y % 4 < 2;
  const shoe = pictureOf(200, 160, (x, y) => [...(y >= 130 ? SOLE : isLetter(x, y) ? SOLE : isKnit(x, y) ? gleam(x, y) : RED), 255]), made = recolor(shoe, shoe, '#1f2a44', { keep: ['#ffffff'] });
  for (const [x, y] of [[100, 145], [20, 158], [61, 35], [85, 36]] as const) for (let c = 0; c < 3; c += 1) expect(Math.abs(at(made, x, y)[c]! - SOLE[c]!)).toBeLessThan(6);
  // Kept, a gleam would be a gray speck of 170 on the navy.
  let most = 0;
  for (let y = 62; y < 118; y += 1) for (let x = 5; x < 195; x += 1) most = Math.max(most, at(made, x, y)[0]!);
  expect(most).toBeLessThan(90);
});

it.each([12, 24])('leaves a brown bag brown under its handles, %s pixels below them, when only the handles get a new color', (gap) => {
  // The handles were cut out by themselves; the bag of the same leather is not their mirror image on a table.
  const wall: Color = [226, 224, 220], leather: Color = [150, 92, 54], isHandle = (x: number, y: number): boolean => x >= 100 && x < 220 && y >= 40 && y < 120 && (y < 54 || x < 114 || x >= 206), isBag = (x: number, y: number): boolean => x >= 70 && x < 250 && y >= 120 + gap && y < 290;
  const photo = pictureOf(320, 320, (x, y) => [...(isHandle(x, y) || isBag(x, y) ? leather : wall), 255]), handles: Named = { ...pictureOf(120, 80, (x, y) => [...leather, isHandle(x + 100, y + 40) ? 255 : 0]), left: 100, top: 40 }, made = recolor(photo, handles, '#1e3a6e');
  expect(at(made, 106, 80)[2]!).toBeGreaterThan(at(made, 106, 80)[0]! + 30);
  let most = 0;
  for (let y = 122 + gap; y < 288; y += 1) for (let x = 72; x < 248; x += 1) for (let c = 0; c < 3; c += 1) most = Math.max(most, Math.abs(at(made, x, y)[c]! - leather[c]!));
  expect(most).toBeLessThan(5);
});

/** A white ball in soft light from the left, with a gleam on it that is added as light and cut off at white. */
const whiteBall = (by = 1): Named => pictureOf(300, 300, (x, y) => {
  const light = by * (0.62 + 0.2 * (150 - x) / 130) * 0.88 + by * 0.55 * Math.exp(-(((x - 110) / 20) ** 2) - ((y - 120) / 36) ** 2), value = Math.round(255 * (1.055 * Math.min(1, light) ** (1 / 2.4) - 0.055));
  return [value, value, value, Math.hypot(x - 150, y - 150) < 130 ? 255 : 0];
});

it.each(['#1b2a4f', '#1a1a1c', '#b5532f'])('lets the gleam on a white ball run out softly in %s, and not as a white spot with a hard rim', (color) => {
  const ball = whiteBall(), made = recolor(ball, color), row = Array.from({ length: 120 }, (_, n) => at(made, 50 + n, 120)[1]!);
  expect(row[60]! - row[110]!).toBeGreaterThan(60);
  expect(Math.max(...row.slice(1).map((value, n) => Math.abs(value - row[n]!)))).toBeLessThan(20);
});

it('takes the burnt side of a white ball for its lit side, and lays no gray patch on it', () => {
  const made = recolor(whiteBall(1.6), '#1b2a4f');
  for (let y = 60; y < 240; y += 6) for (let x = 60; x < 240; x += 6) expect(at(made, x, y)[0]).toBeLessThan(75);
});

it('keeps cached color reads, early-exit pale checks, and cell-skipped edge settling bit-identical', () => {
  const w = 96, h = 80;
  const scene = (withLabel: boolean): { readonly photo: Named; readonly thing: Named } => {
    const data = new Uint8ClampedArray(w * h * 4), thingData = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const d = Math.hypot((x - w * 0.5) / (w * 0.35), (y - h * 0.5) / (h * 0.35)), i = (y * w + x) * 4;
      const shade = 0.72 + 0.28 * (x / w) + ((x * 7 + y * 13) % 7 - 3) * 0.008;
      const a = Math.max(0, Math.min(255, Math.round((1.01 - d) * 40 * 255))), t = a / 255;
      const gr = Math.round(210 * shade), gg = Math.round(205 * shade), gb = Math.round(198 * shade);
      const isLbl = withLabel && x > 38 && x < 58 && y > 30 && y < 50;
      const tr = isLbl ? 205 : Math.round(190 * shade), tg = isLbl ? 195 : Math.round(55 * shade), tb = isLbl ? 192 : Math.round(50 * shade);
      data[i] = Math.round(tr * t + gr * (1 - t)); data[i + 1] = Math.round(tg * t + gg * (1 - t)); data[i + 2] = Math.round(tb * t + gb * (1 - t)); data[i + 3] = 255;
      thingData[i] = tr; thingData[i + 1] = tg; thingData[i + 2] = tb; thingData[i + 3] = a;
    }
    return { photo: { width: w, height: h, left: 0, top: 0, data }, thing: { width: w, height: h, left: 0, top: 0, data: thingData } };
  };
  const digest = (out: Named): string => createHash('sha256').update(out.data).digest('hex').slice(0, 16);
  const plain = scene(false), labeled = scene(true);
  // Pinned against the pre-optimization implementation on HEAD; any 1-byte drift changes the digest.
  expect([
    digest(recolorInside(plain.photo, plain.thing, '#2f6fb0')),
    digest(recolor(plain.photo, plain.thing, '#2f6fb0')),
    digest(recolorInside(labeled.photo, labeled.thing, '#1f2f57')),
    digest(recolor(labeled.thing, '#1f2f57', { finish: 'matte' })),
  ]).toEqual([
    '87336b32dc6e1a8d',
    '87336b32dc6e1a8d',
    '8b54ef0169183356',
    '1642c86d6c33185d',
  ]);
});
