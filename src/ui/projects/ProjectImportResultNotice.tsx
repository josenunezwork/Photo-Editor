import { PROJECT_IMPORT_RESULT_COPY as COPY } from './projectImportResultCopy';
import type { ProjectImportResults } from './useProjectImportResults';

export function ProjectImportResultNotice({ workflow }: { workflow: ProjectImportResults }) {
  if (!workflow.reports.length) return null;
  const shown = workflow.review;
  return <section aria-label={COPY.title} data-project-import-results className="shrink-0 border-b border-border bg-panel px-3 py-2 text-[12px]">
    <p className="font-medium text-primary">{COPY.title}</p>
    <p className="text-[11px] text-secondary">{COPY.retention}</p>
    <div className="mt-1 max-h-40 space-y-1 overflow-y-auto">
      {workflow.reports.map(result => <div key={result.id} data-project-import-result={result.id} className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere] text-secondary"><p>{COPY.notice(result)}</p>
          {result.kind === 'returned' ? <p className="text-[11px]">{COPY.summary(result)}</p> : null}</div>
        <button type="button" data-project-import-review className="focus-ring min-h-9 rounded border border-control px-2 text-primary hover:bg-hover aria-disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
          aria-disabled={shown !== null} onClick={event => workflow.open(result.id, event.currentTarget)}>{COPY.review}</button>
        <button type="button" className="focus-ring min-h-9 rounded px-2 text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          disabled={shown?.phase === 'ready'} onClick={event => {
            const button = event.currentTarget;
            const notice = button.closest('[data-project-import-results]');
            if (button.ownerDocument.activeElement === button && notice) {
              const target = Array.from(notice.querySelectorAll<HTMLButtonElement>('[data-project-import-review]'))
                .find(candidate => candidate.closest('[data-project-import-result]') !== button.closest('[data-project-import-result]'));
              (target ?? notice.parentElement)?.focus({ preventScroll: true });
            }
            workflow.dismiss(result.id);
          }}>{COPY.dismiss}</button>
      </div>)}
    </div>
    {shown && shown.phase !== 'ready' ? <div data-project-import-result-pending={shown.id} className="mt-2 flex flex-wrap items-center gap-2">
      <p role={shown.phase === 'unavailable' ? 'alert' : 'status'} className="min-w-0 flex-1 text-primary">
        {shown.phase === 'loading' ? COPY.loading : COPY.unavailable}</p>
      <button type="button" className="focus-ring min-h-9 rounded border border-control px-2 text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11"
        onClick={() => workflow.close(shown)}>{COPY.cancel}</button>
    </div> : null}
  </section>;
}
