import { useRef } from 'react';

import { CONFIRM_CANCEL_BUTTON_CLASS, CONFIRM_DANGER_BUTTON_CLASS } from '@/ui/primitives/ConfirmDialog';
import { Dialog } from '@/ui/primitives/Dialog';

import { FORGET_COPY, type ForgetChoice } from './forgetCopy';

export interface ForgetDialogProps {
  readonly choice: ForgetChoice;
  readonly drafts: number;
  readonly kept: number;
  readonly exportedNames: readonly string[];
  /** Set while Forget and Put Back runs: the dialog cannot be dismissed and every button waits. */
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly onPutBack: () => void;
  readonly onForgetOnly: () => void;
  readonly onCancel: () => void;
}

/**
 * Forget a remembered choice that changed photos (ADR draft-ps-m4-forget). Shaped like the Looks dialog's delete
 * confirmation: focus starts on Cancel, Escape is Cancel, an outside click does nothing. While photos go back there is
 * no way out half-way: each photo finishes through its own Undo.
 */
export function ForgetDialog({ choice, drafts, kept, exportedNames, progress, onPutBack, onForgetOnly, onCancel }: ForgetDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const working = progress !== null;
  const total = drafts + kept;
  const lines = [FORGET_COPY.drafts(drafts), FORGET_COPY.kept(kept), kept > 0 ? FORGET_COPY.exported(exportedNames) : null]
    .filter((line): line is string => line !== null);
  const unlessWorking = (action: () => void) => () => { if (!working) action(); };

  return (
    <Dialog
      description={FORGET_COPY.changed(total)}
      descriptionClassName="text-[13px] leading-5 text-secondary"
      dismissable={false}
      escapeDismissable={!working}
      initialFocusRef={cancelRef}
      onOpenChange={open => { if (!open && !working) onCancel(); }}
      open
      role="alertdialog"
      showCloseButton={false}
      title={FORGET_COPY.title(choice)}
      tone="danger"
      footer={
        <div aria-busy={working} className="flex min-w-0 flex-1 items-center justify-end gap-2">
          {working ? (
            <p aria-live="polite" className="mr-auto text-[12px] leading-4 text-secondary" role="status">
              {FORGET_COPY.working(progress.done, progress.total)}
            </p>
          ) : null}
          <button aria-disabled={working} className={CONFIRM_DANGER_BUTTON_CLASS} onClick={unlessWorking(onPutBack)} type="button">
            {FORGET_COPY.putBack(total)}
          </button>
          <button aria-disabled={working} className={CONFIRM_CANCEL_BUTTON_CLASS} onClick={unlessWorking(onForgetOnly)} type="button">
            {FORGET_COPY.forgetOnly}
          </button>
          <button aria-disabled={working} className={CONFIRM_CANCEL_BUTTON_CLASS} onClick={unlessWorking(onCancel)} ref={cancelRef} type="button">
            {FORGET_COPY.cancel}
          </button>
        </div>
      }
    >
      {lines.length ? (
        <ul className="space-y-1 text-[12px] leading-5 text-secondary">
          {lines.map(line => <li key={line}>{line}</li>)}
        </ul>
      ) : null}
    </Dialog>
  );
}

export default ForgetDialog;
