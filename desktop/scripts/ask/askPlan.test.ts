import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { PLAN_FILE } from '@/lib/automation/programBox/kit/setPlan';

import type { Hands } from './askHands';
import { standIn, type StandIn } from './askHands.harness';
import { askLine } from './askLine';

const COUNT = 9, made: StandIn[] = [];
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });

it('a line said of the set is carried out photo by photo: samples first, one question at a terminal, and nothing made twice', async () => {
  const questions: string[] = [], one = standIn({ photos: COUNT, terminal: { ask: (question) => { questions.push(question); return Promise.resolve(questions.length > 1 ? 'y' : 'n'); } }, askerFor: () => { throw new Error('An asker was built.'); } }), { here, hands: own } = one, ran: string[] = [];
  made.push(one);
  /** The kit as it will be with `photos` as a set: the program of all hands out a plan, and that of one photo runs its stage. */
  const hands: Hands = { ...own, joined: { ...own.joined, photosAreSet: true }, openBox: async () => { const box = await own.openBox(); return { ...box, run: async (program, job, tools, kept, front) => {
    const { given: { names } } = job;
    if (names.length > 1) return { results: [{ kind: 'file', name: PLAN_FILE, bytes: new TextEncoder().encode(JSON.stringify({ is: 'creative-gates-set-plan', version: 1, stages: [{ verb: 'each', work: '(one) => one.light(0.3)', after: null, photos: names.map((name, n) => [name, n]) }] })) }], answer: null, printed: '' };
    ran.push(names[0]!);
    expect(program).toMatch(/^photos\.each/u);
    return box.run('photo.light(0.3)', job, tools, kept, front);
  } }; } };
  const line = { is: 'line', line: 'photos.each((one) => one.light(0.3))', given: 'photos', out: 'out/set', sets: [], json: false } as const;
  // After a no the samples stand, and the others are as they were.
  const { good, left } = await askLine(line, hands);
  expect([good > 0 && good < COUNT, good + left, ran.length]).toEqual([true, COUNT, good]);
  expect(await askLine(line, hands)).toEqual({ good: COUNT, check: 0, left: 0 });
  expect([ran.length, new Set(ran).size, questions.length, readdirSync(join(here, 'out/set')).filter((name) => name.endsWith('.jpg')).length]).toEqual([COUNT, COUNT, 2, COUNT]);
});
