import { describe, expect, it } from 'vitest';
import {
  formatGeneralImagePaidCost,
  formatPendingPaidActionDisclosure,
  generalImageAllowanceInsufficientReason,
  generalImagePaidHoldSummary,
  generalImageQuestionTimeLeft,
  generalImageServiceHoldCopy,
  generalImageStopNotice,
  GENERAL_IMAGE_COPY,
} from './generalImageCopy';
import { formatSendCardPaidHoldDisclosure, pendingPaidActionSummary } from './generalImagePaidDisclosure';

describe('follow-up hold line', () => {
  it('joins a capitalised summary in lowercase after the middle dot', () => {
    expect(GENERAL_IMAGE_COPY.possibleFollowupHold('Never more than $1.50')).toBe('If the image service runs · never more than $1.50');
    expect(GENERAL_IMAGE_COPY.possibleFollowupHold(generalImagePaidHoldSummary(3, 1_500_000))).toBe('If the image service runs · 3 images · never more than $4.50');
  });
});

describe('one paid-cost formatter', () => {
  it('says the usual cost and the most it can cost, in that order', () => {
    expect(formatGeneralImagePaidCost({ capMicros: 1_500_000, typicalMicros: 130_000 })).toBe('About $0.13 · never more than $1.50');
    expect(formatGeneralImagePaidCost({ capMicros: 1_500_000 })).toBe('Never more than $1.50');
    expect(formatGeneralImagePaidCost({ capMicros: 4_500_000, typicalMicros: 130_000, images: 3 })).toBe('3 images · about $0.39 · never more than $4.50');
    expect(formatGeneralImagePaidCost({ capMicros: 1_700_000, typicalMicros: 130_000, tries: 2 })).toBe('Up to 2 tries · about $0.13 · never more than $1.70');
    expect(formatGeneralImagePaidCost({ capMicros: 1_500_000, tries: 1 })).toBe('1 try · never more than $1.50');
    expect(formatGeneralImagePaidCost({ capMicros: 0 })).toBeNull();
  });

  it('never shows "about" above the cap', () => {
    expect(formatGeneralImagePaidCost({ capMicros: 100_000, typicalMicros: 130_000 })).toBe('About $0.10 · never more than $0.10');
  });

  it('every face-of-control money line is worded by it and never says held', () => {
    const lines = [
      generalImagePaidHoldSummary(1, 1_500_000),
      generalImagePaidHoldSummary(3, 1_500_000, 50_000),
      formatPendingPaidActionDisclosure({ images: 1, heldMicros: 1_700_000, tries: 2 }, 50_000),
      formatPendingPaidActionDisclosure({ images: 1, heldMicros: 1_500_000, tries: 1 }),
      formatSendCardPaidHoldDisclosure(generalImagePaidHoldSummary(1, 150_000, 40_000), 500_000),
      pendingPaidActionSummary({ entry: 'start', allowImageServices: true, perImageMicros: 1_500_000, view: null, remainingAllowanceMicros: 2_000_000 }, 130_000),
      generalImageServiceHoldCopy({ provider: 'gemini', model: 'm', maxCostMicrosPerCall: 1_500_000, executionRevision: 'r' }, 50_000),
      generalImageAllowanceInsufficientReason(1_000_000, 1_000_000, 1_500_000),
    ];
    for (const line of lines) {
      expect(line).toBeTruthy();
      expect(line).not.toMatch(/\bheld\b/iu);
    }
    expect(lines[0]).toBe('Never more than $1.50');
    expect(lines[4]).toBe('About $0.04 · never more than $0.15 · $0.50 left');
    expect(lines[5]).toBe('About $0.13 · never more than $1.50');
  });
});

describe('question and stop notices', () => {
  const base = { phase: 'needs-input' as const, question: { text: 'Which sign?', options: [] }, goal: 'Remove the sign', intentRevision: 2, step: 4 };
  it('announces a waiting question and a failed or expired task, never a Stop the person pressed', () => {
    expect(generalImageStopNotice(base)).toEqual({ kind: 'question', id: '2:4:Which sign?', request: 'Remove the sign' });
    expect(generalImageStopNotice({ ...base, phase: 'failed', question: null })).toEqual({ kind: 'stopped', id: 'failed:2:4', request: 'Remove the sign', reason: 'could not finish' });
    expect(generalImageStopNotice({ ...base, phase: 'expired', question: null })?.reason).toBe('time limit reached');
    expect(generalImageStopNotice({ ...base, phase: 'stopped', question: null })).toBeNull();
    expect(generalImageStopNotice({ ...base, phase: 'ready', question: null })).toBeNull();
  });

  it('shows the time left on the question card', () => {
    expect(generalImageQuestionTimeLeft(5 * 60_000 + 30_000)).toBe('About 5 minutes left to answer.');
    expect(generalImageQuestionTimeLeft(61_000)).toBe('About 1 minute left to answer.');
    expect(generalImageQuestionTimeLeft(30_000)).toBe('Less than a minute left to answer.');
    expect(generalImageQuestionTimeLeft(0)).toBe('The time limit has been reached.');
  });
});
