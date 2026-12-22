/**
 * Joins resolved snapshot names with the native History label and kind search.
 * A name can include only its retained, kind-admitted target; visiting each timeline entry
 * once keeps several names for one state from duplicating that state. Anchor resolution belongs
 * to historyBookmarks.ts, and this projection grants no authority to a stored index hint.
 */
import type { ResolvedHistoryBookmark } from '@/lib/history/historyBookmarks';
import type { HistoryIcon, HistoryTimelineEntry } from '@/state/history';
import { filterHistoryTimelineEntries } from '@/lib/history/historyPanelView';

export function historySnapshotDiscovery(
  entries: readonly HistoryTimelineEntry[],
  bookmarks: readonly ResolvedHistoryBookmark[],
  query: string,
  kind: HistoryIcon | null,
): { entries: HistoryTimelineEntry[]; bookmarks: ResolvedHistoryBookmark[] } {
  const kindEntries = filterHistoryTimelineEntries(entries, '', kind);
  const kindIndices = new Set(kindEntries.map((entry) => entry.index));
  const commandIndices = new Set(filterHistoryTimelineEntries(kindEntries, query).map((entry) => entry.index));
  const namedIndices = new Set<number>();
  const normalizedQuery = query.trim().toLowerCase();
  const matchingBookmarks = bookmarks.filter((bookmark) => {
    if (!kindIndices.has(bookmark.entryIndex)) return false;
    const nameMatches = bookmark.name.toLowerCase().includes(normalizedQuery);
    if (nameMatches) namedIndices.add(bookmark.entryIndex);
    return nameMatches || commandIndices.has(bookmark.entryIndex);
  });

  return {
    entries: kindEntries.filter((entry) => commandIndices.has(entry.index) || namedIndices.has(entry.index)),
    bookmarks: matchingBookmarks,
  };
}
