import { recentFileKindLabel } from '@/lib/recent/recentFiles';
import { countNoun, countText } from '@/lib/shell/copyFormat';

/** One word per kind, shared by the filter chips, the group headings and the empty-kind sentence. */
const KIND_WORDS = Object.freeze({ project: 'Projects', document: 'Photos', recent: 'Recent', notes: 'Notes' });

export const PROJECT_HUB_SEARCH_COPY = Object.freeze({
  ariaLabel: 'Search projects, photos, and recent files',
  kindLabel: 'Show search results',
  kindAll: 'All',
  kindProject: KIND_WORDS.project,
  kindDocument: KIND_WORDS.document,
  kindRecent: KIND_WORDS.recent,
  kindNotes: KIND_WORDS.notes,
  clearLabel: 'Clear Search',
  /** The field is 280 px wide and drops its clear-button padding while empty (placeholder-shown:pr-2), so this fits; the accessible name carries what it searches. */
  placeholder: 'Search projects and photos',
  projectsGroup: KIND_WORDS.project,
  documentsGroup: KIND_WORDS.document,
  recentsGroup: KIND_WORDS.recent,
  /** Projects found only through their notes, listed after Recent because they rank below every name hit. */
  notesGroup: 'In project notes',
  /** The row already sits under Recent, so it says only what kind of file it is, in the word Recents uses. */
  recentContext: recentFileKindLabel,
  /** The empty-result row and its announcement, so both render one string. */
  noMatches: (query: string) => `No projects or photos match “${query}”.`,
  /** A kind chip hid every match while other kinds still have some; row and announcement share it. The chip word "Recent" alone reads "No recent match", so that kind says "recent files". */
  kindNoMatches: (kind: keyof typeof KIND_WORDS, query: string) =>
    `No ${kind === 'recent' ? 'recent files' : kind === 'notes' ? 'project notes' : KIND_WORDS[kind].toLowerCase()} match “${query}”.`,
  /** Clears the kind filter; the count is the All chip's total. */
  showAll: (count: number) => (count === 1 ? 'Show 1 result' : `Show all ${countText(count)} results`),
  /** The uncut case: every match is on screen, so the count is the truth. */
  resultCount: (shown: number, query: string) =>
    `${countNoun(shown, 'result')} for “${query}”`,
  /** The remaining count makes the separate Show More control's effect clear. */
  truncated: (shown: number, total: number, query: string) =>
    `Showing ${countText(shown)} of ${countText(total)} for “${query}”.`,
  showMore: (count: number) => `Show ${countText(count)} more`,
});
