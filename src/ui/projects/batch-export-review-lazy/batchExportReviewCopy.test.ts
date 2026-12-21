import { describe, expect, it } from 'vitest';
import { FILE_SIZE_MIN_SHORT_EDGE_PX } from '@/lib/library/batchExportFileSize';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

describe('Export Photos copy', () => {
  it('names the conflict choice and drops "Nothing extra" when it is the only thing set', () => {
    expect(COPY.moreOptionsSummary('Keep both', false, false)).toBe('If a file is already there: keep both');
    expect(COPY.moreOptionsSummary('Keep both', true, true)).toBe('If a file is already there: keep both · List (CSV) and audit (CSV)');
    expect(COPY.moreOptionsSummary(null, false, false)).toBe('Nothing extra');
  });
  it('splits the size-limit help into two short sentences and names the real size floor', () => {
    const sentences = COPY.fileSize.help.split(/(?<=\.)\s+/u);
    expect(sentences).toHaveLength(2);
    expect(sentences[0]).toContain(`${FILE_SIZE_MIN_SHORT_EDGE_PX.toString()} px`);
  });
});

describe('naming words', () => {
  it('says File names above Pattern, and one name for the preview and for "file name"', () => {
    expect(COPY.namingLabel).toBe('File names');
    expect(COPY.template.label).toBe('Pattern');
    expect([COPY.previewLabel, COPY.template.firstNames, COPY.folderTemplate.firstPaths]).toEqual(['File name preview', 'File name preview', 'File name preview']);
    expect(COPY.prefixPlaceholder).toBe('Text before each name');
    expect(COPY.suffixLabel).toBe('Text after each name (optional)');
    expect(COPY.zipFileNameTooLong).toBe('The file name is too long for the ZIP.');
    expect(COPY.namingLabel).not.toContain('pattern');
  });
});
