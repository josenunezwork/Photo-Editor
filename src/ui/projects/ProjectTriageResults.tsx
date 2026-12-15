import { useMemo } from 'react';
import { PHOTO_TRIAGE_COPY as COPY } from '@/lib/library/projectPhotoTriage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useProjectChanges } from '@/state/projectChangeOrder';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { clearProjectTriage, flagProjectTriage } from './projectTriageActions';

// Closing hides the review only: its flags stay, and stay undoable with Cmd+Z.
const KEEP_FLAGS_CLOSE = 'Keep flags and close';

export function ProjectTriageResults({ projectId, createdAt, documents, onSelect, disabled, reserve, onUndo }: {
  projectId: string; createdAt: number; documents: readonly LibraryDocumentRef[]; onSelect: (photos: readonly LibraryDocumentRef[]) => void; disabled: boolean;
  reserve: () => { finish: () => void } | null; onUndo: (change: ProjectChange) => void;
}) {
  const current = useProjectTriageStore(state => state.view);
  const view = current?.projectId === projectId && current.createdAt === createdAt ? current : null;
  const result = view?.result ?? null;
  const changes = useProjectChanges(projectId);
  const saved = view?.undo && changes.includes(view.undo) ? view.undo : null;
  const chosen = useMemo(() => {
    if (!result) return [];
    const byId = new Map<string, LibraryDocumentRef>();
    for (const photo of documents) if (!byId.has(photo.id)) byId.set(photo.id, photo);
    return result.photos.flatMap(pick => { const ref = byId.get(pick.id); return ref ? [ref] : []; });
  }, [documents, result]);
  if (!view) return null;
  const flag = async () => {
    const reservation = reserve();
    if (!reservation) return;
    try { await flagProjectTriage(); } finally { reservation.finish(); }
  };
  const button = 'focus-ring rounded border border-border px-2 py-1 text-[12px] text-primary hover:bg-hover disabled:opacity-50';
  return <section className="mt-3 space-y-2 rounded border border-accent bg-panel p-3" aria-label={COPY.title} data-project-triage={view.phase}>
    <h3 className="text-[13px] font-semibold text-primary">{COPY.title}</h3>
    <p role="status" className="text-[12px] leading-5 text-secondary">{view.phase === 'measuring' ? COPY.running(view.done, view.total) : result?.summary ?? view.message}</p>
    {view.phase === 'measuring' ? <progress className="w-full" aria-label={COPY.title} value={view.done} max={Math.max(1, view.total)} /> : null}
    {view.message && result && (saved || !view.undo) ? <p role="status" className="text-[12px] text-secondary">{view.message}</p> : null}
    <div className="flex flex-wrap gap-2">
      {chosen.length > 0 ? <>
        {saved === null ? <button className={button} type="button" disabled={disabled || view.busy} onClick={() => void flag()}>{COPY.flag}</button> : null}
        <button className={button} type="button" disabled={disabled || view.busy} onClick={() => onSelect(chosen)}>{COPY.select}</button>
      </> : null}
      {saved !== null && changes[0] === saved ? <button className={button} type="button" disabled={disabled || view.busy} onClick={() => onUndo(saved)}>{COPY.undo}</button> : null}
      <button className={button} type="button" disabled={view.busy} onClick={clearProjectTriage}>{saved ? KEEP_FLAGS_CLOSE : COPY.clear}</button>
    </div>
  </section>;
}
