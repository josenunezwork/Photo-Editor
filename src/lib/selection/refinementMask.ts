import { borderSelection, featherSelection, growSelection, shrinkSelection, createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import type { SelectionAdjustKind } from './selectionAdjust';

export type RefinementKind = SelectionAdjustKind | 'smooth' | 'edge';
export type RefinementViewMode = 'ants' | 'overlay' | 'black' | 'white' | 'mask';

/** Uses the native command math; the returned coverage is also the publication payload. */
export function refinementMask(source: Selection, kind: Exclude<RefinementKind, 'edge'>, radius: number): Selection {
  if (kind === 'feather') return featherSelection(source, radius, true);
  if (kind === 'grow') return growSelection(source, radius);
  if (kind === 'shrink') return shrinkSelection(source, radius, true);
  if (kind === 'border') return borderSelection(source, radius, true);
  // Closing fills small gaps and opening removes small protrusions without blurring coverage.
  return growSelection(shrinkSelection(shrinkSelection(growSelection(source, radius), radius, true), radius, true), radius);
}

export function edgeRefinementSeed(source: Selection): Uint8Array {
  return Uint8Array.from(source.data, (value) => Math.round(value * 255));
}

export function edgeRefinementMask(source: Selection, alpha: Uint8Array): Selection {
  return createSelectionFromNormalizedMask(source.width, source.height, Float32Array.from(alpha, (value) => value / 255));
}
