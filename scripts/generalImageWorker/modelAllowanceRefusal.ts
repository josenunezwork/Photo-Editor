import type { GeneralImageSpendLedgerSnapshot } from '@/lib/automation/generalImage/types';

/**
 * Why the spend record did not admit a model call. A shared allowance stops at its first call without a confirmed
 * charge (ADR 0177) while most of it may be unspent, so that stop has its own code: calling it "used up" is untrue and
 * points the person at the wrong step. A stop for a call that cost more than its hold keeps the budget code.
 */
export function modelAllowanceRefusal(assignment: Pick<GeneralImageSpendLedgerSnapshot, 'blocked' | 'unconfirmedMicros'>) {
  return { code: assignment.blocked && assignment.unconfirmedMicros > 0 ? 'model-allowance-unconfirmed' : 'model-budget-exhausted' } as const;
}
