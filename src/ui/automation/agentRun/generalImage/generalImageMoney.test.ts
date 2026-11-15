import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';
import { describe, expect, it } from 'vitest';
import { generalImageModelAllowanceCopy, generalImageAllowanceCopy } from './generalImageSetupCopy';
import { generalImageAssignmentCostDisclosure } from './generalImageCopy';

describe('engine allowance money', () => {
  it('rounds the connection request estimate up through the shared formatter', () => {
    expect(ENGINE_CONNECTION_COPY.estimate(null, 10_001)).toContain('$0.02');
  });
  it('uses the same rounding for both allowances and image disclosures', () => {
    expect(generalImageModelAllowanceCopy(1_000, 2_000_000)).toContain('$1.99 remaining');
    expect(generalImageAllowanceCopy(1_000, 2_000_000)).toContain('$1.99 remaining');
    expect(generalImageAssignmentCostDisclosure(1_000, 2_000_000, null)).toContain('$1.99 remains');
  });
});
