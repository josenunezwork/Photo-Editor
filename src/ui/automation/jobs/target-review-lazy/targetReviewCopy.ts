import { countNoun } from '@/lib/shell/copyFormat';
import type { TargetReviewFilter } from './targetReviewModel';

export const TARGET_REVIEW_COPY = Object.freeze({
  title: 'Find and Filter',
  search: 'Find in captured names and reasons',
  searchPlaceholder: 'Search this captured snapshot',
  scope: `Search uses captured names (up to ${countNoun(256, 'character')}) and captured reasons (up to ${countNoun(1_000, 'character')}). Longer fields are truncated. It does not search full filenames, current Library contents, or source documents.`,
  filter: 'Captured outcome filter',
  literalOutcomes: 'Pending and Running are captured ledger states. Unavailable Evidence includes missing, corrupt, or mismatched entries and implies no outcome.',
  clearSearch: 'Clear Search',
  returnToAll: 'Return to All',
  ordinal: 'Original ordinal',
  ordinalPlaceholder: 'Enter a captured ordinal',
  goToOrdinal: 'Go to Ordinal',
  ordinalHelp: 'Ordinals follow the original captured order. Go to Ordinal stays within the matching targets.',
  ordinalUnavailable: 'That original ordinal is unavailable or does not match these criteria. The current page is unchanged.',
  noMatches: 'No captured targets match these criteria.',
  downloadMatching: 'Download Matching Targets CSV',
  all: 'All',
  'needs-review': 'Needs Review',
  pending: 'Pending',
  running: 'Running',
  succeeded: 'Succeeded',
  skipped: 'Skipped',
  uncertain: 'Uncertain',
  unavailable: 'Unavailable Evidence',
});

export function targetReviewFilterLabel(filter: TargetReviewFilter): string {
  return TARGET_REVIEW_COPY[filter];
}

export function targetReviewMatchingSummary(count: number, total: number): string {
  return `${countNoun(count, 'matching captured target')} across all pages · ${countNoun(total, 'captured target')} in this snapshot`;
}

export function targetReviewOrdinalLocated(ordinal: number): string {
  return `Showing the matching page containing original ordinal ${ordinal.toLocaleString()}.`;
}
