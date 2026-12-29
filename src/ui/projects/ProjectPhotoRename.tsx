import { useEffect, useId, useState } from 'react';
import { Pencil } from '@/ui/icons/toolIcons';
import { Dialog } from '@/ui/primitives';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { photoNameChanges, renameProjectPhotos, type PhotoRenameRequest } from '@/lib/library/projectPhotoNames';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useLibraryStore } from '@/state/libraryStore';
import { recordedWrite, useProjectChanges } from '@/state/projectUndoStack';
import { refusedChangeWords } from '@/ui/primitives/confirmDialogCopy';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';
import { SECONDARY } from './projectButtonStyles';
import { ProjectUndoButton } from './ProjectUndoButton';

type PhotoNameTarget = Pick<LibraryDocumentRef, 'id' | 'title' | 'product'>;

const RENAME_FILES_HELP = 'Only display names change; files on disk keep their names.';
const RENAME_PATTERN_HELP = `Tokens: {n} (1, 2…), {nnnn} (0001, 0002…), {title}. ${RENAME_FILES_HELP}`;
const RENAME_PRODUCT_PATTERN_HELP = `Tokens: {n} (1, 2…), {nnnn} (0001, 0002…), {title}, {sku}, {handle}. ${RENAME_FILES_HELP}`;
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
      const { result, change } = await recordedWrite(project.id, step => renameProjectPhotos(request, step),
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
    } catch (error) { if (reservation.current()) setStatus({ message: refusedChangeWords(error, COPY.failed) }); }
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
  const formId = useId();
  const one = targets.length === 1;
  const hasProduct = targets.some(target => Boolean(target.product));
  const changes = photoNameChanges(targets, pattern);
  // Tokens work in a single name too, but there the result is worth a line only when it differs from what is typed.
  const preview = one ? changes.filter(change => change.after !== pattern.trim()) : changes;
  return <Dialog open icon={Pencil} title={one ? COPY.renameOne : COPY.rename} onOpenChange={open => { if (!open) onClose(); }} dismissable={!busy}
    footer={<>
      <button aria-disabled={busy || undefined} className={DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} type="button" onClick={() => { if (!busy) onClose(); }}>{COPY.cancel}</button>
      {/* While busy, the click (and Enter's implicit click) is refused so the form never submits twice. */}
      <button aria-disabled={(busy && changes.length > 0) || undefined} className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={changes.length === 0} form={formId}
        onClick={event => { if (busy) event.preventDefault(); }} type="submit">{COPY.save}</button>
    </>}>
    <form className="grid gap-2 text-[12px] text-secondary" id={formId} onSubmit={event => { event.preventDefault(); if (changes.length && !busy) onSave(pattern); }}>
      <label className="block text-primary">{one ? COPY.name : COPY.pattern}
        <input autoFocus className={TEXT_FIELD_CLASS.dialog + ' mt-1'} maxLength={256}
          onFocus={event => event.currentTarget.select()} value={pattern} onChange={event => setPattern(event.currentTarget.value)} />
      </label>
      <p>{one ? RENAME_FILES_HELP : hasProduct ? RENAME_PRODUCT_PATTERN_HELP : RENAME_PATTERN_HELP}</p>
      {pattern.trim().length > 0 && changes.length === 0 ? (
        <p data-photo-rename-empty-hint="true" role="status">{RENAME_EMPTY_RESULT_HINT}</p>
      ) : null}
      {preview.length ? <ul className="max-h-36 overflow-auto">{preview.slice(0, 5).map(change => <li key={change.id}>{change.after}</li>)}</ul> : null}
      {message ? <p role="alert">{message}</p> : null}
    </form>
  </Dialog>;
}
