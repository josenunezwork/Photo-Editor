export const CONTINUE_STRIP_COPY = {
  scrollHint: 'Scroll horizontally to reach every open document.',
  showMore: 'Show more open documents',
  current: 'Current',
  /** Shown only when two open documents share a title; the number is the tab's place in the editor's tab strip. */
  tabNumber: (tabNumber: number) => 'Tab ' + tabNumber.toString(),
  cardName: (title: string, tabNumber: number | undefined, dirty: boolean) =>
    'Continue editing ' + title + (tabNumber ? ', Tab ' + tabNumber.toString() : '') + (dirty ? ' (unsaved changes)' : ''),
} as const;
