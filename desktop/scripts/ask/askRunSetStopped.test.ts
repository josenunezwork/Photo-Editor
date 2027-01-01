import { join } from 'node:path';

import { expect, it } from 'vitest';

import { NOBODY_LOOKED } from '@/lib/automation/askSet/words';

import type { Hands } from './askHands';
import { madeByOf } from './askMadeBy';
import { COUNT, pictures, runOf, shop, WISH } from './askSet.harness';
import { askWish } from './askWish';

/** The shop, stopped at its look number `at`. `second`: what the line becomes when it is told its faults. */
const stoppedAt = (at: number, { halt, hands, kinds }: ReturnType<typeof shop>, second?: string): Hands => ({ ...hands, askerFor: (...given) => {
  const asker = hands.askerFor(...given), nth = (kind: string): number => (kinds.at(-1) === kind ? kinds.filter((one) => one === kind).length : 0);
  return { ...asker, ask: (question, signal) => {
    const answer = asker.ask(question, signal);
    if (nth('look') === at) { halt.abort(); return Promise.reject(signal.reason as Error); }
    return second !== undefined && nth('line') === 2 ? answer.then((one) => ({ ...one, text: `\`\`\`js\n${second}\n\`\`\`` })) : answer;
  } };
} });

it('a set that is stopped in its look lays down each picture that is made, with what was said of it, and the same command goes on', async () => {
  const one = shop({ wrong: [2] }), { asked, hands, here, said } = one, wish = { ...WISH, mend: true };
  await expect(askWish(wish, stoppedAt(2, one))).rejects.toThrow(/Stopped/u);
  const { photos } = runOf(here), before = photos.flatMap(({ files }) => files), looked = photos.filter(({ why }) => !why.toLowerCase().startsWith(NOBODY_LOOKED));
  // The two of the second question are there, too, and the row that lasts carries what all of it cost.
  expect([pictures(here), before.length >= 4, looked.map(({ cents, state }) => [state, cents]).sort()]).toEqual([before.sort(), true, [['check', 0], ['good', 4]]]);
  expect(before.filter((name) => !said.some((line) => line.includes(name)))).toEqual([]);
  // The one that was called wrong is mended now, which has a name of its own, and no other gets a second one.
  expect(await askWish(wish, { ...hands, signal: new AbortController().signal })).toEqual({ good: COUNT, check: 0, left: 0 });
  expect([asked.mends.length, pictures(here).length]).toEqual([1, COUNT + 1]);
});

it('says nothing of a new picture that was said of the one before it', async () => {
  const one = shop({ wrong: [1, 2, 3, 4, 5] }), { halt: { signal }, here } = one, stopped = stoppedAt(6, one, 'photo.light(0.4)'), isNew = (program: string): boolean => program.includes('0.4');
  let isHeld = false;
  // One of the first two is never done, so the other waits for its look.
  const held: Hands = { ...stopped, openBox: async () => { const box = await stopped.openBox(); return { ...box, run: (program, ...more) => (isNew(program) && !isHeld ? ((isHeld = true), new Promise((_, no) => { signal.addEventListener('abort', () => { no(signal.reason as Error); }); })) : box.run(program, ...more)) }; } };
  await expect(askWish(WISH, held)).rejects.toThrow(/Stopped/u);
  const { asked, photos } = runOf(here), made = photos.filter(({ print }) => isNew(madeByOf(join(here, 'out/set'), asked, print).program));
  expect([photos.length, made.length >= 3, made.filter(({ why }) => why.includes('foot'))]).toEqual([COUNT, true, []]);
});
