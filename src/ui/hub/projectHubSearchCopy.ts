import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_HUB_SEARCH_COPY = Object.freeze({
  ariaLabel: 'Search projects, documents, and recents',
  kindLabel: 'Show search results',
  kindAll: 'All',
  kindProject: 'Projects',
  kindDocument: 'Documents',
  kindRecent: 'Recents',
  clearLabel: 'Clear search',
  placeholder: 'Search projects and recents…',
  recentsGroup: 'Recents',
  recentContext: (kind: 'image' | 'project' | 'export') => `recent ${kind}`,
  /** The empty-result row and its announcement, so both render one string. */
  noMatches: (query: string) => `No matches for “${query}”`,
  /** The uncut case: every match is on screen, so the count is the truth. */
  resultCount: (shown: number, query: string) =>
    `${shown.toString()} search ${shown === 1 ? 'result' : 'results'} for “${query}”`,
  /**
   * The cut case. `searchLibrary` caps at twenty and drops the rest, and the hub
   * used to announce the cap as though it were the match count — so a shoot with
   * forty plates read as twenty and the reader concluded the others were gone.
   * Says the list was cut, by how much, and what to do about it.
   */
  truncated: (shown: number, total: number, query: string) =>
    `Showing the top ${shown.toString()} of ${countNoun(total, 'match', 'matches')} for “${query}”. Keep typing to narrow.`,
});
