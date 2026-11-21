import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import { resolveNumericDraft } from './draftInput';
import { NumberInput, type NumberInputProps } from './NumberInput';

export interface DraftNumberInputProps extends Omit<NumberInputProps, 'onChange' | 'value'> {
  onCommit: (value: number) => void;
  onEnterCommit?: (value: number) => void;
  value: number;
}

/**
 * Hold a committed value inside the bounds the field itself advertises.
 *
 * `min` and `max` are honoured by the browser's spinner and by native form
 * validation, but nothing clamped a typed value: an out-of-range entry left the
 * controlled input `:invalid`, let the dialog's result guide describe a size the
 * dialog would then refuse, and failed submit into an unstyled native constraint
 * bubble that is not in the product voice. Each bound is applied only when the
 * field declares it.
 */
function clampToFieldBounds(value: number, min: NumberInputProps['min'], max: NumberInputProps['max']): number {
  const lower = Number(min);
  const upper = Number(max);
  let clamped = value;

  if (min !== undefined && Number.isFinite(lower)) {
    clamped = Math.max(lower, clamped);
  }

  if (max !== undefined && Number.isFinite(upper)) {
    clamped = Math.min(upper, clamped);
  }

  return clamped;
}

/**
 * A {@link NumberInput} that buffers keystrokes locally and commits once on
 * blur/Enter. Typing a multi-character value (e.g. `-120`) produces a single
 * store call — and therefore a single undo entry — instead of one per keystroke.
 * Escape reverts to the committed value. A committed value is clamped into the
 * field's own `min`/`max`, and commits are skipped when the result is unchanged.
 *
 * While a draft is held the input is marked `data-draft-active`, which is how a
 * dialog knows to give that first Escape to the draft rather than dismissing
 * itself and discarding every other field the operator configured.
 */
export function DraftNumberInput({ onCommit, onEnterCommit, value, ...rest }: DraftNumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelledRef = useRef(false);

  // A disabled NumberInput can replace its input with an accessible readout.
  // Cancel the local edit before that replacement so re-enabling cannot revive
  // an edit that never received its normal blur event.
  useEffect(() => {
    if (rest.disabled) {
      cancelledRef.current = false;
      setDraft(null);
    }
  }, [rest.disabled]);

  const handleBlur = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      setDraft(null);
      return;
    }

    const next = resolveNumericDraft(draft, value);
    setDraft(null);
    if (next === null) {
      return;
    }

    const clamped = clampToFieldBounds(next, rest.min, rest.max);
    // The resolver already skips a no-op edit; clamping can create a second one
    // (clearing a width whose minimum is its current value), so skip that too
    // rather than spending a history entry on nothing.
    if (clamped !== value) {
      onCommit(clamped);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      if (event.nativeEvent.isComposing) return;
      event.preventDefault();
      const entered = event.currentTarget.valueAsNumber;
      event.currentTarget.blur();
      if (Number.isFinite(entered)) onEnterCommit?.(clampToFieldBounds(entered, rest.min, rest.max));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelledRef.current = true;
      event.currentTarget.blur();
    }
  };

  return (
    <NumberInput
      {...rest}
      data-draft-active={draft === null ? undefined : 'true'}
      onBlur={handleBlur}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onKeyDown={handleKeyDown}
      value={draft ?? value}
    />
  );
}
