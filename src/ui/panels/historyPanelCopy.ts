/** Every sentence the History panel shows; bookmark identifiers and storage keep their existing names. */

import { historyStateLabel } from '@/lib/history/historySummary';
import { countNoun } from '@/lib/shell/copyFormat';

export const HISTORY_BOOKMARKS_HEADING = 'Bookmarks';

export const HISTORY_SEARCH_RESULT_HINT = '↓ Focus a result';
export const HISTORY_SEARCH_LABEL = 'Search history';
export const HISTORY_SEARCH_PLACEHOLDER = 'Search steps and bookmarks';
export const HISTORY_SEARCH_TOOLTIP = 'Search undo and redo steps by label, kind or named bookmark';

/** The one control that reveals search and the kind filters on a short timeline. */
export const HISTORY_FIND_LABEL = 'Find in history';
export const HISTORY_FIND_OPEN_TOOLTIP = 'Search and filter the history timeline';
export const HISTORY_FIND_CLOSE_TOOLTIP = 'Hide search and clear the history filters';

/** The overflow beside Clear and Copy; it holds the actions a short session rarely needs. */
export const HISTORY_MORE_ACTIONS_LABEL = 'More history actions';

export const HISTORY_BOOKMARK_SHOW_STATE_LABEL = 'Show step in timeline';
export const HISTORY_BOOKMARK_REVEAL_UNAVAILABLE_NOTICE =
  'Could not show this bookmark’s step. Check the history filters, then select the bookmark again.';
export const HISTORY_BOOKMARK_NO_MATCHES_BODY =
  'No bookmarks match the active filters. Clear filters to see every bookmark.';

export function historyBookmarkRevealLabel(name: string): string {
  return 'Show step in timeline for bookmark “' + name + '”';
}

export function historyBookmarkRevealTooltip(name: string): string {
  return 'Show the step marked by “' + name + '” without returning to it';
}

/** "2 of 5 bookmarks." while a search or kind filter hides some bookmarks. */
export function historyBookmarkMatchCount(matching: number, total: number): string {
  return `${matching} of ` + countNoun(total, 'bookmark') + '.';
}

export function historyBookmarkRetentionCount(saved: number, limit: number): string {
  return saved.toString() + ' of ' + countNoun(limit, 'bookmark');
}

export const HISTORY_CURRENT_STATE_HIDDEN_NOTICE =
  'The current step is hidden by the active filters.';

export const HISTORY_TIMELINE_RETURN_CONFIRMED = 'You are now at this step.';
export const HISTORY_TIMELINE_RETURN_REFUSED =
  'That step was not reached. Check the current step before trying again.';
export const HISTORY_TIMELINE_RETURN_DRAFT_REFUSED =
  'An adjustment is still open, so Redo could not run. Finish or cancel it, then try again.';
export const HISTORY_JUMP_WOULD_CLEAR_REDO =
  'You have an unfinished change, and going back now would clear Redo. Cancel it to keep Redo, or finish it, then try again.';
export const HISTORY_TIMELINE_RETURN_STALE =
  'The document or its history changed first. Choose the step again.';
export const HISTORY_TIMELINE_RETURN_UNCERTAIN =
  'Could not confirm the jump. History or the photo may have changed. Check the current step before continuing.';
export const HISTORY_TIMELINE_RETURN_REVEAL_FAILED =
  'Could not show the current step. Check the history filters, then try again.';
export const HISTORY_TIMELINE_RETURN_SHOW = 'Show current step';
export const HISTORY_TIMELINE_RETURN_SHOW_FILTERED = 'Clear filters and show current step';
export const HISTORY_TIMELINE_RETURN_DISMISS = 'Dismiss history return outcome';

export function historyTimelineRequestedState(entryIndex: number, label: string): string {
  return 'You chose ' + historyStateLabel(entryIndex) + ' · ' + label;
}

export function historyCurrentStateReadout(entryIndex: number, label: string): string {
  return 'Now at ' + historyStateLabel(entryIndex) + ' · ' + label;
}

export function historyTimelineRowTooltip(entryIndex: number, label: string, actionLabel: string): string {
  return historyStateLabel(entryIndex) + ' · ' + label + ' · ' + actionLabel;
}

/**
 * The explainer under the History Bookmarks heading. It still says all three facts: it marks a step in
 * Undo history, it lasts for this session, and it is not a copy of the image.
 */
export const HISTORY_BOOKMARK_EXPLAINER =
  'A bookmark marks a step in Undo history for this session. It is not a copy of the image.';

/** The empty state under the Bookmarks heading. */
export const HISTORY_BOOKMARK_EMPTY_BODY = 'No bookmarks yet: Add bookmark marks the step you are on.';

/** Shown when browser storage would not keep the bookmark names past this visit. */
export const HISTORY_BOOKMARK_RUNTIME_ONLY_NOTICE =
  'Bookmark names will be lost when you close the app: the browser didn’t let us save them.';

export const HISTORY_BOOKMARK_RENAME_UNAVAILABLE_NOTICE =
  'This bookmark is no longer available. Select another bookmark or create a new one.';

export const HISTORY_BOOKMARK_REVIEW_STALE_NOTICE =
  'The document or History changed. Refresh steps to find the same step if it is still there; this name is kept.';

export const HISTORY_BOOKMARK_TARGET_MISSING_NOTICE =
  'The chosen step is no longer in History. Choose another step; this name is kept.';
export const HISTORY_BOOKMARK_STATE_LABEL = 'Step to name';
export const HISTORY_BOOKMARK_STATE_HEADING = 'Step';
export const HISTORY_BOOKMARK_CHOOSE_STATE_LABEL = 'Choose a step';
export const HISTORY_BOOKMARK_CHOICE_BOUNDARY = 'Naming a step leaves the canvas as it is.';

export const HISTORY_BOOKMARK_REVIEW_RETIRED_NOTICE =
  'This review belongs to a document that was closed or replaced. Close this dialog and create a new bookmark.';

export const HISTORY_BOOKMARK_JUMP_REFUSED_NOTICE =
  'Could not confirm the bookmark’s step was reached. Check the current step before trying again.';

export const HISTORY_BOOKMARK_JUMP_UNCONFIRMED_NOTICE =
  'Could not confirm the jump to this bookmark. History may have moved. Check the current step before continuing.';

export const HISTORY_BOOKMARK_REFRESH_LABEL = 'Refresh steps';

export function historyBookmarkStateChoice(entryIndex: number, label: string, currentIndex = entryIndex): string {
  return historyStateLabel(entryIndex) + ' · ' + label + ' · '
    + (entryIndex === currentIndex ? 'Current' : entryIndex < currentIndex ? 'Undo' : 'Redo');
}

/** The create button's name, and the tooltip above it, while another bookmark may still be made. */
export const HISTORY_BOOKMARK_CREATE_LABEL = 'Add bookmark';
export const HISTORY_BOOKMARK_CREATE_DETAIL = 'Name this step so you can come back to it';
export const HISTORY_BOOKMARK_EDIT_FIRST_HINT = 'Make an edit before adding a bookmark';

/**
 * The boundary card inside the create/rename dialog: when a bookmark disappears. What a bookmark is
 * already sits under the History Bookmarks heading, so the dialog does not say it again.
 */
export const HISTORY_BOOKMARK_BOUNDARY =
  'If that step is trimmed from History or its Redo branch is discarded, the bookmark is removed.';

/** The live notice after reconciliation drops bookmarks whose marked state is gone. */
export function historyStaleSnapshotNotice(count: number): string {
  return 'Removed ' + count.toString() + ' history ' + (count === 1 ? 'bookmark' : 'bookmarks')
    + ' because the marked step is no longer in History.';
}

/** The create button's reason and action once the panel is holding as many bookmarks as it will keep. */
export function historyBookmarkLimitLabel(max: number): string {
  return 'Bookmark limit reached (' + max.toString() + '). Delete one to add another.';
}

// Alternation gives identical explicit outcomes a new live-region text mutation.
export const HISTORY_TIMELINE_RETURN_REPEAT_MARK = '\u200b';

// ── Footer under the timeline ───────────────────────────────────────────────

/** The footer reads "12 undo · 3 redo", or one side alone: the word after each count. */
export const HISTORY_FOOTER_UNDO_LABEL = 'undo';
export const HISTORY_FOOTER_REDO_LABEL = 'redo';

/** The share of the memory limit stays off the line until it is worth watching: from this percent. */
export const HISTORY_MEMORY_SHARE_SHOWN_FROM = 50;

export function historyFooterUndoTitle(count: number): string {
  return countNoun(count, 'step') + ' to undo';
}

export function historyFooterRedoTitle(count: number): string {
  return countNoun(count, 'step') + ' to redo';
}

/** Shown once the timeline holds as many steps as it keeps: from then on each new step drops the oldest. */
export function historyStepLimitNote(limit: number): string {
  return 'History keeps the last ' + countNoun(limit, 'step') + '. Older ones can’t be undone.';
}

/** The Undo and Redo buttons while something unfinished on the canvas takes them; `step` is '' when it has none left. */
export function historyDraftActionMeta(action: 'undo' | 'redo', step: string) {
  const label = action === 'undo' ? 'Undo' : 'Redo';
  // Only text can be open with nothing of its own to undo, so the sentence may name it.
  const tooltip = step ? label + ' ' + step
    : action === 'undo' ? 'Finish or cancel this text to undo earlier steps' : 'Nothing to redo';
  return { ariaLabel: tooltip, label, tooltip };
}

// ── Header, menu and timeline controls ──────────────────────────────────────

/** The Record button beside Undo and Redo; its hint names what it does, or why it cannot. */
export const HISTORY_RECORD_LABEL = 'Record';
export const HISTORY_RECORD_HINT = 'Record the next steps so you can repeat them on other photos';
export const HISTORY_RECORD_NO_DOCUMENT_HINT = 'Open a photo to record steps';

/** The More history actions menu items, Title Case like the menu bar. Clear opens a confirm dialog. */
export const HISTORY_COPY_SUMMARY_LABEL = 'Copy Summary';
export const HISTORY_CLEAR_LABEL = 'Clear History…';
/** The name of the lazily loaded Clear History dialog when it fails to load. */
export const HISTORY_CLEAR_SURFACE_NAME = 'Clear History';
export const HISTORY_COPY_SUMMARY_FAILED = 'Could not copy history summary.';

export const SAVE_STEPS_READY_HINT = 'Do these steps again on other photos';
export const SAVE_STEPS_REDO_FIRST_HINT = 'Redo an edit before saving steps';
export const SAVE_STEPS_EDIT_FIRST_HINT = 'Make an edit before saving steps';

/** The word at the start of the recording bar; the bar's dot and the live step count follow it. */
export const HISTORY_RECORDING_BAR_LABEL = 'Recording';
export const HISTORY_RECORDING_STOP_LABEL = 'Stop';
export const HISTORY_RECORDING_CANCEL_LABEL = 'Cancel recording';

/** The bar's live count: the steps Stop will save, after merged changes are counted once. */
export function historyRecordingStepCount(count: number): string {
  return countNoun(count, 'step');
}

/** Read by screen readers in place of the bar's visible word and count. */
export function historyRecordingStatusLabel(count: number): string {
  return 'Recording, ' + countNoun(count, 'step');
}

/** Short visible badge on a History row that stands for several changes the recording keeps as one step. */
export function historyRecordingMergedBadge(count: number): string {
  return '×' + count.toString();
}

/** Read after the row name, so a screen reader hears what the badge shows. */
export function historyRecordingMergedSuffix(count: number): string {
  return count.toString() + ' changes, recorded as one step';
}

/** The name of the "?" button that shows the bookmarks explainer as a tooltip. */
export const HISTORY_BOOKMARKS_ABOUT_LABEL = 'About bookmarks';

export function historyRecordingElsewhereLabel(tabTitle: string): string {
  return `Recording in ${tabTitle}`;
}

export function historyShowRecordingTabLabel(tabTitle: string): string {
  return `Show ${tabTitle}`;
}

/** The scope line a filtered summary copy carries; it is part of the copied text. */
export function historyFilteredTimelineScope(shown: number, total: number): string {
  return `Filtered timeline (${shown}/${total} rows)`;
}

export const HISTORY_SEARCH_CLEAR_LABEL = 'Clear history search';
export const HISTORY_KIND_FILTERS_LABEL = 'History kind filters';
export const HISTORY_CLEAR_FILTERS_LABEL = 'Clear history filters';
export const HISTORY_NOW_LABEL = 'Now';
export const HISTORY_NO_EDITS_TITLE = 'No edits yet';
/** Where History stands three rows high. */
export const HISTORY_NO_EDITS_SHORT_BODY = 'Each change you make appears here.';
export const HISTORY_NO_EDITS_BODY = 'Each change you make appears here. Click a step to go back to it, or drag along the list.';
export const HISTORY_RUN_KEYS_HINT = 'Right Arrow shows each step';

/** Under the list while it holds undone steps: how to get the dimmed rows back, and when they go away. */
export function historyUndoneNote(count: number): string {
  return count === 1 ? 'Click the dimmed step to bring it back. Your next edit removes it.'
    : 'Click a dimmed step to bring it back. Your next edit removes them.';
}

// The names a row shows where the stored label is wordier than the screen.
export const HISTORY_STEP_OPACITY_NAME = 'Opacity';
export const HISTORY_STEP_BLEND_NAME = 'Blend mode';
const HISTORY_STEP_TEXT_MAX = 24;

export function historyAddedTextName(content: string): string {
  const words = content.trim().replace(/\s+/g, ' ');
  if (!words) return 'Add text';
  const shown = words.length > HISTORY_STEP_TEXT_MAX ? words.slice(0, HISTORY_STEP_TEXT_MAX).trimEnd() + '…' : words;
  return 'Add text “' + shown + '”';
}

export function historyRunToggleLabel(folded: boolean, count: number): string {
  return folded ? `Show all ${countNoun(count, 'step')}` : `Fold ${countNoun(count, 'step')} into one row`;
}
export const HISTORY_TIMELINE_LABEL = 'History timeline';

export function historyKindFilterTooltip(active: boolean, kindLabel: string, count: number): string {
  return (active ? 'Clear ' : 'Filter history by ') + `${kindLabel}`.toLowerCase() + ` (${countNoun(count, 'step')})`;
}

export const HISTORY_THUMBNAIL_UNAVAILABLE_LABEL = 'History thumbnail unavailable';
export const HISTORY_THUMBNAIL_PLACEHOLDER_LABEL = 'History thumbnail placeholder';

// ── Bookmark rows, dialog and toasts ────────────────────────────────────────

/** The bookmark count stays out of sight until it is worth watching: from this many used. */
export const HISTORY_BOOKMARK_COUNT_SHOWN_FROM = 20;
export const HISTORY_BOOKMARK_CURRENT_BADGE = 'Current';
export const HISTORY_BOOKMARK_CURRENT_TOOLTIP = 'Current history step';
export const HISTORY_BOOKMARK_LIMIT_TOAST = 'Bookmark limit reached. Delete one to add another.';
export const HISTORY_BOOKMARK_NAME_REQUIRED_TOAST = 'Enter a bookmark name.';

/** A bookmark row's step: delegates to historyStateLabel so bookmarks never drift from timeline rows. */
export function historyBookmarkStateLabel(entryIndex: number, targetLabel: string): string {
  return historyStateLabel(entryIndex) + ' · ' + targetLabel;
}

export function historyBookmarkJumpTooltip(stateLabel: string): string {
  return `Jump to ${stateLabel}`;
}

export function historyBookmarkJumpLabel(current: boolean, name: string, stateLabel: string): string {
  return (current ? 'Current bookmark' : 'Jump to bookmark') + `: ${name}, ${stateLabel}`;
}

export function historyBookmarkRenameLabel(name: string): string {
  return `Rename bookmark ${name}`;
}

export function historyBookmarkDeleteLabel(name: string): string {
  return `Delete bookmark ${name}`;
}

export const HISTORY_BOOKMARK_CREATE_TITLE = 'Add bookmark';
export const HISTORY_BOOKMARK_RENAME_TITLE = 'Rename history bookmark';
export const HISTORY_BOOKMARK_NAME_HEADING = 'Name';
export const HISTORY_BOOKMARK_NAME_INPUT_LABEL = 'History bookmark name';
export const HISTORY_BOOKMARK_CANCEL = 'Cancel';
export const HISTORY_BOOKMARK_CREATE_SUBMIT = 'Add bookmark';
export const HISTORY_BOOKMARK_RENAME_SUBMIT = 'Save name';

/** Toast after the panel writes a new named bookmark of the current state. */
export function historyBookmarkCreatedToast(name: string): string {
  return `Created history bookmark “${name}”.`;
}

/** Toast after an existing bookmark is given a new name. */
export function historyBookmarkRenamedToast(name: string): string {
  return `Renamed history bookmark to “${name}”.`;
}

/** Toast when a jump lands after its preview was closed. A jump from the bookmark's own row needs none. */
export function historyBookmarkJumpedToast(name: string): string {
  return `Jumped to history bookmark “${name}”.`;
}

/** Toast after a bookmark is removed. The state itself is untouched. */
export function historyBookmarkDeletedToast(name: string): string {
  return `Deleted history bookmark “${name}”.`;
}
