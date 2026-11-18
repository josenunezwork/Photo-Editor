import type { RefObject } from 'react';
import type { ProjectVersionSaveView } from './useProjectVersionSaveWorkflow';
import { PROJECT_VERSION_SAVE_COPY as COPY } from './projectVersionSaveCopy';

const BUTTON = 'focus-ring min-h-8 rounded border border-border bg-input px-2 py-1 text-[11px] text-primary hover:bg-hover';
export function ProjectVersionSaveNotice({ view, resultRef, onRetry, onDismiss, onViewVersions }: {
  view: ProjectVersionSaveView | null;
  resultRef: RefObject<HTMLElement>;
  onRetry?: (view: ProjectVersionSaveView) => void;
  onDismiss: (view: ProjectVersionSaveView, focusOwner?: HTMLElement) => void;
  onViewVersions: (view: ProjectVersionSaveView) => void;
}) {
  if (!view || view.phase === 'stale-head') return null;
  const terminal = ['saved', 'not-attached', 'blocked', 'unconfirmed'].includes(view.phase);
  return <section ref={resultRef} tabIndex={-1} aria-label={COPY.title} className="focus-ring space-y-2 rounded border border-border bg-panel-raised p-2">
    <p className="break-words text-[11px] text-secondary">{COPY.source(view.title, view.projectName, view.revision, view.fidelity)}</p>
    <p className="text-[12px] text-primary" role="status" aria-live="polite" aria-atomic="true">{view.message}</p>
    {terminal ? <>
      <p className="text-[11px] leading-4 text-secondary">{COPY.viewNotice}</p>
      <div className="flex flex-wrap gap-2">
        {view.phase === 'blocked' && onRetry ? (
          <button className={BUTTON} onClick={() => onRetry(view)} type="button">{COPY.retry}</button>
        ) : null}
        <button className={BUTTON} onClick={() => onViewVersions(view)} type="button">{COPY.view}</button>
        <button className={BUTTON} onClick={event => onDismiss(view, event.currentTarget)} type="button">{COPY.dismiss}</button>
      </div>
    </> : null}
  </section>;
}
