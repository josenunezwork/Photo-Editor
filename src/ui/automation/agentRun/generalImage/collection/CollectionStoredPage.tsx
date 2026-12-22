import { COLLECTION_EDITION_COPY as EDITION_COPY } from './collectionEditionCopy';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { CollectionReviewGrid } from './CollectionReviewGrid';
import { COLLECTION_REVIEW_COPY as REVIEW_COPY } from './collectionReviewCopy';
import { useEffect, useState } from 'react';
import type { GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { useCollectionReviewPage } from './useCollectionReviewPage';
import { CollectionNumericRepairHistory } from './CollectionNumericRepairHistory';
import { collectionOutcomeReason } from './collectionOutcomeReason';
import { COLLECTION_COPY as COPY } from './collectionCopy';

export function CollectionStoredPage({ snapshot, store, busy, onInspect, onDownload, onRetry, onReconcile, onEditIndividually, selectedReplacements, onSelectReplacement }: Readonly<{
  selectedReplacements?: readonly string[]; onSelectReplacement?: (item: GeneralImageCollectionItemSnapshot, selected: boolean) => void;
  onEditIndividually?: (item: GeneralImageCollectionItemSnapshot) => void;
  snapshot: GeneralImageCollectionSnapshot; store: GeneralImageCollectionStorePort; busy: boolean;
  onInspect: (item: GeneralImageCollectionItemSnapshot) => void; onDownload: (item: GeneralImageCollectionItemSnapshot) => void; onRetry: (item: GeneralImageCollectionItemSnapshot) => void; onReconcile: (item: GeneralImageCollectionItemSnapshot) => void;
}>) {
  const [mode, setMode] = useState<'before' | 'after'>('after');
  const [page, setPage] = useState(0);
  const { items: current, previews, failed, refreshing } = useCollectionReviewPage(snapshot, store, page);
  const pages = Math.max(1, Math.ceil(snapshot.counts.total / 25));
  useEffect(() => { setPage(0); }, [snapshot.fence.collectionId]);
  useEffect(() => { if (page >= pages) setPage(pages - 1); }, [page, pages]);
  return <section aria-label={COPY.results} aria-busy={refreshing} className="grid gap-2"><h4 className="font-medium">{COPY.results}</h4><div role="group" aria-label={REVIEW_COPY.mode} className="flex gap-2">{(['before', 'after'] as const).map(value => <button key={value} type="button" className={`btn btn-ghost focus-ring mo-press inline-flex h-7 items-center rounded px-3 text-[12px] font-medium [@media(pointer:coarse)]:min-h-11 transition-colors duration-150 ease-pro ${mode === value ? 'bg-accent-surface-strong text-primary' : 'bg-transparent text-secondary hover:bg-button-fill hover:text-primary'}`} aria-pressed={mode === value} onClick={() => setMode(value)}>{value === 'before' ? REVIEW_COPY.before : REVIEW_COPY.after}</button>)}</div>
    {failed ? <p role="status">{COPY.error}</p> : refreshing && current ? <p role="status">{COPY.refreshingRows}</p> : null}
    {current ? <CollectionReviewGrid items={current} previews={previews} mode={mode} renderDetails={item => <><p className="break-words">{item.name}</p><p className="text-secondary">{COPY.executionStates[item.executionState]} · {COPY.deliveryStates[item.deliveryState]}</p>{item.member.kind === 'image' && item.member.duplicateOfMemberId ? <p className="text-secondary">{COPY.duplicateMeaning}</p> : null}{item.sourceRequired && item.reason !== 'worker-ledger-not-authorized' ? <p className="text-secondary">{COPY.sourceRequired}</p> : null}{item.reason ? <p className="whitespace-pre-wrap break-words text-secondary">{collectionOutcomeReason(item.reason)}</p> : null}<CollectionNumericRepairHistory item={item} requirements={snapshot.manifest.visualRequirements} /><div className="flex flex-wrap gap-2">{onSelectReplacement && item.executionState === 'ready' && item.result ? <Checkbox rowClassName="min-h-11" disabled={busy} checked={selectedReplacements?.includes(item.memberId) ?? false} onChange={event => onSelectReplacement(item, event.target.checked)} label={EDITION_COPY.selectReplacement(item.name)} /> : null}<button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => onInspect(item)}>{COPY.inspect(item.name)}</button>{item.deliveryState === 'write-intent' || item.deliveryState === 'delivery-uncertain' ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={busy} onClick={() => onReconcile(item)}>{COPY.checkPreviousWrite}</button> : null}{item.deliveryState === 'delivery-uncertain' ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={busy} onClick={() => onRetry(item)}>{COPY.retryDelivery}</button> : null}{item.executionState === 'ready' && item.deliveryState !== 'written' ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={busy} onClick={() => onDownload(item)}>{COPY.download}</button> : null}{onEditIndividually && !busy && snapshot.counts.active === 0 && item.member.kind === 'image' && (item.executionState === 'needs-repair' || item.executionState === 'unresolved') ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => onEditIndividually(item)}>{REVIEW_COPY.editIndividually}</button> : null}</div></>} /> : refreshing ? <p role="status">{COPY.loading}</p> : null}
    <nav aria-label={COPY.results} className="flex flex-wrap items-center gap-2"><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={page === 0} onClick={() => setPage(page - 1)}>{COPY.previous}</button><span role="status" className="tabular-nums text-secondary">{COPY.page(page + 1, pages)}</span><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{COPY.next}</button></nav>
  </section>;
}
