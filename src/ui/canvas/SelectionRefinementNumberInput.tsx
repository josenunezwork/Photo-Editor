import { useRef, useState, type KeyboardEvent, type Ref } from 'react';

import { NumberInput } from '@/ui/primitives/NumberInput';
import { resolveNumericDraft } from '@/ui/primitives/draftInput';
import { SELECTION_REFINEMENT_COPY as COPY } from './selectionRefinementCopy';

/** Keeps numeric draft decisions focused inside the nonmodal refinement visit. */
export function SelectionRefinementNumberInput({ inputRef, onCommit, value }: {
  inputRef?: Ref<HTMLInputElement>;
  onCommit: (value: number) => void;
  value: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const composingRef = useRef(false);
  const commit = (input: HTMLInputElement) => {
    const next = composingRef.current ? null : resolveNumericDraft(draft === null ? null : input.value, value);
    setDraft(null);
    if (next === null) return;
    const clamped = Math.min(1024, Math.max(0, Math.round(next)));
    if (clamped !== value) onCommit(clamped);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      event.stopPropagation();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      commit(event.currentTarget);
    } else if (event.key === 'Escape' && draft !== null) {
      event.preventDefault();
      setDraft(null);
    }
  };
  return (
    // Radius is preview state, not History (Apply is the one step), so a label drag may re-preview on every move.
    <NumberInput inputRef={inputRef} label={COPY.radius} min={0} max={1024} step={1} scrub
      data-draft-active={draft === null ? undefined : 'true'} value={draft ?? value}
      onChange={(event) => {
        const text = event.currentTarget.value;
        setDraft(text);
        if (!composingRef.current && text.trim() !== '' && Number.isFinite(Number(text))) {
          onCommit(Math.min(1024, Math.max(0, Math.round(Number(text)))));
        }
      }} onKeyDown={handleKeyDown}
      onBlur={(event) => { commit(event.currentTarget); composingRef.current = false; }}
      onCompositionStart={() => { composingRef.current = true; }}
      onCompositionEnd={(event) => {
        composingRef.current = false;
        if (event.currentTarget === globalThis.document.activeElement) setDraft(event.currentTarget.value);
      }} />
  );
}
