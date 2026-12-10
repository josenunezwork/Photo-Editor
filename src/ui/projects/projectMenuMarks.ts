import type { LibraryDocumentRef } from '@/lib/library/types';
import { documentFlag, documentRating } from './browserModel';

/** What the photo menu ticks: `null` means none of the photos has one, `undefined` means they differ. */
export interface ProjectMenuMarks {
  flag: 'pick' | 'reject' | null | undefined;
  rating: number | null | undefined;
}

function shared<T>(values: readonly T[]): T | null | undefined {
  if (values.length === 0) return null;
  return values.every(value => value === values[0]) ? values[0] : undefined;
}

/** The flag and rating every photo shares, so the menu can tick them for a selection as it does for one photo. */
export function sharedMenuMarks(photos: readonly LibraryDocumentRef[]): ProjectMenuMarks {
  return { flag: shared(photos.map(documentFlag)), rating: shared(photos.map(documentRating)) };
}
