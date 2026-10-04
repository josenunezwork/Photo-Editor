import { useId, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import type { MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import type { LayerPhotographicMergePhase } from '@/ui/panels/useLayerPhotographicMergeWorkflow';
import { LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY as WORKFLOW } from '@/ui/panels/layerPhotographicMergeWorkflowCopy';
import { DIALOG_BODY_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import type { LayerPhotographicMergeReview } from './layerPhotographicMergeReviewModel';
import { LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY as COPY } from './layerPhotographicMergeReviewCopy';

export { buildLayerPhotographicMergeReview } from './layerPhotographicMergeReviewModel';
export interface LayerPhotographicMergeWorkspaceProps {
  readonly review: LayerPhotographicMergeReview;
  readonly documentName: string;
  readonly phase: LayerPhotographicMergePhase;
  readonly message: string;
  readonly bindContent: (node: HTMLElement | null) => void;
  readonly onPresent: () => boolean;
  readonly onApply: (kind: MultiLayerMergeKind) => void;
  readonly onClose: () => void;
  readonly onRefresh: () => void;
}
const BUTTON = 'focus-ring min-h-11 rounded border border-control bg-input px-3 text-[12px] text-primary hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11';
const CHOICE = 'flex min-h-11 min-w-0 cursor-pointer items-start gap-2 rounded border border-control bg-input p-3 text-[12px] text-primary hover:bg-hover has-[:checked]:border-accent has-[:checked]:bg-accent-surface has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60';
const PAGE_SIZE = 50;

/** Browsing and changing the draft never loads a kernel, reads pixels or changes selection. */
export function LayerPhotographicMergeWorkspace({ review, documentName, phase, message, bindContent, onPresent, onApply, onClose, onRefresh }: LayerPhotographicMergeWorkspaceProps) {
  const [kind, setKind] = useState<MultiLayerMergeKind>('exposure-fusion');
  const [page, setPage] = useState(0);
  const firstChoiceRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const fieldId = useId();
  const enabled = phase === 'ready';
  const settled = phase === 'confirmed' || phase === 'refused' || phase === 'retired' || phase === 'unconfirmed';
  const proposal = review.proposals[kind];
  const start = page * PAGE_SIZE, end = Math.min(review.members.length, start + PAGE_SIZE);
  const refreshable = settled && phase !== 'unconfirmed';
  return <DialogPrimitive.Root open onOpenChange={(open) => { if (!open && !composingRef.current) onClose(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(760px,calc(100vw-24px))]' })}
        data-gimpshop-focus-layer="true" data-layer-photographic-merge-dialog="true" ref={bindContent}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (onPresent()) {
            if (enabled && firstChoiceRef.current) firstChoiceRef.current.focus({ preventScroll: true });
            else if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
          }
        }}
        onCompositionStart={() => { composingRef.current = true; }} onCompositionEnd={() => { composingRef.current = false; }}
        onEscapeKeyDown={(event) => { if (composingRef.current || event.isComposing || event.keyCode === 229) event.preventDefault(); }}>
        <div className={DIALOG_HEADER_CLASS}>
          <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
          <button className={BUTTON} onClick={() => { if (!composingRef.current) onClose(); }} type="button">{settled ? WORKFLOW.done : WORKFLOW.close}</button>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          <p className="break-words text-[12px] text-primary">{documentName}</p>
          <p className="text-[12px] leading-5 text-secondary">{COPY.complete}</p>
          <fieldset className="min-w-0 space-y-2" disabled={!enabled}>
            <legend className="mb-2 text-[12px] font-medium text-primary">{COPY.operation}</legend>
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
              {(['exposure-fusion', 'focus-stack'] as const).map((value) => <label className={CHOICE} key={value}>
                <input checked={kind === value} className="focus-ring mt-1 shrink-0 accent-accent" name={fieldId + '-operation'}
                  onChange={() => { if (enabled && !composingRef.current) setKind(value); }} ref={value === 'exposure-fusion' ? firstChoiceRef : undefined}
                  type="radio" value={value} />
                <span className="min-w-0 break-words"><span className="block font-medium">{COPY.kinds[value]}</span>
                  <span className="mt-1 block leading-5 text-secondary">{COPY.purposes[value]}</span></span>
              </label>)}
            </div>
          </fieldset>
          <p className="text-[12px] leading-5 text-secondary">{COPY.behavior}</p>
          <p className="text-[12px] leading-5 text-secondary">{COPY.fidelity}</p>
          <section className="space-y-2" aria-labelledby={fieldId + '-members'}>
            <h3 className="text-[12px] font-medium text-primary" id={fieldId + '-members'}>{COPY.members(review.members.length)}</h3>
            <ol className="space-y-2" start={start + 1}>
              {review.members.slice(start, end).map((member, index) => <li className="min-w-0 space-y-1 rounded border border-border bg-input p-3 text-[12px]" key={member.id + ':' + (start + index).toString()}>
                <p className="break-words font-medium text-primary">{member.path}</p>
                <p className="break-words text-secondary">{COPY.identity(member.id)}</p>
                <p className="leading-5 text-primary">{member.block ?? COPY.eligible}</p>
                {member.inputIndex !== null ? <p className="text-secondary">{COPY.order(member.inputIndex)}</p> : null}
                {member.filtered ? <p className="text-secondary">{COPY.filtered}</p> : null}
                {member.collapsed ? <p className="text-secondary">{COPY.collapsed}</p> : null}
                {member.ancestorHidden ? <p className="text-secondary">{COPY.ancestorHidden}</p> : null}
                {member.locked ? <p className="text-secondary">{COPY.locked}</p> : null}
                {member.mask ? <p className="text-secondary">{member.maskEnabled ? COPY.mask : COPY.maskDisabled}</p> : null}
                <p className="text-secondary">{COPY.effects(member.effectCount)}</p>
                <p className="text-secondary">{COPY.styles(member.styleCount)}</p>
                {member.clipped ? <p className="text-secondary">{COPY.clipped}</p> : null}
              </li>)}
            </ol>
            {review.members.length > PAGE_SIZE ? <div className="flex flex-wrap items-center gap-2">
              <button aria-disabled={page === 0} className={BUTTON} onClick={() => { if (page > 0 && !composingRef.current) setPage(page - 1); }} type="button">{COPY.previous}</button>
              <button aria-disabled={end === review.members.length} className={BUTTON} onClick={() => { if (end < review.members.length && !composingRef.current) setPage(page + 1); }} type="button">{COPY.next}</button>
              <p aria-live="polite" className="text-[12px] text-secondary">{COPY.page(start + 1, end, review.members.length)}</p>
            </div> : null}
          </section>
          <section className="space-y-2 rounded border border-border bg-input p-3 text-[12px]" aria-labelledby={fieldId + '-result'}>
            <h3 className="font-medium text-primary" id={fieldId + '-result'}>{COPY.placement}</h3>
            {proposal ? <>
              <p className="break-words text-primary">{COPY.name(proposal.name)}</p>
              <p className="break-words text-secondary">{COPY.position(proposal.above)}</p>
              <p className="break-words text-secondary">{COPY.parent(proposal.parent)}</p>
            </> : null}
            <p className="text-secondary">{COPY.dimensions(review.width, review.height)}</p>
            <p className="leading-5 text-secondary">{COPY.sources}</p>
            <p className="leading-5 text-secondary">{COPY.memory(review.inputBytes, review.workingBytes, review.inputLimit, review.workingLimit)}</p>
            <p className="leading-5 text-secondary">{COPY.memoryCaveat}</p>
          </section>
          <p aria-atomic="true" className="min-h-5 break-words rounded border border-border bg-input p-3 text-[12px] leading-5 text-primary" role="status">
            {message || review.reason || COPY.ready}
          </p>
          <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap justify-end gap-2 border-t border-border bg-panel px-4 py-3">
            <button className={BUTTON} onClick={() => { if (!composingRef.current) onClose(); }} type="button">{settled ? WORKFLOW.done : WORKFLOW.close}</button>
            {refreshable ? <button className={BUTTON} onClick={() => { if (!composingRef.current) onRefresh(); }} type="button">{WORKFLOW.fresh}</button> : null}
            <button aria-disabled={!enabled || Boolean(review.reason) || !proposal} className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[12px] text-white hover:bg-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11"
              onClick={() => { if (enabled && !review.reason && proposal && !composingRef.current) onApply(kind); }} type="button">{COPY.create}</button>
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
