import { expect, it, vi } from 'vitest';

import { blank, cut } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import type { CutEye, CutEyeAsk } from './cutEye';
import { cutOut, finished, type Drawn, type FindThing, type Finish } from './cutOut';
import { settled } from './settleCut';

const W = 360, H = 300, signal = new AbortController().signal, BOX = { left: 70, top: 50, right: 290, bottom: 250 };
type Is = (x: number, y: number) => boolean;
const plate: Is = (x, y) => x >= 80 && x < 280 && y >= 60 && y < 240, hole: Is = (x, y) => Math.hypot(x - 180, y - 150) < 16, bite: Is = (x, y) => x >= 273 && y >= 132 && y < 143;
/** A red plate on white paper with a white round in its middle. */
const photo = ((): Pixels => { const out = blank(W, H); for (let p = 0; p < W * H; p += 1) { const x = p % W, y = Math.floor(p / W); out.data.set(plate(x, y) && !hole(x, y) ? [170, 40 + (x + y) % 6, 40, 255] : [252, 252, 252, 255], p * 4); } return out; })();
/** Finds the plate by its place in the part it gets: the paper left of it and above it tells where that lies. */
const finds = (isFound: Is): FindThing => (part) => {
  const first = part.data.findIndex((value, i) => i % 4 === 1 && value < 60) >> 2, dx = 80 - first % part.width, dy = 60 - Math.floor(first / part.width);
  return Promise.resolve(Uint8Array.from({ length: part.width * part.height }, (_, p) => (isFound(p % part.width + dx, Math.floor(p / part.width) + dy) ? 255 : 0)));
};
const alphaAt = (made: Awaited<ReturnType<typeof cutOut>>, x: number, y: number): number => (made.ok ? made.pixels.data[((y - made.top) * made.pixels.width + x - made.left) * 4 + 3] ?? 0 : -1);
const says = (is: 'background' | 'thing', whole = 'yes'): CutEye => ({ page, pictures }) => Promise.resolve(page === 'places' ? JSON.stringify({ places: pictures.slice(2).map(() => ({ see: 'a round', is })) }) : JSON.stringify({ why: 'the cord is missing', whole, only: 'yes' }));
const ask = { photo, thing: 'the plate', box: BOX, find: finds(plate) };

it('says that a white round may be a hole when nobody can look, and opens it when the eye sees the ground there', async () => {
  const alone = await cutOut(ask, signal);
  expect(alone).toMatchObject({ ok: true, use: 'look', report: { unclear: 1 } });
  expect(alone.say).toContainEqual(expect.stringMatching(/hole or its own print/u));
  const opened = await cutOut({ ...ask, eye: says('background') }, signal), kept = await cutOut({ ...ask, eye: says('thing') }, signal);
  expect(opened).toMatchObject({ use: 'yes', report: { unclear: 0 } });
  expect([alphaAt(opened, 180, 150), alphaAt(opened, 120, 100), alphaAt(kept, 180, 150)]).toEqual([0, 255, 255]);
});

it('gives back a bite whose color is not the color of the ground', async () => {
  const made = await cutOut({ ...ask, find: finds((x, y) => plate(x, y) && !bite(x, y)), eye: says('thing') }, signal);
  expect(alphaAt(made, 276, 138)).toBeGreaterThan(200);
});

it('gives back no bite on tiles, whose colors are as unlike one another as the bite is', async () => {
  const notch: Is = (x, y) => x >= 270 && y >= 126 && y < 143, tiled: Pixels = { ...photo, data: new Uint8ClampedArray(photo.data) };
  for (let p = 0; p < W * H; p += 1) { const x = p % W, y = Math.floor(p / W); if (!plate(x, y) || notch(x, y)) tiled.data.set((Math.floor(x / 30) + Math.floor(y / 30)) % 2 ? [205, 80, 70, 255] : [250, 250, 250, 255], p * 4); }
  expect(alphaAt(await cutOut({ ...ask, photo: tiled, find: finds((x, y) => plate(x, y) && !notch(x, y)), eye: says('thing') }, signal), 275, 134)).toBe(0);
});

it('passes on what the eye finds missing, and asks nothing about a cut that says no', async () => {
  const made = await cutOut({ ...ask, eye: says('thing', 'no') }, signal), eye = vi.fn(says('thing'));
  expect(made).toMatchObject({ use: 'look' });
  expect(made.say).toContainEqual(expect.stringMatching(/cord is missing/u));
  await cutOut({ ...ask, find: finds((x, y) => plate(x, y) && x < 150), eye }, signal);
  expect(eye).not.toHaveBeenCalled();
});

it('clears a doubt about the rim only where another finder drew the same line and no stronger edge lies farther in', async () => {
  const wider = (by: number): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => { const x = p % W, y = Math.floor(p / W); return plate(x, y) || (x >= 280 && x < 280 + by && y >= 90 && y < 210) ? 255 : 0; });
  const how = (cover: Uint8Array, by: 'sam' | 'finder'): Finish => ({ photo, thing: 'the plate', asked: BOX, one: { area: { left: 0, top: 0, right: W, bottom: H }, cover, grid: W, loose: 0 }, agrees: 1, by, cover });
  const use = async (mine: number, other: number | null, eye = says('thing')) => { const sam = how(wider(mine), 'sam'); return settled(finished(sam)!, sam, other === null ? [] : [finished(how(wider(other), 'finder'))!], eye, finished, signal); };
  expect(await use(24, 24)).toMatchObject({ use: 'yes', report: { by: 'sam', isRimShared: true } });
  expect(await use(24, 24, says('thing', 'no'))).toMatchObject({ use: 'look' });
  for (const [mine, other] of [[24, null], [24, 14], [8, 8]] as const) expect(await use(mine, other)).toMatchObject({ use: 'look', report: { isRimShared: false } });
});

it('goes by the cut of another finder where no eye looks: what both saw as solid is print, and a line that both drew is the right one', async () => {
  const drawn = (is: Is): Drawn => ({ area: { left: 0, top: 0, right: W, bottom: H }, cover: Uint8Array.from({ length: W * H }, (_, p) => (is(p % W, Math.floor(p / W)) ? 255 : 0)) }), wider = (by: number) => drawn((x, y) => plate(x, y) || (x >= 280 && x < 280 + by && y >= 90 && y < 210));
  expect(await cutOut({ ...ask, other: drawn(plate) }, signal)).toMatchObject({ use: 'yes', report: { unclear: 0 } });
  expect(await cutOut({ ...ask, other: drawn((x, y) => plate(x, y) && !hole(x, y)) }, signal)).toMatchObject({ use: 'look', report: { unclear: 1 } });
  const use = (mine: number, other: number | null) => { const { area, cover } = wider(mine), how: Finish = { photo, thing: 'the plate', asked: BOX, one: { area, cover, grid: W, loose: 0 }, agrees: 1, by: 'finder', cover, other: other === null ? null : wider(other) }; return settled(finished(how)!, how, [], null, finished, signal); };
  expect(await use(24, 24)).toMatchObject({ use: 'yes', report: { isRimShared: true } });
  for (const [mine, other] of [[24, null], [24, 14], [8, 8]] as const) expect(await use(mine, other)).toMatchObject({ use: 'look', report: { isRimShared: false } });
});

it('opens no gap in a wire where its light has the color of the ground and the finder saw it as solid', async () => {
  // A ladder of rods with dark sides: their middle is as gray as the ground, and the finder was not sure of the upper third of it.
  const rod = (at: number): number => Math.abs(at + 0.5), isRod: Is = (x, y) => x > 96 && x < 264 && y > 30 && y < 270 && (Math.min(rod(x - 104), rod(x - 256)) < 4 || rod((y - 40) % 55 - 4) < 4), isLight: Is = (x, y) => y > 44 && y < 256 && Math.min(rod(x - 104), rod(x - 256)) < 2, isDoubted: Is = (x, y) => isLight(x, y) && y < 120;
  const ladder = blank(W, H), cover = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p += 1) { const x = p % W, y = Math.floor(p / W), gray = isRod(x, y) && !isLight(x, y) ? 104 : 200; ladder.data.set([gray, gray, gray, 255], p * 4); cover[p] = isRod(x, y) ? isDoubted(x, y) ? 170 : 255 : 0; }
  const how: Finish = { photo: ladder, thing: 'the ladder', asked: { left: 90, top: 20, right: 270, bottom: 280 }, one: { area: { left: 0, top: 0, right: W, bottom: H }, cover, grid: W, loose: 0 }, agrees: 1, by: 'finder', cover }, made = await settled(finished(how)!, how, [], null, finished, signal);
  expect([made.cover[80 * W + 104], made.cover[200 * W + 104], made.cover[200 * W + 256]]).toEqual([0, 255, 255]);
});

it('opens no white bar on white paper that one of two finders saw as solid, and opens it where there is only one finder', async () => {
  // A red block with a guard of white bars at its side, each with a dark line along both rims.
  const block: Is = (x, y) => x > 40 && x < 200 && y > 40 && y < 260, off = (at: number): number => Math.abs(at + 0.5), far: Is = (x, y) => x >= 200 && x < 332 && y > 84 && y < 216;
  const isBar: Is = (x, y) => far(x, y) && (off((y - 85) % 61 - 4) < 4 || off(x - 327) < 4), isWhite: Is = (x, y) => far(x, y) && (off((y - 85) % 61 - 4) < 2 && x < 328 || off(x - 327) < 2 && y > 88 && y < 212);
  const helmet = blank(W, H), area = { left: 0, top: 0, right: W, bottom: H }, seen = (white: number): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => { const x = p % W, y = Math.floor(p / W); return isWhite(x, y) ? white : block(x, y) || isBar(x, y) ? 255 : 0; }), open = seen(0), solid = seen(255), half = seen(170);
  for (let p = 0; p < W * H; p += 1) { const x = p % W, y = Math.floor(p / W); helmet.data.set(block(x, y) ? [170, 40 + (x + y) % 6, 40, 255] : isBar(x, y) && !isWhite(x, y) ? [96, 96, 96, 255] : [248, 248, 248, 255], p * 4); }
  const barOf = async (cover: Uint8Array, other: Finish['other']): Promise<number> => { const how: Finish = { photo: helmet, thing: 'the helmet', asked: { left: 30, top: 30, right: 340, bottom: 270 }, one: { area, cover, grid: W, loose: 0 }, agrees: 1, by: 'finder', cover, other }; return (await settled(finished(how)!, how, [], null, finished, signal)).cover[150 * W + 260]!; };
  expect([await barOf(solid, null), await barOf(solid, { area, cover: open }), await barOf(half, { area, cover: open }), await barOf(half, { area, cover: open, saw: { area, cover: solid } })]).toEqual([0, 255, 0, 170]);
});

it('tells what the first of two finders saw, before the colors of the ground opened anything', async () => {
  const made = await cutOut({ ...ask, isFirst: true }, signal), alone = await cutOut(ask, signal);
  if (!made.ok || !alone.ok) throw new Error('no cut');
  const { area, cover } = made.saw!;
  expect([cover[(150 - area.top) * (area.right - area.left) + 180 - area.left], alone.saw]).toEqual([255, undefined]);
});

it('asks for the paid outline once, for a doubtful cut only where that was wished, and never for a clean one', async () => {
  const exact = vi.fn((part: Pixels) => finds((x, y) => plate(x, y) && !hole(x, y))(part, signal)), eye = says('thing', 'no'), whole = says('thing');
  await cutOut({ ...ask, eye, exact }, signal);
  await cutOut({ ...ask, eye: whole, exact, exactFor: 'doubtful' }, signal);
  await cutOut({ ...ask, photo: cut(photo, { left: 0, top: 0, right: W, bottom: 200 }), box: { ...BOX, bottom: 200 }, exact, exactFor: 'doubtful' }, signal);
  expect(exact).not.toHaveBeenCalled();
  expect(await cutOut({ ...ask, exact, exactFor: 'doubtful' }, signal)).toMatchObject({ use: 'yes', report: { by: 'exact' } });
  expect(exact).toHaveBeenCalledTimes(1);
});

it('takes an answer that names a hole and calls it the thing for none', async () => {
  const eye: CutEye = ({ page, pictures }) => Promise.resolve(JSON.stringify(page === 'places' ? { places: pictures.slice(2).map(() => ({ see: 'a white label at the center hole', is: 'thing' })) } : { whole: 'yes', only: 'yes' }));
  expect(await cutOut({ ...ask, eye }, signal)).toMatchObject({ use: 'look', report: { unclear: 1 } });
});

it('asks a stronger eye once more about a place that the first one could not tell', async () => {
  const answers = (is: string) => (askedOf: CutEyeAsk): Promise<string | null> => Promise.resolve(JSON.stringify(askedOf.page === 'places' ? { places: askedOf.pictures.slice(2).map(() => ({ see: 'a round', is: askedOf.isAgain ? is : 'unsure' })) } : { whole: 'yes', only: 'yes' }));
  expect(await cutOut({ ...ask, eye: answers('thing') }, signal)).toMatchObject({ use: 'yes', report: { unclear: 0 } });
  expect(await cutOut({ ...ask, eye: answers('background') }, signal)).toMatchObject({ use: 'look', report: { unclear: 1 } });
});

it('opens the holes of a cut that is doubtful for another reason, too', async () => {
  const made = await cutOut({ ...ask, box: { ...BOX, bottom: 215 }, eye: says('background') }, signal);
  expect(made).toMatchObject({ use: 'look' });
  expect(alphaAt(made, 180, 150)).toBe(0);
});

it('fills a small spot inside that is neither open nor solid', async () => {
  const fleck: Is = (x, y) => x >= 120 && x < 123 && y >= 100 && y < 103, find: FindThing = async (part, stop) => { const cover = await finds(plate)(part, stop), pale = await finds((x, y) => plate(x, y) && !fleck(x, y))(part, stop); return cover.map((value, p) => (value !== pale[p] ? 150 : value)); };
  expect(alphaAt(await cutOut({ ...ask, find, eye: says('thing') }, signal), 121, 101)).toBe(255);
});

it('makes print solid that the finder saw half as ground, with all that runs on from it', async () => {
  // The lower part of the white round is found, the upper one is nearly open.
  const upper: Is = (x, y) => hole(x, y) && y < 146, find: FindThing = async (part, stop) => { const cover = await finds(plate)(part, stop), pale = await finds((x, y) => plate(x, y) && !upper(x, y))(part, stop); return cover.map((value, p) => (value !== pale[p] ? 60 : value)); };
  const made = await cutOut({ ...ask, find, eye: says('thing') }, signal);
  expect([alphaAt(made, 180, 140), alphaAt(made, 180, 158)]).toEqual([255, 255]);
});
