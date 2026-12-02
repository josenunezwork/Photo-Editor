import { describe, expect, it } from 'vitest';
import { canAutoRetryPaidImageFailure } from './paidActionDisclosure';

describe('paid image retry eligibility', () => {
  it('admits provider-documented zero-cost failures', () => {
    expect(canAutoRetryPaidImageFailure({ usageStatus: 'not-billed-provider-docs', chargedMicros: 0 })).toBe(true);
  });

  it('requires a new user-authorized hold after a charge or an ambiguous failure', () => {
    expect(canAutoRetryPaidImageFailure({ usageStatus: 'estimated-failed-no-image', chargedMicros: 33_600 })).toBe(false);
    expect(canAutoRetryPaidImageFailure({ usageStatus: 'no-charge-reported', chargedMicros: 0 })).toBe(false);
    expect(canAutoRetryPaidImageFailure({ usageStatus: 'not-billed-provider-docs', chargedMicros: 1 })).toBe(false);
    expect(canAutoRetryPaidImageFailure({ usageStatus: 'unavailable', chargedMicros: 0 })).toBe(false);
    expect(canAutoRetryPaidImageFailure(undefined)).toBe(false);
  });
});
