import { countNoun } from '@/lib/shell/copyFormat';

export const DOCUMENT_NAVIGATOR_COPY = {
  title: 'Open Documents',
  menuLabel: 'Open Documents…',
  reviewTabsToClose: 'Review Tabs to Close…',
  loading: 'Opening document finder…',
  loadFailure: 'The document finder could not load.',
  dismissLoadFailure: 'Dismiss document finder notice',
  dismiss: 'Dismiss',
  open: 'Find an open document',
  search: 'Search open documents',
  placeholder: 'Search full document names',
  clear: 'Clear document search',
  unsaved: 'Unsaved only',
  current: 'Current',
  editedState: 'Edited',
  savedState: 'Saved',
  empty: 'No open documents match these filters.',
  noDocuments: 'No documents are open.',
  switching: 'Switching documents…',
  unconfirmed: 'This document did not become active. Keep browsing or try again.',
  unavailable: 'This document is no longer open.',
  selectionLost: 'The inspected document is no longer in these results. Use the arrow keys or choose a document to continue.',
  keyboardHint: 'Use ↑ and ↓ to inspect, Enter to switch, and Ctrl or ⌘ with Home or End to reach the first or last result.',
  /** The same keys in one visible line; the sentence above is the search field's accessible description. */
  keyboardHintShort: '↑ ↓ inspect · Enter switch · Ctrl/⌘ Home/End first or last',
  inspected: (ordinal: number, title: string, current: boolean, dirty: boolean) =>
    'Inspecting document ' + ordinal.toString() + ': “' + title + '”' + (current ? ', current' : '') + (dirty ? ', unsaved changes' : '') + '.',
  resultCount: (shown: number, total: number) => countNoun(shown, 'document') + ' shown of ' + total.toString(),
  rowName: (ordinal: number, title: string, current: boolean, dirty: boolean, dimensions?: string) =>
    'Document ' + ordinal.toString() + ': ' + title + (current ? ', current' : '') + (dirty ? ', unsaved changes' : ', saved')
      + (dimensions ? ', ' + dimensions : ''),
} as const;
