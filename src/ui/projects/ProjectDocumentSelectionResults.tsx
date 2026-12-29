import { useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { batchExportBaseName } from '@/lib/library/batchExport';
import { Dialog, Tooltip } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import { ChevronRight, TriangleAlert } from 'lucide-react';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { ProjectUndoButton } from './ProjectUndoButton';
import { PROJECT_CHANGE_STILL_FINISHING, refusedProjectControlName } from './refusedProjectControlCopy';
import { isCleanMarkResult, isRetryableProjectDocumentOutcome, type ProjectDocumentBatchResult, ProjectDocumentOutcome, ProjectDocumentTarget } from './projectDocumentBatch';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';
import { RemovedUnsavedPhotos } from '@/ui/projects/organization-lazy/RemovedUnsavedPhotos';

function wasExported(outcome: ProjectDocumentOutcome): boolean {
  return outcome.status === 'written' || outcome.status === 'download-requested';
}

function wasHandledExport(outcome: ProjectDocumentOutcome): boolean {
  return wasExported(outcome) || outcome.skippedExisting === true;
}

function operationLabel(operation: ProjectDocumentBatchResult['operation']): string {
  const kind = COPY.resultKinds[operation.kind];
  if (operation.kind === 'rating') {
    return `${kind} · ${operation.value === null ? COPY.unrated : COPY.ratingValue(operation.value)}`;
  }
  if (operation.kind === 'flag') {
    const value = operation.value === 'pick' ? COPY.pick : operation.value === 'reject' ? COPY.reject : COPY.clearFlag;
    return `${kind} · ${value}`;
  }
  return kind;
}

const COMPACT_ACTION_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex h-6 items-center rounded border border-transparent bg-button-fill px-2 text-[11px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

function TargetPages({ items, render }: { items: readonly ProjectDocumentTarget[]; render: (target: ProjectDocumentTarget, above: ProjectDocumentTarget | null) => ReactNode }) {
  const [navigation, setNavigation] = useState<{ items: typeof items; page: number } | null>(null);
  const pages = Math.max(1, Math.ceil(items.length / 50));
  const page = navigation?.items === items ? Math.min(navigation.page, pages - 1) : 0;
  return <>
    <ul aria-label={COPY.targets} className="mt-3 max-h-60 space-y-2 overflow-y-auto rounded bg-control-fill p-3 text-[11px] text-secondary">
      {items.slice(page * 50, (page + 1) * 50).map((target, index, page) => <li key={target.id}>{render(target, page[index - 1] ?? null)}</li>)}
    </ul>
    {pages > 1 ? <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
      <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={page === 0} onClick={() => setNavigation({ items, page: page - 1 })} type="button">{COPY.previous}</button>
      <span className="text-[11px] text-secondary">{COPY.page(page + 1, pages)}</span>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={page + 1 === pages} onClick={() => setNavigation({ items, page: page + 1 })} type="button">{COPY.next}</button>
    </div> : null}
  </>;
}

/**
 * The photo list behind a one-line result. Its heading stays in the line and only the open list takes a row of its own:
 * beside the sentence, the status band's Details is too narrow for it.
 */
function ResultDetails({ summary, children }: { summary: string; children: ReactNode }) {
  return <details className="group min-w-0 open:basis-full" data-details-inline>
    <summary className="focus-ring inline-flex cursor-pointer list-none items-center gap-1 rounded text-[11px] text-secondary transition-colors duration-150 ease-pro hover:text-primary [&::-webkit-details-marker]:hidden">
      <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-[var(--motion-fast)] ease-pro group-open:rotate-90" />{summary}
    </summary>
    <div>{children}</div>
  </details>;
}

export function ProjectDocumentSelectionResults({ result, removal, removing = false, projectName, projectSync, progress, busy, retryAvailable, returnFocusFallback, isCurrentView, onRetry, onDismiss, onConfirm, onClose, onStop,
  onUndo, onUndoFocusLost, exportProjectName = projectName, exportProgressShown = false }: {
  result: ProjectDocumentBatchResult | null;
  removal: { projectId: string; targets: readonly ProjectDocumentTarget[] } | null;
  /** The confirmed removal itself is running; `busy` alone may be any other work on the page. */
  removing?: boolean;
  projectName: string;
  /** A backed-up project's removal reaches its Cloud copy, which the confirmation says. */
  projectSync?: LibraryProject['sync'];
  exportProjectName?: string;
  exportProgressShown?: boolean;
  progress: { done: number; total: number } | null;
  busy: boolean; retryAvailable: boolean;
  returnFocusFallback: () => HTMLElement | null; isCurrentView: () => boolean;
  onRetry: () => void; onDismiss: () => void; onConfirm: () => Promise<boolean>; onClose: () => void;
  onStop?: () => void;
  /** Present while the shown rating or flag result can still be undone as one step. */
  onUndo?: () => void;
  onUndoFocusLost: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const removalTitle = removal?.targets.length === 1 ? COPY.removeOneTitle : COPY.removeTitle;
  const heading = useRef<HTMLHeadingElement>(null);
  const confirmedRemoval = useRef<{ targets: readonly ProjectDocumentTarget[]; isCurrentView: () => boolean } | null>(null);
  const removalResultFocus = () => {
    const handoff = confirmedRemoval.current;
    confirmedRemoval.current = null;
    if (!handoff?.isCurrentView() || removal !== null) return null;
    if (result?.operation.kind !== 'remove' || result.outcomes.length !== handoff.targets.length
      || !result.outcomes.every((outcome, index) => outcome.target === handoff.targets[index])) return null;
    return heading.current;
  };
  const projectFocus = () => isCurrentView() ? returnFocusFallback() : null;
  const dismissResults = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.currentTarget.ownerDocument.activeElement === event.currentTarget) projectFocus()?.focus();
    onDismiss();
  };
  const [stopping, setStopping] = useState(false);
  if (!busy && stopping) setStopping(false);
  const cancelRemoval = () => {
    confirmedRemoval.current = null;
    onClose();
  };
  const projection = useMemo(() => {
    const outcomes = new Map<string, ProjectDocumentOutcome>(result?.outcomes.map(outcome => [outcome.target.id, outcome]) ?? []);
    const entries = result?.outcomes ?? [];
    const targets = (result?.operation.kind === 'export'
      ? [...entries.filter(outcome => !wasExported(outcome)), ...entries.filter(wasExported)]
      : entries).map(outcome => outcome.target);
    const count = (status: ProjectDocumentOutcome['status']) => result?.outcomes.filter(outcome => outcome.status === status).length ?? 0;
    const written = count('written');
    const alreadyThere = result?.outcomes.filter(outcome => outcome.skippedExisting === true).length ?? 0;
    const realSkipped = count('skipped') - alreadyThere;
    const failed = count('unconfirmed');
    const summary = result?.exportDelivery
      ? (alreadyThere > 0 && realSkipped === 0 && failed === 0
        ? PROJECT_BATCH_EXPORT_COPY.skippedExistingResult(written, alreadyThere)
        : COPY.deliverySummary(written, realSkipped + alreadyThere, failed))
      : COPY.summary(count('changed'), count('no-op') + count('absent'), failed, count('missing'), count('not-attempted'), count('download-requested'));
    return { outcomes, targets, written, alreadyThere, summary };
  }, [result]);
  const manifestIssue = result?.exportManifestIssue;
  const compactExport = result?.operation.kind === 'export' && result.outcomes.length > 0
    && !manifestIssue
    && result.outcomes.every(wasHandledExport);
  const compactMark = result !== null && isCleanMarkResult(result);
  const compact = compactExport || compactMark;
  const anyRetryable = result?.outcomes.some(outcome => isRetryableProjectDocumentOutcome(result.operation, outcome)) ?? false;
  const undoFirst = onUndo !== undefined && result !== null && !compact
    && (result.operation.kind === 'rating' || result.operation.kind === 'flag' || result.operation.kind === 'clear-product');
  const retryFirst = result !== null && !compact && (result.operation.kind === 'export' ? retryAvailable : anyRetryable);
  // Undo and Try Again take each other's place at the start of the result's row: the second click of a double click must
  // not undo what the first just marked, or mark again what it just undid.
  const leadHeld = useHeldAfterSwap(undoFirst ? 'undo' : retryFirst ? 'retry' : null);
  const retryRefusal = !retryAvailable && !busy ? COPY.retryUnavailable : null;
  const exportScope = result?.operation.kind === 'export'
    ? [PROJECT_BATCH_EXPORT_COPY.photoScopeCount(result.operation.scope, result.outcomes.length), result.operation.leftOut].filter(Boolean).join(' · ')
    : null;
  const isExport = result?.operation.kind === 'export';
  const exportNotice = result?.exportDelivery
    ? result.exportDelivery === 'zip' && projection.written > 0 ? COPY.zipNotice : null
    : COPY.exportNotice;
  const zipReceipt = result?.exportDelivery === 'zip' && projection.written > 0
    ? <p className="min-w-0 break-words font-medium text-primary">{COPY.zipSaved(projection.written, `${batchExportBaseName(exportProjectName)}.zip`)}</p>
    : null;
  const statusLine = progress && !exportProgressShown ? COPY.progress(progress.done, progress.total)
    : result ? projection.summary : null;
  // One full disk stops every photo with the same words; they are said once, on the first photo they hold for.
  const renderOutcome = (target: ProjectDocumentTarget, above: ProjectDocumentTarget | null) => {
    const outcome = projection.outcomes.get(target.id);
    const label = outcome
      ? outcome.skippedExisting ? COPY.alreadyThere
        : result?.operation.kind === 'export' && outcome.status === 'unconfirmed' ? COPY.exportFailed : COPY[outcome.status]
      : COPY.unconfirmed;
    return <><span className="font-medium text-primary">“{target.title}”</span> · {label}
      {outcome?.reason && outcome.reason !== (above && projection.outcomes.get(above.id)?.reason) ? <p className="mt-1 break-words">{outcome.reason}</p> : null}</>;
  };
  return <>
    {(progress && !exportProgressShown) || (!compact && (progress || result)) ? <ProgressStatus
      className={statusLine ? 'mt-1.5 text-[12px] text-secondary' : 'sr-only'} phase={progress ? 'working' : null} text={statusLine ?? ''}
      done={progress?.done} total={progress?.total} /> : null}
    {result && compactExport ? <section aria-label={COPY.results} className="mt-1.5 rounded border border-success-border bg-success-surface px-2.5 py-1 text-[11px]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div aria-live="polite" aria-atomic="true" className="min-w-0">
          {zipReceipt}
          <p className={zipReceipt ? 'text-secondary' : 'font-medium text-primary'}>
            {result.exportDelivery === 'zip' || projection.alreadyThere > 0 ? projection.summary
              : PROJECT_BATCH_EXPORT_COPY.requestedPhotos(result.outcomes.length, result.exportDelivery, result.exportFolderName)}
          </p>
        </div>
        <p className="text-secondary">{exportScope}</p>
        <button className={COMPACT_ACTION_CLASS}
          disabled={busy} onClick={dismissResults} type="button">{COPY.dismiss}</button>
        <ResultDetails summary={PROJECT_BATCH_EXPORT_COPY.details}>
          <h2 className="focus-ring rounded text-[12px] font-medium text-primary" ref={heading} tabIndex={-1}>{COPY.results}</h2>
          {exportNotice ? <p className="mt-1 text-[11px] leading-5 text-secondary">{exportNotice}</p> : null}
          <TargetPages items={projection.targets} render={renderOutcome} />
        </ResultDetails>
      </div>
    </section> : result && compactMark ? <section aria-label={COPY.results} className="mt-1.5 rounded bg-panel px-2.5 py-1.5 text-[12px]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p aria-atomic="true" aria-live="polite" className="min-w-0 text-primary" role="status">
          {result.operation.kind === 'remove' ? COPY.photosRemoved(result.outcomes.length) : <>
            <span className="font-medium">{operationLabel(result.operation)}</span>
            <span className="text-secondary"> · </span>
            <span className="text-secondary">{projection.summary}</span>
          </>}
        </p>
        {onUndo ? (
          <ProjectUndoButton busy={busy} className={COMPACT_ACTION_CLASS + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-dim'} onFocusLost={onUndoFocusLost} onUndo={onUndo}>
            {COPY.undoMarks}
          </ProjectUndoButton>
        ) : null}
        <button className={COMPACT_ACTION_CLASS}
          disabled={busy} onClick={dismissResults} type="button">{COPY.dismiss}</button>
        <ResultDetails summary={COPY.resultDetails}>
          <h2 className="focus-ring rounded text-[12px] font-medium text-primary" ref={heading} tabIndex={-1}>{COPY.results}</h2>
          <TargetPages items={projection.targets} render={renderOutcome} />
        </ResultDetails>
      </div>
    </section> : result ? <section aria-label={COPY.results} className="mt-2 rounded-floating bg-panel p-3">
      <h2 className="focus-ring rounded text-[12px] font-medium text-primary" ref={heading} tabIndex={-1}>{COPY.results}</h2>
      <p className="mt-1 text-[11px] text-secondary">{operationLabel(result.operation)}</p>
      {exportScope ? <p className="text-[11px] text-secondary">{exportScope}</p> : null}
      {zipReceipt}
      {result.operation.kind === 'export' && exportNotice ? <p className="mt-2 text-[11px] leading-5 text-secondary">{exportNotice}</p> : null}
      {manifestIssue ? (
        <p role={manifestIssue === 'stopped' ? undefined : 'alert'} className="mt-2 text-[11px] text-primary">
          {manifestIssue === 'stopped' ? PROJECT_BATCH_EXPORT_COPY.manifestStopped : PROJECT_BATCH_EXPORT_COPY.manifestFailed}
          {typeof manifestIssue === 'object' ? ` ${manifestIssue.storageFull}` : null}
        </p>
      ) : null}
      <TargetPages items={projection.targets} render={renderOutcome} />
      {!isExport && anyRetryable ? <p className="mt-2 text-[11px] leading-5 text-secondary">{COPY.retryNotice}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {undoFirst
          ? <ProjectUndoButton busy={busy || leadHeld} className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-dim'} onFocusLost={onUndoFocusLost} onUndo={onUndo}>{COPY.undoMarks}</ProjectUndoButton> : null}
        {isExport ? (retryAvailable ? (
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={busy} {...busyRefusal(!undoFirst && leadHeld, onRetry)} type="button">{PROJECT_BATCH_EXPORT_COPY.resume}</button>
        ) : null) : anyRetryable ? (retryRefusal !== null ? (
          <Tooltip content={retryRefusal} side="top">
            <button aria-disabled aria-label={refusedProjectControlName(COPY.retry, retryRefusal)} className={DIALOG_CANCEL_BUTTON_CLASS + ' opacity-dim'} type="button">{COPY.retry}</button>
          </Tooltip>
        ) : (
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={busy} {...busyRefusal(!undoFirst && leadHeld, onRetry)} type="button">{COPY.retry}</button>
        )) : null}
        <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={busy} onClick={dismissResults} type="button">{COPY.dismiss}</button>
      </div>
    </section> : null}
    <Dialog description={removal ? COPY.removeBody(removal.targets.length, { name: projectName, sync: projectSync }) : undefined} dismissable={!removing} initialFocusRef={cancel}
      onOpenChange={open => { if (!open) cancelRemoval(); }} open={removal !== null} returnFocusFallback={projectFocus}
      returnFocusTarget={removalResultFocus} role="alertdialog" showCloseButton={!removing}
      icon={TriangleAlert} title={removalTitle} tone="danger">
      {removal ? <RemovedUnsavedPhotos projectId={removal.projectId} targets={removal.targets} /> : null}
      {removal ? <details className="mt-2">
        <summary className="focus-ring cursor-pointer rounded text-[12px] text-secondary hover:text-primary">{COPY.removeDetails}</summary>
        <TargetPages items={removal.targets} render={target => <><span className="font-medium text-primary">“{target.title}”</span> · {COPY[target.sourceKind === 'folder' ? 'handle' : target.sourceKind]}</>} />
      </details> : null}
      <ProgressStatus className="mt-2 text-[11px] text-secondary" phase={removing && progress ? 'removing' : null}
        text={removing && progress ? COPY.progress(progress.done, progress.total) : ''} done={progress?.done} total={progress?.total} />
      <p className="mt-2 text-[12px] leading-5 text-secondary empty:hidden" role="status">{removal && busy && !removing ? PROJECT_CHANGE_STILL_FINISHING : null}</p>
      <div className={DIALOG_FOOTER_CLASS + ' mt-4'}>
        {removing && onStop ? (
          <button
            aria-disabled={stopping || undefined}
            className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-dim'}
            data-selection-removal-stop="true"
            onClick={() => {
              if (stopping) return;
              setStopping(true);
              onStop();
            }}
            type="button"
          >
            <SteadyLabel busy={stopping} rest="Stop" working="Stopping…" />
          </button>
        ) : (
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={removing} onClick={cancelRemoval} ref={cancel} type="button">{COPY.cancel}</button>
        )}
        <button className={'btn btn-solid btn-danger focus-ring-danger mo-press rounded border border-transparent bg-danger-action px-3 text-[13px] font-medium text-white hover:bg-danger-action-hover ' + DIALOG_ACTION_HEIGHT_CLASS}
          disabled={busy || removal?.targets.length === 0} onClick={() => {
            if (!removal || !isCurrentView()) return;
            const handoff = { targets: removal.targets, isCurrentView };
            confirmedRemoval.current = handoff;
            void onConfirm().then(published => {
              if (!published && confirmedRemoval.current === handoff) confirmedRemoval.current = null;
            }, () => { if (confirmedRemoval.current === handoff) confirmedRemoval.current = null; });
          }} type="button">{removalTitle}</button>
      </div>
    </Dialog>
  </>;
}

export default ProjectDocumentSelectionResults;
