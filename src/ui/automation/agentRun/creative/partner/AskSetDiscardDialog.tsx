import { useRef } from 'react';
import { Dialog } from '@/ui/primitives/Dialog';
import { BUTTON_DANGER } from '@/ui/primitives/buttonStyles';
import { ASK_CONTROL_CLASS } from './askCopy';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';

/** Asked before image engine words start a new set over unkept drafts. Nothing is discarded, started or sent until Discard and Continue. */
export function AskSetDiscardDialog({ drafts, kept, onCancel, onConfirm }: {
  readonly drafts: number; readonly kept: number; readonly onCancel: () => void; readonly onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  return <Dialog open onOpenChange={open => { if (!open) onCancel(); }} title={COPY.replaceGuardTitle}
    description={COPY.replaceGuardBody(drafts, kept)} initialFocusRef={cancelRef}>
    <div className="mt-4 flex flex-wrap justify-end gap-2" data-ask-set-replace-guard="true">
      <button ref={cancelRef} type="button" className={ASK_CONTROL_CLASS} onClick={onCancel}>{COPY.closeGuardCancel}</button>
      <button type="button" className={BUTTON_DANGER} onClick={onConfirm}>{COPY.replaceGuardConfirm}</button>
    </div>
  </Dialog>;
}
