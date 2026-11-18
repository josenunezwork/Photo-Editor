import { useLayoutEffect, useRef, useState } from 'react';

import { errorMessage } from '@/lib/platform/errors';
import { projectFileNamePreview } from '@/lib/project/projectFileKinds';
import type { ProjectSaveOutcome, ProjectSaveOutcomeObserver } from '@/lib/project/projectSaveOutcome';
import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { SAVE_PROJECT_AS_DIALOG_COPY } from './SaveProjectAsDialog.copy';

export function SaveProjectAsDialog({
  fileName,
  isCurrentVisit,
  onFileNameChange,
  onOpenChange,
  onSubmit,
  open,
  projectCopy,
  copyReason,
}: {
  fileName: string;
  isCurrentVisit: () => boolean;
  onFileNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  /**
   * `onRefusal` is handed to the save so an unsuccessful one can say why in
   * this dialog. The toast the save also raises sits below the dialog overlay,
   * so without this the only sentence the user could read was the generic
   * fallback — which calls a downloaded file "not saved".
   */
  onSubmit: (onRefusal: (reason: string) => void, onOutcome: ProjectSaveOutcomeObserver) => Promise<boolean>;
  open: boolean;
  projectCopy?: boolean;
  copyReason?: string;
}) {
  const fileNameInputRef = useRef<HTMLInputElement>(null);
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(false);
  const submissionRef = useRef<object | null>(null);
  const terminalRef = useRef<Readonly<ProjectSaveOutcome> | null>(null);
  const retiredRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Readonly<ProjectSaveOutcome> | null>(null);
  const fileNamePreview = projectFileNamePreview(fileName);
  // The download name is shown only when it differs from what was typed (an
  // added extension, replaced characters, a blank name); otherwise it only
  // repeated the field.
  const showFileNamePreview = fileNamePreview.downloadName !== fileName.trim();

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && !submissionRef.current && !retiredRef.current && isCurrentVisit()) {
      retiredRef.current = true;
      onOpenChange(false);
    }
  };

  const restorePendingFocusAfterOutsideInteraction = () => {
    const button = saveButtonRef.current;
    const ownerDocument = button?.ownerDocument;

    if (submissionRef.current && button?.isConnected && ownerDocument
      && ownerDocument.activeElement === ownerDocument.body && isCurrentVisit()) {
      button.focus();
    }
  };

  const submit = async () => {
    if (!open || !mountedRef.current || retiredRef.current || !isCurrentVisit() || submissionRef.current) {
      return;
    }
    if (terminalRef.current) {
      handleOpenChange(false);
      return;
    }

    const submission = {};
    submissionRef.current = submission;
    const ownsSubmission = () => mountedRef.current && !retiredRef.current
      && isCurrentVisit() && submissionRef.current === submission;
    setSaving(true);
    setSaveError(null);
    // The reason the save itself computed, preferred over the generic sentence.
    // Only the paths that genuinely report none fall back to it.
    let refusal: string | null = null;
    const observation: { outcome: Readonly<ProjectSaveOutcome> | null } = { outcome: null };

    try {
      const complete = await onSubmit((reason) => {
        if (ownsSubmission()) refusal = reason;
      }, (receipt) => {
        if (ownsSubmission() && observation.outcome === null) {
          observation.outcome = receipt;
          terminalRef.current = receipt;
        }
      });
      if (!ownsSubmission()) return;
      if (observation.outcome) {
        setOutcome(observation.outcome);
      } else if (complete) {
        retiredRef.current = true;
        onOpenChange(false);
      } else {
        setSaveError(refusal ?? SAVE_PROJECT_AS_DIALOG_COPY.unsuccessfulSave);
      }
    } catch (error) {
      if (!ownsSubmission()) return;
      if (observation.outcome) setOutcome(observation.outcome);
      else setSaveError(errorMessage(error, refusal ?? SAVE_PROJECT_AS_DIALOG_COPY.unsuccessfulSave));
    } finally {
      if (ownsSubmission()) {
        submissionRef.current = null;
        setSaving(false);
      }
    }
  };

  return (
    <Dialog
      dismissable={!saving}
      initialFocusRef={fileNameInputRef}
      onBlockedInteractOutside={restorePendingFocusAfterOutsideInteraction}
      open={open}
      onOpenChange={handleOpenChange}
      showCloseButton={!saving}
      title={projectCopy ? SAVE_PROJECT_AS_DIALOG_COPY.projectCopyTitle : SAVE_PROJECT_AS_DIALOG_COPY.title}
    >
      <form
        aria-busy={saving}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {copyReason ? <p className="text-[12px] text-primary">{copyReason}</p> : null}
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <label className="text-[11px] text-muted" htmlFor="save-project-file-name">{SAVE_PROJECT_AS_DIALOG_COPY.fileName}</label>
          <div className="min-w-0">
            <input
              aria-describedby={showFileNamePreview ? 'save-project-file-name-preview' : undefined}
              className="focus-ring h-8 w-full rounded border border-border bg-input px-2 text-[12px] text-primary"
              readOnly={saving || outcome !== null}
              id="save-project-file-name"
              onChange={(event) => {
                if (!submissionRef.current && !terminalRef.current && !retiredRef.current && isCurrentVisit()) {
                  onFileNameChange(event.currentTarget.value);
                }
              }}
              ref={fileNameInputRef}
              value={fileName}
            />
            {showFileNamePreview ? (
              <div className="mt-1 min-w-0 text-[11px] text-muted" id="save-project-file-name-preview">
                <span className="numeric block truncate text-secondary">{fileNamePreview.note}</span>
              </div>
            ) : null}
          </div>
        </div>
        <p className="text-[11px] leading-5 text-secondary">
          {copyReason ? SAVE_PROJECT_AS_DIALOG_COPY.detachedCopyNote
            : projectCopy ? SAVE_PROJECT_AS_DIALOG_COPY.projectCopyNote : SAVE_PROJECT_AS_DIALOG_COPY.copyNote}
        </p>
        {saveError ? (
          <div className="rounded border border-danger bg-danger-surface px-3 py-2 text-[12px] text-primary" role="alert">
            {saveError}
          </div>
        ) : null}
        <div aria-atomic="true" role="status">
          {saving ? <p className="text-[12px] text-secondary">{SAVE_PROJECT_AS_DIALOG_COPY.savingStatus}</p> : null}
          {outcome ? (
            <div className="space-y-2 rounded border border-border bg-input px-3 py-2 text-[12px] text-primary">
              <p className="break-words">{SAVE_PROJECT_AS_DIALOG_COPY.delivery(outcome)}</p>
              {outcome.delivery !== 'on-disk' ? <p>{SAVE_PROJECT_AS_DIALOG_COPY.browserCaveat}</p> : null}
              {outcome.editorCompletion === 'needs-review' ? <p>{SAVE_PROJECT_AS_DIALOG_COPY.needsReview}</p> : null}
              {outcome.reason ? <p>{outcome.reason}</p> : null}
              <p className="text-secondary">{projectCopy ? SAVE_PROJECT_AS_DIALOG_COPY.newProjectCopyVisit : SAVE_PROJECT_AS_DIALOG_COPY.newVisit}</p>
            </div>
          ) : null}
        </div>
        <div className={DIALOG_FOOTER_CLASS + ' mt-4 flex-wrap'}>
          <button
            className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:cursor-wait aria-disabled:opacity-40`}
            aria-disabled={saving}
            onClick={() => handleOpenChange(false)}
            type="button"
          >
            {outcome ? SAVE_PROJECT_AS_DIALOG_COPY.returnAction : SAVE_PROJECT_AS_DIALOG_COPY.cancelAction}
          </button>
          <button
            className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white aria-disabled:cursor-wait aria-disabled:opacity-40`}
            aria-disabled={saving}
            ref={saveButtonRef}
            type="submit"
          >
            {saving ? SAVE_PROJECT_AS_DIALOG_COPY.savingAction : outcome ? SAVE_PROJECT_AS_DIALOG_COPY.doneAction : SAVE_PROJECT_AS_DIALOG_COPY.saveAction}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
