import { countNoun } from '@/lib/shell/copyFormat';
import type { DocumentTabTransitionOutcome } from '@/lib/document/documentTabTransitionOutcome';

function closeOutcomeCopy(outcome: DocumentTabTransitionOutcome): string {
  if (outcome.disposition === 'completed') return 'Confirmed closed';
  if (outcome.disposition === 'completed-with-cleanup') return 'Confirmed closed; cleanup reported a problem';
  if (outcome.disposition === 'cancelled') return 'Cancelled; left open';
  if (outcome.disposition === 'refused') return 'Refused; review again before another attempt';
  return 'Unconfirmed; further closing suspended';
}

export const DOCUMENT_CLOSE_REVIEW_COPY = {
  title: 'Review Tabs to Close',
  explanation: 'Choose tabs, review the complete set, then close each separately. Choosing a tab does not close it.',
  consequence: 'Closing releases this tab’s live editing session and Undo history. Undo cannot reopen a closed tab. Save or export anything you need before closing.',
  saveGuidance: 'The native close dialog decides what is available. Save and Close needs this tab’s exact writable file. An inactive tab may offer Switch to Save. A download alone does not prove that a file was saved.',
  search: 'Search tabs to choose',
  placeholder: 'Search full document names',
  clear: 'Clear tab search',
  unsaved: 'Unsaved only',
  available: 'Open Tabs',
  chosen: 'Complete Chosen Set',
  reviewed: 'Reviewed Set and Results',
  noMatches: 'No tabs match these filters. Chosen tabs remain in the complete set below.',
  noChosen: 'Choose at least one tab to review.',
  review: 'Review Chosen Tabs',
  fresh: 'Review Remaining Tabs Again',
  close: 'Close This Tab',
  skip: 'Skip This Tab',
  done: 'Done',
  stop: 'Stop Review',
  dismiss: 'Dismiss Results',
  current: 'Current at review',
  removeLabel: 'Remove',
  nativeCloseTitle: 'Close Document',
  dirty: 'Unsaved changes at review',
  saved: 'No unsaved changes at review',
  inspected: 'Inspected tab',
  attemptLimit: (count: number) => 'This visit has retained ' + countNoun(count, 'close result') + '. Dismiss these results and open a fresh review to continue.',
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
  pending: 'Waiting for the native close decision and settlement…',
  stopPending: 'Future close gestures are stopped. The admitted native Close or Save still finishes normally.',
  retired: 'The source, method, focus or foreground changed. Earlier results and chosen names remain for inspection. Review the remaining tabs again before closing another.',
  finished: 'The review has ended. These results are retained facts; they do not authorize another close.',
  terminal: 'The final document tab was confirmed closed and the native editor returned to Project Hub. These results remain available here.',
  uncertain: 'The native close was not confirmed. Further close gestures are suspended. Use the editor’s recovery guidance; do not repeat this close from this review.',
  outcome: closeOutcomeCopy,
  reason: (outcome: DocumentTabTransitionOutcome) => outcome.reason?.slice(0, 2048) ?? (
    outcome.code === 'busy' ? 'The editor was busy.' : outcome.code === 'edit' ? 'An edit was active.'
      : outcome.code === 'missing' ? 'The original tab was no longer available.'
        : outcome.code === 'changed' ? 'The original tab or source changed.'
          : outcome.code === 'save' ? 'The native Save did not confirm closing.'
            : outcome.code === 'cleanup' ? 'The native close reported incomplete cleanup. This tab must not be closed again.'
              : outcome.code === 'quarantined' ? 'Native recovery is required before continuing.'
                : outcome.code === 'failure' ? 'The native operation did not provide a confirmed close.' : ''),
} as const;
