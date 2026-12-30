import { expect, it, vi } from 'vitest';

import { blank, cut } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import type { CutEye, CutEyeAsk } from './cutEye';
import { cutOut, finished, type FindThing, type Finish } from './cutOut';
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
const says = (is: 'background' | 'thing', whole = 'yes'): CutEye => ({ page, pictures }) => Promise.resolve(page.includes('"places"') ? JSON.stringify({ places: pictures.slice(2).map(() => ({ see: 'a round', is })) }) : JSON.stringify({ why: 'the cord is missing', whole, only: 'yes' }));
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
  const eye: CutEye = ({ page, pictures }) => Promise.resolve(JSON.stringify(page.includes('"places"') ? { places: pictures.slice(2).map(() => ({ see: 'a white label at the center hole', is: 'thing' })) } : { whole: 'yes', only: 'yes' }));
  expect(await cutOut({ ...ask, eye }, signal)).toMatchObject({ use: 'look', report: { unclear: 1 } });
});

it('asks a stronger eye once more about a place that the first one could not tell', async () => {
  const answers = (is: string) => (askedOf: CutEyeAsk): Promise<string | null> => Promise.resolve(JSON.stringify(askedOf.page.includes('"places"') ? { places: askedOf.pictures.slice(2).map(() => ({ see: 'a round', is: askedOf.isAgain ? is : 'unsure' })) } : { whole: 'yes', only: 'yes' }));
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
