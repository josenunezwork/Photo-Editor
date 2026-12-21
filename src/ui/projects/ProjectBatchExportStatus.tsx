import { useThrottledLiveAnnouncement, type ThrottledLiveAnnouncementOptions } from '@/ui/hooks/useThrottledLiveAnnouncement';
import { isExportFinishing } from './projectBatchExportPace';
import type { ProjectBatchExportView } from './useProjectBatchExportWorkflow';
import { PROJECT_BATCH_EXPORT_COPY as COPY, projectBatchExportUnconfirmedDetail } from './projectBatchExportCopy';

function batchExportLiveInput(view: ProjectBatchExportView | null): ThrottledLiveAnnouncementOptions {
  if (!view) return { phase: 'idle', text: '', progress: null, throttle: false };
  const progress = view.total > 0 ? view.processed / view.total : null;
  if (view.phase === 'running' && isExportFinishing(view.pace)) {
    return { phase: 'finishing', text: COPY.runningLine(view.processed, view.total, view.pace), progress: 1, throttle: false };
  }
  if (view.phase === 'running') {
    // Mid-run speech omits per-photo filenames and ETA jitter so screen readers hear calm milestone counts.
    return { phase: 'running', text: `${COPY.exporting} · ${COPY.stoppingLine(view.processed, view.total)}`, progress, throttle: true };
  }
  if (view.phase === 'stopping') {
    return { phase: 'stopping', text: `${COPY.stopping} · ${COPY.stoppingLine(view.processed, view.total)}`, progress, throttle: false };
  }
  if (view.phase === 'completed' && view.failed === 0 && view.unrequested === 0) {
    return { phase: 'succeeded', text: COPY.requestedPhotos(view.requested, view.delivery), progress: 1, throttle: false };
  }
  if (view.phase === 'unconfirmed') {
    return { phase: 'unconfirmed', text: projectBatchExportUnconfirmedDetail(view.delivery), progress: null, throttle: false };
  }
  return { phase: view.phase, text: COPY.result(view.requested, view.failed, view.unrequested), progress: null, throttle: false };
}

/** Whether the status renders anything: a finished export whose receipt lives elsewhere leaves it empty, unless a first-failure alert must stay visible. */
export function projectBatchExportStatusShown(view: ProjectBatchExportView | null, detailsElsewhere: boolean): boolean {
  if (!view) return false;
  if (!detailsElsewhere) return true;
  const pending = view.phase === 'running' || view.phase === 'stopping';
  if (!pending && view.delivery && !(view.failed > 0 && view.firstFailure)) return false;
  return !(view.phase === 'completed' && view.failed === 0 && view.unrequested === 0);
}

/** The pending line: count with pace (or the estimating note) while running, count alone while stopping. */
export function projectBatchExportPendingLine(view: ProjectBatchExportView, compact: boolean): string {
  return view.phase === 'stopping' ? COPY.stoppingLine(view.processed, view.total)
    : COPY.runningLine(view.processed, view.total, view.pace, compact ? undefined : view.current?.title);
}

export function ProjectBatchExportStatus({
  view,
  onStop,
  onDismiss,
  detailsElsewhere = false,
  compact = false,
}: {
  compact?: boolean;
  detailsElsewhere?: boolean;
  view: ProjectBatchExportView | null;
  onStop: () => void;
  onDismiss?: () => void;
}) {
  const liveAnnouncement = useThrottledLiveAnnouncement(batchExportLiveInput(view));
  if (!view) return null;
  const liveRegion = <span key="live-status" aria-atomic="true" aria-live="polite" className="sr-only" role="status">{liveAnnouncement}</span>;
  const pending = view.phase === 'running' || view.phase === 'stopping';
  if (compact && pending) return <section aria-label={COPY.status} className="flex min-w-0 flex-wrap items-center gap-2 text-[11px] text-secondary">
    <p className="numeric min-w-0 flex-1 break-words">{projectBatchExportPendingLine(view, true)}</p>
    <button type="button" className="btn btn-quiet focus-ring mo-press min-h-7 rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11" aria-disabled={view.phase === 'stopping'} onClick={() => { if (view.phase !== 'stopping') onStop(); }}>{COPY[view.phase]}</button>
    {liveRegion}
  </section>;
  if (!pending && view.delivery && detailsElsewhere) {
    return view.failed > 0 && view.firstFailure
      ? <p role="alert" className="mb-2 break-words rounded border border-danger bg-danger-surface p-2 text-[11px] text-primary">{view.firstFailure}</p>
      : null;
  }
  const succeeded = view.phase === 'completed' && view.failed === 0 && view.unrequested === 0;
  if (succeeded) {
    if (detailsElsewhere) return null;
    return <section aria-label={COPY.status} className="mt-1.5 rounded border border-success-border bg-success-surface px-2.5 py-1 text-[11px] text-secondary">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="font-medium text-primary">{COPY.requestedPhotos(view.requested, view.delivery)}</p>
        <details className="min-w-0 flex-1">
          <summary className="focus-ring cursor-pointer rounded text-secondary hover:text-primary">{COPY.details}</summary>
          <div className="mt-1.5 space-y-0.5 text-secondary">
            <p>{COPY.scope(view.projectName, view.scope, view.total)}</p>
            <p>{COPY.result(view.requested, view.failed, view.unrequested)}</p>
            {view.delivery === 'folder' ? null : <p>{COPY.downloadsNotice}</p>}
          </div>
        </details>
        {onDismiss ? <button className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11" onClick={onDismiss} type="button">{COPY.dismiss}</button> : null}
      </div>
      {liveRegion}
    </section>;
  }
  return <section aria-label={COPY.status} className="mt-2 min-w-0 max-w-full space-y-2 rounded-floating bg-panel p-3 text-[11px] text-secondary">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="min-w-0 break-words font-medium text-primary">{COPY.scope(view.projectName, view.scope, view.total)}</p>
      {pending
        ? <button aria-disabled={view.phase === 'stopping'} className="btn btn-quiet focus-ring mo-press min-h-7 rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
          onClick={() => { if (view.phase !== 'stopping') onStop(); }} type="button">{COPY[view.phase]}</button>
        : <span className="flex items-center gap-2">
          <span data-export-phase="true">{COPY[view.phase]}</span>
          {onDismiss ? <button className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11" onClick={onDismiss} type="button">{COPY.dismiss}</button> : null}
        </span>}
    </div>
    {pending && view.total > 0 ? <div aria-hidden="true" className="h-1 w-full overflow-hidden rounded-full bg-control-track">
      <div className="h-full rounded-full bg-accent transition-[width] duration-150 ease-pro" style={{ width: `${Math.min(100, Math.max(0, view.processed / view.total * 100)).toString()}%` }} />
    </div> : null}
    <p className="min-w-0 max-w-full break-words">{pending ? view.phase === 'running' ? projectBatchExportPendingLine(view, true) : `${COPY[view.phase]} · ${projectBatchExportPendingLine(view, false)}`
      : view.phase === 'unconfirmed' ? projectBatchExportUnconfirmedDetail(view.delivery) : COPY.result(view.requested, view.failed, view.unrequested)}</p>
    {view.phase === 'running' && !isExportFinishing(view.pace) && view.current?.title ? <p className="min-w-0 max-w-full break-words text-muted">{COPY.preparing(view.current.title)}</p> : null}
    {view.firstFailure ? <p role="alert" className="break-words rounded border border-danger bg-danger-surface p-2 text-primary">{view.firstFailure}</p> : null}
    {view.delivery
      ? pending && view.delivery === 'folder' ? <p>{COPY.deliveryNotice}</p> : null
      : <p>{pending ? `${COPY.requestsSent(view.requested)} ${COPY.notice}` : COPY.downloadsNotice}</p>}
    {liveRegion}
  </section>;
}
