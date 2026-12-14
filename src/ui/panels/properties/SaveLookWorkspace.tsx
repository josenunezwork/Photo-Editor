import { useId, useRef } from 'react';
import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import type { SaveLookReview } from './useSaveLookWorkflow';
import { LOOK_EXCLUSION_COPY, LOOK_WRITE_REASON_COPY, SAVE_LOOK_COPY, lookCapturePosition, lookCaptureState, lookChosenCount, savedLookText } from './saveLookCopy';

interface SaveLookWorkspaceProps {
  readonly review: SaveLookReview | null;
  readonly onNameChange: (name: string) => void;
  readonly onToggle: (id: string) => void;
  readonly onSave: () => void;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
  readonly onShowSavedLook: () => void;
}

export function SaveLookWorkspace({ review, onNameChange, onToggle, onSave, onRefresh, onClose, onShowSavedLook }: SaveLookWorkspaceProps) {
  const id = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const visit = review?.visit ?? null;
  const composition = useRef({ visit, active: false, implicitSubmitBlocked: false });
  if (composition.current.visit !== visit) composition.current = { visit, active: false, implicitSubmitBlocked: false };
  const stored = review?.result?.code === 'stored';
  const writing = review?.phase === 'writing';
  const selected = review?.rows.filter(row => row.node && review.included.has(row.id)).length ?? 0;
  const needsName = Boolean(review && !stored && !review.name.trim());
  const canSave = Boolean(review && !writing && !stored && !review.stale && review.name.trim() && selected);
  return <Dialog open={review !== null} onOpenChange={open => { if (!open && !writing) onClose(); }}
    title={SAVE_LOOK_COPY.title} initialFocusRef={nameRef} dismissable={!writing} showCloseButton={!writing}>
    {review ? <form className="grid gap-4" aria-busy={writing}
      onKeyDownCapture={event => {
        // The committing IME key can submit after compositionend; retain its refusal until a fresh gesture.
        composition.current.implicitSubmitBlocked = composition.current.active || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
      }}
      onPointerDownCapture={() => { if (!composition.current.active) composition.current.implicitSubmitBlocked = false; }}
      onSubmit={event => {
        event.preventDefault();
        if (canSave && !composition.current.active && !composition.current.implicitSubmitBlocked) onSave();
      }}>
      <p className="text-[12px] leading-5 text-secondary">{SAVE_LOOK_COPY.description}</p>
      <label className="grid gap-2 text-[12px] text-secondary">
        <span>{SAVE_LOOK_COPY.name}</span>
        <input ref={nameRef} className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-primary"
          onCompositionStart={event => { if (nameRef.current === event.currentTarget) composition.current.active = true; }}
          onCompositionEnd={event => { if (nameRef.current === event.currentTarget) composition.current.active = false; }}
          value={review.name} onChange={event => onNameChange(event.currentTarget.value)} readOnly={Boolean(review.candidate) || writing} />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-secondary">{lookChosenCount(selected)}</p>
        <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onRefresh} disabled={writing || stored}>{SAVE_LOOK_COPY.refresh}</button>
      </div>
      <ol className="grid max-h-64 gap-2 overflow-y-auto overscroll-contain" aria-describedby={`${id}-capture-state`}>
        {review.rows.map(row => <li key={row.id} className="rounded border border-border bg-input p-3">
          <label className="flex items-start gap-3 text-[12px] text-primary">
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-accent" checked={review.included.has(row.id)}
              disabled={!row.node || Boolean(review.candidate) || writing} onChange={() => onToggle(row.id)} />
            <span className="min-w-0 break-words"><span className="block text-[11px] text-secondary">{lookCapturePosition(row.index)}</span>
              {hasOp(row.type) ? getOpDefinition(row.type).label : row.type}
              <span className="block text-[11px] text-secondary">{lookCaptureState(row.enabled, row.strength)}</span>
              {row.exclusion ? <span className="block text-[11px] text-secondary">{LOOK_EXCLUSION_COPY[row.exclusion]}</span> : null}
            </span>
          </label>
        </li>)}
      </ol>
      <div id={`${id}-capture-state`} role="status" aria-live="polite" aria-atomic="true" className="text-[12px] leading-5 text-secondary">
        {review.stale && !stored ? <p>{SAVE_LOOK_COPY.stale}</p> : null}
        {review.result?.code === 'uncertain' ? <p>{SAVE_LOOK_COPY.uncertainRefresh}</p> : null}
        {review.message ? <p>{review.message}</p> : null}
        {selected === 0 ? <p>{SAVE_LOOK_COPY.empty}</p> : null}
        {review.result ? review.result.code === 'stored'
          ? <p data-saved-look-id={review.result.preset.id}>{savedLookText(review.result.preset.label)}</p>
          : <><p>{review.result.code === 'refused' ? SAVE_LOOK_COPY.refused : SAVE_LOOK_COPY.uncertain}</p>
            <p>{LOOK_WRITE_REASON_COPY[review.result.reason]}</p></> : null}
      </div>
      {needsName ? <p id={`${id}-name-reason`} className="text-[12px] leading-5 text-secondary">{SAVE_LOOK_COPY.nameFirst}</p> : null}
      <div className={`${DIALOG_FOOTER_CLASS} flex-wrap`}>
        <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} disabled={writing} onClick={onClose}>{stored ? SAVE_LOOK_COPY.done : SAVE_LOOK_COPY.cancel}</button>
        <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} disabled={!stored || writing} onClick={onShowSavedLook}>{SAVE_LOOK_COPY.show}</button>
        <button type="submit" className={`${DIALOG_SUBMIT_BUTTON_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
          aria-disabled={!canSave} aria-describedby={needsName ? `${id}-name-reason` : undefined}>{review.result && !stored ? SAVE_LOOK_COPY.retry : SAVE_LOOK_COPY.save}</button>
      </div>
    </form> : null}
  </Dialog>;
}
