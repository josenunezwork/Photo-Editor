import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import type { LadderRecord, LadderStep } from './ladder';
import { readTrials, trialSums, trialTable, type TrialRun } from './ladderTable';

const step = (nth: number, model: string, up: LadderStep['up'], files = ['result.png'], tokens?: { in: number; out: number }): LadderStep<string> => ({ model, folder: `${nth}-${model}`, seconds: 10 * nth, answers: { writer: 1, looks: 2, none: 0 }, cents: { writer: model === 'opus' ? 0 : 1, looks: 0.5 }, planCents: model === 'opus' ? 4 : 0, ...(tokens ? { tokens } : {}), crashes: 0, redos: 0, end: up ? 'in doubt' : 'done', files, note: '', doubts: [], question: null, up });
const LOOK = { why: ['look'], said: ['pale'] } as const;
const run = (wish: string, steps: LadderStep<string>[], end: LadderRecord['end'] = 'done'): TrialRun => ({ arm: 'ladder', wish, record: { is: 'creative-gates-ladder', version: 1, wish, start: { model: 'haiku', why: 'easy', by: 'model', seconds: 0, cents: 0 }, looker: 'helium', steps, from: steps.at(-1)!.model, chosen: { by: steps.length > 1 ? 'passed' : 'only', why: '', compared: [], model: null, looks: 0, seconds: 0, cents: 0, planCents: 0 }, end, lost: null, seconds: steps.reduce((sum, { seconds }) => sum + seconds, 0), cents: steps.length, planCents: steps.reduce((sum, { planCents }) => sum + planCents, 0) } });

it('holds each step against the judges: who went up rightly, what was wrong and went out as done, tokens and cents', () => {
  const runs = [
    run('a', [step(1, 'haiku', null, ['result.png'], { in: 100, out: 40 })]), run('b', [step(1, 'haiku', null)]),
    run('c', [step(1, 'haiku', LOOK), step(2, 'helium', null, ['result.png'], { in: 300, out: 120 })]), run('d', [step(1, 'haiku', LOOK), step(2, 'helium', null)]),
    // Made nothing at first, and a result with a doubt at the end.
    run('e', [step(1, 'haiku', { why: ['crash'], said: ['x'] }, []), step(2, 'helium', LOOK), step(3, 'opus', null)], 'in doubt'),
  ];
  const sums = trialSums(runs, { 'ladder/a/1-haiku': 'right', 'ladder/b/1-haiku': 'wrong', 'ladder/c/1-haiku': 'wrong', 'ladder/c/2-helium': 'nearly', 'ladder/d/1-haiku': 'right', 'ladder/d/2-helium': 'wrong', 'ladder/e/2-helium': 'wrong', 'ladder/e/3-opus': 'wrong' });
  expect(sums).toMatchObject({ runs: 5, usable: 2, done: 4, silent: 2, up: { all: 4, rightly: 3, wrongly: 1, why: { look: 3, crash: 1 } }, unjudged: [], chosen: { only: 2, passed: 3 }, seconds: { median: 30, most: 60 }, cents: 9, tokens: { in: 400, out: 160 } });
  expect(sums.at).toMatchObject({ haiku: { steps: 5, usable: 2, ended: 2, silent: 1, tokens: { in: 100, out: 40 } }, helium: { steps: 3, usable: 1, ended: 2, silent: 1, cents: 4.5, tokens: { in: 300, out: 120 } }, opus: { steps: 1, usable: 0, silent: 0, planCents: 4 } });
  expect(trialTable(runs, {})).toContain('| 300 / 120 |');
  // What nobody judged is named, and counts for neither side.
  expect(trialSums(runs.slice(0, 1), {})).toMatchObject({ usable: 0, silent: 0, unjudged: [{ key: 'ladder/a/1-haiku' }] });
});

it('still reads old records that have a sonnet step', () => {
  const old = run('legacy', [step(1, 'haiku', LOOK), step(2, 'sonnet', null)]);
  const sums = trialSums([old], { 'ladder/legacy/1-haiku': 'wrong', 'ladder/legacy/2-sonnet': 'right' });
  expect(sums).toMatchObject({ runs: 1, usable: 1, at: { sonnet: { steps: 1, usable: 1, ended: 1 } } });
  expect(trialTable([old], { 'ladder/legacy/1-haiku': 'wrong', 'ladder/legacy/2-sonnet': 'right' })).toContain('| ladder | sonnet | 1 | 1 of 1 |');
});

it('counts as usable only what was handed over, and never a run that was cut off', () => {
  const cut = run('a', [step(1, 'haiku', LOOK), { ...step(2, 'helium', null, []), end: 'broke off' }], null), older = run('b', [step(1, 'haiku', LOOK), step(2, 'helium', null)], 'in doubt');
  const runs: TrialRun[] = [{ ...cut, record: { ...cut.record, from: null } }, { ...older, record: { ...older.record, from: 'haiku' } }];
  expect(trialSums(runs, { 'ladder/a/1-haiku': 'right', 'ladder/b/1-haiku': 'wrong', 'ladder/b/2-helium': 'right' })).toMatchObject({ runs: 2, usable: 0, brokeOff: 1 });
  expect(trialSums(runs, { 'ladder/a/1-haiku': 'right', 'ladder/b/1-haiku': 'right', 'ladder/b/2-helium': 'wrong' })).toMatchObject({ usable: 1 });
});

it('counts each comparison, and not only the last one of a run', () => {
  const one = run('a', [step(1, 'haiku', LOOK), step(2, 'helium', LOOK), step(3, 'opus', null)], 'in doubt'), pair = { earlier: 'haiku', later: 'helium', took: 'helium', why: '' } as const;
  const runs: TrialRun[] = [{ ...one, record: { ...one.record, chosen: { ...one.record.chosen!, by: 'look', compared: [{ ...pair, better: 'earlier' }, { ...pair, better: 'split' }] } } }];
  expect(trialSums(runs, {})).toMatchObject({ chosen: { look: 1 }, compared: { earlier: 1, split: 1 } });
  expect(trialTable(runs, {})).toContain('| look 1 | earlier 1, split 1 |');
});

it('reads a verdict whatever its letters, and shows one that it does not know', () => {
  const runs = [run('a', [step(1, 'haiku', null)]), run('b', [step(1, 'haiku', null)]), run('c', [step(1, 'haiku', null)])], verdicts = { 'ladder/a/1-haiku': 'Wrong', 'ladder/b/1-haiku': ' RIGHT', 'ladder/c/1-haiku': 'wrnog', 'ladder/x/1-haiku': 'right' };
  expect(trialSums(runs, verdicts)).toMatchObject({ usable: 1, silent: 1, unjudged: [], unknown: [{ key: 'ladder/c/1-haiku', said: '"wrnog"' }] });
  expect(trialTable(runs, verdicts)).toMatch(/NOT UNDERSTOOD: 1 verdicts[^]*ladder\/c\/1-haiku is "wrnog"[^]*OF NO RESULT HERE: 1 verdicts: ladder\/x\/1-haiku/u);
});

it('names a record that is only half there, and counts the others', () => {
  const folder = mkdtempSync(join(tmpdir(), 'trials-')), lay = (wish: string, text: string | null): void => { mkdirSync(join(folder, 'ladder', wish), { recursive: true }); if (text !== null) writeFileSync(join(folder, 'ladder', wish, 'ladder.json'), text); };
  try {
    const whole = JSON.stringify(run('a', [step(1, 'haiku', null)]).record);
    lay('a', whole); lay('b', whole.slice(0, 200)); lay('c', 'null'); lay('d', null);
    expect(readTrials(folder, 'ladder.json')).toMatchObject({ runs: [{ arm: 'ladder', wish: 'a' }], missing: ['ladder/d'], broken: [join(folder, 'ladder/b/ladder.json'), join(folder, 'ladder/c/ladder.json')] });
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
