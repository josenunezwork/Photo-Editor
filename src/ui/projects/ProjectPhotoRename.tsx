import { useEffect, useState } from 'react';
import { Pencil } from '@/ui/icons/toolIcons';
import { Dialog } from '@/ui/primitives';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { photoNameChanges, renameProjectPhotos, type PhotoRenameRequest } from '@/lib/library/projectPhotoNames';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useLibraryStore } from '@/state/libraryStore';
import { recordedWrite, useProjectChanges } from '@/state/projectChangeOrder';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';
import { SECONDARY } from './projectButtonStyles';
import { ProjectUndoButton } from './ProjectUndoButton';

type PhotoNameTarget = Pick<LibraryDocumentRef, 'id' | 'title' | 'product'>;

const RENAME_PATTERN_HELP =
  'Tokens: {n} (1, 2…), {nnnn} (0001, 0002…), {title}, {sku}, {handle}. Only display names change; files on disk keep their names.';
const RENAME_EMPTY_RESULT_HINT =
  'At least one photo would have an empty name or share a name with another. Add {n} or {nnnn} to tell them apart.';

/** `undoChange` is the page's own Undo: it takes the reservation and reports the outcome for every kind of change. `focusPhotos` places focus once its button goes. */
export function useProjectPhotoRename(project: LibraryProject, reserve: () => { finish: () => void; current: () => boolean } | null,
  undoChange: (change: ProjectChange) => Promise<unknown>, focusPhotos: () => void) {
  const [targets, setTargets] = useState<readonly PhotoNameTarget[] | null>(null);
  const changes = useProjectChanges(project.id);
  const newest = changes[0]?.field === 'title' && changes[0].createdAt === project.createdAt ? changes[0] : null;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ message: string; change?: ProjectChange } | null>(null);
  useEffect(() => { setTargets(null); setStatus(null); }, [project.id, project.createdAt]);
  const apply = async (request: PhotoRenameRequest) => {
    const reservation = reserve();
    if (!reservation) return;
    setBusy(true); setStatus(null);
    try {
      // The write refuses unless every `before` is the stored name, so the request is also the receipt.
      const { result, change } = await recordedWrite(project.id, () => renameProjectPhotos(request),
        (written): ProjectChange | null => written.status === 'changed' ? { ...request, field: 'title' } : null);
      let cacheFailed = false;
      if (result.status !== 'missing') {
        try { useLibraryStore.getState().applySyncProjectPostimage(result.project); }
        catch { cacheFailed = true; }
      }
      // Only the dialog and its message belong to the visit that started the write.
      if (!reservation.current()) return;
      if (change) {
        setTargets(null);
        setStatus({ message: cacheFailed ? COPY.refresh : COPY.renamed(request.changes.length), change });
      } else setStatus({ message: COPY.conflict });
    } catch { if (reservation.current()) setStatus({ message: COPY.failed }); }
    finally { reservation.finish(); setBusy(false); }
  };
  const undo = async (change: ProjectChange) => {
    setBusy(true);
    try { await undoChange(change); } finally { setBusy(false); }
  };
  const message = status && (!status.change || changes.includes(status.change)) ? status.message : '';
  return {
    open: targets !== null, busy, message,
    begin: (refs: readonly LibraryDocumentRef[]) => {
      if (refs.length) {
        setTargets(refs.map(ref => ({ id: ref.id, title: ref.title, ...(ref.product ? { product: ref.product } : {}) })));
        setStatus(null);
      }
    },
    notice: message || newest ? <div className="mt-2 flex items-center gap-2 text-[11px] text-secondary" role="status">
      {message}{newest ? <ProjectUndoButton busy={busy} className={SECONDARY} onFocusLost={focusPhotos} onUndo={() => void undo(newest)}>{COPY.undo}</ProjectUndoButton> : null}
    </div> : null,
    dialog: targets ? <PhotoRenameDialog key={targets.map(ref => ref.id).join('|')} targets={targets} busy={busy} message={message}
      onClose={() => { if (!busy) setTargets(null); }}
      onSave={pattern => void apply({ projectId: project.id, createdAt: project.createdAt, changes: photoNameChanges(targets, pattern) })} /> : null,
  };
}

function PhotoRenameDialog({ targets, busy, message, onClose, onSave }: {
  targets: readonly PhotoNameTarget[]; busy: boolean; message: string; onClose: () => void; onSave: (pattern: string) => void;
}) {
  const [pattern, setPattern] = useState(targets.length === 1 ? targets[0].title : 'Photo {n}');
  const changes = photoNameChanges(targets, pattern);
  return <Dialog open icon={Pencil} title={targets.length === 1 ? COPY.renameOne : COPY.rename} onOpenChange={open => { if (!open) onClose(); }} dismissable={!busy}>
    <form onSubmit={event => { event.preventDefault(); if (changes.length && !busy) onSave(pattern); }}>
      <label className="mt-3 block text-[12px] text-primary">{targets.length === 1 ? COPY.name : COPY.pattern}
        <input autoFocus className="control-field focus-ring mt-1 h-8 w-full rounded bg-control-fill px-2.5 text-[13px] text-primary transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover" maxLength={256}
          onFocus={event => event.currentTarget.select()} value={pattern} onChange={event => setPattern(event.currentTarget.value)} />
      </label>
      <p className="mt-2 text-[12px] text-secondary">{RENAME_PATTERN_HELP}</p>
      {pattern.trim().length > 0 && changes.length === 0 ? (
        <p className="mt-1.5 text-[12px] text-secondary" data-photo-rename-empty-hint="true" role="status">{RENAME_EMPTY_RESULT_HINT}</p>
      ) : null}
      <ul className="my-3 max-h-36 overflow-auto text-[12px] text-secondary">{changes.slice(0, 5).map(change => <li key={change.id}>{change.after}</li>)}</ul>
      {message ? <p role="alert" className="my-2 text-[12px] text-secondary">{message}</p> : null}
      <div className="flex justify-end gap-2"><button aria-disabled={busy || undefined} className={SECONDARY} type="button" onClick={() => { if (!busy) onClose(); }}>{COPY.cancel}</button>
        {/* While busy, the click (and Enter's implicit click) is refused so the form never submits twice. */}
        <button aria-disabled={(busy && changes.length > 0) || undefined} className={SECONDARY} disabled={changes.length === 0}
          onClick={event => { if (busy) event.preventDefault(); }} type="submit">{COPY.save}</button></div>
    </form>
  </Dialog>;
}
