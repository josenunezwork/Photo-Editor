import { useId, useLayoutEffect, useRef, useState } from 'react';

import { Clock, FileText, History, Save } from 'lucide-react';

import { projectSaveAsName } from '@/lib/project/projectFileKinds';
import { projectSavePresentationText, type ProjectSaveAttempt, type ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog } from '@/ui/primitives';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { formatBytes } from '@/lib/document/documentStats';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogChecklist, DialogDetails, type DialogFact, type DialogFactTone } from '@/ui/primitives/dialogParts';
import { useProjectCollectionSaveStore } from '@/ui/projects/projectCollectionSaveState';
import { resolveProjectCollectionSaveStatus } from '@/ui/projects/projectCollectionSaveStatus';
import { getProjectDocumentLink, useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { readLinkedProjectSaveTarget } from '@/ui/projects/saveLinkedProjectDocument';

import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';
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
  const [saving, setSaving] = useState(false);
  const [acknowledged, setAcknowledged] = useState<Readonly<ProjectSaveAttempt> | null>(null);
  const [saveAsName, setSaveAsName] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const liveDocument = useEditorStore((state) => state.document);
  const dirty = useEditorStore((state) => state.dirty);
  const savedDestination = useEditorStore((state) => state.savedProjectDestination);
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
    setSaveAsName(projectSaveAsName(state.savedProjectName, state.document.name));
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
    replacesOpenedFile={visit.kind === 'opened-file' || visit.kind === 'correspondence-review'}
  />;

  // One filled primary; the copy action is a footer link on the left. Close is the header × (and Escape).
  const linkButtonClass = `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} mr-auto rounded px-2 text-[12px] font-medium text-primary underline underline-offset-2 transition-colors duration-150 ease-pro hover:decoration-2 aria-disabled:cursor-default aria-disabled:text-[var(--button-disabled-text)] aria-disabled:no-underline`;
  const primaryButtonClass = `${DIALOG_SUBMIT_BUTTON_CLASS} aria-disabled:cursor-default aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100`;
  if (collectionStatus) {
    const projectName = projectSavePresentationText(collectionStatus.projectName, 256);
    const savingProject = collectionStatus.state === 'saving';
    return <Dialog open onOpenChange={open => { if (!open) close(); }} title={collectionStatus.state === 'detached' ? COPY.title : PROJECT_LINKED_COPY.saveTo(projectName)}
      icon={Save} tone={collectionStatus.state === 'detached' || collectionStatus.state === 'failed' ? 'warn' : 'tool'}
      surfaceWidthClass="w-[min(460px,calc(100vw-32px))]">
      <div className="space-y-3 break-words text-[12px] leading-5 text-primary" aria-busy={savingProject}>
        {collectionStatus.state === 'failed' || collectionStatus.state === 'detached' ? <p role="alert">{collectionStatus.reason}</p>
          : <p>{collectionStatus.state === 'saved' ? COPY.collectionSaved(projectName)
            : savingProject ? COPY.saving : COPY.collectionUnsaved}</p>}
        <DialogDetails summary={COPY.diagnostics}>
          <p className="text-secondary">{COPY.collectionSeparateFileNote}</p>
        </DialogDetails>
        <div className={`${DIALOG_FOOTER_CLASS} flex-wrap items-center`}>
          <button type="button" className={collectionStatus.state === 'detached' ? primaryButtonClass : linkButtonClass}
            aria-disabled={savingProject || pending} onClick={() => { if (!savingProject) void openSaveAs(); }}>
            {PROJECT_LINKED_COPY.saveCopy}
          </button>
          {collectionStatus.state !== 'detached' ? <button type="button" className={primaryButtonClass} aria-disabled={savingProject || pending || collectionStatus.state === 'saved'}
            onClick={() => {
              if (!isCurrentVisit() || pending || savingProject || collectionStatus.state === 'saved' || !actions?.saveCurrentDocument) return;
              void actions.saveCurrentDocument();
              close();
            }}>
            <SteadyLabel busy={savingProject} rest={PROJECT_LINKED_COPY.saveTo(projectName)} working={COPY.saving} />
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
  const fileName = attempt ? attempt.outcome?.fileName ?? attempt.destination.fileName : destination?.fileName ?? null;
  // Edits made after a save, or after opening a project file, outrank the save that came before them.
  // A download never clears `dirty` (its arrival is unproven), so right after one the document itself says whether edits followed.
  const sent = attempt?.outcome?.delivery === 'download-requested';
  const saveState = pending ? 'saving' : repeatNeedsReview ? 'review'
    : !attempt && savedProjectName === null ? 'unsaved'
      : dirty && !(sent && !attempt.outcome?.reason && attempt.documentIsUnchanged?.()) ? 'edited' : sent ? 'sent' : attempt ? 'saved' : 'opened';
  const stateTone: DialogFactTone = saveState === 'saved' || (saveState === 'sent' && savesGoStraightToDownloads()) ? 'success' : saveState === 'review' ? 'warn' : 'muted';
  const facts: DialogFact[] = !attempt
    ? [
      // Save Project As, or a save before a tab switch, leaves no attempt here; the savepoint line below tells that save.
      // A never-saved document already states that in the subtitle and savepoint row below, so omit the duplicate line.
      ...(savedProjectName !== null && savedDestination === null ? [{ label: COPY.noAttemptOpened, tone: 'muted' as const }] : []),
      ...(destination?.fileName ? [{ label: COPY.fileName, value: destination.fileName, glyph: FileText }] : []),
      { label: savepointLabel, glyph: History },
    ]
    : [
      { label: attempt.outcome?.fileName ?? attempt.destination.fileName ?? '', glyph: FileText, tone: stateTone,
        value: !attempt.pending && attempt.outcome?.byteSize !== undefined ? formatBytes(attempt.outcome.byteSize) : undefined },
      { label: attempt.pending ? COPY.pending : COPY.where(attempt.outcome, attempt.destination), tone: stateTone },
      ...(!attempt.pending && attempt.outcome?.savedAt !== undefined ? [{ label: COPY.when(attempt.outcome.savedAt), glyph: Clock }] : []),
      { label: savepointLabel, glyph: History },
    ];
  return <Dialog open={true} onOpenChange={(open) => { if (!open) close(); }} title={COPY.title}
    icon={Save} subtitle={fileName ? COPY.subtitle(projectSavePresentationText(fileName, 256), saveState) : undefined}
    tone={saveState === 'review' ? 'warn' : 'tool'} surfaceWidthClass="w-[min(560px,calc(100vw-32px))]">
    <div className="space-y-4 text-[12px] leading-5 text-primary" aria-busy={pending}>
      <section aria-labelledby="project-save-attempt" className="space-y-2">
        <h3 className="sr-only" id="project-save-attempt">{COPY.latestAttempt}</h3>
        <div role="status" aria-live="polite" aria-atomic="true" className="space-y-2 break-words">
          <DialogChecklist facts={facts} label={COPY.statusLabel} />
          {!attempt ? null : <>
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
      <DialogDetails summary={COPY.diagnostics}>
        <div className="space-y-3 rounded-floating bg-control-fill p-3 text-secondary">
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
          {savedProjectName ? <section aria-labelledby="project-save-savepoint" className="space-y-1 border-t border-hairline pt-3">
            <h3 className="text-[11px] text-muted" id="project-save-savepoint">{COPY.lastSavepoint}</h3>
            <p className="break-words">{projectSavePresentationText(savedProjectName)}</p>
          </section> : null}
          {attempt ? <>
            <p>{COPY.revision(attempt.documentRevision)}</p>
            {attempt.refusal || attempt.outcome?.reason ? <p className="break-words">{attempt.refusal ?? attempt.outcome?.reason}</p> : null}
            {!attempt.pending && COPY.historical(attempt.documentRevision, liveDocument?.revision) !== null
              ? <p>{COPY.historical(attempt.documentRevision, liveDocument?.revision)}</p> : null}
          </> : null}
          {shortened ? <p>{COPY.abbreviated}</p> : null}
        </div>
      </DialogDetails>
      {repeatNeedsReview && attempt ? <div id={reviewBoxId} className="space-y-2 rounded-floating bg-warn-surface p-3">
        <p>{attempt.outcome?.delivery === 'on-disk' ? COPY.repeatDisk
          : attempt.outcome ? COPY.repeatDownload : COPY.missingReceipt}</p>
        <Checkbox checked={acknowledged === attempt} label={COPY.acknowledge}
          onChange={(event) => { if (isCurrentVisit() && !pending) setAcknowledged(event.currentTarget.checked ? attempt : null); }} />
      </div> : null}
      {/* A consequence only where it is one: Save Project As switches Save away
          from an opened file. With a download destination nothing switches. */}
      {destination?.kind === 'opened-file' ? <p className="text-secondary">{COPY.copyRecovery}</p> : null}
      {requestError ? <p role="alert" className="break-words rounded-floating bg-danger-surface p-3">{requestError}</p> : null}
      <div className={`${DIALOG_FOOTER_CLASS} flex-wrap items-center`}>
        <button type="button" className={linkButtonClass} aria-disabled={pending} onClick={() => { void openSaveAs(); }}>{COPY.saveAs}</button>
        <button type="button" className={primaryButtonClass} aria-disabled={!canSave} onClick={() => { void save(); }}
          aria-describedby={!pending && !canSave ? reviewBoxId : undefined} title={!pending && !canSave ? COPY.saveAgainGated : undefined}>
          <SteadyLabel busy={pending} rest={attempt && saveState !== 'edited' ? COPY.saveAgain : COPY.save} working={COPY.saving} />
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
