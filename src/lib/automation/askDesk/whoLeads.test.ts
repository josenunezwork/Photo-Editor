import { expect, it, vi } from 'vitest';

import type { RoadJob } from '@/lib/automation/askRoad/road';
import { WriterError, type WriterTrouble } from '@/lib/automation/program/writeProgram';

import { openStrongest, strongestFirst } from './whoLeads';

const never = new AbortController().signal;
/** The strongest model ends like this, the usual one answers. */
const writer = (code: WriterTrouble, until?: number) => vi.fn<RoadJob['write']>((_prompt, _pictures, who) => (who === 'large' ? Promise.reject(new WriterError(code, undefined, until)) : Promise.resolve('a program')));

it.each<[WriterTrouble, RegExp]>([['plan-used-up', /no Claude Opus left for now\. It starts again .* Claude Sonnet went on/u], ['failed', /Claude Opus gave no answer, so Claude Sonnet went on/u], ['timeout', /Claude Opus gave no answer/u]])('without an answer of the strongest model (%s) the usual one writes this program and all after it, and the person hears it once', async (code, told) => {
  const says: string[] = [], write = writer(code, Date.now() + 3_600_000), led = strongestFirst(write, openStrongest((words) => { says.push(words); }));
  expect([await led('a', [], 'small', never), await led('b', [], 'large', never)]).toEqual(['a program', 'a program']);
  expect(write.mock.calls.map(([prompt, , who]) => [prompt, who])).toEqual([['a', 'large'], ['a', 'small'], ['b', 'small']]);
  expect(says).toEqual([expect.stringMatching(told)]);
});

it('asks nobody else after Stop, without the consent, or when nothing can be reached', async () => {
  for (const code of ['cancelled', 'consent', 'offline', 'changed'] as const) {
    const write = writer(code), tell = vi.fn();
    await expect(strongestFirst(write, openStrongest(tell))('a', [], 'small', never)).rejects.toMatchObject({ code });
    expect([write.mock.calls.length, tell.mock.calls.length]).toEqual([1, 0]);
  }
  const write = writer('failed');
  await expect(strongestFirst(write, openStrongest(vi.fn()))('a', [], 'small', AbortSignal.abort())).rejects.toMatchObject({ code: 'failed' });
  expect(write).toHaveBeenCalledTimes(1);
});
