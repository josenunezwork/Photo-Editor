import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';

import { isInsideOpenModalLayer } from '@/lib/shell/focusLayer';
import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { isBesidePhoto } from '@/lib/shell/photoKeyboard';
import { scrubMultiplier } from '@/lib/shell/scrub';

import { clampRangeText, type DraftNumberProblem } from './clampNotice';
import { findDialogPrimaryActionCandidate } from './dialogChoiceEnter';
import { readNumberEntry, resolveNumericDraft, type NumberEntryReader } from './draftInput';
import { NumberInput, type NumberInputProps } from './NumberInput';

export interface DraftNumberInputProps extends Omit<NumberInputProps, 'expression' | 'onChange' | 'value'> {
  /**
   * Accept simple arithmetic on commit: "120+15", "*2", "/2" and "+10" (relative to the current value), "(10+5)*3",
   * and what {@link readNumberEntry} adds: "-5", the field's own unit, "50%". On unless set to false; the field then
   * types as text, because a native number input refuses those characters. Parsed by a small safe parser, never eval.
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
  /** The things this field sets differ: it shows "—" until a number is typed, and any number typed is a change. */
  mixed?: boolean;
  onCommit: (value: number) => void;
  /**
   * Told on every edit what the text stands for so far, inside the bounds, so a dialog can show the result as it is
   * typed; null when it is blank or unreadable, and when Escape drops it. Not called on a commit: `onCommit` follows.
   * Keep `value` at the committed figure meanwhile, or "*2" would double what it had just doubled.
   */
  onDraftValue?: (value: number | null) => void;
  /** Told on every edit when the typed text is unreadable or outside `min`/`max`; null when valid, blank, or settled. */
  onDraftProblem?: (problem: DraftNumberProblem | null) => void;
  onEnterCommit?: (value: number) => void;
  /** Reads a `math` field's text in place of plain arithmetic, for a field that also takes units ("50%", "8 in"). */
  readEntry?: NumberEntryReader;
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

/** What is wrong with a typed text so far, or null while it reads as a number in range or can still become one. */
function inspectDraftProblem(
  text: string | null,
  read: number | null,
  math: boolean,
  min: NumberInputProps['min'],
  max: NumberInputProps['max'],
): DraftNumberProblem | null {
  if (text === null || text.trim() === '') return null;
  if (read === null || !Number.isFinite(read)) {
    // Wait on an unfinished arithmetic or unit prefix ("-", "100+", "8 i") so typing never flashes an error.
    const trimmed = text.trim();
    const unfinishedMath = math && /^[+\-*/().,\d\s]+$/u.test(trimmed) && /[+\-*/(.]$/u.test(trimmed);
    const unfinishedUnit = math && /^[+\-*/().,\d\s]+(?:p|i|c)$/iu.test(trimmed);
    return unfinishedMath || unfinishedUnit ? null : { kind: 'invalid', text };
  }
  const clamped = clampToFieldBounds(read, min, max);
  // "1" on the way to "120" is not wrong yet; "0" where the least is 1 cannot grow into the range.
  const growing = read < clamped && (read > 0 || clamped < 1) && /^\d*\.?\d*$/u.test(text.trim());
  if (clamped !== read && !growing) {
    return { kind: read < clamped ? 'below-min' : 'above-max', typed: read, bound: clamped };
  }
  return null;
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
export function DraftNumberInput({ math = true, mixed = false, onClamp, onCommit, onDraftProblem, onDraftValue, onEnterCommit, readEntry: readText = evaluateNumberExpression, value, inputRef, ...rest }: DraftNumberInputProps) {
  const readEntry: NumberEntryReader = (text, from) => readNumberEntry(text, from, readText, rest);
  const [draft, setDraft] = useState<string | null>(null);
  const [draftProblem, setDraftProblem] = useState<DraftNumberProblem | null>(null);
  const onDraftProblemRef = useRef(onDraftProblem);
  onDraftProblemRef.current = onDraftProblem;
  // What a typed number is compared with; NaN equals nothing, so over mixed values even the shown first one commits.
  const current = mixed ? Number.NaN : value;
  // The last typed number that was out of range. The caller prints its own reason where its layout has room; this one
  // is tied to the field, so a screen reader hears it on the field too. Gone once the field moves on.
  const [clamp, setClamp] = useState<{ typed: number; kept: number } | null>(null);
  const clampId = useId();
  const clampShown = clamp !== null && draft === null && clamp.kept === value ? clamp : null;
  const cancelledRef = useRef(false);
  const selectOnPointerUpRef = useRef(false);
  const submitGuardRef = useRef<(() => void) | null>(null);
  const fieldRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => () => { submitGuardRef.current?.(); }, []);

  // Pressing a dialog's main button takes the focus from this field first. If that moved or dropped what was typed, that
  // one press stops here, so nothing is made at a size the person has not seen yet (Enter does the same below).
  const holdPressThatLeftField = (field: HTMLInputElement, focused: EventTarget | null) => {
    submitGuardRef.current?.();
    const dialogSubmit = findDialogPrimaryActionCandidate(field, { includePlainFormSubmit: true });
    if (!dialogSubmit || !(focused instanceof Node) || !dialogSubmit.contains(focused)) return;
    const doc = field.ownerDocument;
    const cleanup = () => {
      doc.removeEventListener('click', onClick, true);
      doc.removeEventListener('pointerdown', cleanup, true);
      doc.removeEventListener('keydown', cleanup, true);
      submitGuardRef.current = null;
    };
    const onClick = (clickEvent: MouseEvent) => {
      if (clickEvent.target instanceof Node && dialogSubmit.contains(clickEvent.target)) {
        clickEvent.preventDefault();
        clickEvent.stopImmediatePropagation();
      }
      cleanup();
    };
    submitGuardRef.current = cleanup;
    doc.addEventListener('click', onClick, true);
    doc.addEventListener('pointerdown', cleanup, true);
    doc.addEventListener('keydown', cleanup, true);
  };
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
    const canonical = mixed ? '' : String(value);
    if (field.value !== canonical) field.value = canonical;
  });

  // The field stays mounted when disabled, but a disabled field must not keep an
  // uncommitted edit: drop the draft so re-enabling (or a later blur) cannot revive
  // or commit an edit made before the field became unavailable.
  useEffect(() => {
    if (rest.disabled) {
      cancelledRef.current = false;
      setDraft(null);
      setDraftProblem(null);
      onDraftProblemRef.current?.(null);
    }
  }, [rest.disabled]);

  // The number a typed draft stands for: arithmetic in a `math` field, a plain number otherwise. Null when the
  // edit should be skipped (not started, blank, unreadable, unchanged).
  const resolveDraft = (text: string | null): number | null => {
    if (!math) return resolveNumericDraft(text, current);
    if (text === null) return null;
    const result = readEntry(text, current);
    // "*2" over mixed values has no one number to double.
    return result === null || !Number.isFinite(result) || result === current ? null : result;
  };

  /** Holds the text and tells the caller what it reads as so far. */
  const editDraft = (text: string) => {
    setDraft(text);
    const read = math ? readEntry(text, value) : text.trim() === '' ? null : Number(text);
    const problem = inspectDraftProblem(text, read, math, rest.min, rest.max);
    setDraftProblem(problem);
    onDraftProblem?.(problem);
    if (!onDraftValue) return;
    onDraftValue(read === null || !Number.isFinite(read) ? null : clampToFieldBounds(read, rest.min, rest.max));
  };
  const dropDraft = () => {
    setDraft(null);
    setDraftProblem(null);
    if (draft !== null) {
      onDraftProblem?.(null);
      onDraftValue?.(null);
    }
  };

  const commitDraft = () => {
    const next = resolveDraft(draft);
    if (next === null) {
      dropDraft();
      return;
    }
    setDraft(null);
    setDraftProblem(null);
    onDraftProblem?.(null);
    setClamp(null);

    const clamped = clampToFieldBounds(next, rest.min, rest.max);
    // The resolver already skips a no-op edit; clamping can create a second one
    // (clearing a width whose minimum is its current value), so skip that too
    // rather than spending a history entry on nothing.
    if (clamped !== current) {
      onCommit(clamped);
    } else {
      onDraftValue?.(null);
    }
    // After the commit, so a caller that clears its reason on every commit
    // still ends up showing this one.
    if (clamped !== next) {
      setClamp({ typed: next, kept: clamped });
      onClamp?.(next, clamped);
    }
  };

  const handleBlur = (event: FocusEvent<HTMLInputElement>) => {
    rest.onBlur?.(event);
    if (cancelledRef.current) {
      cancelledRef.current = false;
      dropDraft();
      return;
    }

    const field = event.currentTarget;
    if (draft !== null && isInsideOpenModalLayer(field)) {
      const entered = math ? (readEntry(draft, current) ?? Number.NaN) : (draft.trim() === '' ? Number.NaN : Number(draft));
      const invalid = !Number.isFinite(entered);
      const clamped = !invalid && Boolean(onClamp && clampToFieldBounds(entered, rest.min, rest.max) !== entered);
      commitDraft();
      if (invalid || clamped) holdPressThatLeftField(field, event.relatedTarget);
      return;
    }

    commitDraft();
  };

  // Shift steps ten times as far and Alt a tenth, the same as a label drag. The plain arrow is taken over too: the
  // browser's own step snaps to the grid from `min`, so 2.5 went to 3 with an arrow and to 12.5 with Shift.
  const stepWithArrow = (event: KeyboardEvent<HTMLInputElement>): void => {
    const field = event.currentTarget;
    const multiplier = scrubMultiplier({ alt: event.altKey, shift: event.shiftKey });
    const step = Number(field.step);
    const base = math ? readEntry(field.value, value) : (field.value.trim() === '' ? null : Number(field.value));
    const from = base !== null && Number.isFinite(base) ? base : value;
    const direction = event.key === 'ArrowUp' ? 1 : -1;
    const amount = (step > 0 && Number.isFinite(step) ? step : 1) * multiplier;
    const next = clampToFieldBounds(Number((from + direction * amount).toFixed(6)), rest.min, rest.max);
    event.preventDefault();
    // At a bound with nothing typed there is no edit to hold.
    if (draft === null && next === current) return;
    editDraft(String(next));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Only the caller's own claim counts: a dialog has already prevented the Escape it leaves to this draft.
    const claimedBefore = event.defaultPrevented;
    rest.onKeyDown?.(event);
    if (!claimedBefore && event.defaultPrevented) return;
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !rest.disabled && !rest.readOnly
      && !event.nativeEvent.isComposing && !event.ctrlKey && !event.metaKey) {
      stepWithArrow(event);
      return;
    }
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;

    const field = event.currentTarget;
    const inModal = isInsideOpenModalLayer(field);
    if (event.key === 'Enter') {
      const entered = math ? (readEntry(field.value, value) ?? Number.NaN) : field.valueAsNumber;
      const dialogSubmit = !onEnterCommit && inModal
        ? findDialogPrimaryActionCandidate(field, { includePlainFormSubmit: false })
        : null;
      if (dialogSubmit) {
        // Render the typed value before submission reads the dialog state.
        // An unfinished draft restores the field without applying the dialog.
        const invalid = !Number.isFinite(entered);
        // A caller that explains clamping gets to show the size before it is
        // used: "20000 Enter" must not create a canvas at a size never on screen.
        const clamped = Boolean(onClamp && clampToFieldBounds(entered, rest.min, rest.max) !== entered);
        const disabled = dialogSubmit.disabled || dialogSubmit.getAttribute('aria-disabled') === 'true';
        if (invalid || clamped || disabled) event.preventDefault();
        flushSync(commitDraft);
        // When the dialog's main button is outside this field's <form> with no in-form submit proxy, there is no
        // <form>, or it is type="button", native form submission will not fire — press the main button directly.
        const nativeSubmit = Boolean(
          field.form
          && dialogSubmit.form === field.form
          && dialogSubmit.type === 'submit'
          && (field.form.contains(dialogSubmit) || field.form.querySelector('button[type="submit"], input[type="submit"]')),
        );
        if (!nativeSubmit) {
          event.preventDefault();
          if (!invalid && !clamped && !disabled) {
            dialogSubmit.click();
          }
        }
        return;
      }

      event.preventDefault();
      // Beside the photo Enter hands the keyboard back, so the next letter is a tool; leaving the field commits it.
      if (!onEnterCommit && isBesidePhoto(field)) {
        field.blur();
        return;
      }
      // Elsewhere it commits and keeps the field focused, so a second value can be typed straight away.
      commitDraft();
      queueMicrotask(() => { if (field.ownerDocument.activeElement === field) field.select(); });
      if (Number.isFinite(entered)) onEnterCommit?.(clampToFieldBounds(entered, rest.min, rest.max));
    } else if (inModal) {
      // Dialog lets the first Escape revert the draft. Keep the field focused
      // so the next key still belongs to the dialog.
      if (draft !== null) {
        event.preventDefault();
        event.stopPropagation();
        dropDraft();
      }
    } else {
      event.preventDefault();
      cancelledRef.current = true;
      field.blur();
    }
  };

  const labelReset = rest.labelReset;
  const described = [rest['aria-describedby'], clampShown ? clampId : undefined].filter(Boolean).join(' ') || undefined;

  return (
    <>
    <NumberInput
      scrub
      // Leaving the field is its one commit, so dragging the figure itself is one step too.
      scrubField
      {...rest}
      // The reset replaces a half-typed figure, which would otherwise commit over it on blur.
      labelReset={labelReset && { ...labelReset, onReset: () => { dropDraft(); labelReset.onReset(); } }}
      // Absent rather than undefined: an explicit undefined would erase the open tooltip's own description.
      {...(described ? { 'aria-describedby': described } : null)}
      aria-invalid={rest['aria-invalid'] ?? (draftProblem !== null ? true : undefined)}
      expression={math}
      inputRef={setFieldRef}
      data-draft-active={draft === null ? undefined : 'true'}
      data-unsettled-number={draft === null ? undefined : 'true'}
      onBlur={handleBlur}
      onChange={(event) => editDraft(event.currentTarget.value)}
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
      {...(mixed && draft === null ? { 'aria-valuetext': 'Mixed', placeholder: '—' } : null)}
      value={draft ?? (mixed ? '' : value)}
    />
    {clampShown ? <span hidden id={clampId}>{clampRangeText(clampShown.typed, clampShown.kept)}</span> : null}
    </>
  );
}
