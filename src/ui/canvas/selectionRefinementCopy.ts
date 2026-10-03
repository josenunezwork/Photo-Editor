import { dimensionText } from '@/lib/shell/copyFormat';
import type { SelectionBounds } from '@/model/Selection';
import type { SelectionAdjustKind } from '@/lib/selection/selectionAdjust';

export const SELECTION_REFINEMENT_COPY = {
  title: 'Refine Selection',
  loading: 'Opening selection refinement…',
  unavailable: 'Selection refinement could not load. The compact adjustment is available offline after installation.',
  fallback: 'Use Compact Adjustment',
  fallbackFailed: 'The compact adjustment could not load. Your selection has not been changed by opening this review.',
  review: 'Review Current Selection',
  refused: 'Open or create a document with a selection before refining it. Finish any pending edit or recovery first.',
  retired: 'The selection or editing context changed. Review the current selection before applying another adjustment.',
  uncertain: 'The adjustment could not be confirmed in History. Inspect the selection and History before reviewing it again. No automatic retry was made.',
  unchanged: 'No new adjustment was confirmed. Review the current selection before trying again.',
  published: 'Adjustment recorded in History. Inspect the edge before applying the next adjustment.',
  publishedWithError: 'Adjustment recorded in History, but a notification or cleanup failed. Inspect the selection and History before continuing.',
  applying: 'Applying adjustment…',
  saveFailed: 'Opening Save Selection could not be confirmed for this exact result. Inspect any open review before trying again.',
  empty: 'Empty selection: no pixels will be affected. Use History to recover an earlier selection. Saving is unavailable.',
  absent: 'No active selection is available to refine. Create or restore a selection, then review it.',
  guide: 'Selection result guide — estimated bounds, not a coverage preview',
  current: 'Reviewed selection',
  radius: 'Radius (px)',
  operation: 'Adjustment',
  apply: 'Apply',
  save: 'Save Selection…',
  done: 'Done',
  retained: 'Each Apply is a separate Undo step. Done keeps applied changes.',
  operations: { feather: 'Feather', grow: 'Grow', shrink: 'Shrink', border: 'Border' },
} as const;

export function refinementApplyOutcomeText(sequence: number, kind: SelectionAdjustKind, radius: number,
  outcome: 'published' | 'publishedWithError' | 'retired' | 'unchanged' | 'uncertain'): string {
  return `Apply ${sequence}: ${SELECTION_REFINEMENT_COPY.operations[kind]} ${radius} px. ${SELECTION_REFINEMENT_COPY[outcome]}`;
}

export function refinementSelectionText(bounds: SelectionBounds | null, feather: number, hasSelection: boolean): string {
  if (!hasSelection) return SELECTION_REFINEMENT_COPY.absent;
  return bounds
    ? `${dimensionText(bounds.w, bounds.h)} at x ${bounds.x}, y ${bounds.y} · Feather ${feather} px`
    : SELECTION_REFINEMENT_COPY.empty;
}
