import { describe, expect, it } from 'vitest';
import type { ContextHoldReason, ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { askProjectNextStep, type AskProjectNextStepInput } from './askProjectNextStepModel';
import { ASK_PROJECT_NEXT_STEP_COPY, askProjectHoldPhrase } from './askProjectNextStepCopy';
import { holdReasonPhrase } from '@/lib/automation/project/context/contextWhyCopy';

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
  it('counts the other photos held for the same reason in the same run', () => {
    expect(askProjectNextStep(base())).toEqual({
      label: '4 more photos in this run need you for size.', jobId: 'job-1', remaining: 4, reason: SIZE,
    });
  });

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

  it('says it was the last one when nothing else is held for that reason', () => {
    const step = askProjectNextStep(base({ settledOrdinals: new Set([0, 1, 3, 4]) }));
    expect(step).toEqual({ label: 'That was the last photo that needed you for size in this run.', jobId: 'job-1', remaining: 0, reason: SIZE });
  });

  it('uses the singular for one more photo', () => {
    expect(askProjectNextStep(base({ settledOrdinals: new Set([0, 1, 3]) }))?.label).toBe('1 more photo in this run needs you for size.');
  });

  it('counts nothing for an unknown reason', () => {
    const step = askProjectNextStep(base({ notes: [note(2, 'unknown'), note(3, 'unknown')] }));
    expect(step).toEqual({ label: ASK_PROJECT_NEXT_STEP_COPY.unknown, jobId: 'job-1', remaining: null, reason: 'unknown' });
  });

  it.each([
    ['product-body-altered', 'a change to the product itself'],
    ['method-check-failed', 'a look step that did not pass'],
    ['failed-checks', 'a result that did not pass its checks'],
  ] as const)('names the check reason %s in its own words', (reason, words) => {
    expect(askProjectHoldPhrase(reason)).toBe(words);
    expect(askProjectHoldPhrase(reason)).toBe(holdReasonPhrase(reason));
    expect(askProjectNextStep(base({ notes: [note(2, reason), note(3, reason)] }))?.label).toBe(`1 more photo in this run needs you for ${words}.`);
  });

  it('names a reason with no plain name as the same reason', () => {
    const step = askProjectNextStep(base({ notes: [note(2, 'duplicate-helper'), note(3, 'duplicate-helper')] }));
    expect(step?.label).toBe('1 more photo in this run needs you for the same reason.');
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

  it('says the count above the button without "in this run"', () => {
    expect(ASK_PROJECT_NEXT_STEP_COPY.more(3, 'size', false)).toBe('3 more photos need you for size.');
    expect(ASK_PROJECT_NEXT_STEP_COPY.more(1, null, false)).toBe('1 more photo needs you for the same reason.');
    expect(ASK_PROJECT_NEXT_STEP_COPY.sameReason('size')).toBe('Same reason: size.');
    expect(ASK_PROJECT_NEXT_STEP_COPY.sameReason(null)).toBe('Same reason as this photo.');
  });
});
