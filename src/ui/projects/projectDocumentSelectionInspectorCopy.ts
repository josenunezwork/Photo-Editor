import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_SELECTION_INSPECTOR_COPY = {
  title: 'Review Selected',
  description: 'Review your current selection, including documents hidden by filters. Excluding a document changes only this selection.',
  empty: 'No documents are selected. Keep browsing to add documents to this working set.',
  shown: 'Shown',
  hidden: 'Hidden by filters',
  snapshot: 'Saved photo',
  handle: 'Device file',
  placeholder: 'On another device',
  unrated: 'Unrated',
  unflagged: 'Unflagged',
  pick: 'Pick',
  reject: 'Reject',
  rating: (rating: number) => countNoun(rating, 'star'),
  exclude: 'Exclude from Selection',
  excludeLabel: (title: string, position: number) => `Exclude “${title}” from selection, item ${position.toString()}`,
  previous: 'Previous Selected',
  next: 'Next Selected',
  page: (page: number, pages: number, total: number) => `Page ${page.toString()} of ${pages.toString()} · ${countNoun(total, 'selected document')}`,
} as const;
