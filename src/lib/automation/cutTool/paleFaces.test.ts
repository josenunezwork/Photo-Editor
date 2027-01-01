import { expect, it } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import { cutOut, type Drawn, type FindThing } from './cutOut';
import { openingsOf } from './paleFaces';

const W = 360, H = 300, X = 180, Y = 150, OUTER = 92, INNER = 80, signal = new AbortController().signal;
type Is = (x: number, y: number) => boolean;
const far = (x: number, y: number): number => Math.hypot(x - X, y - Y), ring: Is = (x, y) => far(x, y) < OUTER && far(x, y) >= INNER, whole: Is = (x, y) => far(x, y) < OUTER;
const aside = (x: number, y: number): number => Math.max(Math.abs(x - X), Math.abs(y - Y)), frame: Is = (x, y) => aside(x, y) < OUTER && aside(x, y) >= INNER, square: Is = (x, y) => aside(x, y) < OUTER;
/** A dark ring on pale paper, lit from the upper left. Its shadow falls on the paper; `inside` says what is to be seen in it, in levels beside the paper there, `reach` how far the rim shades it, and `tint` how much less blue it has. */
const photo = (inside: number, reach: number, tint = 0): Pixels => {
  const out = blank(W, H), shadowed = (x: number, y: number, by: number): number => (ring(x - by, y - by) ? 1 : 0);
  for (let p = 0; p < W * H; p += 1) {
    const x = p % W, y = Math.floor(p / W), paper = 232 - x / 40 + (x * 7 + y * 13) % 3, isIn = far(x, y) < INNER, shade = [2, 3, 4, 5, 6].reduce((sum, by) => sum + shadowed(x, y, by * (isIn ? reach : 1)), 0) * 5;
    const gray = ring(x, y) ? 52 : paper + (isIn ? inside : 0) - (isIn && reach === 0 ? 0 : shade);
    out.data.set([gray + (isIn ? tint / 3 : 0), gray, gray - (isIn ? tint : 0), 255], p * 4);
  }
  return out;
};
/** A dark ring or frame that leans outward, lit from above: its shadow falls on the paper all round it, and the paper that shows in it has none. */
const leaning = (from: typeof far): Pixels => {
  const out = blank(W, H);
  for (let p = 0; p < W * H; p += 1) { const x = p % W, y = Math.floor(p / W), by = from(x, y), gray = by >= OUTER ? 228 + (x * 7 + y * 13) % 3 - Math.max(0, OUTER + 9 - by) : by >= INNER ? 52 : 228 + (x * 7 + y * 13) % 3; out.data.set([gray, gray, gray, 255], p * 4); }
  return out;
};
const drawn = (is: Is): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => (is(p % W, Math.floor(p / W)) ? 255 : 0)), PLATE = photo(4, 0), RING = photo(0, 1), TRAY = photo(0, 9), /** An edged bag that stands before the paper, and a bright ring that throws its color on it. */ BAG = photo(0, 1, 8), BRIGHT = photo(0, 9, 8);

it('tells a pale face from the ground behind a ring by the light right across the rim, and says so where the photo does not show it', () => {
  expect([PLATE, RING, TRAY, BAG, BRIGHT].map((one) => openingsOf(one, drawn(ring)).map(({ shows }) => shows))).toEqual([['face'], ['ground'], ['either'], ['face'], ['either']]);
});

const finds = (is: Is): FindThing => (part) => {
  // The ring tells where the part it gets lies in the photo.
  const dark = Array.from({ length: part.width * part.height }, (_, p) => p).filter((p) => part.data[p * 4]! < 60), left = dark.reduce((least, p) => Math.min(least, p % part.width), W), top = Math.floor(dark[0]! / part.width), dx = X - OUTER + 1 - left, dy = Y - OUTER + 1 - top;
  return Promise.resolve(Uint8Array.from({ length: part.width * part.height }, (_, p) => (is(p % part.width + dx, Math.floor(p / part.width) + dy) ? 255 : 0)));
};
const other = (is: Is): Drawn => ({ area: { left: 0, top: 0, right: W, bottom: H }, cover: drawn(is) }), middleOf = (made: Awaited<ReturnType<typeof cutOut>>): number => (made.ok ? made.pixels.data[((Y - made.top) * made.pixels.width + X - made.left) * 4 + 3]! : -1);
const of = (one: Pixels, is: Is, its: Is | null) => cutOut({ photo: one, thing: 'it', box: { left: 80, top: 50, right: 280, bottom: 250 }, find: finds(is), other: its && other(its) }, signal);

it('fills the middle of a plate that the finder took for the ground, and leaves a ring open', async () => {
  const alone = await of(PLATE, ring, ring), seen = await of(PLATE, ring, whole), half = await of(PLATE, (x, y) => ring(x, y) || (whole(x, y) && x < X + 20), ring), open = await of(RING, ring, ring), unclear = await of(TRAY, ring, ring);
  expect([alone, seen, half, open, unclear].map(middleOf)).toEqual([255, 255, 255, 0, 0]);
  expect([alone, seen, half, open, unclear].map((made) => made.ok && made.use)).toEqual(['look', 'look', 'yes', 'yes', 'look']);
  expect([alone.say, unclear.say]).toEqual([[expect.stringMatching(/open at the middle and is filled/u)], [expect.stringMatching(/open at the middle, and the photo does not show/u)]].map((one) => expect.arrayContaining(one)));
});

it('takes no doubt away by the light alone: a ring and a frame that lean outward have that of a plate, and a lesser finder fills them, too', async () => {
  for (const [from, rim, all] of [[far, ring, whole], [aside, frame, square]] as const) {
    const one = leaning(from), filledByLight = await of(one, rim, all), solidToAll = await of(one, all, null);
    expect(openingsOf(one, drawn(rim)).map(({ shows }) => shows)).toEqual(['face']);
    expect([filledByLight, solidToAll].map((made) => made.ok && [made.use, made.say[0]])).toEqual([['look', expect.stringMatching(/open at the middle and is filled/u)], ['look', expect.stringMatching(/has the color of the ground, at the middle/u)]]);
  }
});
