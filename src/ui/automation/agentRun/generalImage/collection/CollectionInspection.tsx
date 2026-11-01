import { COLLECTION_REVIEW_COPY as REVIEW_COPY } from './collectionReviewCopy';
import { useEffect, useState } from 'react';
import type { GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { CollectionBlobImage } from './CollectionBlobImage';
import { CollectionNumericRepairHistory } from './CollectionNumericRepairHistory';
import { collectionOutcomeReason } from './collectionOutcomeReason';
import { COLLECTION_COPY as COPY } from './collectionCopy';

export function CollectionInspection({ snapshot, item, store }: Readonly<{ snapshot: GeneralImageCollectionSnapshot; item: GeneralImageCollectionItemSnapshot; store: GeneralImageCollectionStorePort }>) {
  const [loaded, setLoaded] = useState<Readonly<{ snapshot: GeneralImageCollectionSnapshot; item: GeneralImageCollectionItemSnapshot; source: Blob | null; result: Blob | null }> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    void (async () => {
      const [latest] = await store.readPage({ fence: snapshot.fence, offset: item.member.index, limit: 1 });
      if (latest?.memberId !== item.memberId) throw new Error('stale');
      const request = { fence: snapshot.fence, memberId: latest.memberId, expectedRevision: latest.revision };
      const source = await store.readSource(request);
      const result = await store.readResult(request);
      if (source && !await store.isSourceCurrent(source) || result && !await store.isResultCurrent(result)) throw new Error('stale');
      if (!cancelled) setLoaded({ snapshot, item: latest, source: source?.png ?? null, result: result?.png ?? null });
    })().catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [snapshot, item, store]);
  const current = loaded?.snapshot === snapshot && loaded.item.memberId === item.memberId ? loaded : null;
  return <section aria-label={COPY.inspection} className="grid gap-2 rounded border border-border p-2"><h4 className="break-words font-medium">{item.name}</h4><p className="text-secondary">{current ? `${COPY.executionStates[current.item.executionState]} · ${COPY.deliveryStates[current.item.deliveryState]}` : COPY.loading}</p>
    {failed || current && !current.source && !current.result ? <p role="status">{COPY.retainedPreviewUnavailable}</p> : current ? <div className="grid gap-2 sm:grid-cols-2">{current.source ? <figure><figcaption>{COPY.original}</figcaption><CollectionBlobImage blob={current.source} alt={COPY.original} /></figure> : null}{current.result ? <figure><figcaption>{COPY.result}</figcaption><CollectionBlobImage blob={current.result} alt={COPY.result} /></figure> : null}</div> : <p role="status">{COPY.loading}</p>}
    {current && current.item.executionState === 'ready' && current.item.deliveryState === 'written' && current.item.result !== null && !current.result ? <p role="status" className="text-secondary">{REVIEW_COPY.fullSizeUnavailable}</p> : null}
    {current ? <CollectionNumericRepairHistory item={current.item} requirements={snapshot.manifest.visualRequirements} /> : null}
    {current?.item.reason ? <p className="whitespace-pre-wrap break-words text-secondary">{collectionOutcomeReason(current.item.reason)}</p> : null}
  </section>;
}
