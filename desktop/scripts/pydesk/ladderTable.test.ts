import { expect, it } from 'vitest';

import type { LadderRecord, LadderStep, Rung } from './ladder';
import { trialSums, type TrialRun } from './ladderTable';

const step = (nth: number, model: Rung, up: LadderStep['up'], files = ['result.png']): LadderStep => ({ model, folder: `${nth}-${model}`, seconds: 10 * nth, answers: { writer: 1, looks: 2, none: 0 }, cents: { writer: model === 'haiku' ? 1 : 0, looks: 0.5 }, planCents: model === 'haiku' ? 0 : 4, crashes: 0, redos: 0, end: up ? 'in doubt' : 'done', files, note: '', doubts: [], up });
const LOOK = { why: ['look'], said: ['pale'] } as const;
const run = (wish: string, steps: LadderStep[], end: LadderRecord['end'] = 'done'): TrialRun => ({ arm: 'ladder', wish, record: { is: 'creative-gates-ladder', version: 1, wish, start: { model: 'haiku', why: 'easy', by: 'model', seconds: 0, cents: 0 }, looker: 'sonnet', steps, from: steps.at(-1)!.model, end, lost: null, seconds: steps.reduce((sum, { seconds }) => sum + seconds, 0), cents: steps.length, planCents: 4 * (steps.length - 1) } });

it('holds each step against the judges: who went up rightly, and what was wrong and went out as done', () => {
  const runs = [
    run('a', [step(1, 'haiku', null)]), run('b', [step(1, 'haiku', null)]),
    run('c', [step(1, 'haiku', LOOK), step(2, 'sonnet', null)]), run('d', [step(1, 'haiku', LOOK), step(2, 'sonnet', null)]),
    // Made nothing at first, and a result with a doubt at the end.
    run('e', [step(1, 'haiku', { why: ['crash'], said: ['x'] }, []), step(2, 'sonnet', LOOK), step(3, 'opus', null)], 'in doubt'),
  ];
  const sums = trialSums(runs, { 'ladder/a/1-haiku': 'right', 'ladder/b/1-haiku': 'wrong', 'ladder/c/1-haiku': 'wrong', 'ladder/c/2-sonnet': 'nearly', 'ladder/d/1-haiku': 'right', 'ladder/d/2-sonnet': 'wrong', 'ladder/e/2-sonnet': 'wrong', 'ladder/e/3-opus': 'wrong' });
  expect(sums).toMatchObject({ runs: 5, usable: 2, done: 4, silent: 2, up: { all: 4, rightly: 3, wrongly: 1, why: { look: 3, crash: 1 } }, unjudged: [], seconds: { median: 30, most: 60 }, cents: 9 });
  expect(sums.at).toMatchObject({ haiku: { steps: 5, usable: 2, ended: 2, silent: 1 }, sonnet: { steps: 3, usable: 1, ended: 2, silent: 1, planCents: 12 }, opus: { steps: 1, usable: 0, silent: 0 } });
  // What nobody judged is named, and counts for neither side.
  expect(trialSums(runs.slice(0, 1), {})).toMatchObject({ usable: 0, silent: 0, unjudged: [{ key: 'ladder/a/1-haiku' }] });
});
