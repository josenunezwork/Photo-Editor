import { useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { CONFIRM_DANGER_BUTTON_CLASS } from '@/ui/primitives/ConfirmDialog';
import { DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_HEADER_CLASS, DIALOG_OVERLAY_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { LAYER_MASK_REVIEW_COPY as COPY } from './layerMaskReviewCopy';
import { 
  closeLayerMaskReview, hasLayerMaskConsequences,
  useLayerMaskReviewStore, type LayerMaskReview } from './layerMaskReviewStore';
import {
  admitLayerMaskReviewPresentation,
  bindLayerMaskReviewContent,
  focusLayerMaskReviewAction,
  reviewCurrentLayerMask,
  captureLayerMaskReviewFocus,
  confirmLayerMaskReview,
} from './layerMaskReviewConfirm';

function visible(node: HTMLElement): boolean {
  const view = node.ownerDocument.defaultView;
  if (!view || !node.isConnected || node.getClientRects().length === 0) return false;
  for (let cursor: HTMLElement | null = node; cursor; cursor = cursor.parentElement) {
    const style = view.getComputedStyle(cursor);
    if (cursor.hidden || cursor.hasAttribute('inert') || cursor.getAttribute('aria-hidden') === 'true'
      || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  }
  return true;
}

/** The persistent lazy host owns one cancellable focus return and no editor mutation authority. */
export function LayerMaskReviewDialogHost() {
  const review = useLayerMaskReviewStore((state) => state.review);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const aliveRef = useRef(false);
  const frameRef = useRef<number | null>(null);
  const returnRef = useRef<{ review: LayerMaskReview; current: () => boolean; release: () => void; inspect: boolean; canvas: boolean } | null>(null);
  const [presentedVisit, setPresentedVisit] = useState<object | null>(null);
  const visit = review?.visit;
  useLayoutEffect(() => {
    if (visit) {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      returnRef.current?.release();
      returnRef.current = null;
      if (admitLayerMaskReviewPresentation(visit)) {
        setPresentedVisit(visit);
        focusLayerMaskReviewAction(visit, actionRef.current ?? cancelRef.current);
      }
    }
  }, [visit]);
  useLayoutEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      returnRef.current?.release();
      returnRef.current = null;
    };
  }, []);
  const close = (inspect = false, canvas = false) => {
    const currentReview = useLayerMaskReviewStore.getState().review;
    if (!currentReview) return;
    const focus = captureLayerMaskReviewFocus(currentReview);
    returnRef.current?.release();
    returnRef.current = focus ? { review: currentReview, ...focus, inspect, canvas } : null;
    closeLayerMaskReview(currentReview.visit, focus !== null);
  };
  const restoreFocus = () => {
    const intent = returnRef.current;
    if (!intent) return;
    if (!aliveRef.current) { intent.release(); returnRef.current = null; return; }
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      try {
        const document = globalThis.document, { origin } = intent.review;
        if (!intent.current() || !document.hasFocus() || document.visibilityState !== 'visible'
          || document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) return;
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== document.body && active !== document.documentElement
          && active.isConnected && !active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]')) return;
        const panel = origin.panel?.deref();
        if (origin.panel && (!panel || !visible(panel) || panel.getAttribute('data-layer-search-query') !== origin.query
          || panel.getAttribute('data-layer-color-filter') !== origin.color
          || panel.getAttribute('data-layer-filter-key') !== origin.filterKey)) return;
        const row = intent.inspect && panel ? [...panel.querySelectorAll<HTMLElement>('[data-layer-id]')]
          .find((entry) => entry.dataset.layerId === intent.review.layerId && visible(entry)) : null;
        const opener = origin.opener?.deref();
        const target = row ?? (!intent.canvas && !intent.inspect && opener && opener !== document.body
          && opener !== document.documentElement && !opener.matches(':disabled') && visible(opener)
          ? opener : document.getElementById('canvas-workspace'));
        if (target && visible(target) && intent.current()) {
          target.focus({ preventScroll: true });
          if (target === row && document.activeElement === target && intent.current()
            && panel?.getAttribute('data-layer-filter-key') === origin.filterKey
            && !document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR) && visible(target)) {
            target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
        }
      } finally {
        intent.release();
        if (returnRef.current === intent) returnRef.current = null;
      }
    });
  };
  if (!review || review.phase === 'load-failed' || presentedVisit !== review.visit) return null;
  const { facts, operation, phase } = review;
  const title = operation === 'apply' ? COPY.applyTitle : COPY.deleteTitle;
  const unusual = hasLayerMaskConsequences(facts);
  const handleConfirm = () => {
    confirmLayerMaskReview(review.visit);
    const result = useLayerMaskReviewStore.getState().review;
    if (result?.visit === review.visit && result.phase === 'published' && result.message === COPY.published) close(false, true);
  };
  return <DialogPrimitive.Root open={true} onOpenChange={(open) => { if (!open) close(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS} />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(480px,calc(100vw-24px))]', className: 'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out' })}
        data-gimpshop-focus-layer="true"
        data-layer-mask-review="true"
        ref={(node) => bindLayerMaskReviewContent(review.visit, node)}
        onOpenAutoFocus={(event) => { event.preventDefault(); focusLayerMaskReviewAction(review.visit, actionRef.current ?? cancelRef.current); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); restoreFocus(); }}>
        <div className={DIALOG_HEADER_CLASS}><DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{title}</DialogPrimitive.Title></div>
        <div className={DIALOG_BODY_CLASS}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">
            {operation === 'apply' ? COPY.applyConfirmation(facts.layerName) : COPY.deleteConfirmation(facts.layerName, facts.enabled)}
          </DialogPrimitive.Description>
          <form className="mt-2 space-y-2 break-words text-[12px] leading-5 text-secondary" onSubmit={(event) => {
            event.preventDefault();
            if (phase === 'review') handleConfirm();
          }}>
            {!facts.enabled ? <p className="rounded-floating bg-warn-surface px-2.5 py-2 text-primary">{operation === 'apply' ? COPY.disabledApply : COPY.disabledDelete}</p> : null}
            {unusual ? <section><h3 className="font-medium text-primary">{COPY.consequences}</h3>
              <ul className="mt-1 list-inside list-disc space-y-0.5">
                {facts.effects > 0 ? <li>{COPY.effects(facts.effects)}</li> : null}
                {facts.styles > 0 ? <li>{COPY.styles(facts.styles)}</li> : null}
                {facts.effects > 0 && (operation === 'apply' || facts.enabled) ? <li>{operation === 'apply' ? COPY.effectsApply : COPY.effectsDelete}</li> : null}
                {facts.kind === 'group' ? <li>{COPY.group}</li> : null}
                {facts.passThrough && facts.enabled ? <li>{COPY.passThrough}</li> : null}
                {facts.base ? <li>{COPY.base(facts.base)}</li> : null}
                {facts.dependents > 0 ? <li>{COPY.dependents(facts.dependents)}</li> : null}
              </ul>
            </section> : null}
            {review.message ? <p aria-atomic="true" className="text-primary" role="status">{review.message}</p> : <p aria-atomic="true" className="sr-only" role="status" />}
            <div className={DIALOG_FOOTER_CLASS + ' flex-wrap'}>
              <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} ref={cancelRef} onClick={() => close()}>{phase === 'review' ? COPY.cancel : COPY.close}</button>
              {phase === 'review' ? <button type="submit" className={operation === 'apply' ? DIALOG_SUBMIT_BUTTON_CLASS : CONFIRM_DANGER_BUTTON_CLASS} ref={actionRef}>{operation === 'apply' ? COPY.apply : COPY.delete}</button>
                : phase === 'retired' ? <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} ref={actionRef} onClick={() => reviewCurrentLayerMask(review.visit)}>{COPY.reviewCurrent}</button>
                  : phase !== 'dispatching' ? <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} ref={actionRef} onClick={() => close(true)}>{COPY.inspect}</button> : null}
            </div>
          </form>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
