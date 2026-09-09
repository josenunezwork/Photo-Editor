import { useCallback, useEffect, useRef, type ChangeEvent, type CompositionEvent, type FormEvent } from 'react';

import {
  deriveTextInputSplice,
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
}

interface Options {
  readonly onCompositionChange?: (change: TextInputCompositionChange) => void;
  readonly onMutation: (mutation: TextInputMutation) => void;
  readonly onRejected?: (rejection: TextInputRejected) => void;
  readonly value: string;
}

interface TextRangeLike {
  readonly endOffset: number;
  readonly startOffset: number;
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
  const ranges = event.getTargetRanges() as unknown as readonly TextRangeLike[];
  const range = ranges.length === 1 ? ranges[0] : undefined;
  if (!range || range.startOffset >= range.endOffset) return undefined;
  return { start: range.startOffset, end: range.endOffset };
}

/**
 * Captures browser input before mutation, then emits only exact UTF-16 splices
 * after the native textarea changes. Rejection immediately restores the DOM;
 * the controlled value remains the source of truth.
 */
export function useTextInputSplices({ onCompositionChange, onMutation, onRejected, value }: Options) {
  const beforeRef = useRef<TextInputBeforeInput | null>(null);
  const valueRef = useRef(value);
  const endSequenceRef = useRef(0);
  const isComposingRef = useRef(false);
  const compositionValueRef = useRef<string | null>(null);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  const reject = useCallback((node: HTMLTextAreaElement, rejection: TextInputRejected) => {
    node.value = rejection.restoreValue;
    node.setSelectionRange(Math.min(node.selectionStart ?? 0, rejection.restoreValue.length), Math.min(node.selectionEnd ?? 0, rejection.restoreValue.length), node.selectionDirection ?? 'none');
    onRejected?.(rejection);
  }, [onRejected]);

  const publishCompositionEnd = useCallback((node: HTMLTextAreaElement) => {
    if (compositionValueRef.current === null) return;
    compositionValueRef.current = null;
    onCompositionChange?.({ phase: 'end', selection: selectionFor(node), value: node.value });
  }, [onCompositionChange]);

  const onBeforeInput = useCallback((event: FormEvent<HTMLTextAreaElement>) => {
    const native = event.nativeEvent as InputEvent;
    const node = event.currentTarget;
    beforeRef.current = {
      inputType: native.inputType,
      isComposing: native.isComposing || isComposingRef.current,
      selection: selectionFor(node),
      ...(targetRangeFor(native) ? { targetRange: targetRangeFor(native) } : {}),
      value: node.value,
    };
  }, []);

  const onChange = useCallback((event: ChangeEvent<HTMLTextAreaElement>) => {
    const node = event.currentTarget;
    const before = beforeRef.current;
    beforeRef.current = null;
    if (!before) {
      reject(node, { reason: 'unrepresentable-input', restoreValue: valueRef.current });
      return;
    }
    if (before.value !== valueRef.current) {
      reject(node, { reason: 'unrepresentable-input', restoreValue: valueRef.current });
      return;
    }
    const derived = deriveTextInputSplice(before, node.value, selectionFor(node));
    if (!derived.ok) {
      reject(node, derived);
      return;
    }
    valueRef.current = derived.mutation.afterValue;
    onMutation(derived.mutation);
    if (!derived.mutation.isComposing && compositionValueRef.current !== null) {
      endSequenceRef.current += 1;
      publishCompositionEnd(node);
    }
  }, [onMutation, publishCompositionEnd, reject]);

  const onCompositionStart = useCallback((event: CompositionEvent<HTMLTextAreaElement>) => {
    const node = event.currentTarget;
    endSequenceRef.current += 1;
    isComposingRef.current = true;
    compositionValueRef.current = node.value;
    onCompositionChange?.({ phase: 'start', selection: selectionFor(node), value: node.value });
  }, [onCompositionChange]);

  const onCompositionEnd = useCallback((event: CompositionEvent<HTMLTextAreaElement>) => {
    const node = event.currentTarget;
    isComposingRef.current = false;
    const sequence = endSequenceRef.current + 1;
    endSequenceRef.current = sequence;
    // Chromium can dispatch compositionend before the final non-composing
    // input. A microtask gives that input the first chance to close the phase.
    queueMicrotask(() => {
      if (endSequenceRef.current === sequence) publishCompositionEnd(node);
    });
  }, [publishCompositionEnd]);

  const onBlur = useCallback((event: FormEvent<HTMLTextAreaElement>) => {
    const node = event.currentTarget;
    if (compositionValueRef.current === null) return;
    isComposingRef.current = false;
    const sequence = endSequenceRef.current + 1;
    endSequenceRef.current = sequence;
    queueMicrotask(() => {
      if (endSequenceRef.current === sequence) publishCompositionEnd(node);
    });
  }, [publishCompositionEnd]);

  return { onBeforeInput, onBlur, onChange, onCompositionEnd, onCompositionStart };
}
