import { effectiveSpendCallOverageMicros } from '@/lib/automation/generalImage/spendLedgerProtocol';
import type { GeneralImageSpendLedgerSnapshot } from '@/lib/automation/generalImage/types';

/**
 * Why the spend record did not admit a model call. A shared allowance stops for good at its first call without a
 * confirmed charge (ADR 0177) while most of it may be unspent, so that stop has its own code: calling it "used up" is
 * untrue and points the person at the wrong step. It keeps that code when the charge is settled late or cleared, since
 * the allowance stays stopped for the same reason. A stop for a call that cost more than its hold keeps the budget code.
 */
export function modelAllowanceRefusal(assignment: Pick<GeneralImageSpendLedgerSnapshot, 'blocked' | 'unconfirmedMicros' | 'calls'>) {
  const unconfirmed = assignment.blocked && (assignment.unconfirmedMicros > 0
    || !assignment.calls.some(call => effectiveSpendCallOverageMicros(call) > 0));
  return { code: unconfirmed ? 'model-allowance-unconfirmed' : 'model-budget-exhausted' } as const;
}
