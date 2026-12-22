import { describe, expect, it } from 'vitest';
import type { ContextHoldReason, ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { askProjectNextStep, type AskProjectNextStepInput } from './askProjectNextStepModel';
import { ASK_PROJECT_NEXT_STEP_COPY } from './askProjectNextStepCopy';

const note = (ordinal: number, holdReason: ContextHoldReason, jobId = 'job-1'): ContextNoteV1 => ({
  jobId, ordinal, holdReason, wouldApply: 'none',
  why: { sentence: '', evidence: { outcome: 'keep-size', reason: holdReason, photos: 0, runs: 0 } },
} as ContextNoteV1);

const SIZE = 'source-enlargement-required' as const;
const base = (over: Partial<AskProjectNextStepInput> = {}): AskProjectNextStepInput => ({
  kept: true, undone: false, link: { projectId: 'p', refId: 'r2' }, jobId: 'job-1', heldOrdinal: 2,
  notes: [note(0, SIZE), note(1, SIZE), note(2, SIZE), note(3, SIZE), note(4, SIZE), note(5, 'not-separated')],
  settledOrdinals: new Set(), ...over,
});

describe('askProjectNextStep', () => {

  it('leaves out settled ordinals (a decision, a fix) and an unrelated reason', () => {
    // Ordinal 1 has a Review decision, ordinal 3 a fix; ordinal 5 is held for the cutout, not size.
    const step = askProjectNextStep(base({ settledOrdinals: new Set([1, 3]) }));
    expect(step?.remaining).toBe(2);
    expect(step?.label).toBe('2 more photos in this run need you for size.');
  });

  it('does not count notes from another run', () => {
    const step = askProjectNextStep(base({ notes: [note(2, SIZE), note(0, SIZE, 'job-2'), note(1, SIZE, 'job-2')] }));
    expect(step?.remaining).toBe(0);
  });

  it.each([
    ['not kept', { kept: false }],
    ['undone', { undone: true }],
    ['not a project photo', { link: null }],
    ['no run took it', { jobId: null, heldOrdinal: null }],
    ['not held in that run', { heldOrdinal: 9 }],
  ] as const)('is null when %s', (_name, over) => {
    expect(askProjectNextStep(base(over as Partial<AskProjectNextStepInput>))).toBeNull();
  });
});

describe('the repeat offer words', () => {
  it('is a short one-line button, singular for one photo, and names the Image Engine when it may send photos', () => {
    expect(ASK_PROJECT_NEXT_STEP_COPY.repeat(3, false)).toBe('Try the Same on 3 Photos');
    expect(ASK_PROJECT_NEXT_STEP_COPY.repeat(1, false)).toBe('Try the Same on 1 Photo');
    expect(ASK_PROJECT_NEXT_STEP_COPY.repeat(3, true)).toBe('Try the Same on 3 Photos with the Image Engine…');
    expect(ASK_PROJECT_NEXT_STEP_COPY.repeat(1, true)).toBe('Try the Same on 1 Photo with the Image Engine…');
  });
});
