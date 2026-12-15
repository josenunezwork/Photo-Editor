import { useId, useRef } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowRight, CornerDownRight, FolderOpen, Layers, Link2, Minus, TriangleAlert, Unlink, X } from 'lucide-react';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { ChoiceControl } from '@/ui/primitives/Checkbox';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
import {
  DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_HEADER_RICH_CLASS, DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_RICH_TITLE_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBTITLE_CLASS, dialogSurfaceClass,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogChoiceCards, DialogDetails, DialogIconTile, type DialogChoice } from '@/ui/primitives/dialogParts';
import type { ClippingPhase } from '@/ui/panels/useLayerClippingWorkflow';
import { LAYER_CLIPPING_REVIEW_COPY as COPY } from './layerClippingReviewCopy';
import { relationshipsEqual, type ClippingChoice, type ClippingRelationship, type ClippingReview, type ClippingRow } from './layerClippingReviewModel';

export { buildClippingReview, clippingReviewsEqual, clippingSuccessorMatches } from './layerClippingReviewModel';

export interface LayerClippingWorkspaceProps {
  readonly review: ClippingReview;
  readonly documentName: string;
  readonly documentNameShortened: boolean;
  readonly phase: ClippingPhase;
  readonly message: string;
  readonly bindContent: (node: HTMLElement | null) => void;
  readonly onPresent: () => boolean;
  readonly onChoose: (targetId: string, choice: ClippingChoice | null) => void;
  readonly onApply: () => void;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
}

function scopeLabel(scope: ClippingRelationship['scope']): string {
  return scope === 'clipping-base' ? COPY.base : scope === 'group' ? COPY.group : COPY.backdrop;
}

/** One plain line for a relationship: "Independent", or "Clipping Base: Layer name". */
function relationshipText(value: ClippingRelationship, rows: readonly ClippingRow[], adjustment: boolean): string {
  const base = rows.find((row) => row.id === value.baseId);
  const lead = value.clipped ? (base ? `${COPY.base}: ${base.path}` : COPY.base) : COPY.independent;
  return adjustment ? `${lead} · ${COPY.scope}: ${scopeLabel(value.scope)}` : lead;
}

/** One reviewed layer: its place in the stack and what its relationship is, or would become. */
function ClippingRowArticle({ row, rows, changed }: { readonly row: ClippingRow; readonly rows: readonly ClippingRow[]; readonly changed: boolean }) {
  const adjustment = row.type === 'adjustment';
  const Glyph = changed ? ArrowRight : Minus;
  const flags = [row.hidden && COPY.hidden, row.collapsed && COPY.collapsed, row.inheritedHidden && COPY.inheritedHidden,
    row.inheritedCollapsed && COPY.inheritedCollapsed, row.shortened && COPY.shortened, !row.selectable && COPY.dependencyContext].filter(Boolean);
  return <article className="flex min-w-0 gap-2.5 px-3 py-2" data-changed={changed || undefined}>
    <Glyph aria-hidden="true" className={'mt-1 h-3.5 w-3.5 shrink-0 ' + (changed ? 'text-accent' : 'text-muted')} strokeWidth={2} />
    <div className="min-w-0 flex-1 space-y-0.5 break-words">
      <h3 className="text-[13px] font-medium text-primary" title={COPY.identity(row.id)}>{row.path}</h3>
      <p className="text-[11px] leading-4 text-secondary">{COPY.position(row.ordinal)}{flags.length ? ' · ' + flags.join(' · ') : ''}</p>
      {changed ? <>
        <p className="text-[12px] leading-4 text-secondary"><span className="text-muted">{COPY.before}: </span>{relationshipText(row.before, rows, adjustment)}</p>
        <p className="text-[12px] leading-4 text-primary"><span className="text-muted">{COPY.after}: </span>{relationshipText(row.after, rows, adjustment)}</p>
      </> : <p className="text-[12px] leading-4 text-secondary">{COPY.unchanged} · {relationshipText(row.before, rows, adjustment)}</p>}
    </div>
  </article>;
}

const CLIP_CHOICES: readonly DialogChoice<ClippingChoice>[] = [
  { value: 'clip', label: COPY.clip, hint: COPY.clipHint, icon: Link2 },
  { value: 'release', label: COPY.release, hint: COPY.releaseHint, icon: Unlink },
];
const SCOPE_CHOICES: readonly DialogChoice<ClippingChoice>[] = [
  { value: 'backdrop', label: COPY.backdrop, hint: COPY.backdropHint, icon: Layers },
  { value: 'group', label: COPY.group, hint: COPY.groupHint, icon: FolderOpen },
  { value: 'clipping-base', label: COPY.base, hint: COPY.baseHint, icon: Link2 },
];

/** Target and relationship choices remain detached from native selection until one explicit Apply. */
export function LayerClippingWorkspace({ review, documentName, documentNameShortened, phase, message, bindContent, onPresent, onChoose, onApply, onRefresh, onClose }: LayerClippingWorkspaceProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const groupId = useId();
  const closeTooltip = useQuietCloseTooltip(true);
  const closeMeta = dialogCloseMeta(COPY.title);
  const enabled = phase === 'ready';
  const target = review.rows.find((row) => row.id === review.targetId);
  const choicesLocked = !enabled || Boolean(target?.locked);
  const choices = (target?.type === 'adjustment' ? SCOPE_CHOICES : CLIP_CHOICES).map((choice) => ({ ...choice, disabled: choicesLocked }));
  const status = message || review.reason || (review.choice ? '' : COPY.chooseAction);
  const warning = Boolean(message || review.reason);
  const changedRows = review.rows.filter((row) => !relationshipsEqual(row.before, row.after));
  const unchangedRows = review.rows.filter((row) => relationshipsEqual(row.before, row.after));
  const showNoProposal = !review.proposalComplete && Boolean(review.choice) && !review.reason;
  return <DialogPrimitive.Root onOpenChange={(open) => { if (!open) onClose(); }} open>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(560px,calc(100vw-24px))]', className: 'data-[state=open]:animate-dialog-in' })}
        data-gimpshop-focus-layer="true" data-layer-clipping-workspace="true" ref={bindContent}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onKeyDownCapture={closeTooltip.wake} onPointerMove={closeTooltip.wake}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (onPresent()) closeRef.current?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
        }}>
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <DialogIconTile icon={CornerDownRight} tone="tool" />
            <div className="flex min-w-0 flex-1 flex-col">
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className={DIALOG_SUBTITLE_CLASS} title={documentName}>{COPY.subtitle(documentName, review.rows.length)}</DialogPrimitive.Description>
            </div>
          </div>
          <Tooltip content={closeMeta.tooltip} {...closeTooltip.tooltip} side="bottom">
            <DialogPrimitive.Close asChild>
              <IconButton label={closeMeta.ariaLabel} ref={closeRef} size="lg"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
            </DialogPrimitive.Close>
          </Tooltip>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <p className="text-[12px] leading-5 text-secondary">{COPY.description}</p>
          <fieldset className="min-w-0 space-y-2" disabled={!enabled}>
            <legend className={DIALOG_SECTION_LABEL_CLASS + ' mb-2'}>{COPY.choose}</legend>
            <div className="flex max-h-44 flex-col gap-0.5 overflow-y-auto rounded-floating bg-control-fill p-1 shadow-[inset_0_0_0_1px_var(--hairline)]">
              {review.rows.filter((row) => row.selectable).map((row) => {
                const selected = row.id === review.targetId;
                return <ChoiceControl checked={selected}
                  className={'focus-ring-within !flex w-full rounded px-2 transition-colors duration-150 ease-pro ' + (selected ? 'bg-accent-surface shadow-[inset_0_0_0_1px_var(--accent)]' : 'hover:bg-control-fill-hover')} form="" key={row.id}
                  label={<span className="block min-w-0 break-words text-[13px] font-medium text-primary">{row.path}
                    <span className="block text-[11px] font-normal text-secondary" title={COPY.identity(row.id)}>{COPY.position(row.ordinal)}</span>
                    {row.locked ? <span className="block text-[11px] font-normal text-secondary">{COPY.locked}</span> : null}
                  </span>}
                  name={groupId + '-target'} onChange={() => onChoose(row.id, null)} rowClassName="min-h-9 w-full py-1 [@media(pointer:coarse)]:min-h-11" type="radio" value={row.id} />;
              })}
            </div>
          </fieldset>
          {target ? <div className="space-y-1.5">
            <DialogChoiceCards choices={choices} label={COPY.choice}
              onChange={(value: ClippingChoice | '') => { if (value && !choicesLocked) onChoose(review.targetId, value); }}
              value={review.choice ?? ''} />
          </div> : null}
          <div className="space-y-2">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.neighborhood(review.rows.length)} · {COPY.affected(review.changedCount)}</div>
            <div aria-label={COPY.title} className="flex flex-col divide-y divide-hairline rounded-floating bg-control-fill py-0.5" role="group">
              {changedRows.map((row) => <ClippingRowArticle changed key={row.id} row={row} rows={review.rows} />)}
              {unchangedRows.length ? <div className="px-2 py-1">
                <DialogDetails defaultOpen={!changedRows.length} summary={COPY.unchangedLayers(unchangedRows.length)}>
                  <div className="flex flex-col divide-y divide-hairline">
                    {unchangedRows.map((row) => <ClippingRowArticle changed={false} key={row.id} row={row} rows={review.rows} />)}
                  </div>
                </DialogDetails>
              </div> : null}
            </div>
            {showNoProposal ? <p className="text-[12px] text-secondary">{COPY.noProposal}</p> : null}
          </div>
          <div aria-atomic="true" className="min-h-5" role="status">
            {status ? warning
              ? <div className="flex items-start gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary">
                <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
                <span className="min-w-0 break-words">{status}</span>
              </div>
              : <p className="break-words text-[12px] leading-5 text-secondary">{status}</p> : null}
          </div>
          <DialogDetails summary={COPY.detailsSummary}>
            <div className="space-y-2 text-[12px] leading-5 text-secondary">
              <p>{COPY.limits}</p>
              <p>{COPY.appearance}</p>
              {documentNameShortened ? <p>{COPY.documentShortened}</p> : null}
            </div>
          </DialogDetails>
        </div>
        <div className={DIALOG_PINNED_FOOTER_CLASS}>
          <button className={DIALOG_CANCEL_BUTTON_CLASS + ' mr-auto'} onClick={onRefresh} type="button">{COPY.refresh}</button>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{COPY.cancel}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS}
            disabled={!enabled || !review.choice || Boolean(review.reason)} onClick={onApply} type="button">{COPY.apply}</button>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
