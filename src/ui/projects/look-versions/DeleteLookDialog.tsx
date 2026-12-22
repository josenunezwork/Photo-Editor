import { BUSY_REFUSED_CLASS, busyRefusal } from '@/ui/primitives/busyRefusal';
import { useEffect, useRef, useState } from 'react';
import { Trash2 } from '@/ui/icons/startupIcons';
import { CONFIRM_CANCEL_BUTTON_CLASS, CONFIRM_DANGER_BUTTON_CLASS } from '@/ui/primitives/ConfirmDialog';
import { Dialog } from '@/ui/primitives/Dialog';
import { hotFolderAvailable, scheduleRunAvailable } from '@/ui/projects/desktopRunsAvailable';
import type { LibraryProject } from '@/lib/library/types';
import type { SavedProjectMethod } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';
import { deleteSavedLook, MAX_DELETED_LOOKS } from './lookTrash';
import { DELETE_LOOK_COPY as COPY, lookDeleteText } from './lookVersionCopy';
import type { LookVersionUse } from './lookVersionUse';
import { readWholeLookUse } from './wholeLookUse';

/** Asks before a whole saved look moves to Recently deleted, and says what was made with it. */
export function DeleteLookDialog({ project, look, onClose, onDeleted, returnFocus }: {
  readonly project: LibraryProject;
  /** The look as it was when Delete… was pressed; a version saved since refuses the delete. */
  readonly look: SavedProjectMethod;
  readonly onClose: () => void;
  /** Called once the look is gone from the saved looks; null when another tab deleted it first. */
  readonly onDeleted: (deletionId: string | null) => void;
  /** `deleted`: the look's row is about to leave the list, so focus must not go back to it. */
  readonly returnFocus: (deleted: boolean) => HTMLElement | null;
}) {
  // Undefined while the runs are read, null when they could not be.
  const [use, setUse] = useState<LookVersionUse | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const live = useRef(true);
  const deleted = useRef(false);
  const readUse = () => readWholeLookUse(project, look.methodId);
  const firstRead = useRef(readUse);
  useEffect(() => {
    live.current = true;
    void firstRead.current().then(answer => { if (live.current) setUse(answer); });
    return () => { live.current = false; };
  }, []);
  const note = use === undefined ? null : lookDeleteText(look.name, look.versions.length, use, {
    unattended: hotFolderAvailable() || scheduleRunAvailable(),
  });
  const confirm = async () => {
    if (busy || !note || note.blocked) return;
    setBusy(true);
    setFailed(null);
    // Read again at the press: a run started while the question was open refuses it.
    const now = await readUse();
    if (now?.running) { if (live.current) { setUse(now); setBusy(false); } return; }
    const result = await deleteSavedLook(project.id, look.versions.map(entry => entry.version));
    if (result.status === 'deleted' || result.status === 'gone') {
      deleted.current = true;
      onDeleted(result.status === 'deleted' ? result.deletionId : null);
      if (live.current) onClose();
      return;
    }
    if (!live.current) return;
    setBusy(false);
    setFailed(result.status === 'full' ? COPY.full(MAX_DELETED_LOOKS) : COPY[result.status]);
  };
  return <Dialog description={note?.text ?? COPY.checking} dismissable={!busy} icon={Trash2} initialFocusRef={cancel}
    onOpenChange={open => { if (!open && !busy) onClose(); }} open returnFocusTarget={() => returnFocus(deleted.current)} role="alertdialog"
    showCloseButton={false} title={COPY.title} tone="danger">
    {failed ? <p className="pt-2 text-[12px] text-primary" role="alert">{failed}</p> : null}
    <div className="flex justify-end gap-2 pt-3">
      <button className={`${CONFIRM_CANCEL_BUTTON_CLASS} ${BUSY_REFUSED_CLASS}`} {...busyRefusal(busy, onClose)} ref={cancel} type="button">{COPY.cancel}</button>
      <button aria-busy={busy || undefined} className={`${CONFIRM_DANGER_BUTTON_CLASS} ${BUSY_REFUSED_CLASS}`} data-project-look-delete-confirm="true"
        {...busyRefusal(!note || note.blocked || busy, () => { void confirm(); })} type="button">{COPY.action}</button>
    </div>
  </Dialog>;
}
