import { expect, test } from 'vitest';

import type { Cut } from '@/lib/automation/cutTool/cutOut';

import { besideIt } from './besideIt';

const PHOTO = { width: 1, height: 1, data: new Uint8ClampedArray(4) }, cut: Cut = { ok: false, say: 'nothing' };
const begun = (): { readonly log: string[]; readonly one: ReturnType<typeof besideIt>; readonly stop: AbortController } => {
  const log: string[] = [], stop = new AbortController();
  return { log, stop, one: besideIt(() => { log.push('looks'); return Promise.resolve(new Uint8Array(1)); }, stop.signal, async (_, signal, isWanted) => { log.push('second begins'); log.push(await isWanted ? 'asks' : `asks nobody, ${signal.aborted ? 'ended' : 'goes on'}`); return cut; }) };
};

test('the second look begins when the first one has its answer, and asks only when it is needed', async () => {
  const { log, one, stop } = begun();
  expect(log).toEqual([]);
  await one.find(PHOTO, stop.signal);
  await one.find(PHOTO, stop.signal);
  expect(log).toEqual(['looks', 'second begins', 'looks']);
  expect(await one.wanted()).toBe(cut);
  expect(log.at(-1)).toBe('asks');
});

test('one that is not needed ends and asks nobody; needed before the finder answered, it begins at once', async () => {
  const { log, one, stop } = begun();
  await one.find(PHOTO, stop.signal);
  one.drop();
  await Promise.resolve();
  expect(log.at(-1)).toBe('asks nobody, ended');
  const other = begun();
  await other.one.wanted();
  expect(other.log).toEqual(['second begins', 'asks']);
});
