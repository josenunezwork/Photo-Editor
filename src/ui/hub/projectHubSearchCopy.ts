import { countNoun } from '@/lib/shell/copyFormat';

/** One word per kind, shared by the filter chips, the group headings and the empty-kind sentence. */
const KIND_WORDS = Object.freeze({ project: 'Projects', document: 'Documents', recent: 'Recents' });

export const PROJECT_HUB_SEARCH_COPY = Object.freeze({
  ariaLabel: 'Search projects, documents, and recents',
  kindLabel: 'Show search results',
  kindAll: 'All',
  kindProject: KIND_WORDS.project,
  kindDocument: KIND_WORDS.document,
  kindRecent: KIND_WORDS.recent,
  clearLabel: 'Clear search',
  /** The field is 200 px wide and drops its clear-button padding while empty (placeholder-shown:pr-2), so this fits; the accessible name carries what it searches. */
  placeholder: 'Search projects and photos',
  projectsGroup: KIND_WORDS.project,
  documentsGroup: KIND_WORDS.document,
  recentsGroup: KIND_WORDS.recent,
  recentContext: (kind: 'image' | 'project' | 'export') => `recent ${kind}`,
  /** The empty-result row and its announcement, so both render one string. */
  noMatches: (query: string) => `No matches for “${query}”. Check the spelling, or look in Archived.`,
  /** A kind chip hid every match while other kinds still have some; row and announcement share it. */
  kindNoMatches: (kind: keyof typeof KIND_WORDS, query: string) =>
    `No ${KIND_WORDS[kind].toLowerCase()} match “${query}”.`,
  /** Clears the kind filter; the count is the All chip's total. */
  showAll: (count: number) => (count === 1 ? 'Show 1 result' : `Show all ${count.toString()} results`),
  /** The uncut case: every match is on screen, so the count is the truth. */
  resultCount: (shown: number, query: string) =>
    `${shown.toString()} search ${shown === 1 ? 'result' : 'results'} for “${query}”`,
  /** The remaining count makes the separate Show More control's effect clear. */
  truncated: (shown: number, total: number, query: string) =>
    `Showing ${countNoun(shown, 'result')} of ${countNoun(total, 'match', 'matches')} for “${query}”.`,
  showMore: (count: number) => `Show ${countNoun(count, 'more result', 'more results')}`,
});
