import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { RefreshCw } from 'lucide-react';

import { interactiveRunCheckpointJournalNeedsReview } from '@/ui/automation/jobs/interactiveRunCheckpointReview';
import { INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY } from '@/ui/automation/jobs/interactiveRunCheckpointReviewCopy';
import {
  interactiveRunCheckpointCaptureSummary,
  interactiveRunCheckpointCounterSummary,
  interactiveRunCheckpointDeleteSummary,
  interactiveRunCheckpointJournalPosition,
  interactiveRunCheckpointJournalSummary,
  interactiveRunCheckpointKindLabel,
  interactiveRunCheckpointOperationLabel,
  interactiveRunCheckpointOutcomeLabel,
  interactiveRunCheckpointPrerequisites,
  interactiveRunCheckpointRevisionText,
  interactiveRunCheckpointSettlementLabel,
} from './interactiveRunCheckpointLabels';
import { BusyMark } from '@/ui/primitives/BusyMark';
import type { InteractiveRunCheckpointReviewState } from '@/ui/automation/jobs/useInteractiveRunCheckpointReview';
import { RunReviewDialog } from '@/ui/automation/jobs/RunReviewDialog';

interface InteractiveRunCheckpointReviewProps {
  readonly review: InteractiveRunCheckpointReviewState | null;
  readonly stale: boolean;
  readonly onClose: () => void;
  readonly onRefresh: () => void;
  readonly onRestoreFocus: () => void;
  readonly onBeginDelete: () => void;
  readonly onCancelDelete: () => void;
  readonly onConfirmDelete: () => void;
}

const CONTROL_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex min-h-8 items-center justify-center gap-2 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

/** Presents bounded checkpoint evidence and explicit deletion. */
export function InteractiveRunCheckpointReview({
  review, stale, onClose, onRefresh, onRestoreFocus,
  onBeginDelete, onCancelDelete, onConfirmDelete,
}: InteractiveRunCheckpointReviewProps) {
  const copy = INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY;
  const deletionRegionRef = useRef<HTMLElement | null>(null);
  const deletionFocusRef = useRef<Readonly<{ jobId: string; digest: string; trigger: WeakRef<HTMLButtonElement> }> | null>(null);
  const [needsReview, setNeedsReview] = useState(false);
  useEffect(() => { setNeedsReview(false); deletionFocusRef.current = null; }, [review?.jobId]);
  const snapshot = review?.snapshot;
  const rows = useMemo(() => snapshot?.journal.filter((row) => !needsReview || interactiveRunCheckpointJournalNeedsReview(row)) ?? [],
    [needsReview, snapshot]);
  const deletion = review?.deletion;
  const busy = Boolean(review?.loading || deletion?.status === 'pending');
  const deletionFeedback = deletion ? ({ confirm: null, pending: copy.deleting, deleted: copy.deleted,
    missing: copy.deleteMissing, conflict: copy.deleteConflict, corrupt: copy.deleteCorrupt,
    unconfirmed: copy.deleteUnconfirmed })[deletion.status] : null;
  const checkedFeedback = deletion?.checked ? ({ loaded: copy.checkedLoaded, missing: copy.checkedMissing,
    corrupt: copy.checkedCorrupt, failed: copy.checkedFailed })[deletion.checked] : null;
  useLayoutEffect(() => {
    const origin = deletionFocusRef.current;
    if (!origin || !deletion || deletion.status === 'confirm' || deletion.status === 'pending') return;
    deletionFocusRef.current = null;
    const region = deletionRegionRef.current;
    if (origin.jobId !== review?.jobId || origin.digest !== deletion.checkpointDigest || !region?.isConnected) return;
    const active = region.ownerDocument.activeElement;
    if (active === origin.trigger.deref() || active === region.ownerDocument.body) region.focus({ preventScroll: true });
  }, [deletion, review?.jobId]);

  return <RunReviewDialog
    closeLabel={copy.close}
    description={copy.description}
    footerStart={<button className={CONTROL_CLASS} disabled={busy} onClick={onRefresh} type="button">
      {review?.loading ? <BusyMark size={16} /> : <RefreshCw aria-hidden="true" className="h-4 w-4" />}{copy.refresh}
    </button>}
    marker="data-interactive-run-checkpoint-review"
    onClose={onClose}
    onRestoreFocus={onRestoreFocus}
    open={review !== null}
    subtitle={snapshot ? interactiveRunCheckpointCaptureSummary(snapshot) : undefined}
    title={copy.title}
  >
    {stale && !deletion ? <p className="rounded border border-warn-border bg-warn-surface p-3 text-primary" role="status">{copy.stale}</p> : null}
    {review?.loading ? <p className="text-secondary" role="status">{snapshot ? copy.refreshing : copy.loading}</p> : null}
    {review?.loading && snapshot ? <p className="text-secondary">{copy.capturedEarlier}</p> : null}
    {review?.unavailable ? <p className="text-secondary" role="status">{copy.unavailable}</p> : null}
    {review?.feedback ? <p className="rounded border border-warn-border p-3 text-primary" role="status">{review.feedback}</p> : null}
    {snapshot || deletion ? <section className="focus-ring space-y-2 rounded border border-danger bg-danger-surface p-3"
      ref={deletionRegionRef} tabIndex={-1} aria-label={copy.deleteSection}>
      <p className="leading-5 text-primary">{copy.deleteDescription}</p>
      <button className={CONTROL_CLASS} disabled={busy || review?.requiresRefresh || !snapshot}
        aria-expanded={deletion?.status === 'confirm'} onClick={onBeginDelete} type="button">{copy.delete}</button>
      {deletion ? <>
        <p className="text-primary">{interactiveRunCheckpointDeleteSummary(deletion.updatedAt)}</p>
        {deletion.status === 'confirm' || deletion.status === 'pending' ? <div className="flex flex-wrap gap-2">
          <button className={`${CONTROL_CLASS} border-danger bg-danger-surface-strong`}
            aria-disabled={busy} onClick={(event) => {
              if (busy || !review) return;
              deletionFocusRef.current = { jobId: review.jobId, digest: deletion.checkpointDigest,
                trigger: new WeakRef(event.currentTarget) };
              onConfirmDelete();
            }} type="button">{copy.confirmDelete}</button>
          <button className={CONTROL_CLASS} aria-disabled={busy}
            onClick={() => {
              if (busy) return;
              deletionRegionRef.current?.querySelector('button')?.focus({ preventScroll: true });
              onCancelDelete();
            }} type="button">{copy.cancelDelete}</button>
        </div> : null}
        <p className="text-primary" role="status">{deletionFeedback}</p>
        {checkedFeedback ? <p className="text-secondary" role="status">{checkedFeedback}</p> : null}
      </> : null}
    </section> : null}
    {snapshot ? <>
      <section aria-label={copy.prerequisites} className="space-y-2 rounded-floating border border-hairline p-3">
        <h3 className="font-medium">{copy.prerequisites}</h3>
        <p className="leading-5 text-secondary">{interactiveRunCheckpointPrerequisites(snapshot)}</p>
        {snapshot.uncertainQuarantine ? <p className="rounded border border-warn-border bg-warn-surface p-2 text-primary">{copy.quarantine}</p> : null}
        <p className="leading-5 text-secondary">{copy.noAuthority}</p>
      </section>
      <ul className="grid gap-2 sm:grid-cols-2">{interactiveRunCheckpointCounterSummary(snapshot).map((summary) =>
        <li className="rounded-floating bg-control-fill p-2 tabular-nums text-primary" key={summary}>{summary}</li>)}</ul>
      <p className="leading-5 text-secondary">{copy.receiptNotice}</p>
      <section aria-label={copy.journal} className="space-y-3">
        <h3 className="font-medium">{copy.journal}</h3>
        <div aria-label={copy.filterLabel} className="flex gap-2" role="group">
          {[false, true].map((filter) => <button
            aria-pressed={needsReview === filter}
            className={`${CONTROL_CLASS} ${needsReview === filter ? 'border-accent bg-accent-surface' : ''}`}
            key={String(filter)} onClick={() => setNeedsReview(filter)} type="button"
          >{filter ? copy.needsReview : copy.all}</button>)}
        </div>
        <p className="text-[11px] leading-4 text-secondary">{copy.filterHelp}</p>
        <p aria-live="polite" className="text-secondary">{interactiveRunCheckpointJournalSummary(rows.length, snapshot.journal.length)}</p>
        {rows.length === 0 ? <p className="rounded-floating border border-dashed border-hairline p-3 text-secondary">{needsReview ? copy.noReview : copy.noJournal}</p>
          : <ol className="space-y-2">{rows.map((row) => <li
            className={`rounded-floating border border-hairline p-3 ${interactiveRunCheckpointJournalNeedsReview(row) ? 'border-l-2 border-l-warn' : ''}`}
            key={row.sequence}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><p className="font-medium">{interactiveRunCheckpointOperationLabel(row.operationCode)}</p>
                <p className="mt-1 text-[11px] tabular-nums text-secondary">{interactiveRunCheckpointJournalPosition(row)}</p></div>
              <span className="rounded bg-control-fill px-2 py-1 text-[11px] text-primary">{interactiveRunCheckpointOutcomeLabel(row)}</span>
            </div>
            <p className="mt-2 text-[11px] text-secondary">{interactiveRunCheckpointSettlementLabel(row)}</p>
            <details className="mt-2 text-[11px] text-secondary">
              <summary className="focus-ring cursor-pointer rounded py-2 hover:text-primary">{copy.details}</summary>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 pt-2">
                <dt>{copy.kind}</dt><dd>{interactiveRunCheckpointKindLabel(row)}</dd>
                <dt>{copy.operationCode}</dt><dd className="break-words font-mono">{row.operationCode}</dd>
                <dt>{copy.summaryCode}</dt><dd className="break-words font-mono">{row.summaryCode}</dd>
                <dt>{copy.errorCode}</dt><dd className="break-words font-mono">{row.errorCode ?? copy.none}</dd>
                <dt>{copy.revision}</dt><dd className="tabular-nums">{interactiveRunCheckpointRevisionText(row)}</dd>
              </dl>
            </details>
          </li>)}</ol>}
      </section>
    </> : null}
  </RunReviewDialog>;
}

