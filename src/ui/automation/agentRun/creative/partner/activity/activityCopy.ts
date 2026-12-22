import { countNoun } from '@/lib/shell/copyFormat';
import { ASK_STATUS_COPY as STATUS } from './askStatusCopy';

export type ActivitySavedReadState = 'idle' | 'loading' | 'ready' | 'partial' | 'unavailable';

export const ACTIVITY_COPY = {
  restoreMetadata: 'Earlier Version Put Back', restoreOnly: 'Only the put-back was kept; the rest of this series is no longer on record.',
  title: 'Requests', empty: 'Nothing here yet. What you ask for shows up here.',
  emptyChecking: 'Looking for earlier work…',
  emptyPartial: 'Some earlier work couldn’t be read, so nothing is shown yet.',
  emptyUnavailable: 'Earlier work couldn’t be read on this device.',
  history: 'What Ask has done for your photos. Undo and History stay in the editor.',
  attention: STATUS.needsYou, current: 'Running', parked: 'Not Finished', completed: 'Done',
  openReview: 'Review Results', openRequest: 'Open Request', stopAssignment: 'Stop', stop: 'Stop Remaining Work',
  liveReviewUnavailable: 'This series isn’t open any more. This list stays open.',
  liveStopUnavailable: 'Nothing is left to stop in this series.',
  metadata: 'From earlier', preparation: 'From earlier', needsDecision: STATUS.waitingForChoice, unavailable: 'Original photo unavailable', unknown: STATUS.mayNotHaveFinished,
  snapshotsUnavailable: 'Earlier previews weren’t kept. Opening this won’t restart anything.',
  partial: 'Part of what you asked for isn’t done yet.', draft: STATUS.draftReady,
  kept: 'Kept on your photo', developingDraft: STATUS.draftOnTheWay, saved: STATUS.saved, stopped: 'Stopped',
  working: 'Working on your photo', paused: 'Paused', queued: 'Up next',
  failed: STATUS.couldNotFinish, unreviewed: 'Ready for you to look at', putBack: STATUS.putBack,
  noPublication: 'Not saved as a version', unchanged: STATUS.leftAsItWas,
  savedSeries: 'Saved Series',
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
