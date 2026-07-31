import { describe, expect, it } from 'vitest';

import { archiveResultSummary } from './projectArchiveResultModel';

describe('archiveResultSummary', () => {
  it('classifies complete, partial, and empty archive outcomes', () => {
    expect(archiveResultSummary(2, []).kind).toBe('complete');
    expect(archiveResultSummary(2, [{ title: 'Remote', reason: 'Not on this device.' }]).kind).toBe('partial');
    expect(archiveResultSummary(0, [{ title: 'Remote', reason: 'Not on this device.' }]).kind).toBe('empty');
  });
});
