import { countNoun } from '@/lib/shell/copyFormat';

export const BOOKMARK_RETURN_REVIEW_COPY = {
  boundary: 'These steps will be undone or redone to reach the bookmark.',
  current: 'Reviewed current state',
  destination: 'Named destination',
  commands: 'Commands in return order',
  undo: 'Undo',
  redo: 'Redo',
  already: 'This named state is already current. No commands need to be replayed.',
  stale: 'History changed while this was open. Choose Review Current History.',
  missing: 'This bookmark or its step is no longer available. Choose another bookmark.',
  refresh: 'Review Current History',
  submit: 'Return to this step',
  pending: 'Loading these steps. The photo will change when they are ready.',
  previous: 'Previous Commands',
  next: 'Next Commands',
  confirmed: 'The named state was reached.',
  refused: 'The bookmark’s step was not reached. Check the current step before trying again.',
  unconfirmed: 'Could not confirm the jump to this bookmark. Check the current step before trying again.',
  result: 'Return result',
  inspect: 'Show Current State',
  inspectFiltered: 'Clear Filters and Show Current State',
  inspectFailed: 'Could not show the current step. Find it in the History panel.',
  inspectRepeatMark: '\u200b',
  historical: 'This records the return attempt. Later edits can change the current state.',
} as const;

export function returnReviewState(index: number, label: string): string {
  return `State ${(index + 2).toString()} · ${label}`;
}
export function returnReviewDestination(name: string, state: string): string {
  return `“${name}” · ${state}`;
}
export function returnReviewCount(direction: 'undo' | 'redo' | 'current', count: number): string {
  return `${direction === 'undo' ? BOOKMARK_RETURN_REVIEW_COPY.undo : BOOKMARK_RETURN_REVIEW_COPY.redo}: ${countNoun(count, 'command')}`;
}
export function returnReviewPage(start: number, end: number, total: number): string {
  return `${(start + 1).toString()}–${end.toString()} of ${countNoun(total, 'command')}`;
}
