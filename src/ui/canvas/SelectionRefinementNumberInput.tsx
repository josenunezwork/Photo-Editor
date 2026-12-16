import { useRef, useState, type KeyboardEvent, type Ref } from 'react';

import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { scrubMultiplier } from '@/lib/shell/scrub';
import { NumberInput } from '@/ui/primitives/NumberInput';
import { SELECTION_REFINEMENT_COPY as COPY } from './selectionRefinementCopy';

/** Keeps numeric draft decisions focused inside the nonmodal refinement visit. */
export function SelectionRefinementNumberInput({ inputRef, onCommit, value }: {
  inputRef?: Ref<HTMLInputElement>;
  onCommit: (value: number) => void;
  value: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const composingRef = useRef(false);
  // The radius when this draft began and the last one it previewed, so Escape can put it back.
  const draftRef = useRef<{ start: number; live: number } | null>(null);
  const clampAndNotice = (typed: number) => {
    const rounded = Math.round(typed);
    const clamped = Math.min(1024, Math.max(0, rounded));
    setNotice(clamped !== rounded ? COPY.radiusClamped(rounded, clamped) : null);
    return clamped;
  };
  const commit = (input: HTMLInputElement) => {
    // Arithmetic ("8+4", "*2") is read on commit; a plain number or an unchanged one commits nothing new.
    const typed = composingRef.current || draft === null ? null : evaluateNumberExpression(input.value, value);
    const next = typed === null || typed === value ? null : typed;
    setDraft(null);
    draftRef.current = null;
    if (next === null) return;
    const clamped = clampAndNotice(next);
    if (clamped !== value) onCommit(clamped);
  };
  /** The field types as text so it can hold arithmetic, so the arrows step it here (Shift x10, Alt x0.1) and preview live. */
  const stepWithArrow = (event: KeyboardEvent<HTMLInputElement>) => {
    const field = event.currentTarget;
    const typed = draft === null ? null : evaluateNumberExpression(field.value, value);
    const from = typed ?? value;
    const amount = scrubMultiplier({ alt: event.altKey, shift: event.shiftKey });
    const next = clampAndNotice(from + (event.key === 'ArrowUp' ? 1 : -1) * amount);
    event.preventDefault();
    if (draft === null || draftRef.current === null) draftRef.current = { start: value, live: value };
    setDraft(String(next));
    draftRef.current.live = next;
    onCommit(next);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !composingRef.current && !event.nativeEvent.isComposing
      && !event.ctrlKey && !event.metaKey) {
      stepWithArrow(event);
      return;
    }
    if (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      event.stopPropagation();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      commit(event.currentTarget);
    } else if (event.key === 'Escape' && draft !== null) {
      event.preventDefault();
      const started = draftRef.current;
      draftRef.current = null;
      setDraft(null);
      setNotice(null);
      if (started && started.live !== started.start) onCommit(started.start);
    }
  };
  return (<>
    {/* Radius is preview state, not History (Apply is the one step), so a label drag may re-preview on every move. */}
    <NumberInput expression inputRef={inputRef} label={COPY.radius} min={0} max={1024} step={1} scrub
      data-draft-active={draft === null ? undefined : 'true'} value={draft ?? value}
      onChange={(event) => {
        const text = event.currentTarget.value;
        if (draft === null || draftRef.current === null) draftRef.current = { start: value, live: value };
        setDraft(text);
        if (!composingRef.current && text.trim() !== '' && Number.isFinite(Number(text))) {
          const clamped = clampAndNotice(Number(text));
          draftRef.current.live = clamped;
          onCommit(clamped);
        }
      }} onKeyDown={handleKeyDown}
      onBlur={(event) => { commit(event.currentTarget); composingRef.current = false; }}
      onCompositionStart={() => { composingRef.current = true; }}
      onCompositionEnd={(event) => {
        composingRef.current = false;
        if (event.currentTarget === globalThis.document.activeElement) setDraft(event.currentTarget.value);
      }} />
    {notice ? <p role="status" aria-atomic="true" className="numeric mt-1 text-[11px] leading-4 text-secondary">{notice}</p> : null}
  </>);
}
