import { useId } from 'react';

import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_RESET_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

/** Reset, Cancel and the action of Canvas Size and Trim. The action stays focusable while refused, and says why. */
export function FrameDialogFooter({ actionLabel, atStart, disabledReason, formId, onCancel, onReset }: {
  actionLabel: string;
  atStart: boolean;
  disabledReason: string | null;
  formId: string;
  onCancel: () => void;
  onReset: () => void;
}) {
  const reasonId = useId();
  return (
    <>
      <button aria-disabled={atStart || undefined} className={DIALOG_RESET_BUTTON_CLASS} onClick={() => { if (!atStart) onReset(); }} type="button">
        Reset
      </button>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onCancel} type="button">Cancel</button>
      <button
        aria-describedby={disabledReason ? reasonId : undefined}
        aria-disabled={disabledReason ? 'true' : undefined}
        className={`${DIALOG_SUBMIT_BUTTON_CLASS} aria-disabled:cursor-default aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100`}
        form={formId}
        onClick={disabledReason ? (event) => event.preventDefault() : undefined}
        title={disabledReason ?? undefined}
        type="submit"
      >
        {actionLabel}
      </button>
      {disabledReason ? <span className="sr-only" id={reasonId}>{disabledReason}</span> : null}
    </>
  );
}
