import type { RefinementKind } from '@/lib/selection/refinementMask';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { SelectionBounds } from '@/model/Selection';
import { SELECTION_REFINEMENT_COPY } from '@/ui/canvas/selectionRefinementCopy';


export function refinementSelectionText(bounds: SelectionBounds | null, feather: number, hasSelection: boolean): string {
  if (!hasSelection) return SELECTION_REFINEMENT_COPY.absent;
  return bounds
    ? `${dimensionText(bounds.w, bounds.h)} at x ${bounds.x}, y ${bounds.y} · Feather ${feather} px`
    : SELECTION_REFINEMENT_COPY.empty;
}
/** Radius-driven adjustments change nothing at 0 px (Border would clear the selection); Refine Edge has no edge band to refine. */

export function refinementApplyBlockedReason(kind: RefinementKind, radius: number): string | null {
  if (radius > 0) return null;
  return kind === 'edge' ? SELECTION_REFINEMENT_COPY.edgeZeroRadius : SELECTION_REFINEMENT_COPY.zeroRadius;
}
