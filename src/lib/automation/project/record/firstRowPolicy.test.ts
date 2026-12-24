import { describe, expect, it } from 'vitest';
import { firstRowPlan, taughtStepResultsOf } from './firstRowPolicy';
import { H, testEvidence } from './recordTestFixtures';
import type { ResultEvidenceV1 } from './resultEvidence';
import { sampleOf, sampleOrder } from './sampleOrder';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const taught = (ordinal: number, stepDigest: string | null = H('7'), more: Partial<ResultEvidenceV1> = {}): ResultEvidenceV1 =>
  testEvidence({ resultId: `method:job-1:${ordinal.toString()}`, ordinal, resultClass: 'computed-with-taught-step', actedSteps: [{ stepId: 'step-1', stepDigest }], ...more });
const plan = (count: number, taughtOrdinals?: readonly (readonly number[])[]) =>
  firstRowPlan({ jobId: 'job-1', resultOrdinals: range(count), facts: new Map(), ...(taughtOrdinals ? { taught: taughtOrdinals } : {}) });

describe('the spot checks a run plans', () => {
  it('plans only the sample when no taught step changed a result', async () => {
    const sample = await sampleOf('job-1', range(100));
    const planned = await plan(100, []);
    expect(planned.walk.map(entry => [entry.ordinal, entry.sampleIndex, entry.sampled, entry.shownReasons]))
      .toEqual(sample.map((ordinal, index) => [ordinal, index, true, ['spot-check']]));
    expect(planned.sampleSize).toBe(8);
  });

  it('plans 20 of the results a step changed, in sample order, however few of the run they are', async () => {
    // Every tenth of 300: the run's own 24 hold about two of them, which could never reach 20.
    const changed = range(300).filter(ordinal => ordinal % 10 === 0);
    const planned = await plan(300, [changed]);
    const ofStep = planned.walk.filter(entry => changed.includes(entry.ordinal)).map(entry => entry.ordinal);
    const first = (await sampleOrder('job-1', range(300))).filter(ordinal => changed.includes(ordinal)).slice(0, 20);
    expect(first.every(ordinal => ofStep.includes(ordinal))).toBe(true);
    expect(planned.sampleSize).toBe(planned.walk.length);
    expect(planned.walk.map(entry => entry.sampleIndex)).toEqual(range(planned.sampleSize));
  });

  it('leaves the run\'s sample as it is, and marks the step\'s own checks apart from it', async () => {
    const sample = await sampleOf('job-1', range(100));
    const planned = await plan(100, [range(100)]);
    expect(planned.sampleSize).toBe(20);
    expect(planned.walk.filter(entry => entry.sampled).map(entry => entry.ordinal)).toEqual(sample);
    expect(planned.walk.filter(entry => !entry.sampled).map(entry => entry.shownReasons)).toEqual(range(12).map(() => ['taught-step']));
  });

  it('plans every one of a step\'s results when there are fewer than 20', async () => {
    const planned = await plan(100, [[3, 50, 97]]);
    expect([3, 50, 97].every(ordinal => planned.walk.some(entry => entry.ordinal === ordinal && entry.sampleIndex !== null))).toBe(true);
  });
});

describe('taughtStepResultsOf', () => {
  it('lists each step\'s results once, and none for a step with no digest', () => {
    const rows = [taught(0), taught(0, H('7'), { stage: 'full-size' }), taught(1, H('8')), taught(2, null), testEvidence({ ordinal: 3 }), taught(4)];
    expect(taughtStepResultsOf(rows)).toEqual([[0, 4], [1]]);
  });
});
