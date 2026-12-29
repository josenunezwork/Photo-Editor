import { useEffect, useRef, useState } from 'react';
import { Download, Save } from 'lucide-react';
import type { LibraryProject, SnapshotFidelity } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog } from '@/ui/primitives/Dialog';
import { Select, Tooltip } from '@/ui/primitives';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { ProjectPhotoConflictNotice } from './projectPhotoConflictPlacement';
import { projectPhotoIsStale } from './projectDocumentLinkage';
import { projectEditorSession } from './projectEditorSession';
import { refusedProjectControlName } from './refusedProjectControlCopy';
import { saveProjectEdit } from './saveProjectEdit';
import { isProjectPhotoConflictMessage, projectLinkedFailureMessage, PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

export function ProjectEditSaveDialog({ project, refId, actions, onClose }: { project: LibraryProject; refId: string; actions: CanvasActions; onClose: () => void }) {
  const [fidelity, setFidelity] = useState<SnapshotFidelity>('editable');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const liveDocument = useEditorStore(state => state.document);
  const tabs = useDocumentTabsStore(state => state.tabs);
  const activeTabId = useDocumentTabsStore(state => state.activeTabId);
  const freshProject = useLibraryStore(state => state.projects.find(item => item.id === project.id)) ?? project;
  const photo = freshProject.documents.find(item => item.id === refId);
  const currentSession = projectEditorSession(project.id, refId, tabs, activeTabId, liveDocument);
  const stale = isProjectPhotoConflictMessage(message) || !!photo && projectPhotoIsStale(currentSession?.document ?? null, freshProject, photo);
  const save = async (expectedHead?: ProjectPhotoHead) => {
    if (busy) return;
    setBusy(true); setMessage(COPY.saving);
    try {
      const session = currentSession;
      const ref = useLibraryStore.getState().projects.find(item => item.id === project.id)?.documents.find(item => item.id === refId);
      if (!session || !ref) throw new Error(COPY.changed);
      await actions.switchDocumentTab(session.tabId);
      if (useEditorStore.getState().document !== session.document) throw new Error(COPY.changed);
      const saved = await saveProjectEdit(project.id, ref, session.document, actions, fidelity, { expectedHead });
      setMessage(saved === ref ? COPY.alreadySaved : COPY.saved);
    } catch (error) { setMessage(projectLinkedFailureMessage(error)); }
    finally { setBusy(false); }
  };
  return <Dialog open icon={Save} title={COPY.saveTitle} description={COPY.saveMeaning} dismissable={!busy} onOpenChange={open => { if (!open && !busy) onClose(); }}
    footer={<>
      <button type="button" className={DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} aria-disabled={busy || undefined} onClick={() => { if (!busy) onClose(); }}>{COPY.close}</button>
      <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} aria-disabled={(busy && !stale) || undefined} disabled={stale || (message === COPY.saved || message === COPY.alreadySaved)} onClick={() => { if (!busy) void save(); }}>{COPY.save}</button>
    </>}>
    <div className="mt-3 grid gap-2 text-[12px] leading-5 text-secondary">
      <Select label={COPY.saveTitle} value={fidelity} disabled={busy} onChange={value => setFidelity(value as SnapshotFidelity)}
        options={[{ value: 'editable', label: COPY.editable }, { value: 'flattened', label: COPY.rendered }]} />
      {fidelity === 'flattened' ? COPY.renderedMeaning : null}
    </div>
    {stale && photo ? <div className="mt-3"><ProjectPhotoConflictNotice actions={actions} project={freshProject}
      photo={photo} document={currentSession?.document ?? null} tabId={currentSession?.tabId ?? null} busy={busy}
      forced={stale} onSaveAsNew={head => { void save(head); }} onReloaded={onClose} /></div> : null}
    {message && !isProjectPhotoConflictMessage(message) ? <p role="status" className="mt-3 text-[12px]">{message}</p> : null}
  </Dialog>;
}

export const ORIGINAL_FILE_COPY = {
  save: 'Save Original File',
  title: 'Save the original file?',
  meaning: 'This saves a copy of the linked file, without edits made here. Everything written in the file stays in it, which can include the place, camera, owner and date. Export leaves these out.',
  failed: 'The original file could not be read, so nothing was saved. It may have been moved or deleted, or access to it was not allowed.',
};

/** The photo card's own way to the untouched linked file; Export never hands it out. */
export function SaveOriginalFileButton({ refId, title, refusal, onSave }: { refId: string; title: string; refusal: string | null; onSave: () => void }) {
  return <Tooltip content={refusal} side="top">
    <button type="button" className="btn btn-quiet focus-ring mo-press rounded bg-button-fill px-2 py-1 text-[11px] font-medium text-primary hover:bg-button-fill-hover" aria-disabled={refusal !== null || undefined}
      aria-label={refusedProjectControlName(`${ORIGINAL_FILE_COPY.save}: ${title}`, refusal)} data-project-doc-save-original={refId}
      onClick={() => { if (refusal === null) onSave(); }}>{ORIGINAL_FILE_COPY.save}…</button>
  </Tooltip>;
}

/** Asks before the untouched file goes out. Leaving the project answers no. */
export function useOriginalFileConsent(projectId: string) {
  const [open, setOpen] = useState(false);
  const pending = useRef<((agreed: boolean) => void) | null>(null);
  useEffect(() => () => { pending.current?.(false); pending.current = null; }, [projectId]);
  const settle = (agreed: boolean) => { const resolve = pending.current; pending.current = null; setOpen(false); resolve?.(agreed); };
  return {
    showing: open,
    ask: () => new Promise<boolean>(resolve => { pending.current?.(false); pending.current = resolve; setOpen(true); }),
    dialog: open ? <Dialog open icon={Download} title={ORIGINAL_FILE_COPY.title} description={ORIGINAL_FILE_COPY.meaning} onOpenChange={shown => { if (!shown) settle(false); }}
      footer={<>
        <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => settle(false)}>{COPY.cancel}</button>
        <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => settle(true)}>{ORIGINAL_FILE_COPY.save}</button>
      </>}>{null}</Dialog> : null,
  };
}
