import type { GeneralImageCollectionExecutionState, GeneralImageCollectionDeliveryState } from '@/lib/automation/generalImage/collection/collectionTypes';
import { COLLECTION_COPY as COPY } from './collectionCopy';

export function CollectionCounts({ execution, delivery, sourceRequired, active = 0 }: Readonly<{
  execution: Readonly<Partial<Record<GeneralImageCollectionExecutionState, number>>>;
  delivery: Readonly<Partial<Record<GeneralImageCollectionDeliveryState, number>>>;
  sourceRequired: number; active?: number;
}>) {
  return <section className="grid gap-2"><p className="text-secondary">{COPY.executionMeaning}</p>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><section aria-label={COPY.execution}><h4 className="font-medium">{COPY.execution}</h4><dl>{active ? <div className="flex justify-between gap-2"><dt>{COPY.active}</dt><dd className="tabular-nums">{COPY.count(active)}</dd></div> : null}{(Object.keys(COPY.executionStates) as GeneralImageCollectionExecutionState[]).filter(state => (execution[state] ?? 0) > 0 || state === 'ready').map(state => <div key={state} className="flex justify-between gap-2"><dt>{COPY.executionStates[state]}</dt><dd className="tabular-nums">{COPY.count(execution[state] ?? 0)}</dd></div>)}{sourceRequired ? <div className="flex justify-between gap-2"><dt>{COPY.sourceRequired}</dt><dd className="tabular-nums">{COPY.count(sourceRequired)}</dd></div> : null}</dl></section>
      <section aria-label={COPY.delivery}><h4 className="font-medium">{COPY.delivery}</h4><dl>{(Object.keys(COPY.deliveryStates) as GeneralImageCollectionDeliveryState[]).filter(state => (delivery[state] ?? 0) > 0 || state === 'written').map(state => <div key={state} className="flex justify-between gap-2"><dt>{COPY.deliveryStates[state]}</dt><dd className="tabular-nums">{COPY.count(delivery[state] ?? 0)}</dd></div>)}</dl></section></div>
    <p className="text-secondary">{COPY.noFalseCompletion}</p>
  </section>;
}
