export const DOCUMENT_TAB_STRIP_COPY = {
  loadingStatus: 'Document tabs are loading',
  overflowHint: 'More open documents are available in this row.',
  previous: 'Show previous document tabs',
  next: 'Show more document tabs',
  busyStatus: 'Changing open documents.',
  status: (memoryLabel: string) => memoryLabel,
} as const;
