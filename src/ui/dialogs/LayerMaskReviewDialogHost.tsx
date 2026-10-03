import { useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_HEADER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { LAYER_MASK_REVIEW_COPY as COPY } from './layerMaskReviewCopy';
import { admitLayerMaskReviewPresentation, bindLayerMaskReviewContent, captureLayerMaskReviewFocus,
  closeLayerMaskReview, confirmLayerMaskReview, focusLayerMaskReviewCancel, reviewCurrentLayerMask,
  useLayerMaskReviewStore, type LayerMaskReview } from './layerMaskReviewStore';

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
  const aliveRef = useRef(false);
  const frameRef = useRef<number | null>(null);
  const returnRef = useRef<{ review: LayerMaskReview; current: () => boolean; release: () => void; inspect: boolean } | null>(null);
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
        focusLayerMaskReviewCancel(visit, cancelRef.current);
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
  const close = (inspect = false) => {
    if (!review) return;
    const focus = captureLayerMaskReviewFocus(review);
    returnRef.current?.release();
    returnRef.current = focus ? { review, ...focus, inspect } : null;
    closeLayerMaskReview(review.visit, focus !== null);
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
        const target = row ?? (!intent.inspect && opener && opener !== document.body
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
  return <DialogPrimitive.Root open={true} onOpenChange={(open) => { if (!open) close(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(480px,calc(100vw-24px))]' })}
        data-gimpshop-focus-layer="true"
        data-layer-mask-review="true"
        ref={(node) => bindLayerMaskReviewContent(review.visit, node)}
        onOpenAutoFocus={(event) => { event.preventDefault(); focusLayerMaskReviewCancel(review.visit, cancelRef.current); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); restoreFocus(); }}>
        <div className={DIALOG_HEADER_CLASS}><DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{title}</DialogPrimitive.Title></div>
        <div className={DIALOG_BODY_CLASS}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">
            {operation === 'apply' ? COPY.applyMeaning : COPY.deleteMeaning}
          </DialogPrimitive.Description>
          <div className="mt-3 space-y-3 break-words text-[12px] leading-5 text-secondary">
            <dl className="space-y-1 rounded border border-border bg-input p-3">
              <dt className="font-medium text-primary">{COPY.document}</dt><dd>{facts.documentName}</dd>
              <dt className="font-medium text-primary">{COPY.target}</dt><dd>{facts.path}</dd><dd>{COPY.kinds[facts.kind]}</dd>
              <dt className="font-medium text-primary">{COPY.mask}</dt><dd>{facts.enabled ? COPY.enabled : COPY.disabled}</dd>
            </dl>
            <p>{COPY.singleTarget}</p>
            {!facts.enabled ? <p className="rounded border border-warn-border bg-warn-surface p-3 text-primary">{operation === 'apply' ? COPY.disabledApply : COPY.disabledDelete}</p> : null}
            <section><h3 className="font-medium text-primary">{COPY.consequences}</h3>
              <ul className="list-inside list-disc space-y-1">
                <li>{COPY.effects(facts.effects)}; {COPY.styles(facts.styles)}</li>
                {facts.effects > 0 ? <li>{operation === 'apply' ? COPY.effectsApply : COPY.effectsDelete}</li> : null}
                {facts.kind === 'group' ? <li>{COPY.group}</li> : null}
                {facts.passThrough && facts.enabled ? <li>{COPY.passThrough}</li> : null}
                {facts.base ? <li>{COPY.base(facts.base)}</li> : null}
                <li>{facts.dependents ? COPY.dependents(facts.dependents) : COPY.noDependents}</li>
              </ul>
            </section>
            <p>{COPY.contextOnly}</p><p>{COPY.undo}</p>
            <p aria-atomic="true" className="text-primary" role="status">{review.message ?? ''}</p>
            <div className={DIALOG_FOOTER_CLASS + ' flex-wrap'}>
              <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} ref={cancelRef} onClick={() => close()}>{phase === 'review' ? COPY.cancel : COPY.close}</button>
              {phase === 'review' ? <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => confirmLayerMaskReview(review.visit)}>{operation === 'apply' ? COPY.apply : COPY.delete}</button>
                : phase === 'retired' ? <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => reviewCurrentLayerMask(review.visit)}>{COPY.reviewCurrent}</button>
                  : phase !== 'dispatching' ? <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => close(true)}>{COPY.inspect}</button> : null}
            </div>
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
