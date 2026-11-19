import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';
import { describe, expect, it } from 'vitest';
import { generalImageModelAllowanceCopy, generalImageAllowanceCopy } from './generalImageSetupCopy';
import { generalImageAssignmentCostDisclosure } from './generalImageCopy';

describe('engine allowance money', () => {
  it('formats the connection request estimate through the shared formatter', () => {
    expect(ENGINE_CONNECTION_COPY.estimate(null, 47_000)).toContain('$0.047');
  });
  it('uses the same formatter for both allowances and image disclosures', () => {
    expect(generalImageModelAllowanceCopy(1_000, 2_000_000)).toContain('$1.999 remaining');
    expect(generalImageAllowanceCopy(1_000, 2_000_000)).toContain('$1.999 remaining');
    expect(generalImageAssignmentCostDisclosure(1_000, 2_000_000, null)).toContain('$1.999 remains');
  });
});
