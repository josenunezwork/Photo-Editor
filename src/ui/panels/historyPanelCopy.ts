/**
 * History panel copy. Sentences live here and are interpolated at the render site so a test can
 * import the constant instead of quoting the sentence.
 *
 * The feature is **Snapshots** — in its heading, its create button, its empty state, both dialog
 * titles and all four toasts. Three sentences still called the same thing a "bookmark", including
 * the explainer directly under the heading, so the panel taught one name and the chrome used
 * another. The internal vocabulary is deliberately left alone: `HistoryBookmark`,
 * `MAX_HISTORY_BOOKMARKS`, the `Bookmark` icon and the persisted store key are identifiers, not
 * sentences, and renaming them would migrate stored data to fix a wording problem.
 *
 * The four snapshot toasts stay in `HistoryPanel.tsx` beside the panel that raises them, where
 * `HistoryPanel.test.tsx` already imports them from.
 */

import { historyStateLabel } from '@/lib/history/historySummary';
import { countNoun } from '@/lib/shell/copyFormat';

export const HISTORY_SEARCH_RESULT_HINT = '↓ Focus a result';
export const HISTORY_SEARCH_LABEL = 'Search history';
export const HISTORY_SEARCH_PLACEHOLDER = 'Search history, kind or snapshot name';
export const HISTORY_SEARCH_TOOLTIP = 'Search undo and redo states by label, kind or named snapshot';

/** The one control that reveals search and the kind filters on a short timeline. */
export const HISTORY_FIND_LABEL = 'Find in History';
export const HISTORY_FIND_OPEN_TOOLTIP = 'Search and filter the history timeline';
export const HISTORY_FIND_CLOSE_TOOLTIP = 'Hide search and clear the history filters';

/** The overflow beside Clear and Copy; it holds the actions a short session rarely needs. */
export const HISTORY_MORE_ACTIONS_LABEL = 'More history actions';

export const HISTORY_SNAPSHOT_SHOW_STATE_LABEL = 'Show State in Timeline';
export const HISTORY_SNAPSHOT_REVEAL_UNAVAILABLE_NOTICE =
  'This snapshot state could not be shown in the current timeline. Review the current document and filters, then select a retained snapshot again.';
export const HISTORY_SNAPSHOT_NO_MATCHES_BODY =
  'No snapshots match the active filters. Clear filters to see the retained snapshots.';

export function historySnapshotRevealLabel(name: string): string {
  return 'Show state in timeline for snapshot “' + name + '”';
}

export function historySnapshotRevealTooltip(name: string): string {
  return 'Show the state marked by “' + name + '” without returning to it';
}

export function historySnapshotMatchCount(matching: number, retained: number): string {
  return countNoun(matching, 'matching snapshot') + ' of ' + countNoun(retained, 'retained snapshot') + '.';
}

export function historySnapshotRetentionCount(retained: number, limit: number): string {
  return countNoun(retained, 'retained snapshot') + ' · Limit: ' + countNoun(limit, 'snapshot');
}

export const HISTORY_CURRENT_STATE_HIDDEN_NOTICE =
  'The current state is hidden by the active filters.';

export const HISTORY_TIMELINE_RETURN_CONFIRMED = 'The requested state is current in History.';
export const HISTORY_TIMELINE_RETURN_REFUSED =
  'The requested state was not reached. Review the current timeline before trying again.';
export const HISTORY_TIMELINE_RETURN_DRAFT_REFUSED =
  'The adjustment preview prevented Redo. Finish or cancel the preview before returning to a later state.';
export const HISTORY_TIMELINE_RETURN_STALE =
  'The document or timeline changed before this return. Choose a state from the current timeline.';
export const HISTORY_TIMELINE_RETURN_UNCERTAIN =
  'The return could not be confirmed. History or pixels may have changed. Review the current state before continuing.';
export const HISTORY_TIMELINE_RETURN_REVEAL_FAILED =
  'The current state could not be revealed. Review the document and timeline before trying again.';
export const HISTORY_TIMELINE_RETURN_SHOW = 'Show Current State';
export const HISTORY_TIMELINE_RETURN_SHOW_FILTERED = 'Clear Filters and Show Current State';
export const HISTORY_TIMELINE_RETURN_DISMISS = 'Dismiss history return outcome';

export function historyTimelineRequestedState(entryIndex: number, label: string): string {
  return 'Requested state: ' + historyStateLabel(entryIndex) + ' · ' + label;
}

export function historyCurrentStateReadout(entryIndex: number, label: string): string {
  return 'Current state: ' + historyStateLabel(entryIndex) + ' · ' + label;
}

export function historyTimelineRowTooltip(entryIndex: number, label: string, actionLabel: string): string {
  return historyStateLabel(entryIndex) + ' · ' + label + ' · ' + actionLabel;
}

/**
 * The explainer under the Snapshots heading: one sentence that still says all three facts — it
 * names a retained Undo or Redo state, it lasts for this editor session, and it is not a pixel copy.
 */
export const HISTORY_SNAPSHOT_EXPLAINER =
  'A snapshot names a retained Undo or Redo state for this editor session, not a copy of its pixels.';

/** The one-line empty state beside the Snapshots heading's **New** button. */
export const HISTORY_SNAPSHOT_EMPTY_BODY = 'No snapshots yet.';

/** This runtime-only warning appears when browser storage cannot retain the snapshot names. */
export const HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE =
  'Snapshots are available for this editor runtime only because saving their names to browser storage could not be confirmed.';

export const HISTORY_SNAPSHOT_RENAME_UNAVAILABLE_NOTICE =
  'This snapshot is no longer available. Select another snapshot or create a new one.';

export const HISTORY_SNAPSHOT_REVIEW_STALE_NOTICE =
  'The document or History changed. Refresh Retained States to review the same state if it is still available, while keeping this name.';

export const HISTORY_SNAPSHOT_TARGET_MISSING_NOTICE =
  'The chosen state is no longer retained. Choose another state explicitly; this name is kept.';
export const HISTORY_SNAPSHOT_STATE_LABEL = 'History state to name';
export const HISTORY_SNAPSHOT_STATE_HEADING = 'State';
export const HISTORY_SNAPSHOT_CHOOSE_STATE_LABEL = 'Choose a retained state';
export const HISTORY_SNAPSHOT_CHOICE_BOUNDARY =
  'Choosing and naming a state keeps the canvas at its current state. It does not preview or replay History.';

export const HISTORY_SNAPSHOT_REVIEW_RETIRED_NOTICE =
  'This review belongs to a document that was closed or replaced. Close this dialog and create a new snapshot.';

export const HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE =
  'The snapshot state was not confirmed as current. Review the timeline before returning to a snapshot again.';

export const HISTORY_SNAPSHOT_JUMP_UNCONFIRMED_NOTICE =
  'The snapshot return could not be confirmed. History may have moved. Review the current timeline before continuing.';

export const HISTORY_SNAPSHOT_REFRESH_LABEL = 'Refresh Retained States';

export function historySnapshotStateChoice(entryIndex: number, label: string, currentIndex = entryIndex): string {
  return historyStateLabel(entryIndex) + ' · ' + label + ' · '
    + (entryIndex === currentIndex ? 'Current' : entryIndex < currentIndex ? 'Undo' : 'Redo');
}

export function historySnapshotReviewedState(entryIndex: number, label: string): string {
  return 'Reviewed state: ' + historyStateLabel(entryIndex) + ' · ' + label;
}

/** The create button's name, and the tooltip above it, while another snapshot may still be made. */
export const HISTORY_SNAPSHOT_CREATE_LABEL = 'Name a retained history state';

/** The boundary card inside the create/rename dialog: what a snapshot is, and when it disappears. */
export const HISTORY_SNAPSHOT_BOUNDARY =
  'This marks a state on the retained Undo and Redo timeline for this editor session, not a separate raster copy or recovery archive.'
  + ' If that state is trimmed or its branch is discarded, the snapshot is removed.';

/** The live notice after reconciliation drops snapshots whose marked state is gone. */
export function historyStaleSnapshotNotice(count: number): string {
  return 'Removed ' + count.toString() + ' history ' + (count === 1 ? 'snapshot' : 'snapshots')
    + ' because the marked state is no longer retained.';
}

/** The create button's name once the panel is holding as many snapshots as it will keep. */
export function historySnapshotLimitLabel(max: number): string {
  return 'History snapshot limit reached (' + max.toString() + ')';
}

// Alternation gives identical explicit outcomes a new live-region text mutation.
export const HISTORY_TIMELINE_RETURN_REPEAT_MARK = '\u200b';
