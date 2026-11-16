import { countNoun } from '@/lib/shell/copyFormat';

export const HISTORY_CLEAR_COPY = {
  title: 'Clear History',
  cancel: 'Cancel',
  close: 'Close',
  refresh: 'Review Current History',
  body: 'Free memory used by past edits. Your current image stays as it is, but you will lose these Undo and Redo steps and any snapshots saved in this history. Clearing cannot be undone.',
  accounting: 'This is the memory recorded for past edits. The amount actually freed may differ.',
  empty: 'There is no undo or redo history to clear.',
  stale: 'The document or timeline changed. Review current history before clearing it.',
  retired: 'This review ended when you left or replaced the document. Close it and open a new review from the document you want to clear.',
  cleared: 'History was cleared.',
  emptyUnconfirmed: 'History is empty, but notification or resource cleanup could not be confirmed. This action will not be repeated.',
  unchanged: 'Clearing could not be confirmed. The reviewed history is still installed. Close this review before deciding what to do next.',
  uncertain: 'The document or history changed during clearing. The outcome could not be confirmed. Review the current document before taking another action.',
  loadFailure: 'The Clear History review could not open. No history was cleared.',
  dismissLoadFailure: 'Dismiss Clear History notice',
  dismiss: 'Dismiss',
  unnamed: 'Untitled',
} as const;

export function historyClearDocumentLabel(name: string): string {
  return 'Reviewed document: “' + name + '”';
}

export function historyClearCounts(undo: number, redo: number): string {
  return countNoun(undo, 'undo state') + ' · ' + countNoun(redo, 'redo state');
}

export function historyClearRetainedBytes(bytes: number): string {
  return 'Memory used by past edits: ' + (Math.max(0, bytes) / (1024 * 1024)).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' MB';
}
