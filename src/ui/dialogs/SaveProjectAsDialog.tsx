import { useEffect, useRef, useState } from 'react';

import { errorMessage } from '@/lib/platform/errors';
import { projectFileNamePreview } from '@/lib/project/gimpshop';
import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { SAVE_PROJECT_AS_DIALOG_COPY } from './SaveProjectAsDialog.copy';

export function SaveProjectAsDialog({
  fileName,
  onFileNameChange,
  onOpenChange,
  onSubmit,
  open,
}: {
  fileName: string;
  onFileNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  /**
   * `onRefusal` is handed to the save so an unsuccessful one can say why in
   * this dialog. The toast the save also raises sits below the dialog overlay,
   * so without this the only sentence the user could read was the generic
   * fallback — which calls a downloaded file "not saved".
   */
  onSubmit: (onRefusal: (reason: string) => void) => Promise<boolean>;
  open: boolean;
}) {
  const fileNameInputRef = useRef<HTMLInputElement>(null);
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const savingStatusRef = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const fileNamePreview = projectFileNamePreview(fileName);

  useEffect(() => {
    if (saving) {
      savingStatusRef.current?.focus();
    } else if (saveError) {
      saveButtonRef.current?.focus();
    }
  }, [saveError, saving]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setSaveError(null);
      onOpenChange(false);
    }
  };

  const restorePendingFocusAfterOutsideInteraction = () => {
    const status = savingStatusRef.current;
    const ownerDocument = status?.ownerDocument;

    if (saving && status && ownerDocument && ownerDocument.activeElement === ownerDocument.body) {
      status.focus();
    }
  };

  const submit = async () => {
    if (saving) {
      return;
    }

    setSaving(true);
    setSaveError(null);
    // The reason the save itself computed, preferred over the generic sentence.
    // Only the paths that genuinely report none fall back to it.
    let refusal: string | null = null;

    try {
      if (await onSubmit((reason) => { refusal = reason; })) {
        onOpenChange(false);
      } else {
        setSaveError(refusal ?? SAVE_PROJECT_AS_DIALOG_COPY.unsuccessfulSave);
      }
    } catch (error) {
      setSaveError(errorMessage(error, refusal ?? SAVE_PROJECT_AS_DIALOG_COPY.unsuccessfulSave));
    } finally {
      setSaving(false);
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
      title="Save Project As"
    >
      <form
        aria-busy={saving}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <label className="text-[11px] text-muted" htmlFor="save-project-file-name">File name</label>
          <div className="min-w-0">
            <input
              aria-describedby="save-project-file-name-preview"
              className="focus-ring h-8 w-full rounded border border-border bg-input px-2 text-[12px] text-primary"
              disabled={saving}
              id="save-project-file-name"
              onChange={(event) => onFileNameChange(event.currentTarget.value)}
              ref={fileNameInputRef}
              value={fileName}
            />
            <div className="mt-1 min-w-0 text-[11px] text-muted" id="save-project-file-name-preview">
              <span className="numeric block truncate text-secondary">{fileNamePreview.note}</span>
            </div>
          </div>
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <p>{SAVE_PROJECT_AS_DIALOG_COPY.archiveNote}</p>
          <p className="mt-1">{SAVE_PROJECT_AS_DIALOG_COPY.copyNote}</p>
        </div>
        {saveError ? (
          <div className="rounded border border-danger bg-danger-surface px-3 py-2 text-[12px] text-primary" role="alert">
            {saveError}
          </div>
        ) : null}
        {saving ? (
          <div
            className="rounded border border-border bg-input px-3 py-2 text-[12px] text-secondary"
            ref={savingStatusRef}
            role="status"
            tabIndex={-1}
          >
            {SAVE_PROJECT_AS_DIALOG_COPY.savingStatus}
          </div>
        ) : null}
        <div className={DIALOG_FOOTER_CLASS + ' mt-4 flex-wrap'}>
          <button
            className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40`}
            disabled={saving}
            onClick={() => handleOpenChange(false)}
            type="button"
          >
            {SAVE_PROJECT_AS_DIALOG_COPY.cancelAction}
          </button>
          <button
            className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white disabled:cursor-not-allowed disabled:opacity-40`}
            disabled={saving}
            ref={saveButtonRef}
            type="submit"
          >
            {saving ? SAVE_PROJECT_AS_DIALOG_COPY.savingAction : SAVE_PROJECT_AS_DIALOG_COPY.saveAction}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
