/** A thing that a program names is that thing, or nothing: with a finder that answers from a list, and a cut-out model that sees whatever is red. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

import type { WordFinds } from '@/lib/segmentation/findNamedThing';

import type { DeskPicture } from '../pydesk/deskToolsPort';
import { deskTools } from './pyDeskTools';
import { finderByWordsHere, type FinderByWords } from './shellModels';

const WIDE = 120, HIGH = 80, signal = new AbortController().signal;
type Place = readonly [number, number, number, number];
const coverOf = (...places: readonly Place[]): Uint8Array => Uint8Array.from({ length: WIDE * HIGH }, (_, p) => { const x = p % WIDE, y = Math.floor(p / WIDE); return places.some(([x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1) ? 255 : 0; });
const LEFT: Place = [10, 10, 50, 70], RIGHT: Place = [70, 10, 110, 70], HANDLE: Place = [40, 30, 50, 50];
/** Two red things on gray; `own`: the only part that is not see-through. */
const photo = (own?: Place): DeskPicture => { const kept = own ? coverOf(own) : null, red = coverOf(LEFT, RIGHT); return { width: WIDE, height: HIGH, data: Uint8ClampedArray.from({ length: WIDE * HIGH * 4 }, (_, n) => { const p = n >> 2; return n % 4 === 3 ? kept?.[p] ?? 255 : red[p] ? [180, 40, 40][n % 4]! : 230; }) }; };

const model = vi.hoisted(() => ({ isBroken: false }));
vi.mock('./strongCutterFiles', async (original) => ({ ...await original<typeof import('./strongCutterFiles')>(), isStrongCutterHere: () => false }));
vi.mock('../ask/askBox', () => ({ macTools: () => ({ cutout: (part: DeskPicture) => model.isBroken ? Promise.reject(new Error('It did not run.')) : Promise.resolve(Uint8Array.from({ length: part.width * part.height }, (_, p) => (part.data[p * 4 + 1]! < 100 ? 255 : 0))), lacksCutter: () => false, close: () => undefined }) }));

const knows = (words: Readonly<Record<string, readonly (readonly [Place, number])[]>> | null): FinderByWords => ({
  close: () => undefined,
  sam: { inBox: () => Promise.resolve(null), byName: (_, said): Promise<WordFinds | null> => Promise.resolve(words && { outlines: (words[said] ?? []).map(([place, score]) => ({ alpha: coverOf(place), score })) }) },
});
const FINDER = knows({ mug: [[RIGHT, 0.9], [LEFT, 0.95]], mugs: [[RIGHT, 0.9], [LEFT, 0.95]], handle: [[HANDLE, 0.9]], bowl: [[LEFT, 0.55]], 'red mug': [[LEFT, 0.95]] });

it('gives the thing that was named, several of a kind each by itself, and nothing for what is not there', async () => {
  const tools = deskTools('', FINDER), found = async (words: string): Promise<unknown> => ((await tools.find(photo(), { words }, signal)).value as { things: { box: Place; sure: boolean }[] }).things.map(({ box, sure }) => ({ box, sure }));
  expect(await found('the red mug')).toEqual([{ box: LEFT, sure: true }]);
  expect(await found('the mug')).toEqual([{ box: LEFT, sure: false }, { box: RIGHT, sure: false }]);
  expect(await found('the mugs')).toEqual([{ box: LEFT, sure: true }, { box: RIGHT, sure: true }]);
  expect(await found('the bowl')).toEqual([{ box: LEFT, sure: false }]);
  expect(await found('the lamp')).toEqual([]);
  for (const words of ['the lamp', 'the mug']) expect(await tools.cutout(photo(), { words, box: null }, signal)).toMatchObject({ value: { box: null, sure: false }, masks: [] });
});

it('cuts out the part that was named, not the thing it is a part of', async () => {
  const cut = await deskTools('', FINDER).cutout(photo(), { words: 'the handle', box: null }, signal);
  // The finder draws it roughly, and the networks for an edge have the last word on that (pyDeskEdge.ts).
  expect(cut.value).toMatchObject({ box: HANDLE, sure: false, why: expect.stringContaining('only as fine as the finder') as string, anew: { redrawn: { sure: true, why: '' }, isSettled: false } });
  expect(cut.masks).toEqual([coverOf(HANDLE)]);
});

it('asks the other finder about a cut-out also where nothing is named', async () => {
  const sam = { inBox: vi.fn(() => Promise.resolve(null)), byName: vi.fn(() => Promise.resolve(null)) }, tools = deskTools('', { close: () => undefined, sam });
  expect((await tools.cutout(photo(), { words: null, box: LEFT }, signal)).masks).toHaveLength(1);
  expect(sam.inBox).toHaveBeenCalled();
});

it('says so where no finder is there or it does not answer, also for a picture that came cut out, and keeps no such answer', async () => {
  for (const finder of [null, knows(null)]) {
    const tools = deskTools('', finder);
    for (const picture of [photo(), photo(LEFT)]) for (const said of [await tools.find(picture, { words: 'the mug' }, signal), await tools.cutout(picture, { words: 'the mug', box: null }, signal)]) {
      expect(said).toEqual({ value: { noFinder: expect.stringContaining('“the mug”') as string }, masks: [], isPassing: true });
    }
    expect((await tools.cutout(photo(LEFT), { words: null, box: null }, signal)).value).toMatchObject({ box: LEFT, sure: true });
  }
});

it('says so where the cut-out model gave no answer, and keeps nothing that was found without it', async () => {
  const look = async (): Promise<unknown> => { const { isPassing, value } = await deskTools('').find(photo(), { words: null }, signal); return [isPassing, value]; }, NOTHING_SURE = { sure: false, why: expect.stringContaining('gave no answer this time') as string };
  expect(await look()).toMatchObject([false, { why: '', things: [{ sure: true }, { sure: true }] }]);
  model.isBroken = true;
  try { expect(await look()).toMatchObject([true, { why: NOTHING_SURE.why, things: [NOTHING_SURE, NOTHING_SURE] }]); } finally { model.isBroken = false; }
});

it('finds no finder where neither the app nor the engine has one set up', async () => {
  const at = mkdtempSync(join(tmpdir(), 'py-finder-')), gone = JSON.stringify({ engineRepo: at, modelsPython: join(at, 'python'), sam31Checkpoint: join(at, 'x.pt'), sam31CodeRoot: at });
  try {
    expect(await finderByWordsHere(at, () => Promise.resolve(null))).toBeNull();
    for (const text of ['{', gone]) { writeFileSync(join(at, 'desktop.json'), text); expect(await finderByWordsHere(at, () => Promise.resolve(gone))).toBeNull(); }
  } finally { rmSync(at, { recursive: true, force: true }); }
});
