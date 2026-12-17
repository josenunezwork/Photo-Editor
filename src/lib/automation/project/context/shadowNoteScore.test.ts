import { describe, expect, it } from 'vitest';
import type { ContextNoteV1, ContextOutcomeKind } from './contextTypes';
import { scoreShadowNotes, type ScoredDecisionInput } from './shadowNoteScore';

const note = (ordinal: number, holdReason: ContextNoteV1['holdReason'], wouldApply: ContextNoteV1['wouldApply'],
  recordedAt: number | null = 100, jobId = 'job-1') => ({
  jobId, ordinal, holdReason, wouldApply, ...(recordedAt === null ? {} : { recordedAt }),
  why: { sentence: 's', evidence: { outcome: 'original' as ContextOutcomeKind, reason: holdReason, photos: 1, runs: 1 } },
});
const decision = (ordinal: number, outcome: ContextOutcomeKind, at = 200, extra: Partial<ScoredDecisionInput> = {}): ScoredDecisionInput =>
  ({ jobId: 'job-1', ordinal, outcome, at, ...extra });

describe('scoreShadowNotes', () => {
  it('pins agreed, contrary, undecided and missed counts', () => {
    const notes = [
      note(0, 'low-contrast', 'original'), // agreed
      note(1, 'low-contrast', 'original'), // contrary
      note(2, 'low-contrast', 'omit'), // undecided
      note(3, 'no-subject', 'none'), // missed
      note(4, 'no-subject', 'none'), // quiet undecided
      note(5, 'no-subject', 'omit'), // agreed
    ];
    const s = scoreShadowNotes(notes, [
      decision(0, 'original'), decision(1, 'omit'), decision(3, 'original'), decision(5, 'omit'),
    ]);
    expect(s.total).toEqual({ notes: 6, fired: 4, agreed: 2, contrary: 1, undecided: 2, missed: 1, quietUndecided: 1, precision: 2 / 3 });
    expect(s.byHoldReason['low-contrast']).toMatchObject({ notes: 3, fired: 3, agreed: 1, contrary: 1, undecided: 1, missed: 0, precision: 0.5 });
    expect(s.byHoldReason['no-subject']).toMatchObject({ notes: 3, fired: 1, agreed: 1, contrary: 0, undecided: 1, missed: 1, precision: 1 });
    expect(s.byWouldApply.none).toMatchObject({ notes: 2, fired: 0, missed: 1, quietUndecided: 1, precision: null });
    expect(s.byWouldApply.original).toMatchObject({ notes: 2, agreed: 1, contrary: 1 });
  });

  it('does not count a decision made before or at the note, or one from another job or ordinal', () => {
    const s = scoreShadowNotes([note(0, 'low-contrast', 'original', 100)], [
      decision(0, 'original', 100), decision(0, 'original', 50), decision(1, 'original'),
      { ...decision(0, 'original'), jobId: 'job-2' },
    ]);
    expect(s.total).toMatchObject({ agreed: 0, undecided: 1 });
  });

  it('uses the latest later decision', () => {
    const s = scoreShadowNotes([note(0, 'low-contrast', 'original')], [decision(0, 'omit', 200), decision(0, 'original', 300)]);
    expect(s.total).toMatchObject({ agreed: 1, contrary: 0 });
  });

  it('counts a note with no recorded time, or a different document ref, as undecided never agreed', () => {
    const s = scoreShadowNotes([note(0, 'low-contrast', 'original', null), note(1, 'low-contrast', 'original')], [
      decision(0, 'original'),
      decision(1, 'original', 200, { documentRefId: 'a' }), decision(1, 'original', 210, { documentRefId: 'b' }),
    ]);
    expect(s.total).toMatchObject({ agreed: 0, undecided: 2 });
    expect(s.ambiguous).toBe(1);
  });

  it('gives zeros for no notes', () => {
    expect(scoreShadowNotes([], [decision(0, 'omit')]).total)
      .toEqual({ notes: 0, fired: 0, agreed: 0, contrary: 0, undecided: 0, missed: 0, quietUndecided: 0, precision: null });
  });
});
