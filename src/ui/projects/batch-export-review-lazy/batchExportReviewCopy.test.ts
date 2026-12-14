import { describe, expect, it } from 'vitest';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

describe('Export Photos copy', () => {
  it('names the conflict choice and drops "Nothing extra" when it is the only thing set', () => {
    expect(COPY.moreOptionsSummary('Keep both', false, false)).toBe('If a name is taken: keep both');
    expect(COPY.moreOptionsSummary('Keep both', true, true)).toBe('If a name is taken: keep both · List (CSV) and audit (CSV)');
    expect(COPY.moreOptionsSummary(null, false, false)).toBe('Nothing extra');
  });
  it('splits the size-limit help into two short sentences', () => {
    expect(COPY.fileSize.help).toBe('Lowers quality, then size (never below 1000 px on the short side). Photos that still don’t fit are listed when the export ends.');
  });
});
