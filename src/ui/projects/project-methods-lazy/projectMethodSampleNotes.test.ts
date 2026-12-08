import { describe, expect, it } from 'vitest';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { sampleReadinessText, sharedSampleReason } from './projectMethodSampleNotes';

describe('sharedSampleReason', () => {
  it('names one reason when most shown photos share it', () => {
    expect(sharedSampleReason(['Busy.', 'Busy.', 'Busy.', null, 'Two products.'])).toEqual({ reason: 'Busy.', count: 3 });
  });
  it('keeps reasons on the tiles when they are mixed or few', () => {
    expect(sharedSampleReason(['Busy.', 'Busy.', null, null])).toBeNull();
    expect(sharedSampleReason(['Busy.', 'Busy.', 'Busy.', 'Two.', 'Two.', 'Two.', null])).toBeNull();
    expect(sharedSampleReason([])).toBeNull();
  });
});

describe('sampleReadinessText', () => {
  it('says only the count and what is needed to continue', () => {
    expect(sampleReadinessText(0, false, null)).toBe(COPY.sampleChosenOfMinimum(0));
    expect(sampleReadinessText(2, undefined, null)).toBe(COPY.sampleChosenOfMinimum(2));
    expect(sampleReadinessText(3, true, null)).toBe(COPY.sampleCount(3));
    expect(sampleReadinessText(3, false, null)).toBe(`${COPY.sampleCount(3)} ${COPY.sampleMinimum}`);
    expect(sampleReadinessText(6, false, null)).toBe(`${COPY.sampleCount(6)} ${COPY.sampleMaximum}`);
    expect(sampleReadinessText(2, false, 2)).toBe(`${COPY.sampleChosenOfMinimum(2)} ${COPY.sampleTooFewPassed(2)}`);
    expect(COPY.sampleChosenOfMinimum(0)).toBe('0 of 3 chosen.');
  });
});
