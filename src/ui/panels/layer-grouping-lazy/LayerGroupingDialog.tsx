import { useId, useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import { DIALOG_BODY_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import type { GroupingPhase } from '@/ui/panels/useLayerGroupingWorkflow';
import { LAYER_GROUPING_REVIEW_COPY as COPY } from './layerGroupingReviewCopy';
import type { GroupingReview } from './layerGroupingReviewModel';

export { buildGroupingReview, groupingSuccessorMatches } from './layerGroupingReviewModel';

export interface LayerGroupingDialogProps {
  readonly review: GroupingReview;
  readonly reviewToken: object;
  readonly documentName: string;
  readonly phase: GroupingPhase;
  readonly message: string;
  readonly bindContent: (node: HTMLElement | null) => void;
  readonly onPresent: () => boolean;
  readonly onApply: (name: string) => void;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
}

const BUTTON = 'focus-ring min-h-11 rounded border border-control bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11';

export function LayerGroupingDialog({ review, reviewToken, documentName, phase, message, bindContent, onPresent, onApply, onRefresh, onClose }: LayerGroupingDialogProps) {
  const [draft, setDraft] = useState({ token: reviewToken, name: review.suggestedName });
  const inputRef = useRef<HTMLInputElement>(null);
  const successCloseRef = useRef<HTMLButtonElement>(null);
  const refreshRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (phase === 'applied') {
      const button = successCloseRef.current;
      if (!button) return;
      const dom = button.ownerDocument;
      if (dom.activeElement === dom.body || button.closest('[data-layer-grouping-dialog]')?.contains(dom.activeElement)) {
        button.focus({ preventScroll: true });
      }
      return;
    }
    // A retired or uncertain review disables the field and Apply; rescue only focus that was stranded by that.
    const button = refreshRef.current;
    if (phase === 'ready' || !button) return;
    const dom = button.ownerDocument, active = dom.activeElement;
    if (active === dom.body || (active instanceof HTMLElement && active.matches(':disabled')
      && button.closest('[data-layer-grouping-dialog]')?.contains(active))) {
      button.focus({ preventScroll: true });
    }
  }, [phase]);
  const fieldId = useId();
  const name = draft.token === reviewToken ? draft.name : review.suggestedName;
  const enabled = phase === 'ready' && !review.reason;
  return <DialogPrimitive.Root onOpenChange={(open) => { if (!open) onClose(); }} open>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(520px,calc(100vw-24px))]' })}
        data-gimpshop-focus-layer="true" data-layer-grouping-dialog="true" ref={bindContent}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (onPresent()) {
            if (phase === 'applied') successCloseRef.current?.focus({ preventScroll: true });
            else if (enabled) { inputRef.current?.focus({ preventScroll: true }); inputRef.current?.select(); }
            else if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
          }
        }}
        onEscapeKeyDown={(event) => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
        }}>
        <div className={DIALOG_HEADER_CLASS}>
          <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
          <button className={BUTTON} onClick={onClose} type="button">{phase === 'ready' ? COPY.close : COPY.done}</button>
        </div>
        {phase === 'applied' ? <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <DialogPrimitive.Description className="text-[13px] leading-5 text-primary" role="status">{message}</DialogPrimitive.Description>
          <button className={BUTTON} onClick={onClose} ref={successCloseRef} type="button">{COPY.done}</button>
        </div> : <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          <div className="space-y-2">
            <label className="block text-[12px] font-medium text-primary" htmlFor={fieldId}>{COPY.name}</label>
            <input aria-describedby={fieldId + '-hint'} className="focus-ring min-h-11 w-full rounded border border-control bg-input px-3 text-[13px] text-primary disabled:opacity-50"
              disabled={!enabled} form="" id={fieldId} onChange={(event) => setDraft({ token: reviewToken, name: event.currentTarget.value })}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                  || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                if (enabled) onApply(name);
              }} ref={inputRef} type="text" value={name} />
            <p className="break-words text-[12px] text-secondary" id={fieldId + '-hint'}>{COPY.suggested(review.suggestedName)}</p>
          </div>
          <section className="space-y-2">
            <h3 className="text-[12px] font-medium text-primary">{COPY.roots}</h3>
            <ol className="space-y-2">
              {review.roots.map((row) => <li className="min-w-0 rounded border border-border bg-input p-3 text-[12px]" key={row.id}>
                <p className="break-words font-medium text-primary">{row.path}</p>
                {row.descendants > 0 ? <p className="text-secondary">{COPY.includes(row.descendants)}</p> : null}
                {row.hidden ? <p className="text-secondary">{COPY.hidden}</p> : null}
                {row.collapsed ? <p className="text-secondary">{COPY.collapsed}</p> : null}
                {row.locked ? <p className="text-secondary">{COPY.locked}</p> : null}
              </li>)}
            </ol>
          </section>
          {!review.reason && review.consequences.length > 0 ? <section className="space-y-2">
            <h3 className="text-[12px] font-medium text-primary">{COPY.consequences}</h3>
            {review.consequences.map((row) => (
              <article className="min-w-0 rounded border border-accent bg-accent-surface p-3 text-[12px]" key={row.id}>
                <h4 className="break-words font-medium text-primary">{row.path}</h4>
                <p className="mt-2 break-words text-secondary">{COPY.before}: {row.before}</p>
                <p className="break-words text-primary">{COPY.after}: {row.after}</p>
              </article>
            ))}
          </section> : null}
          <details className="rounded border border-border p-3 text-[12px] text-secondary">
            <summary className="focus-ring cursor-pointer text-primary">{COPY.details}</summary>
            <div className="mt-3 space-y-3">
              <p className="break-words">{COPY.image(documentName)}</p>
              <p>{COPY.nameHint} {COPY.order}</p>
              {!review.reason ? <section className="space-y-2 rounded border border-border bg-input p-3 text-[12px]">
                <h3 className="font-medium text-primary">{COPY.destination}</h3>
                <p className="break-words text-primary">{review.destination}</p>
                <p className="text-secondary">{COPY.position(review.position, review.siblings)}</p>
                {review.above ? <p className="break-words text-secondary">{COPY.above(review.above)}</p> : null}
                {review.below ? <p className="break-words text-secondary">{COPY.below(review.below)}</p> : null}
                {review.destinationHidden ? <p className="text-secondary">{COPY.hidden}</p> : null}
                {review.destinationCollapsed ? <p className="text-secondary">{COPY.collapsed}</p> : null}
              </section> : null}
              <p className="text-[12px] leading-5 text-secondary">{COPY.behavior}</p>
              {review.consequences.length === 0 ? <p>{COPY.unchanged}</p> : null}
            </div>
          </details>
          <p aria-atomic="true" className="min-h-5 break-words text-[12px] leading-5 text-primary" role="status">{message || review.reason}</p>
          <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap justify-end gap-2 border-t border-border bg-panel px-4 py-3">
            <button className={BUTTON} onClick={onRefresh} ref={refreshRef} type="button">{COPY.refresh}</button>
            <button className={BUTTON} onClick={onClose} type="button">{phase === 'ready' ? COPY.close : COPY.done}</button>
            <button className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[12px] text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11"
              disabled={!enabled} onClick={() => onApply(name)} type="button">{COPY.apply}</button>
          </div>
        </div>}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
