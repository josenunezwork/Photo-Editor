import { useMemo } from 'react';
import { PHOTO_TRIAGE_COPY as COPY } from '@/lib/library/projectPhotoTriage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { projectChangeUndone, useProjectChanges } from '@/state/projectChangeOrder';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { ProjectUndoButton } from './ProjectUndoButton';
import { clearProjectTriage, flagProjectTriage, reviewProjectPhotosAgain } from './projectTriageActions';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';

// Closing hides the review only: its flags stay, and stay undoable with Cmd+Z.
const KEEP_FLAGS_CLOSE = 'Keep flags and close';

export function ProjectTriageResults({ projectId, createdAt, documents, onSelect, disabled, onUndo, onUndoFocusLost }: {
  projectId: string; createdAt: number; documents: readonly LibraryDocumentRef[]; onSelect: (photos: readonly LibraryDocumentRef[]) => void; disabled: boolean;
  onUndo: (change: ProjectChange) => void; onUndoFocusLost: () => void;
}) {
  const current = useProjectTriageStore(state => state.view);
  const view = current?.projectId === projectId && current.createdAt === createdAt ? current : null;
  const result = view?.result ?? null;
  const changes = useProjectChanges(projectId);
  // Saved flags that became too old to undo are still saved; only an Undo takes them back.
  const flagsUndone = Boolean(view?.undo && projectChangeUndone(view.undo));
  const saved = flagsUndone ? null : view?.undo ?? null;
  const chosen = useMemo(() => {
    if (!result) return [];
    const byId = new Map<string, LibraryDocumentRef>();
    for (const photo of documents) if (!byId.has(photo.id)) byId.set(photo.id, photo);
    return result.photos.flatMap(pick => { const ref = byId.get(pick.id); return ref ? [ref] : []; });
  }, [documents, result]);
  if (!view) return null;
  const total = Math.max(1, view.total);
  const done = Math.min(view.done, total);
  const button = 'btn btn-quiet focus-ring mo-press rounded border border-transparent bg-button-fill px-2 py-1 text-[12px] font-medium text-primary hover:bg-button-fill-hover';
  return <section className="mt-3 space-y-2 rounded border border-accent bg-panel p-3" aria-label={COPY.title} data-project-triage={view.phase}>
    <h2 className="text-[13px] font-semibold text-primary">{COPY.title}</h2>
    <ProgressStatus className="text-[12px] leading-5 text-secondary" phase={view.phase === 'measuring' ? 'measuring' : null} done={view.done} total={view.total}
      text={(view.phase === 'measuring' ? COPY.running(view.done, view.total) : result?.summary ?? view.message) ?? ''} />
    {view.phase === 'measuring' ? <div role="progressbar" aria-label={COPY.title} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}
      className="h-1 w-full overflow-hidden rounded-full bg-control-track">
      <div className="h-full rounded-full bg-accent transition-[width] duration-150 ease-pro motion-reduce:transition-none" style={{ width: (done / total) * 100 + '%' }} />
    </div> : null}
    {view.message && result && !flagsUndone ? <p role="status" className="text-[12px] text-secondary">{view.message}</p> : null}
    <div className="flex flex-wrap gap-2">
      {chosen.length > 0 ? <>
        {saved === null && view.refused !== 'changed' ? <button className={button} type="button" disabled={disabled || view.busy} onClick={() => void flagProjectTriage()}>{COPY.flag}</button> : null}
        {view.refused === 'changed' || view.refused === 'unread' ? <button className={button} type="button" disabled={disabled || view.busy} onClick={() => void reviewProjectPhotosAgain()}>{COPY.again}</button> : null}
        <button className={button} type="button" disabled={disabled || view.busy} onClick={() => onSelect(chosen)}>{COPY.select}</button>
      </> : null}
      {saved !== null && changes[0] === saved ? <ProjectUndoButton busy={disabled || view.busy} className={button + ' aria-disabled:opacity-50'} onFocusLost={onUndoFocusLost} onUndo={() => onUndo(saved)}>{COPY.undo}</ProjectUndoButton> : null}
      <button className={button} type="button" disabled={view.busy} onClick={clearProjectTriage}>{saved ? KEEP_FLAGS_CLOSE : COPY.clear}</button>
    </div>
  </section>;
}
