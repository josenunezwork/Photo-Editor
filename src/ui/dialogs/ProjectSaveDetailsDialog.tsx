import { useId, useLayoutEffect, useRef, useState } from 'react';

import { projectSavePresentationText, type ProjectSaveAttempt, type ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { useProjectCollectionSaveStore } from '@/ui/projects/projectCollectionSaveState';
import { resolveProjectCollectionSaveStatus } from '@/ui/projects/projectCollectionSaveStatus';
import { getProjectDocumentLink, useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { readLinkedProjectSaveTarget } from '@/ui/projects/saveLinkedProjectDocument';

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
  const liveDocument = useEditorStore((state) => state.document);
  const projects = useLibraryStore((state) => state.projects);
  useProjectCollectionSaveStore((state) => state.epoch);
  useProjectDocumentLinkStore((state) => state.epoch);
  const collectionStatus = resolveProjectCollectionSaveStatus(liveDocument, projects);
  const destination = actions?.readProjectSaveDestination() ?? null;
  const attempt = actions?.readProjectSaveAttempt() ?? null;
  const pending = saving || attempt?.pending === true;
  const repeatNeedsReview = needsAcknowledgement(attempt);
  const canSave = !pending && (!repeatNeedsReview || acknowledged === attempt);
  const reviewBoxId = useId();

  useLayoutEffect(() => {
    const ownership = ownershipRef.current;
    ownership.mounted = true;
    ownership.retired = false;
    return () => { ownership.mounted = false; ownership.retired = true; };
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
  const mayStart = () => isCurrentVisit() && !ownershipRef.current.submitting && actions !== null
    && actions.readProjectSaveAttempt()?.pending !== true;
  // Save Again over an uncertain result needs the tick; Save Project As makes a separate copy and never does.
  const mayRecover = () => {
    const latest = actions?.readProjectSaveAttempt() ?? null;
    return mayStart() && (!needsAcknowledgement(latest) || acknowledged === latest);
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
    } catch {
      if (isCurrentVisit()) setRequestError(COPY.failedRequest);
    } finally {
      if (isCurrentVisit()) {
        ownershipRef.current.submitting = false;
        setSaving(false);
      }
    }
  };
  const openSaveAs = async () => {
    if (collectionStatus ? !isCurrentVisit() || pending : !mayStart()) return;
    const state = useEditorStore.getState();
    if (!state.document) return;
    const link = getProjectDocumentLink(state.document.id);
    if (link && collectionStatus?.state === 'detached') {
      await readLinkedProjectSaveTarget(state.document, link, isCurrentVisit).catch(() => null);
      if (!isCurrentVisit()) return;
    }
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
    projectCopy={collectionStatus !== null}
    copyReason={collectionStatus?.state === 'detached' ? collectionStatus.reason : undefined}
  />;

  const buttonClass = `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-control bg-input px-3 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11`;
  const primaryButtonClass = `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-action-border bg-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11`;
  if (collectionStatus) {
    const projectName = projectSavePresentationText(collectionStatus.projectName, 256);
    const savingProject = collectionStatus.state === 'saving';
    return <Dialog open onOpenChange={open => { if (!open) close(); }} title={collectionStatus.state === 'detached' ? COPY.title : PROJECT_LINKED_COPY.saveTo(projectName)}
      initialFocusRef={closeButtonRef} surfaceWidthClass="w-[min(460px,calc(100vw-32px))]">
      <div className="space-y-3 break-words text-[12px] leading-5 text-primary" aria-busy={savingProject}>
        {collectionStatus.state === 'failed' || collectionStatus.state === 'detached' ? <p role="alert">{collectionStatus.reason}</p>
          : <p>{collectionStatus.state === 'saved' ? COPY.collectionSaved(projectName)
            : savingProject ? COPY.saving : COPY.collectionUnsaved}</p>}
        <details className="rounded border border-border bg-input p-3">
          <summary className="focus-ring cursor-pointer rounded">{COPY.diagnostics}</summary>
          <p className="mt-2 text-secondary">{COPY.collectionSeparateFileNote}</p>
        </details>
        <div className={`${DIALOG_FOOTER_CLASS} flex-wrap`}>
          <button type="button" ref={closeButtonRef} className={buttonClass} onClick={close}>{COPY.close}</button>
          <button type="button" className={collectionStatus.state === 'detached' ? primaryButtonClass : buttonClass}
            aria-disabled={savingProject || pending} onClick={() => { if (!savingProject) void openSaveAs(); }}>
            {PROJECT_LINKED_COPY.saveCopy}
          </button>
          {collectionStatus.state !== 'detached' ? <button type="button" className={primaryButtonClass} aria-disabled={savingProject || pending || collectionStatus.state === 'saved'}
            onClick={() => {
              if (!isCurrentVisit() || pending || savingProject || collectionStatus.state === 'saved' || !actions?.saveCurrentDocument) return;
              void actions.saveCurrentDocument();
              close();
            }}>
            {savingProject ? COPY.saving : PROJECT_LINKED_COPY.saveTo(projectName)}
          </button> : null}
        </div>
      </div>
    </Dialog>;
  }
  // The shortened-for-display note shows only when something on screen was shortened.
  const shortened = [destination?.fileName, destination?.openedFileName, attempt?.destination.fileName, attempt?.outcome?.fileName]
    .some((text) => wasShortened(text, 1024))
    || wasShortened(attempt?.refusal ?? attempt?.outcome?.reason, 2048)
    || (savedProjectName !== null && savedProjectName.length > 1024);
  return <Dialog open={true} onOpenChange={(open) => { if (!open) close(); }} title={COPY.title}
    initialFocusRef={closeButtonRef} surfaceWidthClass="w-[min(560px,calc(100vw-32px))]">
    <div className="space-y-4 text-[12px] leading-5 text-primary" aria-busy={pending}>
      <section aria-labelledby="project-save-attempt" className="space-y-1">
        <h3 className="text-[11px] text-muted" id="project-save-attempt">{COPY.latestAttempt}</h3>
        <div role="status" aria-live="polite" aria-atomic="true" className="space-y-1">
          {!attempt ? <p>{COPY.noAttempt}</p> : <>
            <p className="break-words font-medium">{attempt.outcome?.fileName ?? attempt.destination.fileName}</p>
            <p>{attempt.pending ? COPY.pending : COPY.where(attempt.outcome, attempt.destination)}</p>
            {!attempt.pending && attempt.outcome?.savedAt !== undefined ? <p className="text-secondary">{COPY.when(attempt.outcome.savedAt)}</p> : null}
            {!attempt.pending && attempt.outcome?.byteSize !== undefined ? <p className="text-secondary">{COPY.size(attempt.outcome.byteSize)}</p> : null}
            {!attempt.pending && !attempt.outcome ? <>
              <p>{attempt.nativeResult === true ? COPY.completeWithoutReceipt : COPY.missingReceipt}</p>
              <p>{COPY.nextStep}</p>
            </> : null}
            {!attempt.pending && attempt.outcome?.editorCompletion === 'needs-review' ? <>
              <p>{COPY.needsReview}</p>
              <p>{COPY.nextStep}</p>
            </> : null}
            {!attempt.pending && attempt.outcome && attempt.outcome.editorCompletion === 'complete' && attempt.outcome.delivery !== 'on-disk' ? (
              <p>{COPY.caveatFor(attempt.outcome.delivery)}</p>
            ) : null}
          </>}
        </div>
      </section>
      {!attempt && destination?.fileName ? <p className="break-words">{COPY.fileName}: {destination.fileName}</p> : null}
      <details className="rounded border border-border bg-input p-3">
        <summary className="focus-ring cursor-pointer rounded">{COPY.diagnostics}</summary>
        <div className="mt-3 space-y-3 text-secondary">
          {attempt && !attempt.pending ? <p>{COPY.result(attempt)}</p> : null}
          {attempt?.outcome ? <p className="break-words">{COPY.delivery(attempt.outcome)}</p> : null}
          <section aria-labelledby="project-save-next" className="space-y-1">
            <h3 className="text-[11px] text-muted" id="project-save-next">{COPY.nextSave}</h3>
            {destination ? <>
              <p>{COPY.destination(destination)}</p>
              {destination.fileName ? <p className="break-words">{COPY.fileName}: {destination.fileName}</p> : null}
              {destination.openedFileName ? <p className="break-words">{COPY.openedFile}: {destination.openedFileName}</p> : null}
              {destination.kind === 'opened-file' ? <p className="text-secondary">{COPY.permission}</p> : null}
            </> : null}
          </section>
          <section aria-labelledby="project-save-savepoint" className="space-y-1 border-t border-border pt-3">
            <h3 className="text-[11px] text-muted" id="project-save-savepoint">{COPY.lastSavepoint}</h3>
            <p className="break-words">{savepointLabel}</p>
            {savedProjectName ? <p className="break-words">{projectSavePresentationText(savedProjectName)}</p> : null}
          </section>
          {attempt ? <>
            <p>{COPY.revision(attempt.documentRevision)}</p>
            {attempt.refusal || attempt.outcome?.reason ? <p className="break-words">{attempt.refusal ?? attempt.outcome?.reason}</p> : null}
            {!attempt.pending && COPY.historical(attempt.documentRevision, liveDocument?.revision) !== null
              ? <p>{COPY.historical(attempt.documentRevision, liveDocument?.revision)}</p> : null}
          </> : null}
          {shortened ? <p>{COPY.abbreviated}</p> : null}
        </div>
      </details>
      {repeatNeedsReview && attempt ? <div id={reviewBoxId} className="space-y-2 rounded border border-warn-border bg-warn-surface p-3">
        <p>{attempt.outcome?.delivery === 'on-disk' ? COPY.repeatDisk
          : attempt.outcome ? COPY.repeatDownload : COPY.missingReceipt}</p>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="focus-ring mt-1 shrink-0 accent-accent" checked={acknowledged === attempt}
            onChange={(event) => { if (isCurrentVisit() && !pending) setAcknowledged(event.currentTarget.checked ? attempt : null); }} />
          <span>{COPY.acknowledge}</span>
        </label>
      </div> : null}
      {/* A consequence only where it is one: Save Project As switches Save away
          from an opened file. With a download destination nothing switches. */}
      {destination?.kind === 'opened-file' ? <p className="text-secondary">{COPY.copyRecovery}</p> : null}
      {requestError ? <p role="alert" className="break-words rounded border border-danger bg-danger-surface p-3">{requestError}</p> : null}
      <div className={`${DIALOG_FOOTER_CLASS} flex-wrap`}>
        <button type="button" ref={closeButtonRef} className={buttonClass} onClick={close}>{COPY.close}</button>
        <button type="button" className={buttonClass} aria-disabled={pending} onClick={() => { void openSaveAs(); }}>{COPY.saveAs}</button>
        <button type="button" className={primaryButtonClass} aria-disabled={!canSave} onClick={() => { void save(); }}
          aria-describedby={!pending && !canSave ? reviewBoxId : undefined} title={!pending && !canSave ? COPY.saveAgainGated : undefined}>
          {pending ? COPY.saving : attempt ? COPY.saveAgain : COPY.save}
        </button>
      </div>
    </div>
  </Dialog>;
}

/** Only an uncertain finished save asks for a check before Save Again: no outcome, an unconfirmed download, or unfinished editor steps. */
function needsAcknowledgement(attempt: Readonly<ProjectSaveAttempt> | null): boolean {
  if (attempt === null || attempt.pending) return false;
  const outcome = attempt.outcome;
  return !outcome || outcome.delivery === 'download-unconfirmed' || outcome.editorCompletion === 'needs-review';
}

/** A presentation copy ends in the ellipsis only when projectSavePresentationText cut it. */
function wasShortened(text: string | null | undefined, limit: number): boolean {
  return typeof text === 'string' && text.length === limit && text.endsWith('…');
}
