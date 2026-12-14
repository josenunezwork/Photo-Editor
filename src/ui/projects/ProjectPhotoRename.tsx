import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { Dialog } from '@/ui/primitives';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { photoNameChanges, renameProjectPhotos, type PhotoRenameRequest } from '@/lib/library/projectPhotoNames';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';
import { SECONDARY } from './projectButtonStyles';

type PhotoNameTarget = Pick<LibraryDocumentRef, 'id' | 'title'>;

// A completed rename remains undoable when Project Detail unmounts. Keep receipts in memory for this tab.
const useRenameReceipts = create<ReadonlyMap<string, PhotoRenameRequest>>(() => new Map());

export function useProjectPhotoRename(project: LibraryProject, reserve: () => { finish: () => void; current: () => boolean } | null) {
  const [targets, setTargets] = useState<readonly PhotoNameTarget[] | null>(null);
  const receipt = useRenameReceipts(receipts => {
    const latest = receipts.get(project.id);
    return latest?.createdAt === project.createdAt ? latest : null;
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { setTargets(null); setMessage(''); }, [project.id, project.createdAt]);
  const apply = async (request: PhotoRenameRequest, undo: boolean) => {
    const reservation = reserve();
    if (!reservation) return;
    setBusy(true); setMessage('');
    try {
      const result = await renameProjectPhotos(request, undo);
      let cacheFailed = false;
      if (result.status !== 'missing') {
        try { useLibraryStore.getState().applySyncProjectPostimage(result.project); }
        catch { cacheFailed = true; }
      }
      // Only the dialog and its message belong to the visit that started the write.
      if (result.status === 'changed' || undo) {
        useRenameReceipts.setState(receipts => {
          if (undo && receipts.get(request.projectId) !== request) return receipts;
          const next = new Map(receipts);
          if (undo) next.delete(request.projectId);
          else next.set(request.projectId, request);
          return next;
        }, true);
      }
      if (!reservation.current()) return;
      if (result.status === 'changed') {
        setTargets(null);
        setMessage(cacheFailed ? COPY.refresh : undo ? '' : COPY.renamed(request.changes.length));
      } else setMessage(COPY.conflict);
    } catch { if (reservation.current()) setMessage(COPY.failed); }
    finally { reservation.finish(); setBusy(false); }
  };
  const undo = () => { if (receipt && !busy) void apply(receipt, true); };
  return {
    open: targets !== null, busy, message,
    begin: (refs: readonly LibraryDocumentRef[]) => { if (refs.length) { setTargets(refs.map(ref => ({ id: ref.id, title: ref.title }))); setMessage(''); } },
    undo,
    canUndo: receipt !== null,
    receipt,
    notice: message || receipt ? <div className="mt-2 flex items-center gap-2 text-[11px] text-secondary" role="status">
      {message}{receipt ? <button aria-disabled={busy || undefined} className={SECONDARY} onClick={() => { if (!busy) undo(); }} type="button">{COPY.undo}</button> : null}
    </div> : null,
    dialog: targets ? <PhotoRenameDialog key={targets.map(ref => ref.id).join('|')} targets={targets} busy={busy} message={message}
      onClose={() => { if (!busy) setTargets(null); }}
      onSave={pattern => void apply({ projectId: project.id, createdAt: project.createdAt, changes: photoNameChanges(targets, pattern) }, false)} /> : null,
  };
}

function PhotoRenameDialog({ targets, busy, message, onClose, onSave }: {
  targets: readonly PhotoNameTarget[]; busy: boolean; message: string; onClose: () => void; onSave: (pattern: string) => void;
}) {
  const [pattern, setPattern] = useState(targets.length === 1 ? targets[0].title : 'Photo {n}');
  const changes = photoNameChanges(targets, pattern);
  return <Dialog open title={targets.length === 1 ? COPY.renameOne : COPY.rename} onOpenChange={open => { if (!open) onClose(); }} dismissable={!busy}>
    <form onSubmit={event => { event.preventDefault(); if (changes.length && !busy) onSave(pattern); }}>
      <label className="mt-3 block text-[12px] text-primary">{targets.length === 1 ? COPY.name : COPY.pattern}
        <input autoFocus className="focus-ring mt-1 h-9 w-full rounded border border-border bg-input px-2" maxLength={256}
          onFocus={event => event.currentTarget.select()} value={pattern} onChange={event => setPattern(event.currentTarget.value)} />
      </label>
      <p className="mt-2 text-[12px] text-secondary">{COPY.patternHelp}</p>
      <ul className="my-3 max-h-36 overflow-auto text-[12px] text-secondary">{changes.slice(0, 5).map(change => <li key={change.id}>{change.after}</li>)}</ul>
      {message ? <p role="alert" className="my-2 text-[12px] text-secondary">{message}</p> : null}
      <div className="flex justify-end gap-2"><button aria-disabled={busy || undefined} className={SECONDARY} type="button" onClick={() => { if (!busy) onClose(); }}>{COPY.cancel}</button>
        {/* While busy, the click (and Enter's implicit click) is refused so the form never submits twice. */}
        <button aria-disabled={(busy && changes.length > 0) || undefined} className={SECONDARY} disabled={changes.length === 0}
          onClick={event => { if (busy) event.preventDefault(); }} type="submit">{COPY.save}</button></div>
    </form>
  </Dialog>;
}
