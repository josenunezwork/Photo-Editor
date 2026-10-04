import { useId, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import type { LayerAlignKind, LayerAlignTarget } from '@/lib/layer/layerAlign';
import { LAYER_ALIGNMENT_KINDS } from '@/lib/layer/layerAlignment';
import { DIALOG_BODY_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import type { LayerAlignmentPhase } from '@/ui/panels/useLayerAlignmentWorkflow';
import { layerAlignmentReviewProposal, type LayerAlignmentReview } from './layerAlignmentReviewModel';
import { LAYER_ALIGNMENT_REVIEW_COPY as COPY } from './layerAlignmentReviewCopy';

export { buildLayerAlignmentReview, layerAlignmentReviewProposal } from './layerAlignmentReviewModel';
export { LAYER_ALIGNMENT_COMMAND_LABEL, layerAlignmentSuccessorMatches } from '@/lib/layer/layerAlignment';

export interface LayerAlignmentWorkspaceProps {
  readonly review: LayerAlignmentReview;
  readonly documentName: string;
  readonly phase: LayerAlignmentPhase;
  readonly message: string;
  readonly bindContent: (node: HTMLElement | null) => void;
  readonly onPresent: () => boolean;
  readonly onApply: (kind: LayerAlignKind, target: LayerAlignTarget) => void;
  readonly onClose: () => void;
}
const BUTTON = 'focus-ring min-h-11 rounded border border-control bg-input px-3 text-[12px] text-primary hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11';
const CHOICE = 'flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded border border-control bg-input px-3 text-[12px] text-primary hover:bg-hover has-[:checked]:border-accent has-[:checked]:bg-accent-surface has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60';

/** A consumed visit keeps its chosen scalar proposal visible without allowing another dispatch. */
export function LayerAlignmentWorkspace({ review, documentName, phase, message, bindContent, onPresent, onApply, onClose }: LayerAlignmentWorkspaceProps) {
  const [target, setTarget] = useState<LayerAlignTarget>('canvas');
  const [kind, setKind] = useState<LayerAlignKind>('left');
  const firstChoiceRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const fieldId = useId();
  const enabled = phase === 'ready';
  const proposal = layerAlignmentReviewProposal(review, kind, target);
  const bounds = review.bounds[target];
  return <DialogPrimitive.Root open onOpenChange={(open) => { if (!open && !composingRef.current) onClose(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(760px,calc(100vw-24px))]' })}
        data-gimpshop-focus-layer="true" data-layer-alignment-dialog="true" ref={bindContent}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (onPresent()) {
            if (enabled && firstChoiceRef.current) firstChoiceRef.current.focus({ preventScroll: true });
            else if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
          }
        }}
        onCompositionStart={() => { composingRef.current = true; }} onCompositionEnd={() => { composingRef.current = false; }}
        onEscapeKeyDown={(event) => {
          if (composingRef.current || event.isComposing || event.keyCode === 229) event.preventDefault();
        }}>
        <div className={DIALOG_HEADER_CLASS}>
          <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
          <button className={BUTTON} onClick={() => { if (!composingRef.current) onClose(); }} type="button">{enabled ? COPY.close : COPY.done}</button>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          <p className="break-words text-[12px] text-primary">{documentName}</p>
          <p className="text-[12px] leading-5 text-secondary">{COPY.behavior}</p>
          <p className="text-[12px] leading-5 text-secondary" id={fieldId + '-geometry'}>{COPY.geometry}</p>
          <p className="text-[12px] leading-5 text-secondary" id={fieldId + '-selection'}>{COPY.selectionBounds}</p>
          <p className="text-[12px] leading-5 text-secondary">{COPY.complete}</p>
          <fieldset aria-describedby={fieldId + '-selection'} className="min-w-0 space-y-2" disabled={!enabled}>
            <legend className="mb-2 text-[12px] font-medium text-primary">{COPY.reference}</legend>
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
              {(['canvas', 'selection'] as const).map((value) => <label className={CHOICE} key={value}>
                <input checked={target === value} className="focus-ring shrink-0 accent-accent" name={fieldId + '-reference'}
                  onChange={() => { if (enabled && !composingRef.current) setTarget(value); }} ref={value === 'canvas' ? firstChoiceRef : undefined}
                  type="radio" value={value} />
                <span className="min-w-0 break-words">{COPY.targets[value]}</span>
              </label>)}
            </div>
            <p className="text-[12px] text-secondary">{bounds ? COPY.bounds(bounds.x, bounds.y, bounds.w, bounds.h)
              : target === 'selection' ? COPY.selectionUnavailable : COPY.canvasUnavailable}</p>
          </fieldset>
          <fieldset aria-describedby={fieldId + '-geometry'} className="min-w-0 space-y-2" disabled={!enabled}>
            <legend className="mb-2 text-[12px] font-medium text-primary">{COPY.position}</legend>
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
              {LAYER_ALIGNMENT_KINDS.map((value) => <label className={CHOICE} key={value}>
                <input checked={kind === value} className="focus-ring shrink-0 accent-accent" name={fieldId + '-alignment'}
                  onChange={() => { if (enabled && !composingRef.current) setKind(value); }} type="radio" value={value} />
                <span className="min-w-0 break-words">{COPY.kinds[value]}</span>
              </label>)}
            </div>
          </fieldset>
          <section className="space-y-2">
            <h3 className="text-[12px] font-medium text-primary">{COPY.members(review.members.length)}</h3>
            <ol className="space-y-3">
              {review.members.map((member, index) => {
                const position = proposal.positions[index];
                const changed = position && (position.x !== member.current.x || position.y !== member.current.y);
                return <li className="min-w-0 space-y-2 rounded border border-border bg-input p-3 text-[12px]" key={member.id}>
                  <p className="break-words font-medium text-primary">{member.path}</p>
                  <p className="break-words text-secondary">{COPY.identity(member.id)}</p>
                  <dl className="grid min-w-0 grid-cols-1 gap-1 sm:grid-cols-2">
                    <div><dt className="text-secondary">{COPY.current}</dt><dd className="break-words font-mono tabular-nums text-primary">{COPY.coordinates(member.current)}</dd></div>
                    <div><dt className="text-secondary">{COPY.proposed}</dt><dd className="break-words font-mono tabular-nums text-primary">{position ? COPY.coordinates(position) : COPY.unavailable}</dd></div>
                  </dl>
                  {member.block ? <p className="rounded border border-warn-border bg-warn-surface p-2 leading-5 text-primary">{member.block}</p>
                    : position ? <p className="text-secondary">{changed ? COPY.changes : COPY.unchanged}</p> : null}
                  {member.hidden ? <p className="text-secondary">{COPY.hidden}</p> : null}
                  {member.collapsed ? <p className="text-secondary">{COPY.collapsed}</p> : null}
                  {member.transformed ? <p className="text-secondary">{COPY.transformed}</p> : null}
                </li>;
              })}
            </ol>
          </section>
          <p aria-atomic="true" className="min-h-5 break-words text-[12px] leading-5 text-primary" role="status">
            {message || proposal.reason || COPY.changed(proposal.changedCount)}
          </p>
          <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap justify-end gap-2 border-t border-border bg-panel px-4 py-3">
            <button className={BUTTON} onClick={() => { if (!composingRef.current) onClose(); }} type="button">{enabled ? COPY.close : COPY.done}</button>
            <button aria-disabled={!enabled || Boolean(proposal.reason)} className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[12px] text-white hover:bg-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11"
              onClick={() => { if (enabled && !proposal.reason && !composingRef.current) onApply(kind, target); }} type="button">{COPY.apply}</button>
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
