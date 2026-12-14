import type { RefObject } from 'react';
import type { ProjectVersionSaveView } from './useProjectVersionSaveWorkflow';
import { PROJECT_VERSION_SAVE_COPY as COPY } from './projectVersionSaveCopy';
import { SECONDARY } from './projectButtonStyles';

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
    <p className="break-words text-[11px] text-secondary">{COPY.source(view.title, view.projectName, view.fidelity)}</p>
    <p className="text-[12px] text-primary" role="status" aria-live="polite" aria-atomic="true">{view.message}</p>
    {terminal ? <>
      <p className="text-[11px] leading-4 text-secondary">{COPY.viewNotice}</p>
      <div className="flex flex-wrap gap-2">
        {view.phase === 'blocked' && onRetry ? (
          <button className={SECONDARY} onClick={() => { resultRef.current?.focus({ preventScroll: true }); onRetry(view); }} type="button">{COPY.retry}</button>
        ) : null}
        <button className={SECONDARY} onClick={() => onViewVersions(view)} type="button">{COPY.view}</button>
        <button className={SECONDARY} onClick={event => onDismiss(view, event.currentTarget)} type="button">{COPY.dismiss}</button>
      </div>
    </> : null}
  </section>;
}
