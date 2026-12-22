import {
  formatList,
  type RecentFileActionMeta,
  type RecentFileEntry,
  recentFileKindCounts,
  type RecentFilesEmptyState,
  type RecentFilesOverviewMeta,
} from '@/lib/recent/recent';
import { countNoun } from '@/lib/shell/copyFormat';

export function recentFilePickAgainMeta(entry: RecentFileEntry): RecentFileActionMeta {
  return {
    ariaLabel: 'Choose “' + entry.name + '” again',
    label: 'Choose…',
    tooltip: 'Find “' + entry.name + '” in your files again',
  };
}

export function recentFilesOverviewMeta(entries: RecentFileEntry[]): RecentFilesOverviewMeta | null {
  if (entries.length === 0) {
    return null;
  }

  const { kindParts } = recentFileKindCounts(entries);
  const newest = entries.reduce((latest, entry) => (entry.timestamp > latest.timestamp ? entry : latest), entries[0]);
  const countText = countNoun(entries.length, 'recent item');
  const kindBreakdown = formatList(kindParts);
  const newestText = 'Newest: ' + newest.name;
  const tooltip = countText + ' remembered' + (kindBreakdown ? ' (' + kindBreakdown + ')' : '') + '. ' + newestText + '.';

  return {
    ariaLabel: tooltip,
    countLabel: countText,
    kindBreakdown,
    newestLabel: newestText,
    tooltip,
  };
}

export function recentFilesEmptyState({
  hasEntries, query,
}: {
  hasEntries: boolean;
  query: string;
}): RecentFilesEmptyState | null {
  const trimmedQuery = query.trim();

  if (!hasEntries) {
    return {
      actionLabel: null,
      body: 'Photos and projects you open, save or export appear here.',
      kind: 'open-file',
      title: 'No recent files yet',
    };
  }

  if (trimmedQuery.length > 0) {
    return {
      actionLabel: 'Clear Search',
      body: 'No recent files match “' + trimmedQuery + '”.',
      kind: 'clear-search',
      title: 'No matching recent files',
    };
  }

  return null;
}

export function filterRecentFiles(entries: RecentFileEntry[], query: string): RecentFileEntry[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return [...entries];
  }

  return entries.filter((entry) => entry.name.toLowerCase().includes(normalizedQuery) ||
    entry.kind.toLowerCase().startsWith(normalizedQuery)
  );
}
