import { formatBytes } from '@/lib/document/documentStats';
import { countNoun } from '@/lib/shell/copyFormat';

export const HISTORY_CLEAR_COPY = {
  title: 'Clear History',
  cancel: 'Cancel',
  close: 'Close',
  refresh: 'Review Current History',
  body: 'You will not be able to undo earlier edits in this document.',
  accounting: 'This is the memory recorded for past edits. The amount actually freed may differ.',
  empty: 'There is no undo or redo history to clear.',
  stale: 'The document or its history changed, so nothing was cleared. Review the current history first.',
  retired: 'This review ended when you left or replaced the document. Close it and open a new review from the document you want to clear.',
  cleared: 'History was cleared.',
  emptyUnconfirmed: 'History was cleared, but some cleanup could not be confirmed. If the editor slows down, save your work and reload.',
  unchanged: 'History was not cleared. Your undo and redo steps are still there. Close this, then try again.',
  uncertain: 'Could not confirm whether History was cleared. Check the document and History before trying again.',
  loadFailure: 'Clear History could not open. Nothing was cleared.',
  dismissLoadFailure: 'Dismiss Clear History notice',
  dismiss: 'Dismiss',
  unnamed: 'Untitled',
} as const;

export function historyClearDocumentLabel(name: string): string {
  return 'Reviewed document: “' + name + '”';
}

export function historyClearCounts(undo: number, redo: number): string {
  return countNoun(undo, 'undo step') + ' · ' + countNoun(redo, 'redo step');
}

export function historyClearRetainedBytes(bytes: number): string {
  return `about ${formatBytes(Math.max(0, bytes))} of Undo history`;
}
