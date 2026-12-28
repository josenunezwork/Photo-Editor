import { useId, useRef } from 'react';
import { Sparkles } from '@/ui/icons/startupIcons';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import type { SaveLookReview } from './useSaveLookWorkflow';
import { LOOK_EXCLUSION_COPY, LOOK_WRITE_REASON_COPY, SAVE_LOOK_COPY, lookCaptureState, lookChosenCount, savedLookText } from './saveLookCopy';

const EFFECTS_LABEL = 'Effects';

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
  const selectedVisit = useRef<number | null>(null);
  const composition = useRef({ visit, active: false, implicitSubmitBlocked: false });
  if (composition.current.visit !== visit) composition.current = { visit, active: false, implicitSubmitBlocked: false };
  const stored = review?.result?.code === 'stored';
  const writing = review?.phase === 'writing';
  const selected = review?.rows.filter(row => row.node && review.included.has(row.id)).length ?? 0;
  const needsName = Boolean(review && !stored && !review.name.trim());
  const canSave = Boolean(review && !writing && !stored && !review.stale && review.name.trim() && selected);
  const formId = `${id}-form`;
  const footer = review ? <>
    <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} disabled={writing} onClick={onClose}>{stored ? SAVE_LOOK_COPY.done : SAVE_LOOK_COPY.cancel}</button>
    {stored
      ? <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={writing} onClick={onShowSavedLook}>{SAVE_LOOK_COPY.show}</button>
      : <button type="submit" form={formId} className={DIALOG_SUBMIT_BUTTON_CLASS}
        aria-disabled={!canSave} aria-describedby={needsName ? `${id}-name-reason` : undefined}>{review.result ? SAVE_LOOK_COPY.retry : SAVE_LOOK_COPY.save}</button>}
  </> : null;
  return <Dialog open={review !== null} onOpenChange={open => { if (!open && !writing) onClose(); }}
    title={SAVE_LOOK_COPY.title} icon={Sparkles} tone="tool" subtitle={lookChosenCount(selected)} footer={footer} initialFocusRef={nameRef} dismissable={!writing} showCloseButton={!writing}>
    {review ? <form id={formId} className="grid gap-4" aria-busy={writing}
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
      <label className="grid gap-1.5">
        <span className={DIALOG_SECTION_LABEL_CLASS}>{SAVE_LOOK_COPY.name}</span>
        <input ref={nameRef} className={TEXT_FIELD_CLASS.dialog}
          onFocus={event => {
            // The suggested name is ready to type over, once per visit; a later click still places the caret.
            if (selectedVisit.current === visit) return;
            selectedVisit.current = visit;
            event.currentTarget.select();
          }}
          onCompositionStart={event => { if (nameRef.current === event.currentTarget) composition.current.active = true; }}
          onCompositionEnd={event => { if (nameRef.current === event.currentTarget) composition.current.active = false; }}
          value={review.name} onChange={event => onNameChange(event.currentTarget.value)} readOnly={Boolean(review.candidate) || writing} />
      </label>
      <div className="-mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className={DIALOG_SECTION_LABEL_CLASS}>{EFFECTS_LABEL}</p>
        {/* Only when there is something to refresh: the layer moved on, or an earlier save may have gone through. */}
        {!stored && (review.stale || review.result) ? <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onRefresh} disabled={writing}>{SAVE_LOOK_COPY.refresh}</button> : null}
      </div>
      <ol className="flex flex-col divide-y divide-hairline rounded-floating bg-control-fill" aria-describedby={`${id}-capture-state`}>
        {review.rows.map(row => <li key={row.id} className="px-3 py-1.5">
          <Checkbox checked={review.included.has(row.id)} className="w-full" disabled={!row.node || Boolean(review.candidate) || writing}
            label={<span className="block min-w-0 break-words">{row.name}
              {lookCaptureState(row.enabled, row.strength) ? <span className="ml-2 text-[11px] text-secondary">{lookCaptureState(row.enabled, row.strength)}</span> : null}
              {row.exclusion ? <span className="block text-[11px] text-secondary">{LOOK_EXCLUSION_COPY[row.exclusion]}</span>
                : review.partOnly.has(row.id) ? <span className="block text-[11px] text-secondary">{SAVE_LOOK_COPY.partOnly}</span> : null}
            </span>}
            onChange={() => onToggle(row.id)} rowClassName="min-h-7 items-start [@media(pointer:coarse)]:min-h-11" />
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
    </form> : null}
  </Dialog>;
}
