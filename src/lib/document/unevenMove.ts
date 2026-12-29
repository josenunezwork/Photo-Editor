import { withoutCoverage } from '@/model/SavedSelection';
import type { Size } from '@/model/types';

import { publishSavedSelectionMove } from './canvasPointMoves';

/**
 * Runs the synchronous commit of a step after which no point of the photo has one known place, such as Content-Aware
 * Scale: no saved selection can go along, so each keeps its name and covers nothing until Undo.
 */
export function publishUnevenMove<Result>(to: Size, publish: () => Result): Result {
  return publishSavedSelectionMove((records) => records.map((record) => withoutCoverage(record, to.w, to.h)), publish);
}
