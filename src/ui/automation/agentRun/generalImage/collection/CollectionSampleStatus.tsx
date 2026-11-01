import type { GeneralImageCollectionSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { isCollectionSampleSettled } from './collectionSampleUi';
import { COLLECTION_SAMPLE_COPY as COPY } from './collectionSampleCopy';

/** Persisted selection metadata explains the worker's choice without reconstructing previews or choosing a member. */
export function CollectionSampleStatus({ snapshot, selecting = false, requiresNewCollection = false }: Readonly<{
  snapshot: GeneralImageCollectionSnapshot; selecting?: boolean; requiresNewCollection?: boolean;
}>) {
  const policy = snapshot.manifest.canaryPolicy;
  if (policy?.kind !== 'sample-trial') return null;
  const parent = snapshot.parentReceipt?.selection;
  const selected = isCollectionSampleSettled(snapshot) && parent?.state === 'selected' ? parent.settlement : null;
  return <section aria-label={COPY.title} className="grid gap-2 rounded border border-border p-2"><h4 className="font-medium">{COPY.title}</h4>
    {selected ? <><p>{selected.selectionKind === 'first-eligible-fallback' ? COPY.sampledForFallback(policy.memberIds.length) : COPY.selectedFrom(policy.memberIds.length)}</p><p>{COPY.chosenCell(selected.chosenIndex)}</p>{selected.selectionKind === 'first-eligible-fallback' ? <p className="text-secondary">{COPY.fallback}</p> : null}<p className="whitespace-pre-wrap break-words text-secondary">{selected.reason}</p></> : <><p role="status">{selecting && !snapshot.stopped ? COPY.selecting : parent?.state === 'blocked' || snapshot.selection?.status === 'blocked' ? COPY.blocked : requiresNewCollection || snapshot.stopped ? COPY.interrupted : COPY.pending}</p>{!selecting ? <p className="text-secondary">{COPY.noRetry}</p> : null}<p className="text-secondary">{COPY.retained}</p></>}
    <p className="text-secondary">{COPY.coverage}</p><p className="text-secondary">{COPY.history}</p>
  </section>;
}
