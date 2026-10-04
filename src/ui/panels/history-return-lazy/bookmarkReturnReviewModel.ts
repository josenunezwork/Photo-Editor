import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';
import { resolveHistoryBookmark, type HistoryBookmark } from '@/lib/history/historyBookmarks';
import { currentHistoryIndex, type HistoryState } from '@/state/history';

export const RETURN_REVIEW_PAGE_SIZE = 50;
export interface BookmarkReturnInterval {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly direction: 'undo' | 'redo' | 'current';
  readonly count: number;
  readonly offset: number;
  readonly rows: readonly { ordinal: number; label: string }[];
}

function commandAt(history: HistoryState, index: number) {
  return index < history.undoStack.length ? history.undoStack[index]
    : history.redoStack[history.undoStack.length + history.redoStack.length - index - 1];
}
export function returnReviewLabel(label: string): string {
  return label.slice(0, 160).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Only one page of detached labels survives; command arrays stay native-owned. */
export function projectBookmarkReturnInterval(history: HistoryState, bookmark: HistoryBookmark, offset = 0): BookmarkReturnInterval | null {
  const target = resolveHistoryBookmark(bookmark, history);
  if (!target) return null;
  const from = currentHistoryIndex(history);
  const to = target.entryIndex;
  const count = Math.abs(to - from);
  const start = Math.max(0, Math.min(Math.floor(offset / RETURN_REVIEW_PAGE_SIZE) * RETURN_REVIEW_PAGE_SIZE,
    Math.max(0, Math.ceil(count / RETURN_REVIEW_PAGE_SIZE) - 1) * RETURN_REVIEW_PAGE_SIZE));
  const rows: { ordinal: number; label: string }[] = [];
  for (let step = start; step < Math.min(count, start + RETURN_REVIEW_PAGE_SIZE); step += 1) {
    const index = to < from ? from - step : from + step + 1;
    const command = commandAt(history, index);
    if (!command) return null;
    rows.push({ ordinal: step + 1, label: returnReviewLabel(command.label) });
  }
  return {
    name: returnReviewLabel(target.name), from, to,
    fromLabel: returnReviewLabel(commandAt(history, from)?.label ?? HISTORY_BASELINE_LABEL),
    toLabel: returnReviewLabel(commandAt(history, to)?.label ?? HISTORY_BASELINE_LABEL),
    direction: to < from ? 'undo' : to > from ? 'redo' : 'current', count, offset: start, rows,
  };
}

/** Replay may move the cursor, but cannot replace or reorder a reviewed command. */
export function sameReturnTimeline(before: HistoryState, after: HistoryState): boolean {
  const count = before.undoStack.length + before.redoStack.length;
  if (count !== after.undoStack.length + after.redoStack.length) return false;
  if (count === 0) return before === after;
  for (let index = 0; index < count; index += 1) {
    if (commandAt(before, index) !== commandAt(after, index)) return false;
  }
  return true;
}
