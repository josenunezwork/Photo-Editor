import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_HUB_SEARCH_COPY = Object.freeze({
  ariaLabel: 'Search projects, documents, and recents',
  kindLabel: 'Show search results',
  kindAll: 'All',
  kindProject: 'Projects',
  kindDocument: 'Documents',
  kindRecent: 'Recents',
  clearLabel: 'Clear search',
  /** The field is 200 px wide; the accessible name carries what it searches. */
  placeholder: 'Search library',
  recentsGroup: 'Recents',
  recentContext: (kind: 'image' | 'project' | 'export') => `recent ${kind}`,
  /** The empty-result row and its announcement, so both render one string. */
  noMatches: (query: string) => `No matches for “${query}”`,
  /** The uncut case: every match is on screen, so the count is the truth. */
  resultCount: (shown: number, query: string) =>
    `${shown.toString()} search ${shown === 1 ? 'result' : 'results'} for “${query}”`,
  /** The remaining count makes the separate Show More control's effect clear. */
  truncated: (shown: number, total: number, query: string) =>
    `Showing ${countNoun(shown, 'result')} of ${countNoun(total, 'match', 'matches')} for “${query}”.`,
  showMore: (count: number) => `Show ${countNoun(count, 'more result', 'more results')}`,
});
