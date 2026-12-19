import { useLayoutEffect, useMemo, useRef } from 'react';
import { Copy, TriangleAlert } from 'lucide-react';

import { layerTypeLabel } from '@/lib/layer/layerMeta';
import { DialogButtons, Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogDetails } from '@/ui/primitives/dialogParts';
import type { Layer } from '@/model/Layer';
import type { LayerDuplicateWorkflow } from '@/ui/layout/menuBar/useLayerDuplicateWorkflow';

import {
  LAYER_DUPLICATE_COPY as COPY, LAYER_DUPLICATE_HOST_COPY,
  layerDuplicateRowText, layerDuplicatePublishedText, layerDuplicateScopeText,
} from './layerDuplicateCopy';
import { inspectLayerDuplicateSettlement, projectLayerDuplicateScope } from './layerDuplicateReviewModel';

const TEXT_FIELD_CLASS =
  'focus-ring h-8 w-full min-w-0 rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary '
  + 'transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover '
  + 'read-only:cursor-default read-only:opacity-70 read-only:hover:bg-control-fill '
  + '[@media(pointer:coarse)]:min-h-11';

type DuplicateLayerDialogProps = {
  name: string;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
  sourceLayer: Layer | null;
};

/** The MenuBar host supplies ownership; standalone name-field callers keep the shared Dialog contract. */
export function DuplicateLayerDialog(props: DuplicateLayerDialogProps | { workflow: LayerDuplicateWorkflow }) {
  return 'workflow' in props ? <OwnedDuplicateLayerReview workflow={props.workflow} /> : <DuplicateLayerNameDialog {...props} />;
}

function OwnedDuplicateLayerReview({ workflow }: { workflow: LayerDuplicateWorkflow }) {
  const review = workflow.review;
  const admission = review?.admission;
  const scope = useMemo(() => admission ? projectLayerDuplicateScope(admission) : null, [admission]);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const focusedVisitRef = useRef<object | null>(null);
  const actionPressRef = useRef<{
    visit: object; action: string; input: 'pointer' | 'Enter' | ' '; pointerId?: number; cancelled: boolean;
  } | null>(null);
  const { canFocus, focusId } = workflow;
  useLayoutEffect(() => {
    if (!admission || focusedVisitRef.current === admission.visit) return;
    focusedVisitRef.current = admission.visit;
    composingRef.current = false;
    const active = globalThis.document.activeElement;
    if (!canFocus(admission.visit) || !(active instanceof HTMLElement)
      || active.closest('[data-layer-duplicate-visit]')?.getAttribute('data-layer-duplicate-visit') !== focusId) return;
    nameInputRef.current?.focus();
    nameInputRef.current?.select();
  }, [admission, canFocus, focusId]);
  if (!review || !admission) return null;
  const ready = review.phase === 'ready';
  const outcome = review.outcome;
  const published = outcome?.kind === 'published' || outcome?.kind === 'published-failure';
  const message = review.phase === 'retired' ? COPY.retired
    : review.phase === 'pending' ? COPY.pending
    : outcome?.kind === 'unchanged' ? COPY.refused
    : outcome?.kind === 'uncertain' ? COPY.uncertain
    : outcome?.kind === 'published-failure' ? COPY.publishedFailure : null;
  const canRefresh = review.phase === 'retired' || outcome?.kind === 'unchanged';
  const action = ready ? 'duplicate' : review.phase === 'pending' ? 'pending'
    : canRefresh ? 'review' : outcome?.kind === 'published' ? 'done' : 'close';
  const hasClipping = Boolean(admission.document.deref()?.layers.some((layer) => layer.clipToBelow));
  const hasStatus = published || Boolean(message) || Boolean(outcome?.kind === 'unchanged' && outcome.warning) || Boolean(review.refreshIssue);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !composingRef.current && review.name.trim()) workflow.confirm(admission.visit, inspectLayerDuplicateSettlement);
      }}
    >
      <div className="space-y-4">
        {/* The name first: it is the one thing this dialog asks. */}
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <label className="text-[12px] text-secondary" htmlFor={`${focusId}-name`}>{COPY.name}</label>
          <input
            className={TEXT_FIELD_CLASS}
            id={`${focusId}-name`}
            onChange={(event) => workflow.changeName(admission.visit, event.currentTarget.value)}
            onCompositionEnd={() => { composingRef.current = false; }}
            onCompositionStart={() => { composingRef.current = true; }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
            }}
            readOnly={!ready}
            ref={nameInputRef}
            value={review.name}
          />
        </div>
        {/* A consequence, so it stays in view: the copy's position can change clipping. */}
        {hasClipping ? (
          <div className="flex items-start gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-5 text-primary">
            <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
            <span className="min-w-0 flex-1">{COPY.placement}</span>
          </div>
        ) : null}
        {scope ? (
          <DialogDetails summary={COPY.inspect}>
            <div className="rounded-floating bg-control-fill">
              <div className="border-b border-hairline px-3 py-2">
                <p className="numeric text-[12px] font-medium tabular-nums text-primary">
                  {layerDuplicateScopeText(scope.rows.length, scope.rasters, scope.masks)}
                </p>
                <p className="mt-0.5 text-[11px] leading-4 text-muted">
                  {admission.includeSelection ? COPY.selected : COPY.activeOnly}
                </p>
              </div>
              <ul className="max-h-40 divide-y divide-hairline overflow-y-auto pb-1.5 pt-0.5">
                {scope.rows.map((row) => (
                  <li className="flex min-h-8 items-center justify-between gap-2 px-3 py-1.5 text-[12px]" key={row.id}>
                    <span className="min-w-0 flex-1 break-words text-primary">{row.path}</span>
                    <span className="shrink-0 text-[11px] text-secondary">{layerDuplicateRowText(row.typeLabel, row.mask)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </DialogDetails>
        ) : (
          <p className="text-[12px] leading-5 text-secondary">{COPY.unavailable}</p>
        )}
      </div>
      <div
        aria-atomic="true"
        aria-live="polite"
        className={hasStatus ? 'mt-4 space-y-2 break-words text-[12px] leading-5 text-primary' : undefined}
        role="status"
      >
        {published ? <p className="rounded-floating bg-success-surface px-3 py-2">{layerDuplicatePublishedText(outcome.name, outcome.path)}</p> : null}
        {published ? <p className="text-[11px] leading-4 text-muted">{COPY.backingLimit}</p> : null}
        {message ? <p className="rounded-floating bg-warn-surface px-3 py-2">{message}</p> : null}
        {outcome?.kind === 'unchanged' && outcome.warning ? <p className="text-[11px] leading-4 text-secondary">{outcome.warning}</p> : null}
        {review.refreshIssue ? <p className="text-[11px] leading-4 text-secondary">{review.refreshIssue === 'no-source' ? COPY.refreshNoSource : COPY.refreshBusy}</p> : null}
      </div>
      <div className={`${DIALOG_FOOTER_CLASS} mt-4`}>
        {ready || review.phase === 'pending' || canRefresh ? (
          <button
            className={DIALOG_CANCEL_BUTTON_CLASS}
            disabled={review.phase === 'pending'}
            key="dismiss"
            onClick={() => workflow.close(admission.visit)}
            type="button"
          >
            {ready ? COPY.cancel : LAYER_DUPLICATE_HOST_COPY.close}
          </button>
        ) : null}
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS}
          disabled={review.phase === 'pending' || (ready && !review.name.trim())}
          key="action"
          onBlur={() => {
            if (actionPressRef.current?.input !== 'pointer') actionPressRef.current = null;
          }}
          onClick={(event) => {
            // Cancelling activation also prevents a refreshed button's new submit type taking effect.
            event.preventDefault();
            const press = actionPressRef.current;
            actionPressRef.current = null;
            const pointerClick = event.detail > 0 || ('pointerType' in event.nativeEvent && !!event.nativeEvent.pointerType);
            if (event.detail > 1 || composingRef.current || review.phase === 'pending') return;
            if (pointerClick && press?.input !== 'pointer') return;
            // Assistive technology clicks need no preceding press; physical gestures keep their original meaning.
            if (press && (pointerClick || press.input !== 'pointer')
              && (press.cancelled || press.visit !== admission.visit || press.action !== action)) return;
            if (ready) workflow.confirm(admission.visit, inspectLayerDuplicateSettlement);
            else if (canRefresh) workflow.refresh(admission.visit);
            else workflow.close(admission.visit);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            if (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229) { event.preventDefault(); return; }
            actionPressRef.current = { visit: admission.visit, action, input: event.key, cancelled: false };
          }}
          onKeyUp={(event) => {
            if (event.key !== ' ') return;
            const press = actionPressRef.current;
            if (event.nativeEvent.isComposing || event.keyCode === 229 || !press || press.input !== ' '
              || press.visit !== admission.visit || press.action !== action) {
              event.preventDefault();
              actionPressRef.current = null;
            }
          }}
          onPointerCancel={() => {
            if (actionPressRef.current?.input === 'pointer') actionPressRef.current.cancelled = true;
          }}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            actionPressRef.current = { visit: admission.visit, action, input: 'pointer', pointerId: event.pointerId, cancelled: false };
          }}
          onPointerUp={(event) => {
            const press = actionPressRef.current;
            if (press?.input === 'pointer' && press.pointerId !== event.pointerId) press.cancelled = true;
          }}
          type={ready ? 'submit' : 'button'}
        >
          {ready || review.phase === 'pending' ? COPY.duplicate : canRefresh ? COPY.reviewCurrent
            : outcome?.kind === 'published' ? COPY.done : LAYER_DUPLICATE_HOST_COPY.close}
        </button>
      </div>
    </form>
  );
}

function DuplicateLayerNameDialog({ name, onNameChange, onOpenChange, onSubmit, open, sourceLayer }: DuplicateLayerDialogProps) {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const canDuplicate = sourceLayer !== null && name.trim().length > 0;
  const subtitle = sourceLayer ? `${sourceLayer.name} · ${layerTypeLabel(sourceLayer)}` : undefined;

  return (
    <Dialog
      icon={Copy}
      initialFocusRef={nameInputRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={subtitle}
      title={LAYER_DUPLICATE_HOST_COPY.title}
      tone="tool"
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (canDuplicate && !composingRef.current) onSubmit();
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <label className="text-[12px] text-secondary" htmlFor="duplicate-layer-name">{COPY.name}</label>
          <input
            className={TEXT_FIELD_CLASS}
            id="duplicate-layer-name"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            onCompositionEnd={() => { composingRef.current = false; }}
            onCompositionStart={() => { composingRef.current = true; }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
            }}
            ref={nameInputRef}
            value={name}
          />
        </div>
        <DialogButtons actionLabel={COPY.duplicate} disabled={!canDuplicate} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
