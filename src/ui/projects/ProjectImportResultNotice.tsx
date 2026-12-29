import type { ReactNode } from 'react';
import { useLibraryStore } from '@/state/libraryStore';
import type { ProjectImportResult } from './projectImportResultModel';
import { importResultHasDiagnostics, PROJECT_IMPORT_RESULT_COPY as COPY } from './projectImportResultCopy';
import type { ProjectImportResults } from './useProjectImportResults';

/** The result as the project stands now: Undo takes added photos out, and Redo brings them back. */
function useResultNow(result: ProjectImportResult | undefined): ProjectImportResult | null {
  // A replace folds the photos it added into the ones already there, so they are no longer photos to count or show.
  const ids = result?.upgrade?.phase === 'replacing' || result?.upgrade?.phase === 'replaced' ? undefined : result?.addedIds;
  const held = useLibraryStore(state => {
    const project = ids && state.projects.find(entry => entry.id === result?.projectId);
    if (!project) return null;
    const here = new Set(project.documents.map(ref => ref.id));
    return ids.filter(id => here.has(id)).length;
  });
  if (!result || held === null || result.reportedAdded === null || held >= result.reportedAdded) return result ?? null;
  if (held === 0 && !result.skipped && !result.unattempted && !result.alreadyInProject) return null;
  return { ...result, reportedAdded: held, ...(held === 0 ? { addedIds: undefined } : {}) };
}

export function ProjectImportResultNotice({ workflow, extraAction, onShowPhotos }: {
  workflow: ProjectImportResults; extraAction?: ReactNode; onShowPhotos?: (projectId: string, ids: readonly string[]) => void;
}) {
  const result = useResultNow(workflow.reports.at(-1));
  if (!result) return null;
  const shown = workflow.review;
  const upgrade = result.upgrade;
  const UpgradeStrip = workflow.UpgradeStrip;
  const hasDiagnostics = importResultHasDiagnostics(result);
  const why = COPY.why(result);
  // A replace folds the photos it added into the ones already there, so they are no longer photos to show.
  const addedIds = upgrade?.phase === 'replacing' || upgrade?.phase === 'replaced' ? undefined : result.addedIds;
  return <section aria-label={COPY.title} data-project-import-results className="shrink-0 border-b border-border bg-panel px-4 py-1.5 text-[11px]">
      <div key={result.id} data-project-import-result={result.id} className="space-y-1.5">
        {result.stopReason ? <p role="status" className="break-words text-primary">{result.stopReason.text}</p> : null}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span aria-live="polite" className="min-w-0 flex-1 break-words text-primary" title={COPY.retention}>
            {COPY.banner(result)}
          </span>
          {onShowPhotos && addedIds?.length ? <button type="button" data-project-import-show-photos className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center rounded border border-transparent bg-button-fill px-2 text-[11px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            onClick={() => onShowPhotos(result.projectId, addedIds)}>{COPY.showNewPhotos}</button> : null}
          {hasDiagnostics ? <button type="button" data-project-import-review className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center rounded border border-transparent bg-button-fill px-2 text-[11px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            aria-disabled={shown !== null} onClick={event => workflow.open(result.id, event.currentTarget)}>{COPY.review}</button> : null}
          <button type="button" className="btn btn-ghost focus-ring mo-press inline-flex h-7 items-center rounded px-2 text-[11px] font-medium text-secondary hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11"
            disabled={shown?.phase === 'ready' || upgrade?.phase === 'replacing'} onClick={event => {
              const button = event.currentTarget;
              const notice = button.closest('[data-project-import-results]');
              if (button.ownerDocument.activeElement === button && notice) {
                notice.parentElement?.focus({ preventScroll: true });
              }
              workflow.dismiss(result.id);
            }}>{COPY.dismiss}</button>
          {extraAction}
        </div>
        {why.length > 0 ? <ul className="space-y-0.5 pb-0.5 text-secondary" data-project-import-why>
          {why.map(line => <li key={line} className="break-words">{line}</li>)}
        </ul> : null}
        {upgrade && UpgradeStrip ? <UpgradeStrip result={result} shown={shown} workflow={workflow} /> : null}
      </div>
    {shown && shown.phase !== 'ready' ? <div data-project-import-result-pending={shown.id} className="mt-1.5 flex flex-wrap items-center gap-2">
      <p role={shown.phase === 'unavailable' ? 'alert' : 'status'} className="min-w-0 flex-1 text-primary">
        {shown.phase === 'loading' ? (shown.mode === 'upgrade' ? COPY.loadingUpgrade : COPY.loading) : COPY.unavailable}</p>
      <button type="button" className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center rounded border border-transparent bg-button-fill px-2 text-[11px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
        onClick={() => workflow.close(shown)}>{COPY.cancel}</button>
    </div> : null}
  </section>;
}
