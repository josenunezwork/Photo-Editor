import { borderSelection, featherSelectionFast, type Selection } from '@/model/Selection';
import { growSelectionRound, shrinkSelectionRound } from './roundSelectionResize';
import type { SelectionAdjustKind } from './selectionAdjust';
import { smoothSelection } from './smoothSelection';

export type RefinementKind = SelectionAdjustKind | 'smooth' | 'edge';
export type RefinementViewMode = 'ants' | 'overlay' | 'black' | 'white' | 'mask';

/** The returned coverage is also the publication payload. */
export function refinementMask(source: Selection, kind: Exclude<RefinementKind, 'edge'>, radius: number): Selection {
  if (kind === 'feather') return featherSelectionFast(source, radius, true);
  if (kind === 'grow') return growSelectionRound(source, radius);
  if (kind === 'shrink') return shrinkSelectionRound(source, radius);
  if (kind === 'border') return borderSelection(source, radius, true, growSelectionRound(source, radius), shrinkSelectionRound(source, radius));
  return smoothSelection(source, radius);
}

