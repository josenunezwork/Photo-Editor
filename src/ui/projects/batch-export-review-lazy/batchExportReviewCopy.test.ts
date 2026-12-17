import { describe, expect, it } from 'vitest';
import { FILE_SIZE_MIN_SHORT_EDGE_PX } from '@/lib/library/batchExportFileSize';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

describe('Export Photos copy', () => {
  it('names the conflict choice and drops "Nothing extra" when it is the only thing set', () => {
    expect(COPY.moreOptionsSummary('Keep both', false, false)).toBe('If a name is taken: keep both');
    expect(COPY.moreOptionsSummary('Keep both', true, true)).toBe('If a name is taken: keep both · List (CSV) and audit (CSV)');
    expect(COPY.moreOptionsSummary(null, false, false)).toBe('Nothing extra');
  });
  it('splits the size-limit help into two short sentences and names the real size floor', () => {
    const sentences = COPY.fileSize.help.split(/(?<=\.)\s+/u);
    expect(sentences).toHaveLength(2);
    expect(sentences[0]).toContain(`${FILE_SIZE_MIN_SHORT_EDGE_PX.toString()} px`);
  });
});
