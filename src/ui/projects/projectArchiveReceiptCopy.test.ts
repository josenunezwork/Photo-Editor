import { describe, expect, it } from 'vitest';
import { projectArchiveCountSummary } from './projectArchiveReceiptCopy';

describe('projectArchiveCountSummary', () => {
  it('names the skipped photos only when there are some', () => {
    expect(projectArchiveCountSummary('6 photos', '2 photos', 2)).toBe('This backup includes 6 photos and skips 2 photos.');
    expect(projectArchiveCountSummary('6 photos', '0 photos', 0)).toBe('This backup includes all 6 photos.');
    expect(projectArchiveCountSummary('1 photo', '0 photos', 0)).toBe('This backup includes 1 photo.');
  });
});
