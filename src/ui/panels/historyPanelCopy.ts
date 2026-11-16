/** History bookmarks name retained undo states; identifiers and storage keep their existing names. */

import { historyStateLabel } from '@/lib/history/historySummary';
import { countNoun } from '@/lib/shell/copyFormat';

export const HISTORY_BOOKMARKS_HEADING = 'History Bookmarks';

export const HISTORY_SEARCH_RESULT_HINT = '↓ Focus a result';
export const HISTORY_SEARCH_LABEL = 'Search history';
export const HISTORY_SEARCH_PLACEHOLDER = 'Search history, kind or bookmark name';
export const HISTORY_SEARCH_TOOLTIP = 'Search undo and redo states by label, kind or named bookmark';

/** The one control that reveals search and the kind filters on a short timeline. */
export const HISTORY_FIND_LABEL = 'Find in History';
export const HISTORY_FIND_OPEN_TOOLTIP = 'Search and filter the history timeline';
export const HISTORY_FIND_CLOSE_TOOLTIP = 'Hide search and clear the history filters';

/** The overflow beside Clear and Copy; it holds the actions a short session rarely needs. */
export const HISTORY_MORE_ACTIONS_LABEL = 'More history actions';

export const HISTORY_SNAPSHOT_SHOW_STATE_LABEL = 'Show State in Timeline';
export const HISTORY_SNAPSHOT_REVEAL_UNAVAILABLE_NOTICE =
  'This bookmark state could not be shown in the current timeline. Review the current document and filters, then select a retained bookmark again.';
export const HISTORY_SNAPSHOT_NO_MATCHES_BODY =
  'No bookmarks match the active filters. Clear filters to see the retained bookmarks.';

export function historySnapshotRevealLabel(name: string): string {
  return 'Show state in timeline for bookmark “' + name + '”';
}

export function historySnapshotRevealTooltip(name: string): string {
  return 'Show the state marked by “' + name + '” without returning to it';
}

export function historySnapshotMatchCount(matching: number, retained: number): string {
  return countNoun(matching, 'matching bookmark') + ' of ' + countNoun(retained, 'retained bookmark') + '.';
}

export function historySnapshotRetentionCount(retained: number, limit: number): string {
  return countNoun(retained, 'retained bookmark') + ' · Limit: ' + countNoun(limit, 'bookmark');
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
 * The explainer under the History Bookmarks heading: one sentence that still says all three facts — it
 * names a retained Undo or Redo state, it lasts for this editor session, and it is not a pixel copy.
 */
export const HISTORY_SNAPSHOT_EXPLAINER =
  'A bookmark names a retained Undo or Redo state for this editor session, not a copy of its pixels.';

/** The one-line empty state beside the History Bookmarks heading's **New** button. */
export const HISTORY_SNAPSHOT_EMPTY_BODY = 'No bookmarks yet.';

/** This runtime-only warning appears when browser storage cannot retain the snapshot names. */
export const HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE =
  'History Bookmarks are available for this editor runtime only because saving their names to browser storage could not be confirmed.';

export const HISTORY_SNAPSHOT_RENAME_UNAVAILABLE_NOTICE =
  'This bookmark is no longer available. Select another bookmark or create a new one.';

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
  'This review belongs to a document that was closed or replaced. Close this dialog and create a new bookmark.';

export const HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE =
  'The bookmark state was not confirmed as current. Review the timeline before returning to a bookmark again.';

export const HISTORY_SNAPSHOT_JUMP_UNCONFIRMED_NOTICE =
  'The bookmark return could not be confirmed. History may have moved. Review the current timeline before continuing.';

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
  + ' If that state is trimmed or its branch is discarded, the bookmark is removed.';

/** The live notice after reconciliation drops snapshots whose marked state is gone. */
export function historyStaleSnapshotNotice(count: number): string {
  return 'Removed ' + count.toString() + ' history ' + (count === 1 ? 'bookmark' : 'bookmarks')
    + ' because the marked state is no longer retained.';
}

/** The create button's name once the panel is holding as many snapshots as it will keep. */
export function historySnapshotLimitLabel(max: number): string {
  return 'History bookmark limit reached (' + max.toString() + ')';
}

// Alternation gives identical explicit outcomes a new live-region text mutation.
export const HISTORY_TIMELINE_RETURN_REPEAT_MARK = '\u200b';
