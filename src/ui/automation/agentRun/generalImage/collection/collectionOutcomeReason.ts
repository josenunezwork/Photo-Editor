import { COLLECTION_COPY as COPY } from './collectionCopy';

export function collectionOutcomeReason(reason: string): string {
  return reason === 'worker-ledger-not-authorized' ? COPY.workerLedgerBlocked : reason;
}
