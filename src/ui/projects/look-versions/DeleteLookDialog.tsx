import { BUSY_REFUSED_CLASS, busyRefusal } from '@/ui/primitives/busyRefusal';
import { useEffect, useRef, useState } from 'react';
import { Trash2 } from '@/ui/icons/startupIcons';
import { CONFIRM_CANCEL_BUTTON_CLASS, CONFIRM_DANGER_BUTTON_CLASS } from '@/ui/primitives/ConfirmDialog';
import { Dialog } from '@/ui/primitives/Dialog';
import { hotFolderAvailable, scheduleRunAvailable } from '@/ui/projects/desktopRunsAvailable';
import type { SavedProjectMethod } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';
import { deleteSavedLook } from './deleteSavedLook';
import { DELETE_LOOK_COPY as COPY, lookDeleteText, wholeLookUse } from './lookVersionCopy';
import { readLookVersionUse, type LookVersionUse } from './lookVersionUse';

/** Asks before a whole saved look is deleted, says what was made with it, and deletes the versions it asked about. */
export function DeleteLookDialog({ projectId, look, onClose, onDeleted, returnFocus }: {
  readonly projectId: string;
  /** The look as it was when Delete… was pressed; a version saved since is neither counted nor deleted. */
  readonly look: SavedProjectMethod;
  readonly onClose: () => void;
  /** Called after any version went, also when the rest could not be deleted. */
  readonly onDeleted: () => void;
  readonly returnFocus: () => HTMLElement | null;
}) {
  // Undefined while the runs are read, null when they could not be.
  const [use, setUse] = useState<LookVersionUse | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const live = useRef(true);
  const readUse = async () => wholeLookUse(await readLookVersionUse(projectId, look.methodId), look.versions.map(entry => entry.version.contentDigest));
  const firstRead = useRef(readUse);
  useEffect(() => {
    live.current = true;
    void firstRead.current().then(answer => { if (live.current) setUse(answer); });
    return () => { live.current = false; };
  }, []);
  const note = use === undefined ? null : lookDeleteText(look.name, look.versions.length, use, {
    draftsKeepable: look.versions.every(entry => !entry.stale), unattended: hotFolderAvailable() || scheduleRunAvailable(),
  });
  const confirm = async () => {
    if (busy || !note || note.blocked) return;
    setBusy(true);
    setFailed(false);
    // Read again at the press: a run started while the question was open refuses it.
    const now = await readUse();
    if (now?.running) { if (live.current) { setUse(now); setBusy(false); } return; }
    const done = await deleteSavedLook(projectId, look.versions.map(entry => entry.version)).catch(() => false);
    onDeleted();
    if (!live.current) return;
    if (done) { onClose(); return; }
    setBusy(false);
    setFailed(true);
  };
  return <Dialog description={note?.text ?? COPY.checking} dismissable={!busy} icon={Trash2} initialFocusRef={cancel}
    onOpenChange={open => { if (!open && !busy) onClose(); }} open returnFocusTarget={returnFocus} role="alertdialog"
    showCloseButton={false} title={COPY.title} tone="danger">
    {failed ? <p className="pt-2 text-[12px] text-primary" role="alert">{COPY.failed}</p> : null}
    <div className="flex justify-end gap-2 pt-3">
      <button className={`${CONFIRM_CANCEL_BUTTON_CLASS} ${BUSY_REFUSED_CLASS}`} {...busyRefusal(busy, onClose)} ref={cancel} type="button">{COPY.cancel}</button>
      <button aria-busy={busy || undefined} className={`${CONFIRM_DANGER_BUTTON_CLASS} ${BUSY_REFUSED_CLASS}`} data-project-look-delete-confirm="true"
        {...busyRefusal(!note || note.blocked || busy, () => { void confirm(); })} type="button">{COPY.action}</button>
    </div>
  </Dialog>;
}
