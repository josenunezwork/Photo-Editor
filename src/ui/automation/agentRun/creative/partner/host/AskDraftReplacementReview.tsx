import { useId, useRef } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_HEADER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_TITLE_CLASS, dialogSurfaceClass, DIALOG_OVERLAY_CLASS } from '@/ui/primitives/dialogLayout';
import { askRequestLabel } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { AskDraftReplacementReview as Review } from './useAskDraftReplacement';
import { ASK_DRAFT_REPLACEMENT_COPY as COPY } from './askDraftReplacementCopy';

interface Props {
  readonly review: Review;
  readonly onCancel: (review: Review) => void;
  readonly onConfirm: (review: Review) => void;
  readonly onRestoreFocus: (review: Review, layer: HTMLElement | null) => void;
}

/** Radix owns modal focus; exact synchronous close admission avoids a late focus claimant. */
export function AskDraftReplacementReview({ review, onCancel, onConfirm, onRestoreFocus }: Props) {
  const id = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const replacing = review.kind === 'replace';
  return <DialogPrimitive.Root open onOpenChange={open => { if (!open) onCancel(review); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS} />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(680px,calc(100vw-24px))]' })}
        data-gimpshop-focus-layer="true" data-ask-draft-replacement-review="true"
        aria-describedby={`${id}-meaning ${id}-lifetime`}
        onOpenAutoFocus={event => { event.preventDefault(); cancelRef.current?.focus({ preventScroll: true }); }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const layer = cancelRef.current?.closest<HTMLElement>('[data-ask-draft-replacement-review]') ?? null;
          onRestoreFocus(review, layer);
        }}
        onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}>
        <div className={DIALOG_HEADER_CLASS}>
          <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{replacing ? COPY.replaceTitle : COPY.restoreTitle}</DialogPrimitive.Title>
        </div>
        <div className={`${DIALOG_BODY_CLASS} grid gap-3`}>
          <DialogPrimitive.Description id={`${id}-meaning`} className="text-[12px] leading-5 text-secondary">
            {replacing ? COPY.replaceMeaning : COPY.restoreMeaning}
          </DialogPrimitive.Description>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <section className="min-w-0 rounded-[6px] bg-input p-3" aria-labelledby={`${id}-current`}>
              <h3 id={`${id}-current`} className="mb-2 text-[12px] font-medium">{COPY.currentWords}</h3>
              <p className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words pb-1 pr-1 text-[12px] leading-5">{review.currentText || COPY.empty}</p>
            </section>
            <section className="min-w-0 rounded-[6px] bg-input p-3" aria-labelledby={`${id}-next`}>
              <h3 id={`${id}-next`} className="mb-2 text-[12px] font-medium">{replacing && review.requestOrdinal !== null
                ? askRequestLabel(review.requestOrdinal) : COPY.previousWords}</h3>
              <p className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words pb-1 pr-1 text-[12px] leading-5">{review.next.text || COPY.empty}</p>
            </section>
          </div>
          <p id={`${id}-lifetime`} className="text-[11px] leading-4 text-secondary">{COPY.lifetime}</p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border p-3">
          <button ref={cancelRef} type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => onCancel(review)}>{COPY.cancel}</button>
          <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => onConfirm(review)}>{replacing ? COPY.replace : COPY.restore}</button>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
