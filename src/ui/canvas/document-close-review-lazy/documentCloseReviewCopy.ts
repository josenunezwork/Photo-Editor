import { countNoun } from '@/lib/shell/copyFormat';
import type { DocumentTabTransitionOutcome } from '@/lib/document/documentTabTransitionOutcome';

function closeOutcomeCopy(outcome: DocumentTabTransitionOutcome): string {
  if (outcome.disposition === 'completed') return 'Closed';
  if (outcome.disposition === 'completed-with-cleanup') return 'Closed, but cleanup failed';
  if (outcome.disposition === 'cancelled') return 'Kept open';
  if (outcome.disposition === 'refused') return 'Not closed — review again';
  return 'Not confirmed';
}

export const DOCUMENT_CLOSE_REVIEW_COPY = {
  title: 'Review Tabs to Close',
  explanation: 'Choose tabs, review the complete set, then close each separately. Choosing a tab does not close it.',
  consequence: 'Closing releases this tab’s live editing session and Undo history. Undo cannot reopen a closed tab. Save or export anything you need before closing.',
  saveGuidance: 'Save and Close works on a tab in the background too: it switches to that tab, saves its file, then closes it. A download alone does not prove a file was saved.',
  search: 'Search tabs to choose',
  placeholder: 'Search open tabs',
  clear: 'Clear tab search',
  clearFilters: 'Clear filters',
  filterLabel: 'Filter open tabs',
  filterAll: 'All',
  filterUnsaved: 'Unsaved',
  unsaved: 'Unsaved only',
  available: 'Open Tabs',
  chosen: 'Complete Chosen Set',
  reviewed: 'Tabs to Review',
  resultsHeading: 'Results',
  howClosingWorks: 'How closing works',
  consequenceShort: 'Releases this tab’s live session and Undo history',
  consequenceNoUndo: 'Undo cannot reopen a closed tab',
  noMatches: 'No tabs match these filters.',
  noChosen: 'Choose at least one tab to review.',
  review: 'Review Chosen Tabs',
  reviewCount: (count: number) => count > 0 ? 'Review ' + countNoun(count, 'Tab') : 'Review Tabs',
  fresh: 'Review Remaining Tabs',
  close: 'Close This Tab',
  skip: 'Skip This Tab',
  done: 'Done',
  stop: 'Stop Review',
  dismiss: 'Dismiss Results',
  current: 'Current at review',
  currentShort: 'Current',
  removeLabel: 'Remove',
  nativeCloseTitle: 'Close Document',
  dirty: 'Unsaved changes at review',
  dirtyShort: 'Unsaved',
  saved: 'No unsaved changes at review',
  savedShort: 'Saved',
  inspected: 'Next to close',
  statClosed: 'Closed',
  statKept: 'Kept open',
  statNeedsCheck: 'Needs check',
  subtitleChoose: (total: number, unsaved: number) =>
    countNoun(total, 'open tab') + ' · ' + (unsaved > 0 ? unsaved.toString() + ' unsaved' : 'all saved'),
  subtitleReview: (remaining: number, total: number) =>
    remaining === total
      ? countNoun(total, 'tab') + ' to review · closes one at a time'
      : remaining.toString() + ' of ' + total.toString() + ' remaining · closes one at a time',
  subtitleRetired: 'Review paused — open tabs changed',
  subtitleReceipt: (closed: number, kept: number) =>
    closed > 0
      ? closed.toString() + ' closed · ' + kept.toString() + ' kept open'
      : 'Review ended · no tabs closed',
  hiddenChosen: (count: number) => countNoun(count, 'chosen tab') + ' hidden by filter',
  attemptLimit: (count: number) => 'This visit has kept ' + countNoun(count, 'close result') + '. Dismiss these results and open a fresh review to continue.',
  attempt: (ordinal: number, outcome: DocumentTabTransitionOutcome) => 'Attempt ' + ordinal.toString() + ': ' + closeOutcomeCopy(outcome),
  choose: (ordinal: number, name: string) => 'Choose tab ' + ordinal.toString() + ': “' + name + '”',
  remove: (ordinal: number, name: string) => 'Remove tab ' + ordinal.toString() + ' from the chosen set: “' + name + '”',
  inspect: (ordinal: number, name: string) => 'Inspect tab ' + ordinal.toString() + ': “' + name + '”',
  chosenCount: (count: number) => countNoun(count, 'chosen tab'),
  resultsCount: (count: number) => countNoun(count, 'recorded result'),
  tabName: (ordinal: number, name: string) => 'Tab ' + ordinal.toString() + ': “' + name + '”',
  hidden: 'Hidden by the current filters',
  ready: 'Not attempted',
  skipped: 'Skipped; left open',
  pending: 'Waiting for you to choose in the Close dialog…',
  stopPending: 'Stopped. A close already in progress will still finish.',
  retired: 'The source, method, focus or foreground changed. Earlier results and chosen names remain for inspection. Review the remaining tabs again before closing another.',
  finished: 'The review has ended. These results are only a record; they do not close anything else.',
  terminal: 'The final document tab was closed and the editor returned to Project Hub. These results remain available here.',
  uncertain: 'Not sure the tab closed. Check the tab strip before trying again. Further closing from this review is stopped; do not repeat this close from here.',
  outcome: closeOutcomeCopy,
  reason: (outcome: DocumentTabTransitionOutcome) => outcome.reason?.slice(0, 2048) ?? (
    outcome.code === 'busy' ? 'The editor was busy.' : outcome.code === 'edit' ? 'An edit was active.'
      : outcome.code === 'missing' ? 'The original tab was no longer available.'
        : outcome.code === 'changed' ? 'The original tab or source changed.'
          : outcome.code === 'save' ? 'Save did not confirm closing.'
            : outcome.code === 'cleanup' ? 'The close reported incomplete cleanup. This tab must not be closed again.'
              : outcome.code === 'quarantined' ? 'Recovery is required before continuing.'
                : outcome.code === 'failure' ? 'The close could not be confirmed.' : ''),
} as const;
