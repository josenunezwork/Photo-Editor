import { countNoun } from '@/lib/shell/copyFormat';
import { shortcutGlyphLabel, shortcutPlatform } from '@/lib/shell/shortcutLabels';

export const OPEN_DOCUMENTS_COPY = {
  title: 'Open Documents',
  menuLabel: 'Open Documents…',
  saveAll: 'Save All',
  reviewTabsToClose: 'Review Tabs to Close…',
  reviewTabsWaiting: 'Available once the document switch finishes.',
  reviewTabsComposing: 'Available once you finish typing.',
  reviewTabsNoDocuments: 'Open or create a document to review tabs.',
  loadFailure: 'The document finder could not load. Your documents are still open.',
  dismissLoadFailure: 'Dismiss document finder notice',
  dismiss: 'Dismiss',
  open: 'Find an open document',
  search: 'Search open documents',
  placeholder: 'Search full document names',
  clear: 'Clear document search',
  unsaved: 'Unsaved',
  filterAll: 'All',
  filterLabel: 'Show documents',
  done: 'Done',
  current: 'Current',
  unsavedState: 'Unsaved changes',
  cleanState: 'No unsaved changes',
  empty: 'No open documents match these filters.',
  noDocuments: 'No documents are open.',
  switching: 'Switching documents…',
  unconfirmed: 'This document did not become active. Keep browsing or try again.',
  unavailable: 'This document is no longer open.',
  selectionLost: 'That document is no longer in these results. Choose another with the arrow keys or pointer.',
  /** One platform's spelling, read when the finder renders: Command on a Mac, Ctrl elsewhere. */
  get keyboardHint(): string {
    const modifier = shortcutPlatform() === 'mac' ? 'Command' : 'Ctrl';
    return 'Use ↑ and ↓ to inspect, Enter to switch, and ' + modifier + ' with Home or End to reach the first or last result.';
  },
  /** The same keys in one visible line; the sentence above is the search field's accessible description. */
  get keyboardHintShort(): string {
    return '↑ ↓ inspect · Enter switch · ' + shortcutGlyphLabel('Cmd+Home/End') + ' first or last';
  },
  inspected: (ordinal: number, title: string, current: boolean, dirty: boolean) =>
    'Inspecting document ' + ordinal.toString() + ': “' + title + '”' + (current ? ', current' : '') + (dirty ? ', unsaved changes' : '') + '.',
  /** Unfiltered: "2 open · 1 unsaved" (zero unsaved is left out). While filtered: "1 document shown". */
  resultCount: (shown: number, open: number, unsaved: number, filtered: boolean) => filtered
    ? countNoun(shown, 'document') + ' shown'
    : open.toString() + ' open' + (unsaved > 0 ? ' · ' + unsaved.toString() + ' unsaved' : ''),
  rowName: (ordinal: number, title: string, current: boolean, saveText: string, dimensions?: string) =>
    'Document ' + ordinal.toString() + ': ' + title + (current ? ', current' : '') + ', ' + saveText.charAt(0).toLowerCase() + saveText.slice(1)
      + (dimensions ? ', ' + dimensions : ''),
} as const;
