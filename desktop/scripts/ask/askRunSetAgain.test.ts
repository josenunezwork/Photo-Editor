import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import type { Hands } from './askHands';
import { stateOf } from './askHands.harness';
import { printOf } from './askRecord';
import { isForSet } from './askRunSet';
import { COUNT, pictures, runOf, shop, WISH } from './askSet.harness';
import { askWish } from './askWish';

it('a set that was stopped goes on where it was: nothing is asked twice and nothing is made twice', async () => {
  const one = shop(), { asked, halt, hands, here, kinds } = one;
  const stopping: Hands = { ...hands, openBox: async () => { const box = await hands.openBox(); return { ...box, run: (...given) => { if (asked.programs === 5) halt.abort(); return box.run(...given); } }; } };
  await expect(askWish(WISH, stopping)).rejects.toThrow(/Stopped/u);
  const before = pictures(here), looks = kinds.length, first = stateOf(join(here, 'out/set')).filter((line) => before.some((name) => line.startsWith(`${name} `)));
  expect(before.length).toBeLessThan(COUNT);
  expect(await askWish(WISH, { ...hands, signal: new AbortController().signal })).toEqual({ good: COUNT, check: 0, left: 0 });
  expect([kinds.filter((kind) => kind !== 'look'), kinds.length <= looks + Math.ceil(COUNT / 2), asked.programs <= COUNT + 2, pictures(here).length]).toEqual([['eye', 'line'], true, true, COUNT]);
  expect(stateOf(join(here, 'out/set'))).toEqual(expect.arrayContaining(first));
  // All is there: nobody is built or asked.
  const count = [kinds.length, asked.programs, asked.boxes];
  await askWish(WISH, { ...hands, signal: new AbortController().signal });
  expect([kinds.length, asked.programs, asked.boxes]).toEqual(count);
  // One photo is another one now: only that one is made, and the others keep their pictures.
  writeFileSync(join(here, 'photos/jar.jpg'), readFileSync(join(here, 'photos/mug.jpg')));
  const asks = one.asked.boxes;
  await askWish(WISH, { ...one.hands, signal: new AbortController().signal, askerFor: one.lineAsker });
  expect([asked.boxes - asks, pictures(here).length, runOf(here).sum]).toMatchObject([1, COUNT + 1, { missing: 0 }]);
});

it('what is lost or damaged in the hidden folder is made anew, and stops nothing', async () => {
  const { asked, halt, hands, here } = shop(), hidden = join(here, 'out/set/.ask/set');
  await expect(askWish(WISH, { ...hands, openBox: async () => { const box = await hands.openBox(); return { ...box, run: (...given) => { if (asked.programs === 5) halt.abort(); return box.run(...given); } }; } })).rejects.toThrow(/Stopped/u);
  for (const name of readdirSync(join(hidden, 'made'))) rmSync(join(hidden, 'made', name));
  for (const name of readdirSync(join(hidden, 'table'))) writeFileSync(join(hidden, 'table', name), 'broken');
  expect(await askWish(WISH, { ...hands, signal: new AbortController().signal })).toEqual({ good: COUNT, check: 0, left: 0 });
  // It goes on in the front that it was begun in, and in no other.
  const prints = new Map(readdirSync(join(here, 'photos')).map((name) => [name, printOf(join(here, 'photos', name))]));
  expect(([3, 4] as const).map((front) => isForSet(join(here, 'out/set'), { ...WISH, front }, ['mug.jpg'], prints))).toEqual([true, false]);
  for (const broken of ['{}', '{"wish": "a touch brighter", "plan": "", "photos": [null]}', 'no']) { writeFileSync(join(hidden, 'begun.json'), broken); expect(isForSet(join(here, 'out/set'), WISH, ['mug.jpg'], new Map([['mug.jpg', 'a']]))).toBe(false); }
});
