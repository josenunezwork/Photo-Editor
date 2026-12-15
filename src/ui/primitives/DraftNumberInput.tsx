import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';

import { isInsideOpenModalLayer } from '@/lib/shell/focusLayer';

import { resolveNumericDraft } from './draftInput';
import { NumberInput, type NumberInputProps } from './NumberInput';

export interface DraftNumberInputProps extends Omit<NumberInputProps, 'onChange' | 'value'> {
  /**
   * Told when a typed entry was moved into the field's own `min`/`max`, with the
   * number typed and the number kept, so the caller can say why the field
   * changed. Called even when the kept value equals the current one and no
   * commit happens. Given inside a dialog, the first Enter on an out-of-range
   * entry only commits (the dialog stays open showing the reason); the next
   * Enter submits.
   */
  onClamp?: (typed: number, committed: number) => void;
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
 *
 * With no draft held the field always shows the value's canonical text, so
 * "05" over 5 reads "5" after blur and Escape (see the layout effect below).
 */
export function DraftNumberInput({ onClamp, onCommit, onEnterCommit, value, inputRef, ...rest }: DraftNumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelledRef = useRef(false);
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const setFieldRef = useCallback((node: HTMLInputElement | null) => {
    fieldRef.current = node;
    if (typeof inputRef === 'function') inputRef(node);
    else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = node;
  }, [inputRef]);

  // React only rewrites a number input when its text is loosely unequal to the
  // value, and "05" == 5, so a draft that ends on the same number (blur without
  // a commit, Escape over "010" at 10, "007" committed as 7) left the typed
  // text on screen. Once no draft is held, write the canonical text directly:
  // a DOM write, not onChange, so it never commits or adds a history entry.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (draft !== null || !field || !Number.isFinite(value)) return;
    const canonical = String(value);
    if (field.value !== canonical) field.value = canonical;
  });

  // The field stays mounted when disabled, but a disabled field must not keep an
  // uncommitted edit: drop the draft so re-enabling (or a later blur) cannot revive
  // or commit an edit made before the field became unavailable.
  useEffect(() => {
    if (rest.disabled) {
      cancelledRef.current = false;
      setDraft(null);
    }
  }, [rest.disabled]);

  const commitDraft = () => {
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
    // After the commit, so a caller that clears its reason on every commit
    // still ends up showing this one.
    if (clamped !== next) {
      onClamp?.(next, clamped);
    }
  };

  const handleBlur = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      setDraft(null);
      return;
    }

    commitDraft();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;

    const field = event.currentTarget;
    const inModal = isInsideOpenModalLayer(field);
    if (event.key === 'Enter') {
      const entered = field.valueAsNumber;
      if (!onEnterCommit && inModal && field.form?.querySelector('[data-dialog-form-submit]')) {
        // Render the typed value before native submission reads the form.
        // An unfinished draft restores the field without applying the dialog.
        if (!Number.isFinite(entered)) event.preventDefault();
        // A caller that explains clamping gets to show the size before it is
        // used: "20000 Enter" must not create a canvas at a size never on screen.
        else if (onClamp && clampToFieldBounds(entered, rest.min, rest.max) !== entered) event.preventDefault();
        flushSync(commitDraft);
        return;
      }

      event.preventDefault();
      if (inModal) commitDraft();
      else field.blur();
      if (Number.isFinite(entered)) onEnterCommit?.(clampToFieldBounds(entered, rest.min, rest.max));
    } else if (inModal) {
      // Dialog lets the first Escape revert the draft. Keep the field focused
      // so the next key still belongs to the dialog.
      if (draft !== null) {
        event.preventDefault();
        event.stopPropagation();
        setDraft(null);
      }
    } else {
      event.preventDefault();
      cancelledRef.current = true;
      field.blur();
    }
  };

  return (
    <NumberInput
      scrub
      {...rest}
      inputRef={setFieldRef}
      data-draft-active={draft === null ? undefined : 'true'}
      data-unsettled-number={draft === null ? undefined : 'true'}
      onBlur={handleBlur}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onKeyDown={handleKeyDown}
      value={draft ?? value}
    />
  );
}
