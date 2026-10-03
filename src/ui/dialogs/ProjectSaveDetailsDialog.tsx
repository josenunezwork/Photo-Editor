import { useLayoutEffect, useRef, useState } from 'react';

import { errorMessage } from '@/lib/platform/errors';
import { projectSavePresentationText, type ProjectSaveAttempt, type ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { SaveProjectAsDialog } from './SaveProjectAsDialog';
import { PROJECT_SAVE_DETAILS_COPY as COPY } from './projectSaveDetailsCopy';

export function ProjectSaveDetailsDialog({ visit, onClose, savepointLabel, savedProjectName }: {
  readonly visit: Readonly<ProjectSaveDestination>;
  readonly onClose: () => void;
  readonly savepointLabel: string;
  readonly savedProjectName: string | null;
}) {
  const actions = useCanvasActions();
  const ownershipRef = useRef({ mounted: false, retired: false, submitting: false });
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const [acknowledged, setAcknowledged] = useState<Readonly<ProjectSaveAttempt> | null>(null);
  const [saveAsName, setSaveAsName] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const destination = actions?.readProjectSaveDestination() ?? null;
  const attempt = actions?.readProjectSaveAttempt() ?? null;
  const pending = saving || attempt?.pending === true;
  const repeatNeedsReview = attempt !== null && !attempt.pending;
  const canSave = !pending && (!repeatNeedsReview || acknowledged === attempt);

  useLayoutEffect(() => {
    ownershipRef.current.mounted = true;
    ownershipRef.current.retired = false;
    return () => { ownershipRef.current.mounted = false; ownershipRef.current.retired = true; };
  }, []);

  const isCurrentVisit = () => {
    const current = actions?.readProjectSaveDestination();
    return ownershipRef.current.mounted && !ownershipRef.current.retired && current !== undefined
      && current.tabId === visit.tabId && current.documentId === visit.documentId
      && current.documentEpoch === visit.documentEpoch;
  };
  const close = () => {
    if (!isCurrentVisit()) return;
    ownershipRef.current.retired = true;
    onClose();
  };
  const mayRecover = () => {
    const latest = actions?.readProjectSaveAttempt();
    return isCurrentVisit() && !ownershipRef.current.submitting && actions !== null
      && latest?.pending !== true && (!latest || acknowledged === latest);
  };

  const save = async () => {
    if (!mayRecover() || !actions) return;
    ownershipRef.current.submitting = true;
    setRequestError(null);
    setAcknowledged(null);
    try {
      const result = actions.saveProject();
      setSaving(true);
      await result;
    } catch (error) {
      if (isCurrentVisit()) setRequestError(projectSavePresentationText(errorMessage(error, COPY.failedRequest), 2048));
    } finally {
      if (isCurrentVisit()) {
        ownershipRef.current.submitting = false;
        setSaving(false);
      }
    }
  };
  const openSaveAs = () => {
    if (!mayRecover()) return;
    const state = useEditorStore.getState();
    if (!state.document) return;
    const name = state.document.name.trim() || 'Untitled';
    setSaveAsName(state.savedProjectName ?? (/\.gimpshop$/i.test(name) ? name : name + '.gimpshop'));
  };

  if (saveAsName !== null) return <SaveProjectAsDialog
    fileName={saveAsName}
    isCurrentVisit={isCurrentVisit}
    onFileNameChange={setSaveAsName}
    onOpenChange={(open) => { if (!open) close(); }}
    onSubmit={(onRefusal, onOutcome) => isCurrentVisit() && actions
      ? actions.saveProject(saveAsName, onRefusal, onOutcome) : Promise.resolve(false)}
    open={true}
  />;

  const buttonClass = `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-control bg-input px-3 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11`;
  return <Dialog open={true} onOpenChange={(open) => { if (!open) close(); }} title={COPY.title}
    description={COPY.description} initialFocusRef={closeButtonRef} surfaceWidthClass="w-[min(560px,calc(100vw-32px))]">
    <div className="mt-4 space-y-4 text-[12px] leading-5 text-primary" aria-busy={pending}>
      <section className="space-y-2 rounded border border-border bg-input p-3">
        <h3 className="font-medium">{COPY.nextSave}</h3>
        {destination ? <>
          <p>{COPY.destination(destination)}</p>
          {destination.fileName ? <p className="break-words">{COPY.fileName}: {destination.fileName}</p> : null}
          {destination.openedFileName ? <p className="break-words">{COPY.openedFile}: {destination.openedFileName}</p> : null}
          {destination.kind === 'opened-file' ? <p className="text-secondary">{COPY.permission}</p> : null}
        </> : null}
      </section>
      <section className="space-y-2 rounded border border-border bg-input p-3">
        <h3 className="font-medium">{COPY.lastSavepoint}</h3>
        <p className="break-words">{savepointLabel}</p>
        {savedProjectName ? <p className="break-words">{projectSavePresentationText(savedProjectName)}</p> : null}
      </section>
      <section className="space-y-2 rounded border border-border bg-input p-3">
        <h3 className="font-medium">{COPY.latestAttempt}</h3>
        <div role="status" aria-live="polite" aria-atomic="true" className="space-y-2">
          {!attempt ? <p>{COPY.noAttempt}</p> : <>
            <p>{attempt.pending ? COPY.pending : COPY.result(attempt)}</p>
            <p className="break-words">{COPY.fileName}: {attempt.destination.fileName}</p>
            <p className="text-secondary">{COPY.revision(attempt.documentRevision)}</p>
            <p>{COPY.destination(attempt.destination)}</p>
            {attempt.outcome ? <>
              <p className="break-words">{COPY.delivery(attempt.outcome)}</p>
              {attempt.outcome.delivery !== 'on-disk' ? <p>{COPY.browserCaveat}</p> : null}
              {attempt.outcome.editorCompletion === 'needs-review' ? <p>{COPY.needsReview}</p> : null}
            </> : !attempt.pending ? <p>{attempt.nativeResult === true ? COPY.completeWithoutReceipt : COPY.missingReceipt}</p> : null}
            {attempt.refusal || attempt.outcome?.reason ? <p className="break-words">{attempt.refusal ?? attempt.outcome?.reason}</p> : null}
            {!attempt.pending ? <p className="text-secondary">{COPY.historical}</p> : null}
          </>}
        </div>
      </section>
      {repeatNeedsReview && attempt ? <div className="space-y-2 rounded border border-warn-border bg-warn-surface p-3">
        <p>{attempt.outcome?.delivery === 'on-disk' ? COPY.repeatDisk
          : attempt.outcome ? COPY.repeatDownload : COPY.missingReceipt}</p>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="focus-ring mt-1 shrink-0 accent-accent" checked={acknowledged === attempt}
            onChange={(event) => { if (isCurrentVisit() && !pending) setAcknowledged(event.currentTarget.checked ? attempt : null); }} />
          <span>{COPY.acknowledge}</span>
        </label>
      </div> : null}
      <p className="text-secondary">{COPY.copyRecovery}</p>
      <p className="text-[11px] text-secondary">{COPY.abbreviated}</p>
      {requestError ? <p role="alert" className="break-words rounded border border-danger bg-danger-surface p-3">{requestError}</p> : null}
      <div className={`${DIALOG_FOOTER_CLASS} flex-wrap`}>
        <button type="button" ref={closeButtonRef} className={buttonClass} onClick={close}>{COPY.close}</button>
        <button type="button" className={buttonClass} aria-disabled={!canSave} onClick={openSaveAs}>{COPY.saveAs}</button>
        <button type="button" className={buttonClass} aria-disabled={!canSave} onClick={() => { void save(); }}>
          {pending ? COPY.saving : attempt ? COPY.saveAgain : COPY.save}
        </button>
      </div>
    </div>
  </Dialog>;
}
