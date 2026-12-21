import { useId, useRef } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_HEADER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_TITLE_CLASS, dialogSurfaceClass, DIALOG_OVERLAY_CLASS } from '@/ui/primitives/dialogLayout';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CONTEXT_COPY } from './contextCopy';

const TEXTAREA_CLASS = 'control-field focus-ring min-h-7 [@media(pointer:coarse)]:min-h-11 w-full rounded-[6px] border border-transparent bg-control-fill px-3 py-2 text-[12px] leading-5 text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(prefers-contrast:more)]:border-control';
import type { SavedContextWordsReviewWorkflow } from './useSavedContextWordsReview';
import { SAVED_CONTEXT_WORDS_COPY as COPY } from './savedContextWordsCopy';

/** Native text editing remains inside the textarea; only the explicit submit crosses persistence. */
export function SavedContextWordsReview({ workflow }: { readonly workflow: SavedContextWordsReviewWorkflow }) {
  const id = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const composingRef = useRef(false);
  const review = workflow.review;
  if (!review) return null;
  const outcome = review.outcome;
  const reading = review.request?.kind === 'review';
  const status = outcome === 'saved' ? workflow.pending ? COPY.savedRefreshing : review.refreshed ? COPY.saved : COPY.savedUnobserved
    : workflow.pending ? reading ? COPY.reviewing : COPY.pending
      : outcome === 'unchanged' ? COPY.unchanged : outcome === 'refused' ? review.acknowledgement?.dispatched ? COPY.refused : COPY.notDispatched
        : outcome === 'unconfirmed' ? COPY.unconfirmed : outcome === 'read-failed' ? COPY.readFailed
          : workflow.needsReview ? COPY.drift : review.refreshed ? COPY.reviewed : null;
  const complete = outcome === 'saved' || outcome === 'unchanged';
  return <DialogPrimitive.Root open onOpenChange={open => { if (!open && !composingRef.current) workflow.cancel(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS} />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(680px,calc(100vw-24px))]' })}
        data-gimpshop-focus-layer="true" aria-describedby={`${id}-meaning ${id}-withdrawal`}
        onOpenAutoFocus={event => { event.preventDefault(); cancelRef.current?.focus({ preventScroll: true }); }}
        onCloseAutoFocus={event => { event.preventDefault(); workflow.restoreFocus(review, event.target instanceof HTMLElement ? event.target : null); }}
        onInteractOutside={event => event.preventDefault()}
        onEscapeKeyDown={event => { if (workflow.pending || composingRef.current || event.isComposing || event.keyCode === 229) event.preventDefault(); }}>
        <div className={DIALOG_HEADER_CLASS}>
          <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
        </div>
        <form className={`${DIALOG_BODY_CLASS} grid gap-3`} onSubmit={event => {
          event.preventDefault(); if (!composingRef.current && workflow.canSave) workflow.save();
        }}>
          <DialogPrimitive.Description id={`${id}-meaning`} className="text-[12px] leading-5 text-secondary">{COPY.meaning}</DialogPrimitive.Description>
          <p id={`${id}-withdrawal`} className="text-[12px] leading-5 text-secondary">{COPY.withdrawal}</p>
          <div className="space-y-1 text-[12px] leading-5 text-secondary">
            <p>{CONTEXT_COPY.kind[review.basis.kind]}</p>
            <p>{review.basis.kind === 'veto' ? COPY.writtenOrigin : review.basis.status === 'resolved' ? COPY.resolved : COPY.unresolved}</p>
            <p>{COPY.reference(review.basis.referenceId)}</p>
          </div>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <section className="min-w-0 rounded-[6px] bg-input p-3" aria-labelledby={`${id}-original`}>
              <h3 id={`${id}-original`} className="mb-2 text-[12px] font-medium text-primary">{COPY.original}</h3>
              <p className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words pb-1 pr-1 text-[12px] leading-5 text-primary">{review.basis.originalText}</p>
            </section>
            <label className="block min-w-0 space-y-2 text-[12px] text-primary" htmlFor={`${id}-proposed`}>
              <span>{COPY.proposed}</span>
              <textarea id={`${id}-proposed`} className={TEXTAREA_CLASS} rows={7} maxLength={240}
                value={review.proposedText} readOnly={workflow.pending || complete}
                aria-describedby={`${id}-limit ${id}-length`} aria-invalid={!workflow.valid}
                onCompositionStart={() => { composingRef.current = true; }}
                onCompositionEnd={() => { composingRef.current = false; }}
                onChange={event => workflow.change(event.target.value)} />
            </label>
          </div>
          <p id={`${id}-limit`} className="text-[11px] leading-4 text-secondary">{COPY.limit}</p>
          <p id={`${id}-length`} className="numeric text-[11px] leading-4 text-secondary">{COPY.length(review.proposedText.length)}</p>
          <div role="status" aria-atomic="true" className="space-y-2 text-[12px] leading-5 text-secondary">
            {status && <p>{status}</p>}
            {review.acknowledgement?.contextWithdrawn && <p>{COPY.withdrawn}</p>}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
            {workflow.needsReview && <button type="button" className={ASK_CONTROL_CLASS} disabled={!workflow.canReview}
              onClick={() => { if (!composingRef.current) workflow.reviewUpdated(); }}>{COPY.review}</button>}
            <button ref={cancelRef} type="button" className={DIALOG_CANCEL_BUTTON_CLASS} disabled={workflow.pending}
              onClick={() => { if (!composingRef.current) workflow.cancel(); }}>{complete ? COPY.close : COPY.cancel}</button>
            {!complete && <button type="submit" className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!workflow.canSave}>{COPY.save}</button>}
          </div>
        </form>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
