import { useEffect, useMemo, useState } from 'react';

import * as Dialog from '@radix-ui/react-dialog';
import { Download, Loader2, RefreshCw, X } from 'lucide-react';

import type { AutomationJobTargetResultsReview } from './useAutomationJobTargetResults';
import {
  AUTOMATION_JOB_TARGET_RESULTS_COPY,
  automationJobTargetResultReason,
  automationJobTargetResultStatus,
  automationJobTargetResultsCapturedAt,
  automationJobTargetResultsPageSummary,
  automationJobTargetResultsUnavailable,
} from './automationJobTargetResultsCopy';
import { automationJobTargetResultNeedsReview, automationJobTargetResultsPage } from './automationJobTargetResults';

interface AutomationJobTargetResultsProps {
  readonly review: AutomationJobTargetResultsReview | null;
  readonly stale: boolean;
  readonly feedback: string | null;
  readonly onClose: () => void;
  readonly onRefresh: () => void;
  readonly onDownload: () => void;
  readonly onRestoreFocus: () => void;
}

const CONTROL_CLASS = 'focus-ring inline-flex min-h-11 items-center justify-center gap-2 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-50';

/** Readonly, paged presentation of the captured durable ledger metadata. */
export function AutomationJobTargetResults({
  review, stale, feedback, onClose, onRefresh, onDownload, onRestoreFocus,
}: AutomationJobTargetResultsProps) {
  const copy = AUTOMATION_JOB_TARGET_RESULTS_COPY;
  const [needsReview, setNeedsReview] = useState(false);
  const [requestedPage, setRequestedPage] = useState(0);
  const snapshot = review?.result?.status === 'available' ? review.result.snapshot : null;
  useEffect(() => { setRequestedPage(0); }, [snapshot]);
  useEffect(() => { if (review === null) setNeedsReview(false); }, [review]);
  const page = useMemo(() => automationJobTargetResultsPage(snapshot?.rows ?? [], needsReview, requestedPage),
    [snapshot, needsReview, requestedPage]);

  return (
    <Dialog.Root open={review !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55" />
        <Dialog.Content
          className="fixed inset-0 z-50 flex max-h-[100dvh] flex-col overflow-hidden border border-border bg-panel text-primary shadow-2xl shadow-black/50 outline-none sm:inset-1/2 sm:max-h-[calc(100dvh-48px)] sm:w-[min(900px,calc(100vw-48px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded"
          data-gimpshop-focus-layer="true"
          data-automation-job-target-results="true"
          onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus(); }}
        >
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-panel-raised px-4 py-2">
            <Dialog.Title className="text-[14px] font-medium">{copy.title}</Dialog.Title>
            <Dialog.Close asChild>
              <button aria-label={copy.close} className={CONTROL_CLASS} type="button"><X aria-hidden="true" className="h-4 w-4" /></button>
            </Dialog.Close>
          </header>
          <div className="min-h-0 space-y-3 overflow-y-auto p-4 text-[12px]">
            <Dialog.Description className="leading-5 text-secondary">{copy.description}</Dialog.Description>
            {snapshot ? <p className="text-[11px] text-secondary">{automationJobTargetResultsCapturedAt(snapshot.updatedAt)}</p> : null}
            {stale ? <p className="rounded border border-warn-border bg-warn-surface p-3 text-primary" role="status">{copy.stale}</p> : null}
            <div className="flex flex-wrap items-center gap-2">
              <button className={CONTROL_CLASS} disabled={review?.loading} onClick={onRefresh} type="button">
                {review?.loading ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <RefreshCw aria-hidden="true" className="h-4 w-4" />}
                {copy.refresh}
              </button>
              {snapshot ? <button className={CONTROL_CLASS} disabled={review?.loading} onClick={onDownload} type="button">
                <Download aria-hidden="true" className="h-4 w-4" />{copy.downloadCaptured}
              </button> : null}
            </div>
            {review?.loading ? <p className="text-secondary" role="status">{snapshot ? copy.refreshing : copy.loading}</p> : null}
            {review?.error ? <p className="rounded border border-warn-border p-3 text-primary" role="status">{review.error}</p> : null}
            {review?.result && review.result.status !== 'available' ? <p className="text-secondary" role="status">{automationJobTargetResultsUnavailable(review.result)}</p> : null}
            {feedback ? <p className="text-secondary" role="status">{feedback}</p> : null}
            {snapshot ? <>
              <div aria-label={copy.filterLabel} className="flex gap-2" role="group">
                {[false, true].map((filter) => <button
                  aria-pressed={needsReview === filter}
                  className={`${CONTROL_CLASS} ${needsReview === filter ? 'border-accent bg-accent-surface' : ''}`}
                  key={String(filter)}
                  onClick={() => { setNeedsReview(filter); setRequestedPage(0); }}
                  type="button"
                >{filter ? copy.needsReview : copy.all}</button>)}
              </div>
              <p className="text-[11px] leading-4 text-secondary">{copy.filterHelp}</p>
              <p aria-live="polite" className="text-secondary">{automationJobTargetResultsPageSummary(page.page, page.pageCount, page.rowCount)}</p>
              {page.rows.length === 0 ? <p className="rounded border border-dashed border-border p-3 text-secondary">{needsReview ? copy.noReview : copy.empty}</p>
                : <div aria-label={copy.title} className="max-h-[45dvh] overflow-auto rounded border border-border" role="region" tabIndex={0}>
                  <table className="w-full min-w-[640px] border-collapse text-left text-[11px]">
                    <thead className="bg-panel-raised text-secondary"><tr>
                      {[copy.ordinal, copy.name, copy.status, copy.downloads, copy.reason].map((label) => <th className="p-2 font-medium" key={label} scope="col">{label}</th>)}
                    </tr></thead>
                    <tbody>{page.rows.map((row) => <tr className="border-t border-border" key={row.ordinal}>
                      <th className={`p-2 align-top font-normal tabular-nums ${automationJobTargetResultNeedsReview(row) ? 'border-l-2 border-warn' : ''}`} scope="row">{(row.ordinal + 1).toLocaleString()}</th>
                      <td className="max-w-[220px] break-words p-2 align-top text-primary">{row.name}</td>
                      <td className="p-2 align-top text-primary">{automationJobTargetResultStatus(row)}</td>
                      <td className="p-2 align-top tabular-nums text-secondary">{row.downloadRequestCount === null ? copy.unavailable : row.downloadRequestCount.toLocaleString()}</td>
                      <td className="max-w-[320px] break-words p-2 align-top text-secondary">{automationJobTargetResultReason(row)}</td>
                    </tr>)}</tbody>
                  </table>
                </div>}
              <nav aria-label={copy.title} className="flex flex-wrap items-center justify-between gap-2">
                <button className={CONTROL_CLASS} disabled={page.page === 0} onClick={() => setRequestedPage(page.page - 1)} type="button">{copy.previous}</button>
                <button className={CONTROL_CLASS} disabled={page.page >= page.pageCount - 1} onClick={() => setRequestedPage(page.page + 1)} type="button">{copy.next}</button>
              </nav>
            </> : null}
          </div>
          <footer className="flex shrink-0 justify-end border-t border-border bg-panel-raised p-3">
            <Dialog.Close asChild><button className={CONTROL_CLASS} type="button">{copy.close}</button></Dialog.Close>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
