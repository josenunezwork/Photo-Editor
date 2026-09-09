/**
 * DOM-facing, UTF-16 text edits. This deliberately stays separate from
 * `textSplice`: it establishes what the browser did; the document layer then
 * decides whether that splice can be applied to styled text.
 */
import type { TextSplice } from './textSplice';

export type { TextSplice } from './textSplice';

export interface TextInputSelection {
  readonly start: number;
  readonly end: number;
  readonly direction: 'forward' | 'backward' | 'none';
}

export interface TextInputBeforeInput {
  readonly inputType: string;
  readonly isComposing: boolean;
  readonly selection: TextInputSelection;
  readonly value: string;
  /** A non-empty range supplied by the native event, when textarea exposes one. */
  readonly targetRange?: Pick<TextInputSelection, 'start' | 'end'>;
}

export interface TextInputMutation {
  readonly afterValue: string;
  readonly inputType: string;
  readonly isComposing: boolean;
  readonly selectionAfter: TextInputSelection;
  readonly splice: TextSplice;
}

export type TextInputRejectionReason = 'invalid-selection' | 'unsupported-input-type' | 'unrepresentable-input';

export type TextInputDerivation =
  | { readonly ok: true; readonly mutation: TextInputMutation }
  | {
    readonly ok: false;
    readonly reason: TextInputRejectionReason;
    readonly restoreValue: string;
  };

const INSERT_TYPES = new Set([
  'insertCompositionText',
  'insertFromDrop',
  'insertFromPaste',
  'insertFromYank',
  'insertLineBreak',
  'insertParagraph',
  'insertText',
]);

const DELETE_TYPES = new Set([
  'deleteByCut',
  'deleteByDrag',
  'deleteContent',
  'deleteContentBackward',
  'deleteContentForward',
  'deleteEntireSoftLine',
  'deleteHardLineBackward',
  'deleteHardLineForward',
  'deleteSoftLineBackward',
  'deleteSoftLineForward',
  'deleteWordBackward',
  'deleteWordForward',
]);

function isRangeInValue(range: Pick<TextInputSelection, 'start' | 'end'>, value: string): boolean {
  return Number.isInteger(range.start) && Number.isInteger(range.end) && range.start >= 0 && range.start <= range.end && range.end <= value.length;
}

function selectionReplacement(before: TextInputBeforeInput, afterValue: string, range: Pick<TextInputSelection, 'start' | 'end'>): TextSplice | null {
  if (!isRangeInValue(range, before.value)) return null;
  const prefix = before.value.slice(0, range.start);
  const suffix = before.value.slice(range.end);
  if (!afterValue.startsWith(prefix) || !afterValue.endsWith(suffix) || afterValue.length < prefix.length + suffix.length) return null;
  return { start: range.start, end: range.end, insert: afterValue.slice(prefix.length, afterValue.length - suffix.length) };
}

function collapsedBackwardDeletion(before: TextInputBeforeInput, afterValue: string): TextSplice | null {
  const caret = before.selection.start;
  const suffix = before.value.slice(caret);
  if (before.selection.start !== before.selection.end || !afterValue.endsWith(suffix)) return null;
  const retainedPrefix = afterValue.slice(0, afterValue.length - suffix.length);
  const oldPrefix = before.value.slice(0, caret);
  if (!oldPrefix.startsWith(retainedPrefix)) return null;
  return { start: retainedPrefix.length, end: caret, insert: '' };
}

function collapsedForwardDeletion(before: TextInputBeforeInput, afterValue: string): TextSplice | null {
  const caret = before.selection.end;
  const prefix = before.value.slice(0, caret);
  if (before.selection.start !== before.selection.end || !afterValue.startsWith(prefix)) return null;
  const retainedSuffix = afterValue.slice(prefix.length);
  const oldSuffix = before.value.slice(caret);
  if (!oldSuffix.endsWith(retainedSuffix)) return null;
  return { start: caret, end: before.value.length - retainedSuffix.length, insert: '' };
}

/**
 * Derive a single exact DOM edit from the captured pre-input value and the
 * textarea value after the browser mutation. `data` is intentionally absent:
 * IME, paste and drag input do not make it authoritative.
 */
export function deriveTextInputSplice(before: TextInputBeforeInput, afterValue: string, selectionAfter: TextInputSelection): TextInputDerivation {
  if (!isRangeInValue(before.selection, before.value) || !isRangeInValue(selectionAfter, afterValue)) {
    return { ok: false, reason: 'invalid-selection', restoreValue: before.value };
  }
  const explicitRange = before.targetRange && isRangeInValue(before.targetRange, before.value) ? before.targetRange : undefined;
  let splice: TextSplice | null = null;

  if (INSERT_TYPES.has(before.inputType)) {
    splice = selectionReplacement(before, afterValue, explicitRange ?? before.selection);
  } else if (DELETE_TYPES.has(before.inputType)) {
    if (explicitRange || before.selection.start !== before.selection.end) {
      splice = selectionReplacement(before, afterValue, explicitRange ?? before.selection);
    } else if (before.inputType.endsWith('Backward')) {
      splice = collapsedBackwardDeletion(before, afterValue);
    } else if (before.inputType.endsWith('Forward')) {
      splice = collapsedForwardDeletion(before, afterValue);
    }
  } else if (explicitRange) {
    splice = selectionReplacement(before, afterValue, explicitRange);
  } else {
    return { ok: false, reason: 'unsupported-input-type', restoreValue: before.value };
  }

  if (!splice) return { ok: false, reason: 'unrepresentable-input', restoreValue: before.value };
  return { ok: true, mutation: { afterValue, inputType: before.inputType, isComposing: before.isComposing, selectionAfter, splice } };
}

/** One anchored splice that converts a composition checkpoint into its final DOM text. */
export function compactTextInputSplice(checkpoint: string, afterValue: string): TextSplice | null {
  if (checkpoint === afterValue) return null;
  let start = 0;
  const sharedEnd = Math.min(checkpoint.length, afterValue.length);
  while (start < sharedEnd && checkpoint.charCodeAt(start) === afterValue.charCodeAt(start)) start += 1;
  let checkpointEnd = checkpoint.length;
  let afterEnd = afterValue.length;
  while (checkpointEnd > start && afterEnd > start && checkpoint.charCodeAt(checkpointEnd - 1) === afterValue.charCodeAt(afterEnd - 1)) {
    checkpointEnd -= 1;
    afterEnd -= 1;
  }
  return { start, end: checkpointEnd, insert: afterValue.slice(start, afterEnd) };
}
