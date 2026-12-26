import { useEffect, useRef } from 'react';

import { Check, Image as ImageIcon, TriangleAlert } from 'lucide-react';

import { useLibraryStore } from '@/state/libraryStore';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { PROJECT_SNAPSHOT_OPEN_COPY as COPY } from '@/ui/projects/projectSnapshotOpenCopy';
import { useLibraryThumbnailSource } from '@/ui/projects/useLibraryThumbnailSource';
import type { SnapshotOpenBodyProps, SnapshotOpenRow } from './snapshotOpenModel';

const STATUS: Record<SnapshotOpenRow['status'], { readonly label: string; readonly pill: string; readonly icon: typeof Check | null }> = {
  opened: { label: COPY.opened, pill: 'bg-success-surface text-success', icon: Check },
  opening: { label: COPY.opening, pill: 'bg-accent-surface text-accent', icon: null },
  refused: { label: COPY.refusedLabel, pill: 'bg-danger-surface text-ai-error-raised', icon: TriangleAlert },
  unconfirmed: { label: COPY.unconfirmedLabel, pill: 'bg-warn-surface text-warn', icon: TriangleAlert },
  'not-started': { label: COPY.notStarted, pill: 'bg-control-fill-hover text-secondary', icon: null },
};

/** True while the focus is nowhere a person put it: on the page, the window itself, or the window's own close button. */
function focusIsFree(container: HTMLDivElement | null): boolean {
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  const dialog = container?.closest('[role="dialog"]');
  return !!dialog && (active === dialog || active === dialog.querySelector('button[aria-label^="Close "]'));
}

function RowThumbnail({ id }: { id: string }) {
  const source = useLibraryThumbnailSource(useLibraryStore(state => state.projects.find(project => project.id === state.hubProjectId)
    ?.documents.find(ref => ref.id === id)?.thumbnail));
  if (source) return <img alt="" className="h-9 w-9 shrink-0 rounded bg-inset object-cover" src={source} />;
  return (
    <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-inset text-muted">
      <ImageIcon className="h-4 w-4" strokeWidth={2} />
    </span>
  );
}

/** The resident dialog owns focus; loading this body never remounts its shell. */
export function ProjectSnapshotOpenDialog({ view, start, stop, close, continueEditing }: SnapshotOpenBodyProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const opened = view.rows.filter(row => row.status === 'opened').length;
  const canContinue = view.phase === 'settled' && view.rows.some(row => row.status === 'opened' || row.status === 'unconfirmed');

  // The button of one step goes away with it, and the next step's takes its place.
  useEffect(() => {
    if (focusIsFree(containerRef.current)) nextRef.current?.focus();
  }, [view.phase]);

  return (
    <div className="min-w-0 space-y-4" data-snapshot-open-phase={view.phase} ref={containerRef}>
      {view.phase === 'running' ? (
        <div
          aria-label={COPY.progress}
          aria-valuemax={view.rows.length}
          aria-valuemin={0}
          aria-valuenow={opened}
          className="h-1.5 w-full overflow-hidden rounded-full bg-control-fill"
          data-snapshot-open-progress="true"
          role="progressbar"
        >
          <ProgressFill percent={opened / view.rows.length * 100} />
        </div>
      ) : null}

      {view.phase === 'settled' && view.rows.length > 0 ? (
        <ol aria-label={COPY.list} className="max-h-[34vh] divide-y divide-hairline overflow-y-auto rounded-floating bg-control-fill py-1">
          {view.rows.map(row => {
            const status = STATUS[row.status];
            return (
              <li className="flex min-h-12 items-center gap-3 px-3 py-2" data-row-status={row.status} key={row.target.id}>
                <RowThumbnail id={row.target.id} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium leading-5 text-primary">{row.target.title}</p>
                  {row.reason ? (
                    <p className={'mt-0.5 break-words text-[12px] leading-4 ' + (row.status === 'refused' ? 'text-ai-error-raised' : 'text-warn')}>
                      {row.reason}
                    </p>
                  ) : null}
                </div>
                <span className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium ${status.pill}`}>
                  {status.icon ? <status.icon aria-hidden="true" className="h-3 w-3" strokeWidth={2} /> : null}
                  {status.label}
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}

      <div className="flex items-center justify-end gap-2" data-snapshot-open-actions="true">
        {view.phase === 'question' ? (
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close} type="button">{COPY.cancel}</button>
        ) : view.phase === 'running' ? (
          <button
            aria-disabled={view.stopped || undefined}
            className={DIALOG_CANCEL_BUTTON_CLASS}
            onClick={() => { if (!view.stopped) stop(); }}
            ref={nextRef}
            type="button"
          >
            {COPY.stop}
          </button>
        ) : (
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close} ref={canContinue ? undefined : nextRef} type="button">{COPY.close}</button>
        )}
        {view.phase === 'question' ? (
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={start} ref={nextRef} type="button">{COPY.open(view.rows.length)}</button>
        ) : canContinue ? (
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={continueEditing} ref={nextRef} type="button">{COPY.continue}</button>
        ) : null}
      </div>
    </div>
  );
}
