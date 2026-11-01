import { generalImageModelMoney } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';
import { collectionRunSummary, type CollectionRunSummaryInput } from './collectionRunSummaryModel';
import { COLLECTION_RUN_SUMMARY_COPY as COPY } from './collectionRunSummaryCopy';
import { COLLECTION_COPY } from './collectionCopy';

export function CollectionRunSummary(props: Readonly<CollectionRunSummaryInput>) {
  const summary = collectionRunSummary(props);
  const counts = [
    { label: COPY.verified, value: COPY.verifiedCount(summary.verified, summary.imageEntries) },
    ...(summary.active === null ? [] : [{ label: COPY.active, value: COPY.photoCount(summary.active) }]),
    { label: COPY.unattempted, value: COPY.photoCount(summary.unattempted) },
    { label: COPY.exceptions, value: COPY.exceptionCounts(summary.needsRepair, summary.unresolved) },
    { label: COPY.delivered, value: COPY.photoCount(summary.written) },
    { label: COPY.awaitingDelivery, value: COPY.photoCount(summary.awaitingDelivery) },
    ...(summary.deliveryUncertain ? [{ label: COPY.uncertainDelivery, value: COPY.photoCount(summary.deliveryUncertain) }] : []),
    ...(summary.handoffRequested ? [{ label: COPY.handoff, value: COPY.photoCount(summary.handoffRequested) }] : []),
  ];
  const money = [{ label: COPY.accounted, value: summary.accounted.totalMicros }, { label: COPY.remaining, value: summary.remaining.totalMicros }, { label: COPY.original, value: summary.original.totalMicros }];
  const recipients = [
    { label: COPY.provider, value: summary.configured.provider },
    { label: COPY.critic, value: summary.configured.critic },
    { label: COPY.expert, value: summary.configured.expert },
    ...(summary.configured.routine ? [{ label: COPY.routine, value: summary.configured.routine }] : []),
    ...(summary.configured.numericProposal ? [{ label: COPY.numericProposal, value: summary.configured.numericProposal }] : []),
    ...(summary.configured.imageService ? [{ label: COPY.imageService, value: COPY.imageRecipient(summary.configured.imageService.provider, summary.configured.imageService.model) }] : []),
  ];
  return <section aria-label={COPY.title} className="grid gap-2 rounded border border-border bg-panel-raised p-3">
    <h4 className="font-medium">{COPY.title}</h4>
    <p role="status">{summary.status === 'history' ? COPY.history : COLLECTION_COPY.phases[summary.status]}</p>
    {summary.pauseReason ? <p className="text-secondary">{COLLECTION_COPY.pauses[summary.pauseReason]}</p> : null}
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">{counts.map(row => <div key={row.label} className="flex flex-wrap justify-between gap-x-2"><dt className="text-secondary">{row.label}</dt><dd className="tabular-nums">{row.value}</dd></div>)}</dl>
    <p className="text-secondary">{COPY.deliveryMeaning}</p>
    <dl className="grid gap-1 border-t border-border pt-2">{money.map(row => <div key={row.label} className="flex flex-wrap justify-between gap-x-2"><dt className="text-secondary">{row.label}</dt><dd className="tabular-nums">{generalImageModelMoney(row.value)}</dd></div>)}</dl>
    <p className="text-secondary">{COPY.moneyMeaning}</p>
    <details className="border-t border-border pt-1"><summary className="focus-ring min-h-11 cursor-pointer py-2">{COPY.configured}</summary><dl className="grid gap-1">{recipients.map(row => <div key={row.label} className="grid grid-cols-1 gap-x-2 sm:grid-cols-2"><dt className="text-secondary">{row.label}</dt><dd className="break-words">{row.value}</dd></div>)}</dl><p className="mt-2 text-secondary">{COPY.configuredMeaning}</p></details>
  </section>;
}
