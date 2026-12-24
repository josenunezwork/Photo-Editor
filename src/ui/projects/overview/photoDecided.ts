import { photoStanding, type PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import type { LibraryDocumentRef } from '@/lib/library/types';

type FlaggedPhoto = Pick<LibraryDocumentRef, 'id' | 'flag'>;

/** What the person decided about a photo; the status band, the overview, the hub card, Details and Ask all count by it. */
export type PhotoDecided = 'kept' | 'original' | 'left-out';

/**
 * `kept`: a result kept, or finished by hand or with Ask. A photo rejected or left out after that goes out with no
 * export, so it is left out and no longer kept. Null: nothing decided (untouched, a draft, or one that needs a check).
 */
export function photoDecided({ id, flag }: FlaggedPhoto, decisions: PhotoDecisions): PhotoDecided | null {
  const standing = photoStanding(id, decisions);
  if (standing === 'plain' || standing === 'undecided') return null;
  if (standing === 'left-out' || flag === 'reject') return 'left-out';
  return standing === 'result' ? 'kept' : 'original';
}

export interface PhotoDecidedCounts {
  readonly kept: number;
  readonly originals: number;
  readonly leftOut: number;
}

export function photoDecidedCounts(photos: Iterable<FlaggedPhoto>, decisions: PhotoDecisions): PhotoDecidedCounts {
  const counts = { kept: 0, original: 0, 'left-out': 0 };
  for (const photo of photos) {
    const decided = photoDecided(photo, decisions);
    if (decided) counts[decided] += 1;
  }
  return { kept: counts.kept, originals: counts.original, leftOut: counts['left-out'] };
}
