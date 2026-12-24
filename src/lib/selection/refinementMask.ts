import { borderSelection, featherSelectionFast, growSelection, shrinkSelection, type Selection } from '@/model/Selection';
import type { SelectionAdjustKind } from './selectionAdjust';

export type RefinementKind = SelectionAdjustKind | 'smooth' | 'edge';
export type RefinementViewMode = 'ants' | 'overlay' | 'black' | 'white' | 'mask';

/** Uses the native command math; the returned coverage is also the publication payload. */
export function refinementMask(source: Selection, kind: Exclude<RefinementKind, 'edge'>, radius: number): Selection {
  if (kind === 'feather') return featherSelectionFast(source, radius, true);
  if (kind === 'grow') return growSelection(source, radius);
  if (kind === 'shrink') return shrinkSelection(source, radius, true);
  if (kind === 'border') return borderSelection(source, radius, true);
  // Closing fills small gaps and opening removes small protrusions without blurring coverage.
  // The closing's shrink and the opening's shrink run as one: two edge-locked box minimums of r equal one of 2r.
  const r = Math.max(0, Math.round(radius));
  return growSelection(shrinkSelection(growSelection(source, r), r * 2, true), r);
}

