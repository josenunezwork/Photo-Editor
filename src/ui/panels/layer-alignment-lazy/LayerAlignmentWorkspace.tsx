import { useId, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { AlignHorizontalJustifyStart, BoxSelect, Frame, X } from 'lucide-react';

import type { LayerAlignKind, LayerAlignTarget } from '@/lib/layer/layerAlign';
import { LAYER_ALIGNMENT_KINDS } from '@/lib/layer/layerAlignment';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { useEditorStore } from '@/state/editorStore';
import { DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_HEADER_RICH_CLASS, DIALOG_PINNED_FOOTER_CLASS, DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBTITLE_CLASS, dialogSurfaceClass, DIALOG_OVERLAY_CLASS } from '@/ui/primitives/dialogLayout';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogChoiceCards, DialogDetails, DialogIconTile, DialogPreviewStrip,
  type DialogChoice, type DialogFact } from '@/ui/primitives/dialogParts';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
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
const STRIP_MAX = 6;
const TARGET_ICON = { canvas: Frame, selection: BoxSelect } as const;
const CARD = 'focus-ring-within flex min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-floating border border-transparent bg-control-fill px-2 py-2.5 text-[12px] text-secondary transition-colors duration-[var(--motion-fast)] ease-pro hover:bg-control-fill-hover has-[:checked]:border-accent has-[:checked]:bg-accent-surface has-[:checked]:text-primary has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 [@media(pointer:coarse)]:min-h-11';

/** A 40 x 28 diagram: two boxes of different sizes moved to the chosen edge or centre of the frame. */
function AlignDiagram({ kind }: { kind: LayerAlignKind }) {
  const horizontal = kind === 'left' || kind === 'horizontal-center' || kind === 'right';
  const at = (size: number, total: number, pad: number) => (kind === 'left' || kind === 'top' ? pad : kind === 'right' || kind === 'bottom' ? total - pad - size : (total - size) / 2);
  const boxes = horizontal
    ? [{ x: at(14, 40, 4), y: 5, w: 14, h: 7 }, { x: at(24, 40, 4), y: 16, w: 24, h: 7 }]
    : [{ x: 7, y: at(12, 28, 4), w: 10, h: 12 }, { x: 22, y: at(20, 28, 4), w: 11, h: 20 }];
  return <svg aria-hidden="true" className="h-8 w-11" data-align-diagram={kind} fill="none" viewBox="0 0 40 28">
    <rect className="stroke-border" height="26" rx="3" strokeLinejoin="round" strokeWidth="1" vectorEffect="non-scaling-stroke" width="38" x="1" y="1" />
    {boxes.map((box) => <rect className="fill-accent stroke-accent" fillOpacity="0.3" height={box.h} key={box.x + ':' + box.y} rx="1.5" strokeLinejoin="round" strokeWidth="1" vectorEffect="non-scaling-stroke" width={box.w} x={box.x} y={box.y} />)}
  </svg>;
}

/** A consumed visit keeps its chosen scalar proposal visible without allowing another dispatch. */
export function LayerAlignmentWorkspace({ review, documentName, phase, message, bindContent, onPresent, onApply, onClose }: LayerAlignmentWorkspaceProps) {
  const [target, setTarget] = useState<LayerAlignTarget>('canvas');
  const [kind, setKind] = useState<LayerAlignKind>('left');
  const contentRef = useRef<HTMLElement | null>(null);
  const composingRef = useRef(false);
  const fieldId = useId();
  const thumbnails = useEditorStore((state) => state.layerThumbnails);
  const enabled = phase === 'ready';
  const proposal = layerAlignmentReviewProposal(review, kind, target);
  const bounds = review.bounds[target];
  const closeLabel = enabled ? COPY.close : COPY.done;
  const closeMeta = dialogCloseMeta(COPY.title);
  const closeTooltip = useQuietCloseTooltip(true);
  const close = () => { if (!composingRef.current) onClose(); };
  const blocked = !enabled || Boolean(proposal.reason);
  const choices: DialogChoice<LayerAlignTarget>[] = (['canvas', 'selection'] as const).map((value) => ({
    value, label: COPY.targets[value], icon: TARGET_ICON[value],
  }));
  const facts: DialogFact[] = review.members.filter((member) => member.block).map((member): DialogFact => ({ label: COPY.blockedRow(member.path, member.block!), tone: 'danger' }));
  const status = message || proposal.reason || COPY.changed(proposal.changedCount);
  return <DialogPrimitive.Root open onOpenChange={(open) => { if (!open && !composingRef.current) onClose(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS + ' backdrop-blur-[2px]'} />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(640px,calc(100vw-24px))]' })}
        data-gimpshop-focus-layer="true" data-layer-alignment-dialog="true"
        onKeyDownCapture={closeTooltip.wake}
        onPointerMove={closeTooltip.wake}
        ref={(node) => { contentRef.current = node; bindContent(node); }}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (onPresent()) {
            const first = contentRef.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]:not([aria-disabled="true"])');
            if (enabled && first) first.focus({ preventScroll: true });
            else if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
          }
        }}
        onCompositionStart={() => { composingRef.current = true; }} onCompositionEnd={() => { composingRef.current = false; }}
        onEscapeKeyDown={(event) => {
          if (composingRef.current || event.isComposing || event.keyCode === 229) event.preventDefault();
        }}>
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 items-center gap-3">
            <DialogIconTile icon={AlignHorizontalJustifyStart} tone="tool" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className={DIALOG_SUBTITLE_CLASS}>{COPY.subtitle}</DialogPrimitive.Description>
            </div>
          </div>
          <Tooltip content={closeMeta.tooltip} {...closeTooltip.tooltip} side="bottom">
            <IconButton label={closeMeta.ariaLabel} onClick={close} size="sm"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
          </Tooltip>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4 pt-1'}>
          <section aria-labelledby={fieldId + '-members'} className="space-y-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS + ' break-words normal-case tracking-normal'} id={fieldId + '-members'}>{COPY.strip(review.members.length, documentName)}</h3>
            {review.members.slice(0, STRIP_MAX).every((member) => thumbnails[member.id]?.layer)
              ? <DialogPreviewStrip images={review.members.slice(0, STRIP_MAX).map((member) => ({ src: thumbnails[member.id]?.layer ?? '', alt: member.path }))}
                label={COPY.members(review.members.length)} max={STRIP_MAX} total={review.members.length} />
              : <ul aria-label={COPY.members(review.members.length)} className="flex flex-wrap items-center gap-1.5" data-align-member-chips="">
                {review.members.slice(0, STRIP_MAX).map((member) => <li className="max-w-full truncate rounded-full bg-control-fill px-2.5 py-1 text-[12px] text-secondary" key={member.id} title={member.path}>{member.path}</li>)}
                {review.members.length > STRIP_MAX ? <li className="px-1 text-[12px] text-muted">+{review.members.length - STRIP_MAX}</li> : null}
              </ul>}
          </section>
          <div className="space-y-2">
            {/* Choices stay unlocked so the chosen one remains checked after the visit is consumed; the fieldset disables them for keyboard and assistive tech. */}
            <fieldset className={enabled ? 'min-w-0' : 'min-w-0 pointer-events-none opacity-60'} disabled={!enabled}>
              <DialogChoiceCards choices={choices} label={COPY.reference} onChange={(value) => { if (enabled && !composingRef.current) setTarget(value); }} value={target} />
            </fieldset>
            <p className="text-[12px] text-secondary" id={fieldId + '-selection'}>{bounds ? COPY.bounds(bounds.x, bounds.y, bounds.w, bounds.h)
              : target === 'selection' ? COPY.selectionUnavailable : COPY.canvasUnavailable}</p>
          </div>
          <fieldset className="min-w-0 space-y-2" disabled={!enabled}>
            <legend className={DIALOG_SECTION_LABEL_CLASS + ' mb-2'}>{COPY.position}</legend>
            <div className="grid min-w-0 grid-cols-3 gap-2">
              {LAYER_ALIGNMENT_KINDS.map((value) => <label className={CARD} key={value}>
                <input checked={kind === value} className="sr-only" name={fieldId + '-alignment'}
                  onChange={() => { if (enabled && !composingRef.current) setKind(value); }} type="radio" value={value} />
                <AlignDiagram kind={value} />
                <span className="min-w-0 break-words text-center">{COPY.kinds[value]}</span>
              </label>)}
            </div>
          </fieldset>
          {facts.length > 0 ? <DialogChecklist facts={facts} label={COPY.blockedList} /> : null}
          <DialogDetails summary={COPY.howItWorks}>
            <div className="space-y-2 leading-5">
              <p>{COPY.description}</p>
              <p>{COPY.behavior}</p>
              <p id={fieldId + '-geometry'}>{COPY.geometry}</p>
              <p>{COPY.selectionBounds}</p>
              <p>{COPY.complete}</p>
            </div>
          </DialogDetails>
          <DialogDetails summary={COPY.layerDetails(review.members.length)}>
            <ol className="flex flex-col divide-y divide-hairline rounded-floating bg-control-fill">
              {review.members.map((member, index) => {
                const position = proposal.positions[index];
                const changed = position && (position.x !== member.current.x || position.y !== member.current.y);
                return <li className="min-w-0 space-y-1 px-3 py-2 text-[12px]" key={member.id}>
                  <p className="break-words font-medium text-primary" title={COPY.identity(member.id)}>{member.path}</p>
                  <dl className="grid min-w-0 grid-cols-1 gap-1 sm:grid-cols-2">
                    <div><dt className="text-secondary">{COPY.current}</dt><dd className="break-words font-mono tabular-nums text-primary">{COPY.coordinates(member.current)}</dd></div>
                    <div><dt className="text-secondary">{COPY.proposed}</dt><dd className="break-words font-mono tabular-nums text-primary">{position ? COPY.coordinates(position) : COPY.unavailable}</dd></div>
                  </dl>
                  {member.block ? <p className="text-ai-error-raised">{member.block}</p>
                    : position ? <p className="text-secondary">{changed ? COPY.changes : COPY.unchanged}</p> : null}
                  {member.hidden ? <p className="text-muted">{COPY.hidden}</p> : null}
                  {member.collapsed ? <p className="text-muted">{COPY.collapsed}</p> : null}
                  {member.transformed ? <p className="text-muted">{COPY.transformed}</p> : null}
                </li>;
              })}
            </ol>
          </DialogDetails>
          <p aria-atomic="true" className={'min-h-5 break-words rounded-floating px-3 py-2 text-[12px] leading-5 text-primary ' + (message || proposal.reason ? 'bg-warn-surface' : 'bg-accent-surface')} role="status">
            {status}
          </p>
        </div>
        <div className={DIALOG_PINNED_FOOTER_CLASS}>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close} type="button">{closeLabel}</button>
          <button aria-disabled={blocked} className={DIALOG_SUBMIT_BUTTON_CLASS}
            onClick={() => { if (!blocked && !composingRef.current) onApply(kind, target); }} type="button">{COPY.apply}</button>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
