/**
 * DOM-facing, UTF-16 text edits. This deliberately stays separate from
 * `textSplice`: it establishes what the browser did; the document layer then
 * decides whether that splice can be applied to styled text.
 */
import type { TextSplice } from './textSplice';

import { graphemeStarts } from '@/model/Layer';

export type { TextSplice } from './textSplice';

export interface TextInputSelection {
  readonly start: number;
  readonly end: number;
  readonly direction: 'forward' | 'backward' | 'none';
}

export interface TextInputBeforeInput {
  readonly data?: string | null;
  readonly inputType: string;
  readonly isComposing: boolean;
  readonly selection: TextInputSelection;
  readonly value: string;
  /** A non-empty range supplied by the native event, when textarea exposes one. */
  readonly targetRange?: Pick<TextInputSelection, 'start' | 'end'>;
  /**
   * The live preedit span the caller has tracked since compositionstart. A
   * textarea reports no target range and leaves the caret collapsed after the
   * preedit, so a dead key or IME step that rewrites that text needs this span.
   */
  readonly compositionRange?: Pick<TextInputSelection, 'start' | 'end'>;
}

export interface TextInputMutation {
  readonly afterValue: string;
  readonly inputType: string;
  readonly isComposing: boolean;
  readonly selectionBefore: TextInputSelection;
  readonly selectionAfter: TextInputSelection;
  readonly splice: TextSplice;
}

export type TextInputRejectionReason = 'invalid-selection' | 'unsupported-input-type' | 'unrepresentable-input';

export type TextInputDerivation =
  | { readonly ok: true; readonly mutation: TextInputMutation }
  | {
    readonly ok: false;
    readonly reason: TextInputRejectionReason;
    readonly restoreSelection: TextInputSelection;
    readonly restoreValue: string;
  };

/** Input types that rewrite or remove the live composition (preedit) text. */
export const COMPOSITION_INPUT_TYPES: ReadonlySet<string> = new Set([
  'deleteByComposition',
  'deleteCompositionText',
  'insertCompositionText',
  'insertFromComposition',
]);

const INSERT_TYPES = new Set([
  'insertCompositionText',
  'insertFromComposition',
  'insertFromDrop',
  'insertFromPaste',
  'insertFromPasteAsQuotation',
  'insertFromYank',
  'insertLineBreak',
  'insertParagraph',
  'insertText',
]);

const DELETE_TYPES = new Set([
  'deleteByComposition',
  'deleteByCut',
  'deleteByDrag',
  'deleteContent',
  'deleteContentBackward',
  'deleteContentForward',
  'deleteCompositionText',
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

function collapsedEntireSoftLineDeletion(
  before: TextInputBeforeInput,
  afterValue: string,
  selectionAfter: TextInputSelection,
): TextSplice | null {
  const caret = before.selection.start;
  if (
    before.selection.start !== before.selection.end
    || selectionAfter.start !== selectionAfter.end
    || afterValue.length > before.value.length
  ) {
    return null;
  }
  const start = selectionAfter.start;
  const end = before.value.length - (afterValue.length - selectionAfter.end);
  if (start > caret || end < caret) return null;
  const prefix = before.value.slice(0, start);
  const suffix = before.value.slice(end);
  if (!afterValue.startsWith(prefix) || !afterValue.endsWith(suffix)) return null;
  return { start, end, insert: '' };
}

function hasGraphemeRange(value: string, start: number, end: number): boolean {
  const boundaries = new Set(graphemeStarts(value));
  boundaries.add(value.length);
  return boundaries.has(start) && boundaries.has(end);
}

function replacementTextSplice(before: TextInputBeforeInput, afterValue: string, selectionAfter: TextInputSelection): TextSplice | null {
  if (typeof before.data !== 'string' || selectionAfter.start !== selectionAfter.end) return null;
  const start = selectionAfter.start - before.data.length;
  const end = start + before.value.length - afterValue.length + before.data.length;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > before.value.length || selectionAfter.start !== start + before.data.length || !hasGraphemeRange(before.value, start, end)) return null;
  if (before.selection.start !== before.selection.end && (start !== before.selection.start || end !== before.selection.end)) return null;
  const splice = selectionReplacement(before, afterValue, { start, end });
  return splice?.insert === before.data ? splice : null;
}

/**
 * The preedit span after an accepted composition splice: the union of the old
 * span and the replaced range, shifted by the length the splice added.
 */
export function nextCompositionRange(range: Pick<TextInputSelection, 'start' | 'end'>, splice: TextSplice): Pick<TextInputSelection, 'start' | 'end'> {
  const start = Math.min(range.start, splice.start);
  const end = Math.max(range.end, splice.end) + splice.insert.length - (splice.end - splice.start);
  return { start, end };
}

/**
 * Derive a single exact DOM edit from the captured pre-input value and the
 * textarea value after the browser mutation. Native `data` is non-authoritative
 * for IME, paste, and drag; only the separately verified
 * `insertReplacementText` fallback uses it as corroborating evidence.
 */
export function deriveTextInputSplice(before: TextInputBeforeInput, afterValue: string, selectionAfter: TextInputSelection): TextInputDerivation {
  if (!isRangeInValue(before.selection, before.value) || !isRangeInValue(selectionAfter, afterValue)) {
    return { ok: false, reason: 'invalid-selection', restoreSelection: before.selection, restoreValue: before.value };
  }
  const compositionRange = COMPOSITION_INPUT_TYPES.has(before.inputType) ? before.compositionRange : undefined;
  if ((before.targetRange && !isRangeInValue(before.targetRange, before.value)) || (compositionRange && !isRangeInValue(compositionRange, before.value))) {
    return { ok: false, reason: 'invalid-selection', restoreSelection: before.selection, restoreValue: before.value };
  }
  const explicitRange = before.targetRange;
  let splice: TextSplice | null = null;

  if (INSERT_TYPES.has(before.inputType)) {
    splice = selectionReplacement(before, afterValue, explicitRange ?? before.selection);
    // A later preedit step rewrites text before the collapsed caret.
    if (!splice && !explicitRange && compositionRange) splice = selectionReplacement(before, afterValue, compositionRange);
  } else if (before.inputType === 'insertReplacementText') {
    splice = explicitRange ? selectionReplacement(before, afterValue, explicitRange) : replacementTextSplice(before, afterValue, selectionAfter);
  } else if (DELETE_TYPES.has(before.inputType)) {
    const range = explicitRange ?? (before.selection.start !== before.selection.end ? before.selection : compositionRange);
    if (range) {
      splice = selectionReplacement(before, afterValue, range);
      if (splice?.insert !== '') splice = null;
    } else if (before.inputType.endsWith('Backward')) {
      splice = collapsedBackwardDeletion(before, afterValue);
    } else if (before.inputType.endsWith('Forward')) {
      splice = collapsedForwardDeletion(before, afterValue);
    } else if (before.inputType === 'deleteEntireSoftLine') {
      splice = collapsedEntireSoftLineDeletion(before, afterValue, selectionAfter);
    }
  } else {
    return { ok: false, reason: 'unsupported-input-type', restoreSelection: before.selection, restoreValue: before.value };
  }

  if (!splice) return { ok: false, reason: 'unrepresentable-input', restoreSelection: before.selection, restoreValue: before.value };
  return { ok: true, mutation: { afterValue, inputType: before.inputType, isComposing: before.isComposing, selectionBefore: before.selection, selectionAfter, splice } };
}
