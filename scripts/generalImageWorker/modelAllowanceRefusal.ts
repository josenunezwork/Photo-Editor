import { effectiveSpendCallOverageMicros } from '@/lib/automation/generalImage/spendLedgerProtocol';
import type { GeneralImageSpendLedgerSnapshot } from '@/lib/automation/generalImage/types';

export function modelAllowanceRefusal(assignment: Pick<GeneralImageSpendLedgerSnapshot, 'blocked' | 'unconfirmedMicros' | 'calls'>) {
  const unconfirmed = assignment.blocked && (assignment.unconfirmedMicros > 0
    || !assignment.calls.some(call => effectiveSpendCallOverageMicros(call) > 0));
  return { code: unconfirmed ? 'model-allowance-unconfirmed' : 'model-budget-exhausted' } as const;
}
