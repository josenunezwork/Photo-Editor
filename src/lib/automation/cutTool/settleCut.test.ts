import { expect, it, vi } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import type { CutEye } from './cutEye';
import { cutOut, type FindThing } from './cutOut';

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
const says = (is: 'background' | 'thing', whole = 'yes'): CutEye => ({ page }) => Promise.resolve(page.includes('"places"') ? JSON.stringify({ places: [{ see: 'a round', is }] }) : JSON.stringify({ why: 'the cord is missing', whole, only: 'yes' }));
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
