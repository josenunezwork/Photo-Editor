import { useEffect, useState } from 'react';
import type { GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { sameCollectionUiContext } from './collectionCurrentness';
import { CollectionNumericRepairHistory } from './CollectionNumericRepairHistory';
import { collectionOutcomeReason } from './collectionOutcomeReason';
import { COLLECTION_COPY as COPY } from './collectionCopy';

export function CollectionStoredPage({ snapshot, store, busy, onInspect, onDownload, onRetry, onReconcile }: Readonly<{
  snapshot: GeneralImageCollectionSnapshot; store: GeneralImageCollectionStorePort; busy: boolean;
  onInspect: (item: GeneralImageCollectionItemSnapshot) => void; onDownload: (item: GeneralImageCollectionItemSnapshot) => void; onRetry: (item: GeneralImageCollectionItemSnapshot) => void; onReconcile: (item: GeneralImageCollectionItemSnapshot) => void;
}>) {
  const [page, setPage] = useState(0);
  const [loaded, setLoaded] = useState<Readonly<{ snapshot: GeneralImageCollectionSnapshot; page: number; items: readonly GeneralImageCollectionItemSnapshot[] }> | null>(null);
  const [failed, setFailed] = useState(false);
  const pages = Math.max(1, Math.ceil(snapshot.counts.total / 25));
  const current = loaded && sameCollectionUiContext(loaded.snapshot, snapshot) && loaded.page === page ? loaded.items : null;
  const refreshing = !loaded || loaded.snapshot !== snapshot || loaded.page !== page;
  useEffect(() => { setPage(0); }, [snapshot.fence.collectionId]);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    void store.readPage({ fence: snapshot.fence, offset: page * 25, limit: 25 }).then(items => { if (!cancelled) setLoaded({ snapshot, page, items }); }, () => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [page, snapshot, store]);
  return <section aria-label={COPY.results} aria-busy={refreshing} className="grid gap-2"><h4 className="font-medium">{COPY.results}</h4>
    {failed ? <p role="status">{COPY.error}</p> : refreshing && current ? <p role="status">{COPY.refreshingRows}</p> : null}
    {current ? <ul className="grid gap-2">{current.map(item => <li key={item.memberId} className="grid gap-1 rounded border border-border p-2"><p className="break-words">{item.name}</p><p className="text-secondary">{COPY.executionStates[item.executionState]} · {COPY.deliveryStates[item.deliveryState]}</p>{item.member.kind === 'image' && item.member.duplicateOfMemberId ? <p className="text-secondary">{COPY.duplicateMeaning}</p> : null}{item.sourceRequired && item.reason !== 'worker-ledger-not-authorized' ? <p className="text-secondary">{COPY.sourceRequired}</p> : null}{item.reason ? <p className="whitespace-pre-wrap break-words text-secondary">{collectionOutcomeReason(item.reason)}</p> : null}<CollectionNumericRepairHistory item={item} requirements={snapshot.manifest.visualRequirements} /><div className="flex flex-wrap gap-2"><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => onInspect(item)}>{COPY.inspect(item.name)}</button>{item.deliveryState === 'write-intent' || item.deliveryState === 'delivery-uncertain' ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={busy} onClick={() => onReconcile(item)}>{COPY.checkPreviousWrite}</button> : null}{item.deliveryState === 'delivery-uncertain' ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={busy} onClick={() => onRetry(item)}>{COPY.retryDelivery}</button> : null}{item.executionState === 'ready' && item.deliveryState !== 'written' ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={busy} onClick={() => onDownload(item)}>{COPY.download}</button> : null}</div></li>)}</ul> : <p role="status">{COPY.loading}</p>}
    <nav aria-label={COPY.results} className="flex flex-wrap items-center gap-2"><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={page === 0} onClick={() => setPage(page - 1)}>{COPY.previous}</button><span role="status">{COPY.page(page + 1, pages)}</span><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{COPY.next}</button></nav>
  </section>;
}
