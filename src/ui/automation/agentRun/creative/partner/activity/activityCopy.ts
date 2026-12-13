import { countNoun } from '@/lib/shell/copyFormat';

export type ActivitySavedReadState = 'idle' | 'loading' | 'ready' | 'partial' | 'unavailable';

export const ACTIVITY_COPY = {
  restoreMetadata: 'Earlier Version Put Back', restoreOnly: 'Only the put-back was kept; the rest of this series is no longer on record.',
  title: 'Activity', empty: 'Nothing here yet. What you ask for shows up here.',
  emptyChecking: 'Looking for earlier work…',
  emptyPartial: 'Some earlier work couldn’t be read, so nothing is shown yet.',
  emptyUnavailable: 'Earlier work couldn’t be read on this device.',
  history: 'What Ask has done for your photos. Undo and History stay in the editor.',
  attention: 'Needs You', current: 'Working Now', parked: 'Set Aside', completed: 'Done',
  openReview: 'Open Review', stopAssignment: 'Stop', stop: 'Stop Remaining Work',
  liveReviewUnavailable: 'This series isn’t open any more. Activity stays open.',
  liveStopUnavailable: 'Nothing is left to stop in this series.',
  live: 'In this session', metadata: 'From earlier', preparation: 'From earlier', needsDecision: 'Waiting for your choice', unavailable: 'Original photo unavailable', unknown: 'May not have finished',
  snapshotsUnavailable: 'Earlier previews weren’t kept. Opening this won’t restart anything.',
  partial: 'Part of what you asked for isn’t done yet.', draft: 'Draft ready, not saved',
  kept: 'Kept on your photo', developingDraft: 'Draft on the way, not saved', saved: 'Saved as a new version', stopped: 'Stopped',
  working: 'Working on your photo', paused: 'Paused', queued: 'Up next',
  failed: 'Couldn’t finish', unreviewed: 'Ready for you to look at', putBack: 'Earlier version put back',
  noPublication: 'Not saved as a version', unchanged: 'Left as it was',
  savedSeries: 'Earlier Series',
  savedAt: (time: string) => `Last changed ${time}`,
} as const;
export function activityEmptyCopy(savedReadState: ActivitySavedReadState): string {
  if (savedReadState === 'idle' || savedReadState === 'loading') return ACTIVITY_COPY.emptyChecking;
  if (savedReadState === 'partial') return ACTIVITY_COPY.emptyPartial;
  if (savedReadState === 'unavailable') return ACTIVITY_COPY.emptyUnavailable;
  return ACTIVITY_COPY.empty;
}
export function activityProgressCopy(completed: number, total: number): string {
  return `${completed} of ${countNoun(total, 'photo')} done`;
}
export function activityOutcomeCopy(saved: number, uncertain: number, notStarted: number, skipped: number): string {
  // Only what happened is listed; a zero adds nothing for the person reading the card.
  const parts = [[saved, 'saved'], [uncertain, 'may not have finished'], [notStarted, 'not started'], [skipped, 'skipped']] as const;
  return parts.filter(([count]) => count > 0).map(([count, words]) => `${count} ${words}`).join(' · ');
}
