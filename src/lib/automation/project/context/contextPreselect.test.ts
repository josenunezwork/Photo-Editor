import { describe, expect, it } from 'vitest';
import {
  PRESELECT_MIN_DECIDED, PRESELECT_MIN_JOBS, PRESELECT_MIN_PRECISION, preselectChoices,
  type PreselectHeldRow, type PreselectNotesJob,
} from './contextPreselect';
import type { ContextHoldReason, ContextNoteV1, ContextOutcomeKind } from './contextTypes';
import type { ScoredDecisionInput } from './shadowNoteScore';

const REASON = 'source-enlargement-required';

const note = (jobId: string, ordinal: number, wouldApply: ContextNoteV1['wouldApply'] = 'keep-size',
  holdReason: ContextHoldReason = REASON): ContextNoteV1 => ({
  jobId, ordinal, holdReason, wouldApply,
  why: { sentence: 's', evidence: { outcome: 'keep-size', reason: holdReason, photos: 3, runs: 2 } },
});

/** An earlier job with `agreed` notes the person followed and `contrary` they did not. */
function earlier(jobId: string, agreed: number, contrary: number, wouldApply: 'keep-size' | 'smaller-result' = 'keep-size',
  holdReason: ContextHoldReason = REASON) {
  const notes: ContextNoteV1[] = [];
  const events: ScoredDecisionInput[] = [];
  const other: ContextOutcomeKind = wouldApply === 'keep-size' ? 'original' : 'keep-size';
  for (let i = 0; i < agreed + contrary; i++) {
    notes.push(note(jobId, i, wouldApply, holdReason));
    events.push({ jobId, ordinal: i, outcome: i < agreed ? wouldApply : other, at: 200 });
  }
  return { job: { jobId, updatedAt: 100, notes } satisfies PreselectNotesJob, events };
}

const held = (ordinal: number, over: Partial<PreselectHeldRow> = {}): PreselectHeldRow =>
  ({ ordinal, state: 'needs-check', failures: [REASON], ...over });

function run(parts: ReturnType<typeof earlier>[], current: ContextNoteV1[], rows: PreselectHeldRow[], switchOn = true,
  extraEvents: ScoredDecisionInput[] = []) {
  return preselectChoices({
    notes: [...parts.map(p => p.job), { jobId: 'now', updatedAt: 300, notes: current }],
    events: [...parts.flatMap(p => p.events), ...extraEvents], jobId: 'now', heldRows: rows, switchOn,
  });
}

const current = [note('now', 0), note('now', 1), note('now', 2), note('now', 3)];
const rows = [held(0), held(1), held(2), held(3)];

describe('preselectChoices', () => {
  it('names its bar', () => {
    expect([PRESELECT_MIN_DECIDED, PRESELECT_MIN_PRECISION, PRESELECT_MIN_JOBS]).toEqual([10, 0.9, 2]);
  });

  it('offers the override at 10 decided, 0.9 agreement, from 2 earlier jobs', () => {
    expect(run([earlier('a', 5, 0), earlier('b', 4, 1)], current, rows)).toEqual([
      { reason: REASON, override: 'keep-size', ordinals: [0, 1, 2, 3], agreed: 9, decided: 10, jobs: 2 },
    ]);
  });

  it('offers nothing at 9 decided', () => {
    expect(run([earlier('a', 5, 0), earlier('b', 4, 0)], current, rows)).toEqual([]);
  });

  it('offers nothing below 0.9 agreement', () => {
    // 16 of 18 = 0.889.
    expect(run([earlier('a', 8, 1), earlier('b', 8, 1)], current, rows)).toEqual([]);
  });

  it('offers nothing from one earlier job however many decisions', () => {
    expect(run([earlier('a', 20, 0)], current, rows)).toEqual([]);
  });

  it('offers nothing with the switch off', () => {
    expect(run([earlier('a', 10, 0), earlier('b', 10, 0)], current, rows, false)).toEqual([]);
  });

  it('never counts the job under review toward its own bar', () => {
    const own = earlier('now', 30, 0);
    const onlyOwn = preselectChoices({ notes: [{ ...own.job, updatedAt: 100 }], events: own.events, jobId: 'now',
      heldRows: rows, switchOn: true });
    expect(onlyOwn).toEqual([]);
    // One earlier job plus the current job's own agreement still fails the two-job bar.
    const own2 = earlier('now', 30, 0);
    expect(preselectChoices({ notes: [earlier('a', 10, 0).job, own2.job], events: [...earlier('a', 10, 0).events, ...own2.events],
      jobId: 'now', heldRows: rows, switchOn: true })).toEqual([]);
  });

  it('offers only rows still held for the same reason', () => {
    const choice = run([earlier('a', 5, 0), earlier('b', 5, 0)], current, [
      held(0), held(1, { state: 'changed' }), held(2, { failures: ['source-enlargement-required', 'margin-text'] }),
      held(3, { failures: ['margin-text'] }), held(4),
    ]);
    expect(choice.map(c => c.ordinals)).toEqual([[0]]);
    expect(run([earlier('a', 5, 0), earlier('b', 5, 0)], current, [held(1, { state: 'changed' })])).toEqual([]);
    expect(run([earlier('a', 5, 0), earlier('b', 5, 0)], current, [held(0, { keepSizeEligible: false }), held(1, { hasFailedCapability: true })])).toEqual([]);
  });

  it('offers try smaller results when that is what the notes and the earlier jobs say', () => {
    const smaller = [note('now', 0, 'smaller-result'), note('now', 1, 'smaller-result')];
    expect(run([earlier('a', 5, 0, 'smaller-result'), earlier('b', 5, 0, 'smaller-result')], smaller, [held(0), held(1)]))
      .toEqual([{ reason: REASON, override: 'smaller-result', ordinals: [0, 1], agreed: 10, decided: 10, jobs: 2 }]);
    // Agreement with Keep Own Size does not vouch for smaller results.
    expect(run([earlier('a', 5, 0), earlier('b', 5, 0)], smaller, [held(0), held(1)])).toEqual([]);
  });

  it('offers nothing when this job\'s notes disagree on the override', () => {
    expect(run([earlier('a', 5, 0), earlier('b', 5, 0)], [note('now', 0), note('now', 1, 'smaller-result')], [held(0), held(1)])).toEqual([]);
  });

  it.each(['person-or-animal', 'logo-uncertain', 'mark-overlap', 'margin-text'] as const)(
    'never offers anything for %s, even with a perfect score', reason => {
      const mine = [note('now', 0, 'keep-size', reason)];
      expect(run([earlier('a', 20, 0, 'keep-size', reason), earlier('b', 20, 0, 'keep-size', reason)], mine,
        [held(0, { failures: [reason] })])).toEqual([]);
    });

  it('never offers product-print-changed or margin-text-leave-out', () => {
    // product-print-changed is not a stored hold reason: it normalises to unknown and never matches.
    const printRow = held(0, { failures: ['product-print-changed'] });
    expect(run([earlier('a', 20, 0), earlier('b', 20, 0)], [note('now', 0)], [printRow])).toEqual([]);
    const leaveOut = [note('now', 0, 'margin-text-leave-out', 'margin-text')];
    const events = (job: string): ScoredDecisionInput[] => Array.from({ length: 20 }, (_, i) =>
      ({ jobId: job, ordinal: i, outcome: 'margin-text-leave-out', at: 200 }));
    const job = (id: string) => ({ jobId: id, updatedAt: 100,
      notes: Array.from({ length: 20 }, (_, i) => note(id, i, 'margin-text-leave-out', 'margin-text')) });
    expect(preselectChoices({ notes: [job('a'), job('b'), { jobId: 'now', updatedAt: 300, notes: leaveOut }],
      events: [...events('a'), ...events('b')], jobId: 'now', heldRows: [held(0, { failures: ['margin-text'] })], switchOn: true })).toEqual([]);
  });

  it('ignores decisions made before an earlier job\'s notes were written', () => {
    const a = earlier('a', 5, 0);
    const b = earlier('b', 5, 0);
    const stale = { ...b, events: b.events.map(e => ({ ...e, at: 50 })) };
    expect(run([a, stale], current, rows)).toEqual([]);
  });
});
