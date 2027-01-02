import { expect, it, vi } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { cutOut, type FindThing } from './cutOut';
import { needsEyes, withRimShared, type CutReport } from './cutReport';

const W = 320, H = 240, signal = new AbortController().signal;
type Is = (x: number, y: number) => boolean;
const inside = ({ bottom, left, right, top }: Box): Is => (x, y) => x >= left && x < right && y >= top && y < bottom;
/** A red thing on a gray ground with a little grain; what is `print` on it is yellow. */
function photoOf(is: Is, print: Is = () => false): Pixels {
  const out = blank(W, H);
  for (let p = 0; p < W * H; p += 1) { const x = p % W, y = Math.floor(p / W), grain = (x * 7 + y * 13) % 5; out.data.set(!is(x, y) ? [190 + grain, 190 + grain, 186 + grain, 255] : print(x, y) ? [240, 220, 60, 255] : [150 + grain, 30, 40, 255], p * 4); }
  return out;
}
/** A finder that sees what it is told to by color, in whatever part of the photo it gets. */
const seesRed: FindThing = (part) => Promise.resolve(Uint8Array.from({ length: part.width * part.height }, (_, p) => (part.data[p * 4 + 1]! < 60 ? 255 : 0)));
const seesYellow: FindThing = (part) => Promise.resolve(Uint8Array.from({ length: part.width * part.height }, (_, p) => (part.data[p * 4 + 2]! < 100 && part.data[p * 4 + 1]! > 150 ? 255 : 0)));
const near = (box: Box, want: Box): void => { for (const side of ['left', 'top', 'right', 'bottom'] as const) expect(Math.abs(box[side] - want[side]), side).toBeLessThanOrEqual(3); };
const THING: Box = { left: 110, top: 60, right: 200, bottom: 190 }, ROUND: Box = { left: 100, top: 50, right: 210, bottom: 200 };

it('cuts a thing that stands out, says yes, and pays nothing', async () => {
  const exact = vi.fn(() => Promise.resolve(null)), photo = photoOf(inside(THING)), made = await cutOut({ photo, thing: 'box', box: ROUND, find: seesRed, exact }, signal);
  if (!made.ok) throw new Error(made.say);
  expect(made).toMatchObject({ use: 'yes', say: [], report: { cutOff: [], pieces: 1, doubt: 0 } });
  near(made.report.box, THING);
  expect(Math.abs(made.report.foot!.y - THING.bottom)).toBeLessThanOrEqual(3);
  expect(exact).not.toHaveBeenCalled();
});

it('tells at which side the photo ends it', async () => {
  const made = await cutOut({ photo: photoOf(inside({ ...THING, left: 0 })), thing: 'box', box: { ...ROUND, left: 0 }, find: seesRed }, signal);
  expect(made).toMatchObject({ ok: true, report: { cutOff: ['left'] } });
  expect(made.say).toEqual([expect.stringMatching(/ends in the middle of “box” at the left/u)]);
});

it('says so when something in front of it came along', async () => {
  const made = await cutOut({ photo: photoOf((x, y) => inside(THING)(x, y) || inside({ left: 90, top: 150, right: 140, bottom: 225 })(x, y)), thing: 'box', box: ROUND, find: seesRed }, signal);
  expect(made).toMatchObject({ ok: true, use: 'look', report: { past: { side: 'bottom' } } });
});

it('counts a little past the bottom, where what stands in front has its foot, and not a little past a side', async () => {
  const use = async (box: Box): Promise<string> => { const made = await cutOut({ photo: photoOf(inside(THING)), thing: 'box', box, find: seesRed }, signal); return made.ok ? made.use : made.say; };
  expect(await use({ ...ROUND, bottom: THING.bottom - 6 })).toBe('look');
  expect(await use({ ...ROUND, right: THING.right - 4 })).toBe('yes');
});

it('tells of a piece that hangs free in an opening, as the hands of a clock whose dial has the color of the wall, and says nothing of an empty one', async () => {
  const ring: Is = (x, y) => { const far = Math.hypot(x - 160, y - 120); return far > 52 && far < 80; }, hand = inside({ left: 157, top: 84, right: 163, bottom: 124 });
  const cutOf = (is: Is): ReturnType<typeof cutOut> => cutOut({ photo: photoOf(is), thing: 'clock', box: { left: 70, top: 30, right: 250, bottom: 210 }, find: seesRed }, signal);
  expect(await cutOf(ring)).toMatchObject({ use: 'yes', say: [] });
  const made = await cutOf((x, y) => ring(x, y) || hand(x, y));
  expect(made).toMatchObject({ use: 'look', report: { adrift: ['at the middle'] } });
  expect(made.say[0]).toMatch(/hangs free in an opening, at the middle/u);
});

it('keeps a small tag that hangs apart from the thing for whoever asks for such parts, and takes it for a crumb elsewhere', async () => {
  const tag: Box = { left: 214, top: 100, right: 220, bottom: 106 }, photo = photoOf((x, y) => inside(THING)(x, y) || inside(tag)(x, y));
  const at = async (crumb?: number): Promise<number> => { const made = await cutOut({ photo, thing: 'box', box: { ...ROUND, right: 230 }, find: seesRed, crumb }, signal); return made.ok ? 217 - made.left >= made.pixels.width ? 0 : made.pixels.data[((103 - made.top) * made.pixels.width + 217 - made.left) * 4 + 3]! : -1; };
  expect([await at(0.0005), await at()]).toEqual([255, 0]);
});

it('goes by the colors where the finder sees only the print, and asks for a look', async () => {
  const made = await cutOut({ photo: photoOf(inside(THING), inside({ left: 140, top: 100, right: 170, bottom: 130 })), thing: 'book', box: ROUND, find: seesYellow }, signal);
  if (!made.ok) throw new Error(made.say);
  expect(made.use).toBe('look');
  near(made.report.box, THING);
});

it('asks for the paid cut only when the free ones have nothing, and takes it', async () => {
  const exact = vi.fn((part: Pixels) => Promise.resolve(Uint8Array.from({ length: part.width * part.height }, (_, p) => (inside({ left: 40, top: 40, right: 100, bottom: 120 })(p % part.width, Math.floor(p / part.width)) ? 255 : 0))));
  const nothing: FindThing = (part) => Promise.resolve(new Uint8Array(part.width * part.height)), even = photoOf(() => false), ask = { photo: even, thing: 'glass', box: ROUND, find: nothing };
  const made = await cutOut({ ...ask, exact }, signal);
  expect(exact).toHaveBeenCalledTimes(1);
  expect(made).toMatchObject({ ok: true, report: { agrees: null } });
});

it('names what is wrong with a box outside of the photo', async () => {
  expect(await cutOut({ photo: photoOf(() => false), thing: 'cup', box: { left: 400, top: 10, right: 500, bottom: 90 }, find: seesRed }, signal)).toEqual({ ok: false, say: 'The box for “cup” lies outside the photo, which is 320 × 240 px.' });
});

it('opens a small gap in which a colored ground shows, leaves no haze beside a hard rim, and keeps print of another color and a fleck that only comes near to that of the ground', async () => {
  const gap: Box = { left: 150, top: 100, right: 158, bottom: 108 }, fleck: Box = { left: 170, top: 100, right: 178, bottom: 108 }, print: Box = { left: 130, top: 150, right: 138, bottom: 158 }, photo = photoOf((x, y) => inside(THING)(x, y) && !inside(gap)(x, y), inside(print));
  for (let p = 0; p < W * H; p += 1) if (inside(fleck)(p % W, Math.floor(p / W))) photo.data.set([232, 206, 193], p * 4); else if (photo.data[p * 4]! >= 190 && photo.data[p * 4 + 2]! > 100) photo.data.set([240, 200, 204], p * 4);
  const ofAll: FindThing = (part) => { const first = part.data.findIndex((value, i) => i % 4 === 1 && value < 60) >> 2, dx = THING.left - first % part.width, dy = THING.top - Math.floor(first / part.width); return Promise.resolve(Uint8Array.from({ length: part.width * part.height }, (_, p) => { const x = p % part.width + dx, y = Math.floor(p / part.width) + dy; return inside(THING)(x, y) ? 255 : x >= THING.right && x < THING.right + 7 && y > 120 && y < 126 ? 60 : 0; })); };
  const made = await cutOut({ photo, thing: 'box', box: ROUND, find: ofAll }, signal);
  if (!made.ok) throw new Error(made.say);
  const alpha = (x: number, y: number): number => made.pixels.data[((y - made.top) * made.pixels.width + x - made.left) * 4 + 3] ?? 0;
  expect([alpha(154, 104), alpha(134, 154), alpha(174, 104), alpha(170, 130)]).toEqual([0, 255, 255, 255]);
  expect(made.left + made.pixels.width).toBeLessThanOrEqual(THING.right + 5);
});

it('looks from close by with one look of the finder, once more where that came out hollow, and gives nothing that runs out of its frame', async () => {
  const photo = photoOf(inside(THING)), close = (find: FindThing) => cutOut({ photo, thing: 'box', box: ROUND, isClose: true, find }, signal), one = vi.fn(seesRed), clean = await close(one);
  expect([clean.ok && clean.use, one.mock.calls.length]).toEqual(['yes', 1]);
  // The first look eats most of it away, from the left side on, with a rough edge.
  let looks = 0;
  const hollow = vi.fn<FindThing>(async (part, stop) => {
    const all = await seesRed(part, stop);
    looks += 1;
    return looks > 1 ? all : all!.map((value, p) => { const x = p % part.width, y = Math.floor(p / part.width); return x < part.width * (0.55 + (y % 9) / 30) && y > part.height * 0.15 && y < part.height * 0.85 ? 0 : value; });
  }), again = await close(hollow);
  if (!again.ok) throw new Error(again.say);
  expect(hollow).toHaveBeenCalledTimes(2);
  near(again.report.box, THING);
  expect(again.pixels.data[(65 * again.pixels.width + 20) * 4 + 3]).toBe(255);
  expect(await cutOut({ photo: photoOf(inside({ ...THING, right: 300 })), thing: 'box', box: ROUND, isClose: true, find: seesRed }, signal)).toMatchObject({ ok: false });
});

it('calls room that nobody typed no missing part of the thing: with its measured place given, only what is empty in that counts', async () => {
  const photo = photoOf(inside({ left: 150, top: 20, right: 180, bottom: 220 })), box = { left: 138, top: 8, right: 192, bottom: 232 }, say = async (measured?: Box): Promise<readonly string[]> => { const one = await cutOut({ photo, thing: 'vase', box, find: seesRed, ...(measured ? { measured } : {}) }, signal); return one.ok ? one.say : [one.say]; };
  expect((await say()).join(' ')).toContain('stays empty');
  expect(await say({ left: 150, top: 20, right: 180, bottom: 220 })).toEqual([]);
  // A part that was measured and not found is still missed.
  expect((await say({ left: 80, top: 20, right: 180, bottom: 220 })).join(' ')).toContain('stays empty at the left');
});

it('asks for a look, and refuses nothing, where a whole thing stands in a roomy box; that only a part may have been found is still told', async () => {
  const photo = photoOf(inside(THING)), roomy: Box = { left: 0, top: 0, right: W, bottom: H }, made = await cutOut({ photo, thing: 'box', box: roomy, find: seesRed }, signal);
  if (!made.ok) throw new Error(made.say);
  near(made.report.box, THING);
  expect([made.use, needsEyes(made.report), made.say.join(' ').includes('only a part of “box” was found')]).toEqual(['look', true, true]);
  expect(made.report.doubt).toBeGreaterThan(0.5);
});

it('asks for a look, and refuses nothing, where two looks of the finder part; what is half see-through inside is still refused', () => {
  const clean: CutReport = { by: 'finder', box: THING, cutOff: [], touches: [], pieces: 1, loose: 0, holes: 0, unsureInside: 0, filled: 0, soft: 0, ragged: 0, raggedAt: null, rim: { bitten: 0, beyond: 0, open: 0, short: 0 }, faint: 0, adrift: [], isRimShared: true, isLeftOut: false, beside: 0, empty: { side: 'top', share: 0 }, past: { side: 'top', share: 0 }, agrees: 1, unclear: 0, unclearAt: [], refilled: [], either: [], foot: null, doubt: 0 };
  const judged = (more: Partial<CutReport>): unknown[] => { const { report, use } = withRimShared({ ...clean, ...more }, 'box'); return [use, needsEyes(report)]; };
  expect([judged({}), judged({ agrees: 0.4 }), judged({ agrees: 0.4, by: 'sam' }), judged({ unsureInside: 0.3 }), judged({ agrees: 0.4, unsureInside: 0.3 })]).toEqual([['yes', false], ['look', true], ['look', false], ['no', false], ['no', true]]);
});
