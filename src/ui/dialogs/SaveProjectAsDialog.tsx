import { useId, useLayoutEffect, useRef, useState } from 'react';

import { FileDown, TriangleAlert } from 'lucide-react';

import { supportsSaveFilePicker } from '@/lib/platform/fsAccess';
import { projectFileNamePreview } from '@/lib/project/projectFileKinds';
import type { ProjectSaveOutcome, ProjectSaveOutcomeObserver } from '@/lib/project/projectSaveOutcome';
import { dimensionText } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import {
  DIALOG_SECTION_LABEL_CLASS,
  DialogChecklist,
  DialogDetails,
  type DialogFact,
  type DialogTone,
} from '@/ui/primitives/dialogParts';

import { SAVE_PROJECT_AS_DIALOG_COPY } from './SaveProjectAsDialog.copy';

const FIELD_CLASS =
  'focus-ring h-8 w-full rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover read-only:cursor-default read-only:opacity-70 read-only:hover:bg-control-fill [@media(pointer:coarse)]:min-h-[44px]';

const CANCEL_ACTION_CLASS =
  `${DIALOG_CANCEL_BUTTON_CLASS} aria-disabled:cursor-wait aria-disabled:hover:bg-transparent aria-disabled:active:scale-100`;

const PRIMARY_ACTION_CLASS =
  `${DIALOG_SUBMIT_BUTTON_CLASS} aria-disabled:cursor-wait aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100`;

export function SaveProjectAsDialog({
  fileName,
  isCurrentVisit,
  onFileNameChange,
  onOpenChange,
  onSubmit,
  open,
  projectCopy,
  copyReason,
  replacesOpenedFile = true,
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
  /** False when no file is open on this device, so there is no file for Save to stop updating. */
  replacesOpenedFile?: boolean;
}) {
  const formId = useId();
  const fileNameInputRef = useRef<HTMLInputElement>(null);
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(false);
  const submissionRef = useRef<object | null>(null);
  const terminalRef = useRef<Readonly<ProjectSaveOutcome> | null>(null);
  const retiredRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Readonly<ProjectSaveOutcome> | null>(null);
  const liveDocument = useEditorStore((state) => state.document);
  const fileNamePreview = projectFileNamePreview(fileName);
  // The download name is shown only when it differs from what was typed (an
  // added extension, replaced characters, a blank name); otherwise it only
  // repeated the field.
  const showFileNamePreview = fileNamePreview.downloadName !== fileName.trim();
  const directDownloads = savesGoStraightToDownloads();
  const choosesFile = supportsSaveFilePicker();
  const copyDestination = choosesFile ? 'You choose where' : directDownloads ? 'Downloads' : 'Download';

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
      } else if (refusal !== null || !choosesFile) {
        // With a Save dialog, a save that gives no reason was cancelled there.
        setSaveError(refusal ?? SAVE_PROJECT_AS_DIALOG_COPY.unsuccessfulSave);
      }
    } catch {
      if (!ownsSubmission()) return;
      if (observation.outcome) setOutcome(observation.outcome);
      else setSaveError(refusal ?? SAVE_PROJECT_AS_DIALOG_COPY.unsuccessfulSave);
    } finally {
      if (ownsSubmission()) {
        submissionRef.current = null;
        setSaving(false);
      }
    }
  };

  const outcomeNeedsAttention = outcome !== null
    && (outcome.delivery === 'download-unconfirmed' || outcome.editorCompletion === 'needs-review');
  const tone: DialogTone = outcomeNeedsAttention || Boolean(copyReason)
    ? 'warn'
    : outcome !== null
      ? 'success'
      : 'tool';
  const subtitle = liveDocument
    ? `${liveDocument.name.trim() || 'Untitled'} · ${dimensionText(liveDocument.width, liveDocument.height, '')} · .gimpshop`
    : 'Editable .gimpshop archive';
  const noteCopy = copyReason
    ? SAVE_PROJECT_AS_DIALOG_COPY.detachedCopyNote
    : projectCopy
      ? SAVE_PROJECT_AS_DIALOG_COPY.projectCopyNote
      : SAVE_PROJECT_AS_DIALOG_COPY.copyNote;

  const preSaveFacts: DialogFact[] = copyReason
    ? [
      {
        label: 'Editable project copy',
        tone: 'success',
        value: copyDestination,
      },
    ]
    : projectCopy
      ? [
        {
          label: 'Editable project copy',
          tone: 'success',
          value: copyDestination,
        },
        {
          label: 'Photo in your project',
          tone: 'success',
          value: 'Unchanged',
        },
      ]
      : [
        {
          label: 'Editable project copy',
          tone: 'success',
          value: copyDestination,
        },
        ...(replacesOpenedFile ? [{
          label: choosesFile ? 'Save updates the new file from now on' : 'Save stops updating opened file',
          tone: 'warn' as const,
          value: 'Separate copy',
        }] : []),
      ];

  const outcomeFacts: DialogFact[] = outcome ? [
    {
      label: SAVE_PROJECT_AS_DIALOG_COPY.delivery(outcome),
      tone: outcome.delivery === 'download-unconfirmed' ? 'warn' : 'success',
    },
    ...(outcome.delivery !== 'on-disk' ? [{
      label: SAVE_PROJECT_AS_DIALOG_COPY.caveatFor(outcome.delivery),
      tone: outcome.delivery === 'download-unconfirmed'
        ? 'warn' as const
        : directDownloads
          ? 'success' as const
          : 'muted' as const,
    }] : []),
    ...(outcome.editorCompletion === 'needs-review' ? [{
      label: SAVE_PROJECT_AS_DIALOG_COPY.needsReview,
      tone: 'warn' as const,
    }] : []),
    ...(outcome.reason ? [{
      label: outcome.reason,
      tone: outcomeNeedsAttention ? 'warn' as const : 'muted' as const,
    }] : []),
  ] : [];

  const footer = (
    <>
      {outcome ? null : (
        <button
          aria-disabled={saving}
          className={CANCEL_ACTION_CLASS}
          onClick={() => handleOpenChange(false)}
          type="button"
        >
          {SAVE_PROJECT_AS_DIALOG_COPY.cancelAction}
        </button>
      )}
      <button
        aria-disabled={saving}
        className={PRIMARY_ACTION_CLASS}
        form={formId}
        ref={saveButtonRef}
        type="submit"
      >
        {saving ? SAVE_PROJECT_AS_DIALOG_COPY.savingAction : outcome ? SAVE_PROJECT_AS_DIALOG_COPY.doneAction : SAVE_PROJECT_AS_DIALOG_COPY.saveAction}
      </button>
    </>
  );

  return (
    <Dialog
      dismissable={!saving}
      footer={footer}
      icon={FileDown}
      initialFocusRef={fileNameInputRef}
      onBlockedInteractOutside={restorePendingFocusAfterOutsideInteraction}
      onOpenChange={handleOpenChange}
      open={open}
      showCloseButton={!saving}
      subtitle={subtitle}
      title={projectCopy ? SAVE_PROJECT_AS_DIALOG_COPY.projectCopyTitle : SAVE_PROJECT_AS_DIALOG_COPY.title}
      tone={tone}
    >
      <form
        aria-busy={saving}
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="space-y-4">
          {copyReason ? (
            <div className="flex items-start gap-2.5 rounded-floating bg-warn-surface px-3 py-2.5 text-[12px] leading-5 text-primary">
              <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
              <span className="min-w-0 flex-1 break-words">{copyReason}</span>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label className={`block ${DIALOG_SECTION_LABEL_CLASS}`} htmlFor="save-project-file-name">
              {SAVE_PROJECT_AS_DIALOG_COPY.fileName}
            </label>
            <input
              aria-describedby={showFileNamePreview ? 'save-project-file-name-preview' : undefined}
              className={FIELD_CLASS}
              id="save-project-file-name"
              onChange={(event) => {
                if (!submissionRef.current && !terminalRef.current && !retiredRef.current && isCurrentVisit()) {
                  onFileNameChange(event.currentTarget.value);
                }
              }}
              readOnly={saving || outcome !== null}
              ref={fileNameInputRef}
              value={fileName}
            />
            {showFileNamePreview ? (
              <p className="break-words text-[11px] leading-4 text-muted tabular-nums" id="save-project-file-name-preview">
                {fileNamePreview.note}
              </p>
            ) : null}
          </div>

          {outcome === null ? (
            <div className="space-y-2">
              <DialogChecklist facts={preSaveFacts} label="What happens" />
              <DialogDetails summary="Details">
                <p className="rounded-floating bg-control-fill px-3 py-2 text-[12px] leading-5 text-secondary">
                  {noteCopy}
                </p>
              </DialogDetails>
            </div>
          ) : null}

          {saveError ? (
            <div className="flex items-start gap-2.5 rounded-floating bg-danger-surface px-3 py-2.5 text-[12px] leading-5 text-primary" role="alert">
              <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" strokeWidth={2} />
              <span className="min-w-0 flex-1 break-words">{saveError}</span>
            </div>
          ) : null}
        </div>

        <div aria-atomic="true" className={saving || outcome ? 'mt-4 space-y-2' : undefined} role="status">
          {saving ? (
            <p className="rounded-floating bg-control-fill px-3 py-2 text-[12px] leading-5 text-secondary">
              {SAVE_PROJECT_AS_DIALOG_COPY.savingStatus}
            </p>
          ) : null}
          {outcome ? (
            <div className="space-y-2">
              <DialogChecklist facts={outcomeFacts} label="Save result" />
              <p className="text-[11px] leading-4 text-muted">
                {projectCopy ? SAVE_PROJECT_AS_DIALOG_COPY.newProjectCopyVisit : SAVE_PROJECT_AS_DIALOG_COPY.newVisit}
              </p>
            </div>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}
