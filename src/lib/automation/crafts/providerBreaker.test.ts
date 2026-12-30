import { expect, it } from 'vitest';

import { afterTrouble, breakerFor, CLOSED, isOut, type Now, type Trouble } from './providerBreaker';

class Failed extends Error { constructor(readonly trouble: Trouble | null) { super('no'); } }
const troubleOf = (error: unknown): Trouble | null => (error instanceof Failed ? error.trouble : null);
const at = (steady: number, wall = steady): Now => ({ steady, wall });
const { signal } = new AbortController(), busy: Trouble = { kind: 'busy', afterMs: 0 };

it('sends 9 times to a dead provider for 80 photos, not 240 times', async () => {
  let sends = 0;
  const dead = new Failed(busy), ask = breakerFor(troubleOf, () => at(0))((_: number) => { sends += 1; return Promise.reject<string>(dead); });
  for (let photo = 0; photo < 80; photo += 1) await expect(ask(photo, signal)).rejects.toBe(dead);
  expect(sends).toBe(9);
});

it('leaves a provider that serves alone, and asks one that is busy for a moment again', async () => {
  let sends = 0;
  const ask = breakerFor(troubleOf, () => at(0))((photo: number) => { sends += 1; return sends % 10 === 5 ? Promise.reject<number>(new Failed(busy)) : Promise.resolve(photo * 2); });
  for (let photo = 0; photo < 40; photo += 1) await expect(ask(photo, signal)).resolves.toBe(photo * 2);
  expect(sends).toBe(44);
});

it('stops at the first word of a used-up plan, until the plan is back', async () => {
  let sends = 0, wall = 1000;
  const ask = breakerFor(troubleOf, () => at(0, wall))((_: number) => { sends += 1; return wall < 5000 ? Promise.reject<string>(new Failed({ kind: 'plan', until: 5000 })) : Promise.resolve('made'); });
  for (let photo = 12; photo < 80; photo += 1) await expect(ask(photo, signal)).rejects.toThrow('no');
  expect(sends).toBe(1);
  wall = 5000;
  await expect(ask(80, signal)).resolves.toBe('made');
});

it('opens a minute after the last failure, and shuts at the next one while the streak is fresh', () => {
  const down: Trouble = { kind: 'down' }, shut = [0, 1000, 2000].reduce((state, steady) => afterTrouble(state, down, at(steady)), CLOSED);
  expect([isOut(shut, at(61_999)), isOut(shut, at(62_000))]).toEqual([true, false]);
  expect(isOut(afterTrouble(shut, down, at(62_000)), at(62_001))).toBe(true);
  expect(isOut(afterTrouble(shut, down, at(602_000)), at(602_001))).toBe(false);
  expect(isOut(afterTrouble(CLOSED, { kind: 'plan' }, at(0)), at(60_000))).toBe(false);
});

it('neither repeats nor counts what may have been paid', async () => {
  let sends = 0;
  const ask = breakerFor(troubleOf, () => at(0))((_: number) => { sends += 1; return Promise.reject<string>(new Failed(null)); });
  for (let photo = 0; photo < 5; photo += 1) await expect(ask(photo, signal)).rejects.toThrow('no');
  expect(sends).toBe(5);
});
