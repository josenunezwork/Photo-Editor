import { GENERAL_IMAGE_COLLECTION_LIMITS } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { GeneralImageCollectionSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { generalImageModelMoney } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';
import { COLLECTION_COPY as COPY } from './collectionCopy';
import { COLLECTION_RUN_SUMMARY_COPY as SUMMARY_COPY } from './collectionRunSummaryCopy';

export function CollectionAllowance({ snapshot }: Readonly<{ snapshot: GeneralImageCollectionSnapshot }>) {
  const rows = [{ label: COPY.allowanceCeilings, value: snapshot.manifest.budgets }, { label: COPY.allowanceRetained, value: snapshot.retainedBudget }, { label: SUMMARY_COPY.accounted, value: snapshot.heldBudget }, { label: COPY.allowanceRemaining, value: snapshot.remainingBudget }];
  return <section aria-label={COPY.allowanceCeilings} className="grid gap-2 rounded bg-panel-raised p-3"><dl className="grid gap-2">{rows.map(row => <div key={row.label}><dt className="font-medium">{row.label}</dt><dd className="tabular-nums text-secondary">{COPY.allowanceAmounts(generalImageModelMoney(row.value.modelMicros, row.label === COPY.allowanceRemaining ? 'left' : 'cost'), generalImageModelMoney(row.value.imageMicros, row.label === COPY.allowanceRemaining ? 'left' : 'cost'), generalImageModelMoney(row.value.totalMicros, row.label === COPY.allowanceRemaining ? 'left' : 'cost'))}</dd></div>)}</dl><p className="text-secondary">{COPY.allowanceMeaning}</p><p aria-live="polite" className="tabular-nums text-secondary">{COPY.parallelAllowanceStatus(snapshot.counts.active, snapshot.parentReceipt?.continued ? GENERAL_IMAGE_COLLECTION_LIMITS.activeItems : 1)}</p></section>;
}
