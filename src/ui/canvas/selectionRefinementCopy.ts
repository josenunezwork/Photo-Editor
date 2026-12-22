import { dimensionText } from '@/lib/shell/copyFormat';
import type { SelectionBounds } from '@/model/Selection';
import type { RefinementKind } from '@/lib/selection/refinementMask';

export const SELECTION_REFINEMENT_COPY = {
  title: 'Refine Selection',
  loading: 'Opening selection refinement…',
  unavailable: 'Could not open selection refinement. Use the compact adjustment instead.',
  fallback: 'Use Compact Adjustment',
  fallbackFailed: 'Could not open the compact adjustment. Your selection is unchanged.',
  review: 'Review Current Selection',
  refused: 'Open a document with a selection to refine it. Finish any pending edit first.',
  retired: 'The selection changed. Review it before making another change.',
  uncertain: 'Could not confirm the change. Check History, then try again.',
  unchanged: 'Nothing changed. Review the selection, then try again.',
  publishedWithError: 'Done, but cleanup did not finish. Check the selection and History.',
  applying: 'Applying adjustment…',
  saveFailed: 'Could not open Save Selection. Check for an open review, then try again.',
  empty: 'Empty selection: nothing will change. Use History to get an earlier one back.',
  absent: 'No selection to refine. Make or restore one first.',
  guide: 'Expected size and position',
  previewBusy: 'Updating preview…',
  previewFailed: 'The preview could not be prepared. Try a smaller radius or another adjustment.',
  view: 'View',
  viewHint: 'Press V to switch views. Drag the title to move this panel.',
  views: { ants: 'Marching Ants', overlay: 'Overlay', black: 'On Black', white: 'On White', mask: 'Black and White' },
  current: 'Reviewed selection',
  radius: 'Radius (px)',
  /** Same wording as the size dialogs' clamp notice: "Radius set to the 1,024 px maximum." */
  radiusClamped: (typed: number, committed: number) =>
    `Radius set to the ${committed.toLocaleString('en-US')} px ${typed > committed ? 'maximum' : 'minimum'}.`,
  zeroRadius: 'Enter a radius above 0 px.',
  edgeZeroRadius: 'Nothing to refine: raise Radius or change a setting.',
  edgeMenu: 'Refine Edge…',
  edgeArea: 'Edge area',
  entireEdge: 'Entire edge',
  markArea: 'Mark Area',
  clearArea: 'Use Entire Edge',
  areaInstructions: 'Drag a box over the edge to refine. Arrow keys move it, Shift-arrows resize it, Enter uses it, Esc cancels.',
  operation: 'Adjustment',
  apply: 'Apply to Selection',
  repeat: 'Repeat',
  repeatHint: 'Preview the same adjustment once more',
  save: 'Save Selection…',
  saveReview: 'Review the current selection before saving it.',
  saveEmpty: 'No selection to save. Make or restore one first.',
  done: 'Done',
  retained: 'Each change can be undone.',
  operations: { feather: 'Feather', grow: 'Grow', shrink: 'Shrink', border: 'Border', smooth: 'Smooth', edge: 'Refine Edge' },
} as const;

/** Radius-driven adjustments change nothing at 0 px (Border would clear the selection); Refine Edge has no edge band to refine. */
export function refinementApplyBlockedReason(kind: RefinementKind, radius: number): string | null {
  if (radius > 0) return null;
  return kind === 'edge' ? SELECTION_REFINEMENT_COPY.edgeZeroRadius : SELECTION_REFINEMENT_COPY.zeroRadius;
}

export function refinementApplyOutcomeText(kind: RefinementKind, radius: number,
  outcome: 'published' | 'publishedWithError' | 'retired' | 'unchanged' | 'uncertain'): string {
  const change = `${SELECTION_REFINEMENT_COPY.operations[kind]} ${radius} px`;
  return outcome === 'published' ? `${change} applied.` : `${change}: ${SELECTION_REFINEMENT_COPY[outcome]}`;
}

export function refinementSelectionText(bounds: SelectionBounds | null, feather: number, hasSelection: boolean): string {
  if (!hasSelection) return SELECTION_REFINEMENT_COPY.absent;
  return bounds
    ? `${dimensionText(bounds.w, bounds.h)} at x ${bounds.x}, y ${bounds.y} · Feather ${feather} px`
    : SELECTION_REFINEMENT_COPY.empty;
}
