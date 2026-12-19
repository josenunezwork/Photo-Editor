import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import * as Dialog from '@radix-ui/react-dialog';
import { AlertTriangle, Download, LayoutGrid, RefreshCw, Table as TableIcon, X } from 'lucide-react';

import { BusyMark } from '@/ui/primitives/BusyMark';
import type { BatchResultPreviewRecord } from '@/lib/automation/project/jobs/batchResultPreviews';
import type {
  AutomationJobTargetResultsReview,
  BatchTargetNativeSource,
} from '@/ui/automation/jobs/useAutomationJobTargetResults';
import { BatchTargetResultsGrid } from './BatchTargetResultsGrid';
import {
  automationJobTargetResultReason,
  automationJobTargetResultsUnavailable,
} from '@/ui/automation/jobs/automationJobTargetResultsCopy';
import { TARGET_RESULTS_REVIEW_COPY, automationJobTargetResultStatus, automationJobTargetResultsPageSummary } from './targetResultsLabels';
import { TARGET_REVIEW_COPY } from './targetReviewCopy';
import { automationJobTargetResultNeedsReview, automationJobTargetResultsPage } from '@/ui/automation/jobs/automationJobTargetResults';
import type { AutomationJobTargetResultsSnapshot } from '@/lib/automation/project/jobs/targetResultsSnapshot';
import type { TargetReviewCriteria } from '@/ui/automation/jobs/target-review-lazy/targetReviewModel';
import type { TargetReviewWorkspace } from '@/ui/automation/jobs/target-review-lazy/TargetReviewWorkspace';

interface AutomationJobTargetResultsProps {
  readonly review: AutomationJobTargetResultsReview | null;
  readonly stale: boolean;
  readonly feedback: string | null;
  readonly onClose: () => void;
  readonly onRefresh: () => void;
  readonly onDownload: () => void;
  readonly onDownloadMatching: (snapshot: AutomationJobTargetResultsSnapshot, criteria: TargetReviewCriteria) => Promise<void>;
  readonly onSelectMatchingInProject?: (ordinals: readonly number[]) => void;
  readonly onRestoreFocus: () => void;
}

const CONTROL_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex min-h-8 items-center justify-center gap-2 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

/** Readonly, paged presentation of the captured durable ledger metadata. */
export function AutomationJobTargetResults({
  review, stale, feedback, onClose, onRefresh, onDownload, onDownloadMatching, onSelectMatchingInProject, onRestoreFocus,
}: AutomationJobTargetResultsProps) {
  const copy = TARGET_RESULTS_REVIEW_COPY;
  const composingRef = useRef(false);
  const snapshot = review?.result?.status === 'available' ? review.result.snapshot : null;
  useLayoutEffect(() => { composingRef.current = false; }, [review?.jobId]);

  return (
    <Dialog.Root open={review !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        <Dialog.Content
          className="fixed inset-0 z-50 flex h-[100dvh] max-h-[100dvh] flex-col overflow-hidden bg-elevated text-primary [box-shadow:var(--shadow-dialog)] outline-none data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out"
          data-gimpshop-focus-layer="true"
          data-automation-job-target-results="true"
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={() => { composingRef.current = false; }}
          onEscapeKeyDown={(event) => {
            if (composingRef.current || event.isComposing || event.keyCode === 229) event.preventDefault();
          }}
          onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus(); }}
        >
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline bg-elevated px-4 py-3">
            <Dialog.Title className="text-[15px] font-semibold leading-5">{copy.title}</Dialog.Title>
            <div className="ml-auto flex items-center gap-2">
              <button className={CONTROL_CLASS} disabled={review?.loading} onClick={onRefresh} type="button">
                {review?.loading ? <BusyMark size={16} /> : <RefreshCw aria-hidden="true" className="h-4 w-4" />}
                {copy.refresh}
              </button>
              {snapshot ? <button className={CONTROL_CLASS} disabled={review?.loading} onClick={onDownload} type="button">
                <Download aria-hidden="true" className="h-4 w-4" />{copy.downloadCaptured}
              </button> : null}
            </div>
            <Dialog.Close asChild>
              <button aria-label={copy.close} className={CONTROL_CLASS} type="button"><X aria-hidden="true" className="h-4 w-4" /></button>
            </Dialog.Close>
          </header>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 text-[12px]">
            <Dialog.Description className="sr-only">{copy.description}</Dialog.Description>
            {stale ? <p className="rounded border border-warn-border bg-warn-surface p-3 text-primary" role="status">{copy.stale}</p> : null}
            {review?.loading ? <p className="text-secondary" role="status">{snapshot ? copy.refreshing : copy.loading}</p> : null}
            {review?.error ? <p className="rounded border border-warn-border p-3 text-primary" role="status">{review.error}</p> : null}
            {review?.result && review.result.status !== 'available' ? <p className="text-secondary" role="status">{automationJobTargetResultsUnavailable(review.result)}</p> : null}
            {feedback ? <p className="text-secondary" role="status">{feedback}</p> : null}
            {snapshot ? <CapturedTargetResults key={review?.jobId} snapshot={snapshot}
              initialNeedsReview={review?.attentionOnly ?? false} previews={review?.previews} fallbackBeforeUrls={review?.fallbackBeforeUrls}
              targetSources={review?.targetSources}
              loading={review?.loading ?? false} onCloseReview={onClose} onDownloadMatching={onDownloadMatching}
              onSelectMatchingInProject={onSelectMatchingInProject} /> : null}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function CapturedTargetResults({ snapshot, initialNeedsReview, previews, fallbackBeforeUrls, targetSources, loading, onCloseReview, onDownloadMatching, onSelectMatchingInProject }: {
  readonly snapshot: AutomationJobTargetResultsSnapshot;
  readonly initialNeedsReview: boolean;
  readonly previews?: ReadonlyMap<number, BatchResultPreviewRecord>;
  readonly fallbackBeforeUrls?: ReadonlyMap<number, string>;
  readonly targetSources?: ReadonlyMap<number, BatchTargetNativeSource>;
  readonly loading: boolean;
  readonly onCloseReview: () => void;
  readonly onDownloadMatching: AutomationJobTargetResultsProps['onDownloadMatching'];
  readonly onSelectMatchingInProject?: AutomationJobTargetResultsProps['onSelectMatchingInProject'];
}) {
  const copy = TARGET_RESULTS_REVIEW_COPY;
  const [needsReview, setNeedsReview] = useState(initialNeedsReview);
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const attentionRows = snapshot.rows.filter(automationJobTargetResultNeedsReview);
  const hasHardFailure = attentionRows.some((row) => !(row.evidence === 'matched' && row.status === 'skipped'));
  const [position, setPosition] = useState({ witness: new WeakRef(snapshot), page: 0, anchor: snapshot.rows[0]?.ordinal,
    announcement: null as string | null });
  const [Workspace, setWorkspace] = useState<typeof TargetReviewWorkspace | null>(null);
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const lifetimeRef = useRef<object | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const basicReviewRef = useRef<HTMLDivElement | null>(null);
  const displacedFocusRef = useRef<{ lifetime: object; element: WeakRef<Element> } | null>(null);
  const bindBasicReview = useCallback((node: HTMLDivElement | null) => {
    if (!node && basicReviewRef.current && displacedFocusRef.current
      && basicReviewRef.current.ownerDocument.activeElement !== displacedFocusRef.current.element.deref()) {
      displacedFocusRef.current = null;
    }
    basicReviewRef.current = node;
  }, []);
  useLayoutEffect(() => {
    const lifetime = {};
    lifetimeRef.current = lifetime;
    return () => {
      if (lifetimeRef.current === lifetime) lifetimeRef.current = null;
      if (displacedFocusRef.current?.lifetime === lifetime) displacedFocusRef.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    if (!Workspace) return;
    const displaced = displacedFocusRef.current;
    displacedFocusRef.current = null;
    const element = displaced?.element.deref();
    const workspace = workspaceRef.current;
    if (!element || !workspace?.isConnected || lifetimeRef.current !== displaced?.lifetime) return;
    const ownerDocument = workspace.ownerDocument;
    if (element.ownerDocument !== ownerDocument
      || (ownerDocument.activeElement !== element
        && (element.isConnected || ownerDocument.activeElement !== ownerDocument.body))) return;
    workspace.querySelector<HTMLInputElement>('input[type="search"]')?.focus({ preventScroll: true });
  }, [Workspace]);
  const page = Workspace ? null : automationJobTargetResultsPage(snapshot.rows, needsReview, position.page,
    position.witness.deref() === snapshot ? undefined : position.anchor);
  if (page && position.witness.deref() !== snapshot) {
    setPosition({ witness: new WeakRef(snapshot), page: page.page, anchor: page.rows[0]?.ordinal,
      announcement: position.anchor !== undefined && !page.anchorMatched
        ? page.rowCount === 0 ? copy.refreshNoMatches : copy.refreshPositionChanged : null });
  }
  const loadWorkspace = async () => {
    if (Workspace) { workspaceRef.current?.focus({ preventScroll: true }); return; }
    if (loadState === 'loading') return;
    const lifetime = lifetimeRef.current;
    if (!lifetime) return;
    setLoadState('loading');
    try {
      const module = await import('@/ui/automation/jobs/target-review-lazy/TargetReviewWorkspace');
      if (lifetimeRef.current !== lifetime) return;
      const basicReview = basicReviewRef.current;
      const activeElement = basicReview?.ownerDocument.activeElement;
      displacedFocusRef.current = activeElement && basicReview?.contains(activeElement)
        ? { lifetime, element: new WeakRef(activeElement) } : null;
      setWorkspace(() => module.TargetReviewWorkspace);
      setLoadState('idle');
    } catch {
      if (lifetimeRef.current === lifetime) setLoadState('failed');
    }
  };
  const goToPage = (next: number) => {
    const nextPage = automationJobTargetResultsPage(snapshot.rows, needsReview, next);
    setPosition({ witness: new WeakRef(snapshot), page: nextPage.page, anchor: nextPage.rows[0]?.ordinal, announcement: null });
  };
  return <>
    <button aria-expanded={Workspace !== null} aria-busy={loadState === 'loading'}
      className={CONTROL_CLASS} onClick={() => { void loadWorkspace(); }} type="button">
      {loadState === 'loading' ? copy.loadingInvestigation : copy.findAndFilter}
    </button>
    {loadState === 'failed' ? <p className="text-secondary" role="status">{copy.investigationFailed}</p> : null}
    {Workspace ? <div aria-label={copy.findAndFilter} className="focus-ring rounded" key="workspace" ref={workspaceRef} role="group" tabIndex={-1}>
      <Workspace initialFilter={needsReview ? 'needs-review' : 'all'} snapshot={snapshot} previews={previews} fallbackBeforeUrls={fallbackBeforeUrls} targetSources={targetSources} loading={loading} onCloseReview={onCloseReview} onDownloadMatching={onDownloadMatching} onSelectMatchingInProject={onSelectMatchingInProject} />
    </div> : page ? <div className="space-y-2" key="basic" ref={bindBasicReview}>
              {attentionRows.length > 0 ? (
                <div
                  className={`flex items-center gap-2 rounded border px-3 py-2 text-[12px] text-primary ${
                    hasHardFailure ? 'border-danger bg-danger-surface' : 'border-warn-border bg-warn-surface'
                  }`}
                  data-batch-target-attention-banner="true"
                  role="status"
                >
                  <AlertTriangle
                    aria-hidden="true"
                    className={`h-4 w-4 shrink-0 ${hasHardFailure ? 'text-danger' : 'text-warn'}`}
                  />
                  <span>{copy.attentionSummary(attentionRows.length)}</span>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div aria-label={copy.filterLabel} className="flex gap-2" role="group">
                  {[false, true].map((filter) => <button
                    aria-pressed={needsReview === filter}
                    className={`${CONTROL_CLASS} ${needsReview === filter ? 'border-accent bg-accent-surface' : ''}`}
                    key={String(filter)}
                    onClick={() => {
                      setNeedsReview(filter);
                      const nextPage = automationJobTargetResultsPage(snapshot.rows, filter, 0);
                      setPosition({ witness: new WeakRef(snapshot), page: 0, anchor: nextPage.rows[0]?.ordinal, announcement: null });
                    }}
                    type="button"
                  >{filter ? copy.needsReview : copy.all}</button>)}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onSelectMatchingInProject ? (
                    <button
                      className={CONTROL_CLASS}
                      disabled={loading || (needsReview ? attentionRows.length === 0 : snapshot.rows.length === 0)}
                      onClick={() => onSelectMatchingInProject(
                        (needsReview ? attentionRows : snapshot.rows).map((row) => row.ordinal),
                      )}
                      type="button"
                    >
                      {TARGET_REVIEW_COPY.selectMatchingInProject}
                    </button>
                  ) : null}
                  <div aria-label={copy.viewModeLabel} className="inline-flex items-center gap-1 rounded bg-inset p-0.5" role="group">
                  <button
                    aria-pressed={viewMode === 'grid'}
                    className={`focus-ring inline-flex min-h-8 items-center gap-1.5 rounded px-2.5 text-[12px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11 ${viewMode === 'grid' ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
                    onClick={() => setViewMode('grid')}
                    type="button"
                  >
                    <LayoutGrid aria-hidden="true" className="h-3.5 w-3.5" />
                    {copy.gridView}
                  </button>
                  <button
                    aria-pressed={viewMode === 'table'}
                    className={`focus-ring inline-flex min-h-8 items-center gap-1.5 rounded px-2.5 text-[12px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11 ${viewMode === 'table' ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
                    onClick={() => setViewMode('table')}
                    type="button"
                  >
                    <TableIcon aria-hidden="true" className="h-3.5 w-3.5" />
                    {copy.tableView}
                  </button>
                  </div>
                </div>
              </div>
              <p className="sr-only">{copy.filterHelp}</p>
              {position.announcement ? <p role="status">{position.announcement}</p> : null}
              <p aria-live="polite" className="text-secondary">{automationJobTargetResultsPageSummary(page.page, page.pageCount, page.rowCount)}</p>
              {page.rows.length === 0 ? <p className="rounded-floating border border-dashed border-hairline p-3 text-secondary">{needsReview ? copy.noReview : copy.empty}</p>
                : viewMode === 'grid' ? (
                  <BatchTargetResultsGrid
                    fallbackBeforeUrls={fallbackBeforeUrls}
                    previews={previews}
                    rows={page.rows}
                    targetSources={targetSources}
                    onCloseReview={onCloseReview}
                  />
                ) : <div aria-label={copy.title} className="max-h-[45dvh] overflow-auto rounded-floating border border-hairline" role="region" tabIndex={0}>
                  <table className="w-full min-w-[640px] border-collapse text-left text-[11px]">
                    <thead className="bg-dialog-footer text-secondary"><tr>
                      {[copy.ordinal, copy.name, copy.status, copy.downloads, copy.reason].map((label) => <th className="p-2 font-medium" key={label} scope="col">{label}</th>)}
                    </tr></thead>
                    <tbody>{page.rows.map((row) => <tr className={`border-t border-hairline ${automationJobTargetResultNeedsReview(row) ? 'bg-warn-surface' : ''}`} key={row.ordinal}>
                      <th className={`p-2 align-top font-normal tabular-nums ${automationJobTargetResultNeedsReview(row) ? 'border-l-2 border-warn' : ''}`} scope="row">{(row.ordinal + 1).toLocaleString()}</th>
                      <td className="max-w-[220px] break-words p-2 align-top text-primary">{row.name}</td>
                      <td className="p-2 align-top text-primary">{automationJobTargetResultStatus(row)}</td>
                      <td className="p-2 align-top tabular-nums text-secondary">{row.downloadRequestCount === null ? copy.unavailable : row.downloadRequestCount.toLocaleString()}</td>
                      <td className="max-w-[320px] break-words p-2 align-top text-secondary">{automationJobTargetResultReason(row)}</td>
                    </tr>)}</tbody>
                  </table>
                </div>}
              <nav aria-label={copy.title} className="flex flex-wrap items-center justify-between gap-2">
                <button className={CONTROL_CLASS} disabled={page.page === 0} onClick={() => goToPage(page.page - 1)} type="button">{copy.previous}</button>
                <button className={CONTROL_CLASS} disabled={page.page >= page.pageCount - 1} onClick={() => goToPage(page.page + 1)} type="button">{copy.next}</button>
              </nav>
    </div> : null}
  </>;
}
