import { describe, expect, it } from 'vitest';
import { generalImageModelAllowanceCopy, generalImageAllowanceCopy } from './generalImageSetupCopy';
import { generalImageAssignmentCostDisclosure } from './generalImageCopy';

describe('engine allowance money', () => {
  it('uses the same rounding for both allowances and image disclosures', () => {
    expect(generalImageModelAllowanceCopy(1_000, 2_000_000)).toContain('$1.99 remaining');
    expect(generalImageAllowanceCopy(1_000, 2_000_000)).toContain('$1.99 remaining');
    expect(generalImageAssignmentCostDisclosure(1_000, 2_000_000, null)).toContain('$1.99 remains');
  });
});
