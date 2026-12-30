import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Grip, Layers, SunMedium, Users, X } from 'lucide-react';
import { Aperture } from '@/ui/icons/moreIcons';

import { DEFAULT_EXPOSURE_FUSION_STRENGTH, multiLayerMergeMaxInputs, multiLayerMergeMinInputs, type MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { useEditorStore } from '@/state/editorStore';
import type { LayerReviewPhase } from '@/ui/panels/useLayerReview';
import { LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY as WORKFLOW } from '@/ui/panels/layerPhotographicMergeWorkflowCopy';
import { pressDialogActionFromChoice } from '@/ui/primitives/dialogChoiceEnter';
import { DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_HEADER_RICH_CLASS, DIALOG_PINNED_FOOTER_CLASS, DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBTITLE_CLASS, DIALOG_WIDTH_LG, dialogSurfaceClass, DIALOG_OVERLAY_CLASS } from '@/ui/primitives/dialogLayout';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogDetails, DialogIconTile, type DialogFact } from '@/ui/primitives/dialogParts';
import { DialogChoiceCards, DialogPreviewStrip, type DialogChoice } from '@/ui/primitives/dialogChoiceParts';
import { IconButton } from '@/ui/primitives/IconButton';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { ExposureFusionPreview } from './ExposureFusionPreview';
import type { LayerPhotographicMergeReview } from './layerPhotographicMergeReviewModel';
import { LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY as COPY } from './layerPhotographicMergeReviewCopy';

export { buildLayerPhotographicMergeReview } from './layerPhotographicMergeReviewModel';
export interface LayerPhotographicMergeWorkspaceProps {
  readonly review: LayerPhotographicMergeReview;
  readonly documentName: string;
  readonly phase: LayerReviewPhase;
  readonly message: string;
  readonly bindContent: (node: HTMLElement | null) => void;
  readonly onPresent: () => boolean;
  readonly onApply: (kind: MultiLayerMergeKind, strength?: number) => void;
  readonly onClose: () => void;
  readonly onRefresh: () => void;
}
const PAGER_BUTTON = 'btn btn-ghost focus-ring mo-press min-h-8 rounded px-2 text-[12px] font-medium text-secondary hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11';
const PAGE_SIZE = 50;
const STRIP_MAX = 6;
const KIND_ICON = {
  'exposure-fusion': SunMedium,
  'focus-stack': Aperture,
  'take-people-away': Users,
  'less-noise': Grip,
} as const;
const ALL_KINDS: readonly MultiLayerMergeKind[] = ['exposure-fusion', 'focus-stack', 'take-people-away', 'less-noise'];

/**
 * Review workspace for Photographic Merge. Browsing never writes History or changes selection;
 * Exposure Fusion builds a cancellable, downsampled off-thread preview, while other merge types
 * read no pixels until Apply.
 */
export function LayerPhotographicMergeWorkspace({ review, documentName, phase, message, bindContent, onPresent, onApply, onClose, onRefresh }: LayerPhotographicMergeWorkspaceProps) {
  const [kind, setKind] = useState<MultiLayerMergeKind>(() => (
    ALL_KINDS.find((k) => review.proposals[k] !== null && !review.memoryBlockedByKind[k]) ?? 'exposure-fusion'
  ));
  const [exposureStrengthPct, setExposureStrengthPct] = useState(() => Math.round(DEFAULT_EXPOSURE_FUSION_STRENGTH * 100));
  const [exposureUnmatched, setExposureUnmatched] = useState(false);
  const [page, setPage] = useState(0);
  const memberIds = useMemo(() => review.members.map((member) => member.id), [review.members]);
  const contentRef = useRef<HTMLElement | null>(null);
  const composingRef = useRef(false);
  const fieldId = useId();
  const thumbnails = useEditorStore((state) => state.layerThumbnails);
  const enabled = phase === 'ready';
  const settled = phase === 'refused' || phase === 'retired' || phase === 'uncertain';
  const proposal = review.proposals[kind];
  const kindMemoryBlocked = review.memoryBlockedByKind[kind];
  const start = page * PAGE_SIZE, end = Math.min(review.members.length, start + PAGE_SIZE);
  const refreshable = phase === 'refused' || phase === 'retired';
  const isExposureFusion = kind === 'exposure-fusion';
  const blocked = !enabled || Boolean(review.reason) || !proposal || kindMemoryBlocked || (isExposureFusion && exposureUnmatched);
  const closeLabel = phase === 'running' || (isExposureFusion && !settled) ? WORKFLOW.cancel : WORKFLOW.close;
  const statusId = fieldId + '-status';
  const primaryRef = useRef<HTMLButtonElement>(null);
  // The merge button leaves with the outcome; focus moves to the button that replaces it, but never from elsewhere.
  useLayoutEffect(() => {
    const active = globalThis.document.activeElement;
    if (settled && (active === globalThis.document.body || active === contentRef.current)) primaryRef.current?.focus({ preventScroll: true });
  }, [settled]);
  const closeMeta = dialogCloseMeta(COPY.title);
  const closeTooltip = useQuietCloseTooltip(true);
  const close = () => { if (!composingRef.current) onClose(); };
  const choices: DialogChoice<MultiLayerMergeKind>[] = ALL_KINDS.map((value) => {
    const min = multiLayerMergeMinInputs(value);
    const max = multiLayerMergeMaxInputs(value);
    const shortOfCount = review.members.length < min;
    const overCount = review.members.length > max;
    const memoryBlocked = !review.reason && !shortOfCount && !overCount && review.memoryBlockedByKind[value];
    return {
      value,
      label: COPY.kinds[value],
      hint: shortOfCount
        ? COPY.needsMoreLayers(min, review.members.length)
        : overCount
          ? COPY.tooManyLayers(max, review.members.length)
          : memoryBlocked
            ? COPY.memoryLimit
            : COPY.purposes[value],
      icon: KIND_ICON[value],
      disabled: !enabled || Boolean(review.reason) || shortOfCount || overCount || memoryBlocked,
    };
  });
  const kindNotice = !review.reason && !proposal
    ? review.members.length > multiLayerMergeMaxInputs(kind)
      ? COPY.tooManyLayers(multiLayerMergeMaxInputs(kind), review.members.length)
      : COPY.needsMoreLayers(multiLayerMergeMinInputs(kind), review.members.length)
    : !review.reason && kindMemoryBlocked
      ? COPY.memoryLimit
      : '';
  // While something blocks the merge, only what to fix is listed: a promised result would contradict it.
  const facts: DialogFact[] = review.reason || !proposal || kindMemoryBlocked
    ? review.members.filter((member) => member.block).map((member): DialogFact => ({ label: COPY.blockedRow(member.path, member.block!), tone: 'danger' }))
    : isExposureFusion && exposureUnmatched
      ? []
      : [
        { label: COPY.name(proposal.name, proposal.above), tone: 'success' },
        ...(proposal.parent === COPY.root ? [] : [{ label: COPY.parent(proposal.parent), tone: 'muted' as const }]),
        { label: COPY.dimensions(review.width, review.height), tone: 'muted' },
        { label: COPY.sources, tone: 'success' },
      ];
  const factsHeading = review.reason || !proposal || kindMemoryBlocked ? COPY.toFix : COPY.placement;
  const status = message || review.reason || kindNotice || '';
  const statusTone = phase === 'running' ? 'bg-control-fill' : 'bg-warn-surface';
  const progressMatch = phase === 'running' ? /\((\d+)%\)/.exec(status) : null;
  const progressPct = progressMatch ? Math.max(4, Math.min(100, Number(progressMatch[1]))) : null;
  return <DialogPrimitive.Root open onOpenChange={(open) => { if (!open && !composingRef.current) onClose(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS} />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: DIALOG_WIDTH_LG })}
        data-gimpshop-focus-layer="true" data-layer-photographic-merge-dialog="true"
        onKeyDown={pressDialogActionFromChoice}
        onKeyDownCapture={closeTooltip.wake}
        onPointerMove={closeTooltip.wake}
        ref={(node) => { contentRef.current = node; bindContent(node); }}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (onPresent()) {
            const card = contentRef.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]:not([aria-disabled="true"])');
            if (enabled && card) card.focus({ preventScroll: true });
            else if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
          }
        }}
        onCompositionStart={() => { composingRef.current = true; }} onCompositionEnd={() => { composingRef.current = false; }}
        onEscapeKeyDown={(event) => { if (composingRef.current || event.isComposing || event.keyCode === 229) event.preventDefault(); }}>
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 items-center gap-3">
            <DialogIconTile icon={Layers} tone="tool" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className={DIALOG_SUBTITLE_CLASS}>{COPY.description}</DialogPrimitive.Description>
            </div>
          </div>
          <Tooltip content={closeMeta.tooltip} {...closeTooltip.tooltip} side="bottom">
            <IconButton label={closeMeta.ariaLabel} onClick={close} size="sm"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
          </Tooltip>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-2.5 pt-1 [@media(max-height:779px)]:space-y-2'}>
          <section aria-labelledby={fieldId + '-members'} className="space-y-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS + ' break-words normal-case tracking-normal'} id={fieldId + '-members'}>
              {COPY.strip(review.members.length, documentName)}
            </h3>
            {review.members.slice(0, STRIP_MAX).every((member) => thumbnails[member.id]?.layer)
              ? <DialogPreviewStrip images={review.members.slice(0, STRIP_MAX).map((member) => ({ src: thumbnails[member.id]?.layer ?? '', alt: member.path }))}
                label={COPY.members(review.members.length)} max={STRIP_MAX} total={review.members.length} />
              : <ul aria-label={COPY.members(review.members.length)} className="flex flex-wrap items-center gap-1.5" data-merge-member-chips="">
                {review.members.slice(0, STRIP_MAX).map((member) => <li className="max-w-full truncate rounded-full bg-control-fill px-2.5 py-1 text-[12px] text-secondary" key={member.id} title={member.path}>{member.path}</li>)}
                {review.members.length > STRIP_MAX ? <li className="numeric px-1 text-[12px] text-muted">+{review.members.length - STRIP_MAX}</li> : null}
              </ul>}
          </section>
          <DialogChoiceCards choices={choices} label={COPY.operation} onChange={(value) => { if (enabled && !composingRef.current) { setKind(value); setExposureUnmatched(false); } }} value={kind} />
          {isExposureFusion && !review.reason && proposal && !kindMemoryBlocked && !settled ? (
            <ExposureFusionPreview
              disabled={phase === 'running'}
              memberIds={memberIds}
              onMatchStatusChange={setExposureUnmatched}
              onStrengthChange={setExposureStrengthPct}
              paused={phase === 'running'}
              strengthPct={exposureStrengthPct}
            />
          ) : null}
          {facts.length > 0 ? <section aria-labelledby={fieldId + '-result'} className="space-y-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS} id={fieldId + '-result'}>{factsHeading}</h3>
            <DialogChecklist facts={facts} label={factsHeading} />
          </section> : null}
          {/* Mounted while empty: a live region that arrives with its words is not read out. */}
          <div className={status ? 'space-y-2 rounded-floating px-3 py-2 ' + statusTone : 'sr-only'}>
            <div className="flex items-start gap-2">
              {phase === 'running' ? <span className="flex h-5 shrink-0 items-center"><BusyMark size={14} /></span> : null}
              <p aria-atomic="true" className="min-w-0 flex-1 break-words text-[12px] leading-5 text-primary" data-merge-status={phase === 'uncertain' ? 'unconfirmed' : phase} id={statusId} role="status">
                {status}
              </p>
            </div>
            {progressPct !== null ? (
              <div aria-valuemax={100} aria-valuemin={0} aria-valuenow={progressPct} className="h-1.5 w-full overflow-hidden rounded-full bg-button-fill" role="progressbar">
                <div className="h-full rounded-full transition-[width] duration-[var(--mo-swap)] ease-pro motion-reduce:transition-none" style={{ width: `${progressPct}%`, background: 'var(--door)' }} />
              </div>
            ) : null}
          </div>
          <DialogDetails summary={COPY.howItWorks}>
            <div className="space-y-2 leading-5">
              <p>{COPY.complete}</p>
              <p>{COPY.behavior}</p>
              <p>{COPY.fidelity}</p>
              <p className="tabular-nums">{COPY.memory(review.frameBytes, review.workingBytesByKind[kind], review.inputLimit, review.workingLimit)}</p>
              <p>{COPY.memoryCaveat}</p>
            </div>
          </DialogDetails>
          <DialogDetails summary={COPY.layerDetails(review.members.length)}>
            <ol className="flex flex-col divide-y divide-hairline rounded-floating bg-control-fill" start={start + 1}>
              {review.members.slice(start, end).map((member, index) => <li className="min-w-0 space-y-0.5 px-3 py-2 text-[12px]" key={member.id + ':' + (start + index).toString()}>
                <p className="break-words font-medium text-primary" title={COPY.identity(member.id)}>{member.path}</p>
                <p className={member.block ? 'text-ai-error-raised' : 'text-secondary'}>{member.block ?? COPY.eligible}</p>
                {member.inputIndex !== null ? <p className="text-muted">{COPY.order(member.inputIndex)}</p> : null}
                {member.filtered ? <p className="text-muted">{COPY.filtered}</p> : null}
                {member.collapsed ? <p className="text-muted">{COPY.collapsed}</p> : null}
                {member.ancestorHidden ? <p className="text-muted">{COPY.ancestorHidden}</p> : null}
                {member.locked ? <p className="text-muted">{COPY.locked}</p> : null}
                {member.mask ? <p className="text-muted">{member.maskEnabled ? COPY.mask : COPY.maskDisabled}</p> : null}
                {member.effectCount > 0 ? <p className="text-muted">{COPY.effects(member.effectCount)}</p> : null}
                {member.styleCount > 0 ? <p className="text-muted">{COPY.styles(member.styleCount)}</p> : null}
                {member.clipped ? <p className="text-muted">{COPY.clipped}</p> : null}
              </li>)}
            </ol>
            {review.members.length > PAGE_SIZE ? <div className="mt-2 flex flex-wrap items-center gap-2">
              <button aria-disabled={page === 0} className={PAGER_BUTTON} onClick={() => { if (page > 0 && !composingRef.current) setPage(page - 1); }} type="button">{COPY.previous}</button>
              <button aria-disabled={end === review.members.length} className={PAGER_BUTTON} onClick={() => { if (end < review.members.length && !composingRef.current) setPage(page + 1); }} type="button">{COPY.next}</button>
              <p aria-live="polite" className="text-[12px] text-secondary">{COPY.page(start + 1, end, review.members.length)}</p>
            </div> : null}
          </DialogDetails>
        </div>
        <div className={DIALOG_PINNED_FOOTER_CLASS}>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close}
            ref={settled && !refreshable ? primaryRef : undefined} type="button">{closeLabel}</button>
          {refreshable ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => { if (!composingRef.current) onRefresh(); }}
            ref={primaryRef} type="button">{WORKFLOW.fresh}</button> : null}
          {settled ? null : <button aria-describedby={blocked && status ? statusId : undefined} aria-disabled={blocked}
            className={DIALOG_SUBMIT_BUTTON_CLASS + ' aria-disabled:hover:ring-0 aria-disabled:active:scale-100'}
            onClick={() => { if (!blocked && !composingRef.current) onApply(kind, isExposureFusion ? exposureStrengthPct / 100 : undefined); }} type="button"><SteadyLabel busy={phase === 'running'} rest={isExposureFusion ? COPY.keep : COPY.create} working={isExposureFusion ? COPY.keeping : COPY.creating} /></button>}
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
