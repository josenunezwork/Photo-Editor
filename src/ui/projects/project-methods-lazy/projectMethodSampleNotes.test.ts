import { describe, expect, it } from 'vitest';
import { sharedSampleReason } from './projectMethodSampleNotes';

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
