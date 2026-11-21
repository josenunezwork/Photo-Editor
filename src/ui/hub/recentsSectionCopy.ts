export const RECENTS_SECTION_COPY = {
  emptyTitle: 'No recent files yet',
  emptyDescription: 'Files you open, save or export appear here.',
  startAction: 'Open a Photo',
  activityHeading: 'Recent activity',
  activityDescription: 'If a file needs to be picked again, find it in the file picker.',
  reopenAction: 'Reopen file',
  pickAgainAction: 'Pick file again',
  reopenLabel: (name: string) => `Reopen ${name}`,
  pickAgainLabel: (name: string) => `Pick ${name} again`,
} as const;
