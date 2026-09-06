import { describe, expect, it } from 'vitest';
import { CREATIVE_MAX_PROOF_BYTES_V1, creativePreservationAllocationBudgetV1 } from './regionalPreservationBudget';

describe('creative evidence peak memory admission precedes allocation', () => {
  it('accounts for raw carriers, copies, alpha readback and all mask scratch', () => {
    const float = creativePreservationAllocationBudgetV1(2000, 1500, 'rgba16f-float32', 0);
    expect(float).toEqual({ allowed: true, requiredBytes: 471_000_000, limitBytes: CREATIVE_MAX_PROOF_BYTES_V1 });
    expect(creativePreservationAllocationBudgetV1(2000, 1500, 'rgba8', 0).requiredBytes).toBe(147_000_000);
  });
  it('includes already-retained alternatives/scratch and refuses one byte above the ceiling', () => {
    const remaining = CREATIVE_MAX_PROOF_BYTES_V1 - 471_000_000;
    expect(creativePreservationAllocationBudgetV1(2000, 1500, 'rgba16f-float32', remaining).allowed).toBe(true);
    expect(creativePreservationAllocationBudgetV1(2000, 1500, 'rgba16f-float32', remaining + 1).allowed).toBe(false);
  });
  it('refuses more than3MP and unknown/invalid retained allocations without creating arrays', () => {
    expect(creativePreservationAllocationBudgetV1(2001, 1500, 'rgba16f-float32', 0).allowed).toBe(false);
    for (const bytes of [-1, NaN, Infinity, .5]) expect(creativePreservationAllocationBudgetV1(8, 4, 'rgba8', bytes).allowed).toBe(false);
    expect(creativePreservationAllocationBudgetV1(0, 4, 'rgba8', 0).allowed).toBe(false);
  });
});
