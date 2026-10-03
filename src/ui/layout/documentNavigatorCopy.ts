import { countNoun } from '@/lib/shell/copyFormat';

export const DOCUMENT_NAVIGATOR_COPY = {
  title: 'Open Documents',
  open: 'Find an open document',
  search: 'Search open documents',
  placeholder: 'Search full document names',
  clear: 'Clear document search',
  unsaved: 'Unsaved only',
  current: 'Current',
  dirty: 'Unsaved changes',
  saved: 'No unsaved changes',
  empty: 'No open documents match these filters.',
  noDocuments: 'No documents are open.',
  switching: 'Switching documents…',
  unconfirmed: 'This document did not become active. Keep browsing or try again.',
  unavailable: 'This document is no longer open.',
  resultCount: (shown: number, total: number) => countNoun(shown, 'document') + ' shown of ' + total.toString(),
  rowName: (ordinal: number, title: string, current: boolean, dirty: boolean) =>
    'Document ' + ordinal.toString() + ': ' + title + (current ? ', current' : '') + (dirty ? ', unsaved changes' : ''),
} as const;
