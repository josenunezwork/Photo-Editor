import { countNoun } from '@/lib/shell/copyFormat';

export type ActivitySavedReadState = 'idle' | 'loading' | 'ready' | 'partial' | 'unavailable';

export const ACTIVITY_COPY = {
  restoreMetadata: 'Saved Version Restore', restoreOnly: 'Only this restore record is available; the original series outcomes are unavailable.',
  title: 'Activity', empty: 'No assignments or saved jobs to review.',
  emptyChecking: 'Checking saved activity on this device…',
  emptyPartial: 'Some saved activity could not be read. No reviewable items are shown.',
  emptyUnavailable: 'Saved activity could not be read on this device.',
  history: 'Activity records assignment and Library results. Native document Undo and History remain in the editor.',
  attention: 'Needs Attention', current: 'Current Work', parked: 'Parked Work', completed: 'Completed Results',
  openReview: 'Open Review', stopAssignment: 'Stop', stop: 'Stop Remaining Work',
  liveReviewUnavailable: 'This live Series review is no longer available. Activity remains open.',
  liveStopUnavailable: 'This Series no longer has remaining work that can be stopped.',
  live: 'Live assignment', metadata: 'Saved job metadata', preparation: 'Series preparation metadata', needsDecision: 'Needs a decision', unavailable: 'Source unavailable', unknown: 'Completion unconfirmed',
  snapshotsUnavailable: 'Historical snapshots are unavailable. Saved metadata does not restart work.',
  partial: 'Some requested work remains unfinished.', draft: 'Checked draft; not saved',
  kept: 'Kept in the editor', developingDraft: 'Draft in progress; not saved', saved: 'Saved version confirmed', verdict: 'Review decision recorded', stopped: 'Work stopped',
  working: 'Work in progress', paused: 'Work paused', queued: 'Waiting to start',
  failed: 'Could not complete', unreviewed: 'Result needs review', putBack: 'Previous version restored',
  noPublication: 'No saved-version receipt', unchanged: 'Unchanged recommendation',
  savedSeries: (id: string) => `Saved Series ${id}`,
  savedAt: (time: string) => `Saved activity updated ${time}`,
} as const;
export function activityEmptyCopy(savedReadState: ActivitySavedReadState): string {
  if (savedReadState === 'idle' || savedReadState === 'loading') return ACTIVITY_COPY.emptyChecking;
  if (savedReadState === 'partial') return ACTIVITY_COPY.emptyPartial;
  if (savedReadState === 'unavailable') return ACTIVITY_COPY.emptyUnavailable;
  return ACTIVITY_COPY.empty;
}
export function activityProgressCopy(completed: number, total: number): string {
  return `${completed} of ${countNoun(total, 'target')} settled`;
}
export function activityOutcomeCopy(saved: number, uncertain: number, notStarted: number, skipped: number): string {
  return `${saved} saved · ${uncertain} unconfirmed · ${notStarted} not started · ${skipped} skipped`;
}
