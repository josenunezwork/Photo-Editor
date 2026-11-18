import type { ReactNode } from 'react';
import { PROJECT_IMPORT_RESULT_COPY as COPY } from './projectImportResultCopy';
import type { ProjectImportResults } from './useProjectImportResults';

export function ProjectImportResultNotice({ workflow, extraAction }: { workflow: ProjectImportResults; extraAction?: ReactNode }) {
  const result = workflow.reports.at(-1);
  if (!result) return null;
  const shown = workflow.review;
  const upgrade = result.upgrade;
  return <section aria-label={COPY.title} data-project-import-results className="shrink-0 border-b border-border bg-panel px-4 py-1.5 text-[11px]">
      <div key={result.id} data-project-import-result={result.id} className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="font-medium text-primary">{COPY.title}</span>
          <span className="min-w-0 flex-1 truncate text-secondary" title={COPY.retention}>
            {COPY.notice(result)}{result.kind === 'returned' ? ` · ${COPY.summary(result)}` : ''}
          </span>
          <button type="button" data-project-import-review className="focus-ring inline-flex h-7 items-center rounded border border-border bg-panel-raised px-2 text-[11px] text-primary hover:bg-hover aria-disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
            aria-disabled={shown !== null} onClick={event => workflow.open(result.id, event.currentTarget)}>{COPY.review}</button>
          <button type="button" className="focus-ring inline-flex h-7 items-center rounded px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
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
        {upgrade ? <div data-project-import-upgrade={upgrade.phase} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-border pt-1.5">
          {upgrade.phase === 'available' ? <>
            <span className="min-w-0 flex-1 text-primary">{upgrade.noticeText}</span>
            <button type="button" data-project-import-upgrade-open
              className="focus-ring inline-flex h-7 items-center rounded-full border border-action-border bg-action px-2.5 text-[11px] font-medium text-white hover:bg-action-hover aria-disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
              aria-disabled={shown !== null}
              onClick={event => workflow.openUpgrade?.(result.id, event.currentTarget)}>{upgrade.actionLabel}</button>
            <button type="button" data-project-import-upgrade-keep-separate
              className="focus-ring inline-flex h-7 items-center rounded border border-border bg-panel-raised px-2 text-[11px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11"
              disabled={shown?.phase === 'ready'}
              onClick={() => workflow.dismissUpgrade?.(result.id)}>{COPY.keepSeparate}</button>
          </> : upgrade.phase === 'replacing' ? <>
            <span className="min-w-0 flex-1 text-secondary" role="status">
              {COPY.replacingStatus(upgrade.done, upgrade.total, upgrade.stopping)}
            </span>
          </> : upgrade.phase === 'replaced' ? <>
            <span className="min-w-0 flex-1 text-primary" role="status">
              {upgrade.summaryText}{upgrade.undoError ? ` · ${upgrade.undoError}` : ''}
            </span>
            {upgrade.undoReceipt ? <>
              <span className="text-secondary">{COPY.undoLifetime}</span>
              <button type="button" data-project-import-upgrade-undo
                className="focus-ring inline-flex h-7 items-center rounded border border-border bg-panel-raised px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
                disabled={upgrade.undoing || shown?.phase === 'ready'}
                onClick={() => workflow.undoUpgrade?.(result.id)}>{upgrade.undoing ? COPY.undoingReplace : COPY.undoReplace}</button>
            </> : null}
          </> : <span className="min-w-0 flex-1 text-secondary" role="status">{upgrade.summaryText}</span>}
        </div> : null}
      </div>
    {shown && shown.phase !== 'ready' ? <div data-project-import-result-pending={shown.id} className="mt-1.5 flex flex-wrap items-center gap-2">
      <p role={shown.phase === 'unavailable' ? 'alert' : 'status'} className="min-w-0 flex-1 text-primary">
        {shown.phase === 'loading' ? (shown.mode === 'upgrade' ? COPY.loadingUpgrade : COPY.loading) : COPY.unavailable}</p>
      <button type="button" className="focus-ring inline-flex h-7 items-center rounded border border-border bg-panel-raised px-2 text-[11px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11"
        onClick={() => workflow.close(shown)}>{COPY.cancel}</button>
    </div> : null}
  </section>;
}
