import { describe, expect, it } from 'vitest';
import {
  earlierJobAgreement, passesPreselectBar, preselectCandidates, preselectChoices, preselectStatus,
  type PreselectChoice, type PreselectHeldRow, type PreselectInput, type PreselectNotesJob,
} from './contextPreselect';
import type { ContextHoldReason, ContextNoteV1, ContextOutcomeKind } from './contextTypes';
import type { ScoredDecisionInput } from './shadowNoteScore';

const REASON = 'source-enlargement-required';

const note = (jobId: string, ordinal: number, wouldApply: ContextNoteV1['wouldApply'] = 'keep-size',
  holdReason: ContextHoldReason = REASON): ContextNoteV1 => ({
  jobId, ordinal, holdReason, wouldApply,
  why: { sentence: 's', evidence: { outcome: 'keep-size', reason: holdReason, photos: 3, runs: 2 } },
});

function earlier(jobId: string, agreed: number, contrary: number, wouldApply: 'keep-size' | 'smaller-result' = 'keep-size') {
  const notes: ContextNoteV1[] = [];
  const events: ScoredDecisionInput[] = [];
  const other: ContextOutcomeKind = wouldApply === 'keep-size' ? 'original' : 'keep-size';
  for (let i = 0; i < agreed + contrary; i++) {
    notes.push(note(jobId, i, wouldApply));
    events.push({ jobId, ordinal: i, outcome: i < agreed ? wouldApply : other, at: 200 });
  }
  return { job: { jobId, updatedAt: 100, notes } satisfies PreselectNotesJob, events };
}

const held = (ordinal: number, over: Partial<PreselectHeldRow> = {}): PreselectHeldRow =>
  ({ ordinal, state: 'needs-check', failures: [REASON], ...over });
const current = [note('now', 0), note('now', 1), note('now', 2), note('now', 3)];
const rows = [held(0), held(1), held(2), held(3)];

function input(parts: ReturnType<typeof earlier>[], cur = current, heldRows = rows): PreselectInput {
  return {
    notes: [...parts.map(p => p.job), { jobId: 'now', updatedAt: 300, notes: cur }],
    events: parts.flatMap(p => p.events), jobId: 'now', heldRows, switchOn: true,
  };
}

/** `preselectChoices` exactly as main had it before this lane (147b584017), kept to pin the refactor. */
function oldPreselectChoices(i: PreselectInput): PreselectChoice[] {
  const out: PreselectChoice[] = [];
  for (const candidate of preselectCandidates(i)) {
    const score = earlierJobAgreement(i.notes, i.events, i.jobId, candidate.reason, candidate.override);
    if (passesPreselectBar(score)) out.push({ ...candidate, ...score });
  }
  return out;
}

describe('preselectStatus', () => {
  it('passes with nothing short at the bar', () => {
    expect(preselectStatus(input([earlier('a', 5, 0), earlier('b', 4, 1)]))).toEqual([
      { reason: REASON, override: 'keep-size', ordinals: [0, 1, 2, 3], agreed: 9, decided: 10, jobs: 2, passes: true, short: [] },
    ]);
  });

  it('is short on decided at 9', () => {
    expect(preselectStatus(input([earlier('a', 5, 0), earlier('b', 4, 0)]))[0]).toMatchObject(
      { agreed: 9, decided: 9, jobs: 2, passes: false, short: ['decided'] });
  });

  it('is short on precision below 0.9', () => {
    expect(preselectStatus(input([earlier('a', 8, 1), earlier('b', 8, 1)]))[0]).toMatchObject(
      { agreed: 16, decided: 18, jobs: 2, passes: false, short: ['precision'] });
  });

  it('is short on jobs from one earlier job', () => {
    expect(preselectStatus(input([earlier('a', 20, 0)]))[0]).toMatchObject(
      { agreed: 20, decided: 20, jobs: 1, passes: false, short: ['jobs'] });
  });

  it('is short on everything with no earlier decision', () => {
    expect(preselectStatus(input([]))[0]).toMatchObject(
      { agreed: 0, decided: 0, jobs: 0, passes: false, short: ['decided', 'precision', 'jobs'] });
  });

  it('gives nothing with no candidates or the switch off', () => {
    expect(preselectStatus(input([earlier('a', 10, 0), earlier('b', 10, 0)], current, [held(0, { state: 'changed' })]))).toEqual([]);
    expect(preselectStatus({ ...input([earlier('a', 10, 0), earlier('b', 10, 0)]), switchOn: false })).toEqual([]);
  });

  it('never counts the job under review', () => {
    const own = earlier('now', 30, 0);
    const i = input([earlier('a', 6, 0)]);
    const withOwn = { ...i, notes: [...i.notes.filter(j => j.jobId !== 'now'), { ...own.job, notes: [...own.job.notes] }],
      events: [...i.events, ...own.events] };
    expect(preselectStatus(withOwn)[0]).toMatchObject({ agreed: 6, decided: 6, jobs: 1, passes: false });
  });

  it('leaves preselectChoices identical to the old implementation on a randomized table', () => {
    let seed = 7;
    const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 16) % n; };
    let passing = 0;
    for (let k = 0; k < 300; k++) {
      const overrideOf = () => (rand(4) === 0 ? 'smaller-result' : 'keep-size') as 'keep-size' | 'smaller-result';
      const curOverride = overrideOf();
      const parts = Array.from({ length: rand(4) }, (_, j) => earlier(`e${j}`, rand(12), rand(2), rand(3) === 0 ? overrideOf() : curOverride));
      const cur = Array.from({ length: 1 + rand(4) }, (_, o) => note('now', o, rand(8) === 0 ? overrideOf() : curOverride));
      const heldRows = cur.map(n => held(n.ordinal, rand(6) === 0 ? { state: 'changed' } : {}));
      const i = { ...input(parts, cur, heldRows), switchOn: rand(10) !== 0 };
      const now = preselectChoices(i);
      expect(JSON.stringify(now)).toBe(JSON.stringify(oldPreselectChoices(i)));
      if (now.length) passing++;
    }
    // The table reaches both sides of the bar.
    expect(passing).toBeGreaterThan(10);
    expect(passing).toBeLessThan(290);
  });
});
