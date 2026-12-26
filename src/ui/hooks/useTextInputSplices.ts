import { useCallback, useRef } from 'react';

import {
  COMPOSITION_INPUT_TYPES,
  deriveTextInputSplice,
  nextCompositionRange,
  type TextInputBeforeInput,
  type TextInputMutation,
  type TextInputRejectionReason,
  type TextInputSelection,
} from '@/lib/text/textInputSplice';

export interface TextInputCompositionChange {
  readonly phase: 'start' | 'end';
  readonly selection: TextInputSelection;
  readonly value: string;
}

export interface TextInputRejected {
  readonly reason: TextInputRejectionReason;
  readonly restoreValue: string;
  readonly restoreSelection?: TextInputSelection;
}

export type TextInputMutationOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: TextInputRejectionReason; readonly restoreSelection?: TextInputSelection; readonly restoreValue: string };

interface Options {
  readonly onCompositionChange?: (change: TextInputCompositionChange) => void;
  readonly onMutation: (mutation: TextInputMutation) => TextInputMutationOutcome;
  readonly onHistoryIntent?: (intent: 'undo' | 'redo') => void;
  readonly onRejected?: (rejection: TextInputRejected) => void;
  readonly value: string;
}

function selectionFor(node: HTMLTextAreaElement): TextInputSelection {
  return {
    start: node.selectionStart ?? 0,
    end: node.selectionEnd ?? 0,
    direction: node.selectionDirection ?? 'none',
  };
}

function targetRangeFor(event: InputEvent): Pick<TextInputSelection, 'start' | 'end'> | undefined {
  if (typeof event.getTargetRanges !== 'function') return undefined;
  const ranges = event.getTargetRanges();
  const range = ranges.length === 1 ? ranges[0] : undefined;
  if (!range || range.startOffset >= range.endOffset) return undefined;
  return { start: range.startOffset, end: range.endOffset };
}

/**
 * Captures browser input before mutation, then emits only exact UTF-16 splices
 * after the native textarea changes. Rejection immediately restores the DOM;
 * the controlled value remains the source of truth.
 */
export function useTextInputSplices({ onCompositionChange, onHistoryIntent, onMutation, onRejected, value }: Options) {
  const beforeRef = useRef<TextInputBeforeInput | null>(null);
  const acceptedSelectionRef = useRef<TextInputSelection>({ direction: 'none', end: 0, start: 0 });
  const acceptedValueRef = useRef(value);
  const renderedValueRef = useRef(value);
  const nodeRef = useRef<HTMLTextAreaElement | null>(null);
  const endSequenceRef = useRef(0);
  const isComposingRef = useRef(false);
  const compositionValueRef = useRef<string | null>(null);
  // The live preedit span. It outlives compositionend so a WebKit commit
  // (deleteCompositionText, insertFromComposition) after it still resolves.
  const compositionRangeRef = useRef<Pick<TextInputSelection, 'start' | 'end'> | null>(null);
  const latestRef = useRef({ onCompositionChange, onHistoryIntent, onMutation, onRejected, value });
  latestRef.current = { onCompositionChange, onHistoryIntent, onMutation, onRejected, value };
  if (renderedValueRef.current !== value) {
    renderedValueRef.current = value;
    acceptedValueRef.current = value;
  }

  const reject = useCallback((node: HTMLTextAreaElement, rejection: TextInputRejected) => {
    node.value = rejection.restoreValue;
    compositionRangeRef.current = null;
    const selection = rejection.restoreSelection ?? selectionFor(node);
    const restoreSelection: TextInputSelection = {
      start: Math.min(selection.start, rejection.restoreValue.length),
      end: Math.min(selection.end, rejection.restoreValue.length),
      direction: selection.direction,
    };
    node.setSelectionRange(restoreSelection.start, restoreSelection.end, restoreSelection.direction);
    acceptedValueRef.current = rejection.restoreValue;
    acceptedSelectionRef.current = restoreSelection;
    latestRef.current.onRejected?.(rejection);
  }, []);

  const publishCompositionEnd = useCallback((node: HTMLTextAreaElement) => {
    if (compositionValueRef.current === null) return;
    compositionValueRef.current = null;
    latestRef.current.onCompositionChange?.({ phase: 'end', selection: selectionFor(node), value: node.value });
  }, []);

  const captureBeforeInput = useCallback((event: InputEvent) => {
    const node = event.currentTarget;
    if (!(node instanceof HTMLTextAreaElement)) return;
    beforeRef.current = null;
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      if (event.cancelable) event.preventDefault();
      latestRef.current.onHistoryIntent?.(event.inputType === 'historyUndo' ? 'undo' : 'redo');
      return;
    }
    if (event.inputType.startsWith('format')) {
      if (event.cancelable) event.preventDefault();
      reject(node, { reason: 'unsupported-input-type', restoreSelection: acceptedSelectionRef.current, restoreValue: acceptedValueRef.current });
      return;
    }
    const targetRange = targetRangeFor(event);
    const isCompositionInput = COMPOSITION_INPUT_TYPES.has(event.inputType);
    if (!isCompositionInput) compositionRangeRef.current = null;
    const compositionRange = compositionRangeRef.current;
    beforeRef.current = {
      inputType: event.inputType,
      // A WebKit commit removes the preedit before inserting the final text;
      // the removal must not close the composition phase on its own.
      isComposing: event.isComposing || isComposingRef.current || event.inputType === 'deleteCompositionText',
      ...(compositionRange ? { compositionRange } : {}),
      selection: selectionFor(node),
      ...(targetRange ? { targetRange } : {}),
      data: event.data,
      value: node.value,
    };
  }, [reject]);

  const handleNativeInput = useCallback((event: Event) => {
    const node = event.currentTarget;
    if (!(node instanceof HTMLTextAreaElement)) return;
    const before = beforeRef.current;
    beforeRef.current = null;
    if (!before) {
      // Chromium fires one beforeinput and multiple input events for a multi-line
      // insertText (e.g. pasted lines, emoji, RTL); ignore trailing no-op duplicates.
      if (node.value === acceptedValueRef.current) {
        acceptedSelectionRef.current = selectionFor(node);
        return;
      }
      reject(node, { reason: 'unrepresentable-input', restoreSelection: acceptedSelectionRef.current, restoreValue: acceptedValueRef.current });
      return;
    }
    if (before.value !== acceptedValueRef.current) {
      reject(node, { reason: 'unrepresentable-input', restoreSelection: acceptedSelectionRef.current, restoreValue: acceptedValueRef.current });
      return;
    }
    const derived = deriveTextInputSplice(before, node.value, selectionFor(node));
    if (!derived.ok) {
      reject(node, derived);
      return;
    }
    const outcome = latestRef.current.onMutation(derived.mutation);
    if (!outcome.ok) {
      reject(node, { ...outcome, restoreSelection: outcome.restoreSelection ?? before.selection });
    } else {
      acceptedValueRef.current = derived.mutation.afterValue;
      acceptedSelectionRef.current = derived.mutation.selectionAfter;
      const range = compositionRangeRef.current;
      if (range && COMPOSITION_INPUT_TYPES.has(before.inputType)) compositionRangeRef.current = nextCompositionRange(range, derived.mutation.splice);
    }
    if (!derived.mutation.isComposing && compositionValueRef.current !== null) {
      endSequenceRef.current += 1;
      publishCompositionEnd(node);
    }
  }, [publishCompositionEnd, reject]);

  const handleCompositionStart = useCallback((event: CompositionEvent) => {
    const node = event.currentTarget;
    if (!(node instanceof HTMLTextAreaElement)) return;
    endSequenceRef.current += 1;
    isComposingRef.current = true;
    compositionValueRef.current = node.value;
    compositionRangeRef.current = { start: node.selectionStart ?? 0, end: node.selectionEnd ?? 0 };
    latestRef.current.onCompositionChange?.({ phase: 'start', selection: selectionFor(node), value: node.value });
  }, []);

  const handleCompositionEnd = useCallback((event: CompositionEvent) => {
    const node = event.currentTarget;
    if (!(node instanceof HTMLTextAreaElement)) return;
    isComposingRef.current = false;
    const sequence = endSequenceRef.current + 1;
    endSequenceRef.current = sequence;
    // Chromium can dispatch compositionend before the final non-composing
    // input. A microtask gives that input the first chance to close the phase.
    queueMicrotask(() => {
      if (endSequenceRef.current === sequence) publishCompositionEnd(node);
    });
  }, [publishCompositionEnd]);

  const handleBlur = useCallback((event: FocusEvent) => {
    const node = event.currentTarget;
    if (!(node instanceof HTMLTextAreaElement)) return;
    if (compositionValueRef.current === null) return;
    isComposingRef.current = false;
    const sequence = endSequenceRef.current + 1;
    endSequenceRef.current = sequence;
    queueMicrotask(() => {
      if (endSequenceRef.current === sequence) publishCompositionEnd(node);
    });
  }, [publishCompositionEnd]);

  const ref = useCallback((node: HTMLTextAreaElement | null) => {
    const current = nodeRef.current;
    if (current === node) return;
    if (current) {
      current.removeEventListener('beforeinput', captureBeforeInput);
      current.removeEventListener('input', handleNativeInput);
      current.removeEventListener('compositionstart', handleCompositionStart);
      current.removeEventListener('compositionend', handleCompositionEnd);
      current.removeEventListener('blur', handleBlur);
    }
    nodeRef.current = node;
    if (node) {
      acceptedSelectionRef.current = selectionFor(node);
      node.addEventListener('beforeinput', captureBeforeInput);
      node.addEventListener('input', handleNativeInput);
      node.addEventListener('compositionstart', handleCompositionStart);
      node.addEventListener('compositionend', handleCompositionEnd);
      node.addEventListener('blur', handleBlur);
    }
  }, [captureBeforeInput, handleBlur, handleCompositionEnd, handleCompositionStart, handleNativeInput]);

  return { ref };
}
