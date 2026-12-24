import type { RecentFilesEmptyState } from '@/lib/recent/recentFiles';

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
      body: 'Files you open, save or export appear here.',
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
