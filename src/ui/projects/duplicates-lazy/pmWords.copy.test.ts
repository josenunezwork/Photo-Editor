import { describe, expect, it } from 'vitest';
import { PROJECT_DUPLICATE_COPY } from './projectDuplicateCopy';
import { PRODUCT_FAMILY_COPY } from '@/ui/projects/families-lazy/productFamilyCopy';
import { VERSION_REVIEW_COPY } from '@/ui/projects/version-review-lazy/versionReviewCopy';
import { PROJECT_PRODUCT_LIST_COPY } from '@/ui/projects/organization-lazy/projectProductListCopy';
import { SOURCE_RECOVERY_COPY } from '@/ui/projects/source-recovery-lazy/sourceRecoveryCopy';

describe('project screen words stay short', () => {
  it('keeps the shortened lines short', () => {
    const lines = [
      PROJECT_DUPLICATE_COPY.checking(1, 2), PROJECT_DUPLICATE_COPY.review,
      PRODUCT_FAMILY_COPY.looseHint, PRODUCT_FAMILY_COPY.framingSize, PRODUCT_FAMILY_COPY.failedCorrection,
      VERSION_REVIEW_COPY.fitted, VERSION_REVIEW_COPY.panHint, VERSION_REVIEW_COPY.loading, VERSION_REVIEW_COPY.oversize,
      PROJECT_PRODUCT_LIST_COPY.description, PROJECT_PRODUCT_LIST_COPY.matching, PROJECT_PRODUCT_LIST_COPY.saveConflict,
    ];
    for (const line of lines) expect(line.split(/\s+/).length).toBeLessThanOrEqual(24);
    expect(VERSION_REVIEW_COPY.fitted.length).toBeLessThanOrEqual(90);
    expect(PRODUCT_FAMILY_COPY.looseHint.length).toBeLessThanOrEqual(75);
    expect(PROJECT_DUPLICATE_COPY.checking(3, 10)).toBe('Checking photos… 3 of 10');
  });
  it('keeps the lost-or-overwritten warnings in full', () => {
    expect(VERSION_REVIEW_COPY.actionNotice).toContain('replaces the current version');
    expect(VERSION_REVIEW_COPY.originalNotice).toContain('No copy of the original is stored');
    expect(SOURCE_RECOVERY_COPY.uncertain).toContain('Do not download this source again');
    expect(SOURCE_RECOVERY_COPY.description).toContain('not a frozen Cloud revision');
  });
});
