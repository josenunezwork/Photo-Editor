import { useId, useRef } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import { DIALOG_BODY_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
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

const BUTTON = 'focus-ring min-h-11 rounded border border-control bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11';

function scopeLabel(scope: ClippingRelationship['scope']): string {
  return scope === 'clipping-base' ? COPY.base : scope === 'group' ? COPY.group : COPY.backdrop;
}

function Relationship({ value, rows, adjustment }: { readonly value: ClippingRelationship; readonly rows: readonly ClippingRow[]; readonly adjustment: boolean }) {
  const base = rows.find((row) => row.id === value.baseId);
  return <div className="min-w-0 space-y-1 break-words text-[12px]">
    <p className="text-primary">{value.clipped ? COPY.base : COPY.independent}</p>
    {base ? <>
      <p className="text-primary" title={COPY.identity(base.id)}>{base.path}</p>
      <p className="text-secondary">{COPY.position(base.ordinal)}</p>
    </> : null}
    {adjustment ? <p className="text-secondary">{COPY.scope}: {scopeLabel(value.scope)}</p> : null}
  </div>;
}

/** Target and relationship choices remain detached from native selection until one explicit Apply. */
export function LayerClippingWorkspace({ review, documentName, documentNameShortened, phase, message, bindContent, onPresent, onChoose, onApply, onRefresh, onClose }: LayerClippingWorkspaceProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const groupId = useId();
  const enabled = phase === 'ready';
  const target = review.rows.find((row) => row.id === review.targetId);
  const choices: readonly { readonly value: ClippingChoice; readonly label: string }[] = target?.type === 'adjustment'
    ? [{ value: 'backdrop', label: COPY.backdrop }, { value: 'group', label: COPY.group }, { value: 'clipping-base', label: COPY.base }]
    : [{ value: 'clip', label: COPY.clip }, { value: 'release', label: COPY.release }];
  return <DialogPrimitive.Root onOpenChange={(open) => { if (!open) onClose(); }} open>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(860px,calc(100vw-24px))]' })}
        data-gimpshop-focus-layer="true" data-layer-clipping-workspace="true" ref={bindContent}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (onPresent()) closeRef.current?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
        }}>
        <div className={DIALOG_HEADER_CLASS}>
          <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
          <button className={BUTTON} onClick={onClose} ref={closeRef} type="button">{COPY.close}</button>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          <p className="break-words text-[12px] text-primary">{documentName}</p>
          {documentNameShortened ? <p className="text-[12px] text-secondary">{COPY.documentShortened}</p> : null}
          <p className="text-[12px] leading-5 text-secondary">{COPY.limits}</p>
          <p className="text-[12px] leading-5 text-secondary">{COPY.appearance}</p>
          <fieldset className="min-w-0 space-y-2" disabled={!enabled}>
            <legend className="text-[12px] font-medium text-primary">{COPY.choose}</legend>
            <div className="max-h-44 space-y-1 overflow-y-auto rounded border border-border bg-input p-1">
              {review.rows.filter((row) => row.selectable).map((row) => <label className={'focus-ring-within flex min-h-9 items-start gap-2 rounded border p-2 text-[12px] [@media(pointer:coarse)]:min-h-11 '
                + (row.id === review.targetId ? 'border-accent bg-accent-surface' : 'border-transparent hover:bg-hover')} key={row.id}>
                <input checked={row.id === review.targetId} className="mt-0.5 shrink-0" name={groupId + '-target'}
                  form="" onChange={() => onChoose(row.id, null)} type="radio" value={row.id} />
                <span className="min-w-0 break-words text-primary">{row.path}
                  <span className="block text-secondary" title={COPY.identity(row.id)}>{COPY.position(row.ordinal)}</span>
                  {row.locked ? <span className="block text-secondary">{COPY.locked}</span> : null}
                </span>
              </label>)}
            </div>
          </fieldset>
          {target ? <fieldset className="min-w-0 space-y-2" disabled={!enabled || target.locked}>
            <legend className="text-[12px] font-medium text-primary">{COPY.choice}</legend>
            <p className="break-words text-[12px] text-secondary">{COPY.target}: {target.path}</p>
            <div className="flex flex-wrap gap-2">
              {choices.map((choice) => <label className={'focus-ring-within flex min-h-9 items-center gap-2 rounded border px-3 text-[12px] text-primary [@media(pointer:coarse)]:min-h-11 '
                + (choice.value === review.choice ? 'border-accent bg-accent-surface' : 'border-control bg-input hover:bg-hover')} key={choice.value}>
                <input checked={review.choice === choice.value} form="" name={groupId + '-choice'}
                  onChange={() => onChoose(review.targetId, choice.value)} type="radio" value={choice.value} />{choice.label}
              </label>)}
            </div>
          </fieldset> : null}
          <p className="text-[12px] text-secondary">{COPY.neighborhood(review.rows.length)} · {COPY.affected(review.changedCount)}</p>
          <div aria-label={COPY.title} className="space-y-2" role="group">
            {review.rows.map((row) => {
              const changed = !relationshipsEqual(row.before, row.after);
              return <article className={'min-w-0 rounded border p-3 ' + (changed ? 'border-accent bg-accent-surface' : 'border-border bg-input')} key={row.id}>
                <h3 className="break-words text-[12px] font-medium text-primary" title={COPY.identity(row.id)}>{row.path}</h3>
                <p className="break-words text-[12px] text-secondary">{COPY.position(row.ordinal)}</p>
                <p className="text-[12px] text-secondary">{changed ? COPY.changed : COPY.unchanged}{!row.selectable ? ' · ' + COPY.dependencyContext : ''}</p>
                <div className="mt-1 flex flex-wrap gap-x-3 text-[12px] text-secondary">
                  {row.hidden ? <span>{COPY.hidden}</span> : null}
                  {row.collapsed ? <span>{COPY.collapsed}</span> : null}
                  {row.inheritedHidden ? <span>{COPY.inheritedHidden}</span> : null}
                  {row.inheritedCollapsed ? <span>{COPY.inheritedCollapsed}</span> : null}
                  {row.shortened ? <span>{COPY.shortened}</span> : null}
                </div>
                <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
                  <div className="min-w-0"><h4 className="mb-1 text-[12px] font-medium text-secondary">{COPY.before}</h4><Relationship adjustment={row.type === 'adjustment'} rows={review.rows} value={row.before} /></div>
                  <div className="min-w-0"><h4 className="mb-1 text-[12px] font-medium text-secondary">{COPY.after}</h4>{review.proposalComplete
                    ? <Relationship adjustment={row.type === 'adjustment'} rows={review.rows} value={row.after} /> : <p className="text-[12px] text-secondary">{COPY.noProposal}</p>}</div>
                </div>
              </article>;
            })}
          </div>
          <p aria-atomic="true" className="min-h-5 break-words text-[12px] leading-5 text-primary" role="status">
            {message || review.reason || (review.choice ? '' : COPY.chooseAction)}
          </p>
          <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap justify-end gap-2 border-t border-border bg-panel px-4 py-3">
            <button className={BUTTON} onClick={onRefresh} type="button">{COPY.refresh}</button>
            <button className={BUTTON} onClick={onClose} type="button">{COPY.close}</button>
            <button className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[12px] text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11"
              disabled={!enabled || !review.choice || Boolean(review.reason)} onClick={onApply} type="button">{COPY.apply}</button>
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
