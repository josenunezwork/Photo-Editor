import { countNoun } from '@/lib/shell/copyFormat';
import type { TargetReviewFilter } from './targetReviewModel';

export const TARGET_REVIEW_COPY = Object.freeze({
  title: 'Find and Filter',
  search: 'Find in photo names and reasons',
  searchPlaceholder: 'Search this saved snapshot',
  scope: `Search checks saved photo names (up to ${countNoun(256, 'character')}) and saved reasons (up to ${countNoun(1_000, 'character')}). Longer text is shortened. It does not search full file paths or current Library files.`,
  filter: 'Outcome filter',
  literalOutcomes: 'Pending and Running show the status recorded when this snapshot was saved. Unavailable details include missing, unreadable, or mismatched records.',
  clearSearch: 'Clear Search',
  returnToAll: 'Return to All',
  selectMatchingInProject: 'Select Matching in Project',
  ordinal: 'Photo #',
  ordinalPlaceholder: 'Jump to photo #',
  goToOrdinal: 'Go to Photo',
  ordinalHelp: 'Photo numbers follow the original batch order. Go to Photo stays within the matching photos.',
  ordinalUnavailable: 'That photo number is unavailable or does not match the current filter. The current page is unchanged.',
  noMatches: 'No photos match these filters.',
  downloadMatching: 'Download Matching Targets CSV',
  all: 'All',
  'needs-review': 'Needs Review',
  pending: 'Pending',
  running: 'Running',
  succeeded: 'Succeeded',
  skipped: 'Skipped',
  uncertain: 'Uncertain',
  unavailable: 'Unavailable Details',
});

export function targetReviewFilterLabel(filter: TargetReviewFilter): string {
  return TARGET_REVIEW_COPY[filter];
}

export function targetReviewMatchingSummary(count: number, total: number): string {
  return `${countNoun(count, 'matching photo')} across all pages · ${countNoun(total, 'photo')} in this snapshot`;
}

export function targetReviewOrdinalLocated(ordinal: number): string {
  return `Showing the page with photo #${ordinal.toLocaleString()}.`;
}
