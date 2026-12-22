import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';

import { isInsideOpenModalLayer } from '@/lib/shell/focusLayer';
import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { scrubMultiplier } from '@/lib/shell/scrub';

import { resolveNumericDraft } from './draftInput';
import { NumberInput, type NumberInputProps } from './NumberInput';

export interface DraftNumberInputProps extends Omit<NumberInputProps, 'expression' | 'onChange' | 'value'> {
  /**
   * Accept simple arithmetic on commit: "120+15", "*2" and "/2" (relative to the current value), "(10+5)*3".
   * The field then types as text, because a native number input refuses those characters. Off by default so
   * a field keeps its native number input. Parsed by a small safe parser, never eval.
   */
  math?: boolean;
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
export function DraftNumberInput({ math = false, onClamp, onCommit, onEnterCommit, value, inputRef, ...rest }: DraftNumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelledRef = useRef(false);
  const selectOnPointerUpRef = useRef(false);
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

  // The number a typed draft stands for: arithmetic in a `math` field, a plain number otherwise. Null when the
  // edit should be skipped (not started, blank, unreadable, unchanged).
  const resolveDraft = (text: string | null): number | null => {
    if (!math) return resolveNumericDraft(text, value);
    if (text === null) return null;
    const result = evaluateNumberExpression(text, value);
    return result === null || result === value ? null : result;
  };

  const commitDraft = () => {
    const next = resolveDraft(draft);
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

  // Shift steps ten times as far and Alt a tenth, the same as a label drag. A native number input already steps
  // on a plain arrow, so only a modified arrow (or any arrow in a text-typed `math` field) is taken over here.
  const stepWithArrow = (event: KeyboardEvent<HTMLInputElement>): void => {
    const field = event.currentTarget;
    const multiplier = scrubMultiplier({ alt: event.altKey, shift: event.shiftKey });
    const step = Number(field.step);
    const base = math ? evaluateNumberExpression(field.value, value) : (field.value.trim() === '' ? null : Number(field.value));
    const from = base !== null && Number.isFinite(base) ? base : value;
    const direction = event.key === 'ArrowUp' ? 1 : -1;
    const amount = (step > 0 && Number.isFinite(step) ? step : 1) * multiplier;
    const next = clampToFieldBounds(Number((from + direction * amount).toFixed(6)), rest.min, rest.max);
    event.preventDefault();
    setDraft(String(next));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !rest.disabled && !rest.readOnly
      && !event.nativeEvent.isComposing && (math || event.shiftKey || event.altKey)
      && !event.ctrlKey && !event.metaKey) {
      stepWithArrow(event);
      return;
    }
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;

    const field = event.currentTarget;
    const inModal = isInsideOpenModalLayer(field);
    if (event.key === 'Enter') {
      const entered = math ? (evaluateNumberExpression(field.value, value) ?? Number.NaN) : field.valueAsNumber;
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
      // Enter commits and keeps the field focused, so a second value can be typed straight away.
      commitDraft();
      queueMicrotask(() => { if (field.ownerDocument.activeElement === field) field.select(); });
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

  const labelReset = rest.labelReset;

  return (
    <NumberInput
      scrub
      {...rest}
      // The reset replaces a half-typed figure, which would otherwise commit over it on blur.
      labelReset={labelReset && { ...labelReset, onReset: () => { setDraft(null); labelReset.onReset(); } }}
      expression={math}
      inputRef={setFieldRef}
      data-draft-active={draft === null ? undefined : 'true'}
      data-unsettled-number={draft === null ? undefined : 'true'}
      onBlur={handleBlur}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onFocus={(event) => {
        rest.onFocus?.(event);
        // Typing replaces the figure. The pointer-up that finishes the click would drop the selection again.
        event.currentTarget.select();
        selectOnPointerUpRef.current = true;
      }}
      onMouseUp={(event) => {
        rest.onMouseUp?.(event);
        if (!selectOnPointerUpRef.current) return;
        selectOnPointerUpRef.current = false;
        event.preventDefault();
      }}
      onKeyDown={handleKeyDown}
      value={draft ?? value}
    />
  );
}
