import { countNoun } from '@/lib/shell/copyFormat';

import { JOB_START_REVIEW_MAX_MINUTES } from './jobStartReviewModel';

export const JOB_START_EDITOR_COPY = Object.freeze({
  title: 'Review Earliest Start',
  description: 'Keep this ordinary project batch queued until the displayed time at the earliest. Opening this review does not pause or reserve the job; a runner may claim it first.',
  runtime: 'An application tab must stay open. Device sleep, browser throttling and normal runtime prerequisites can delay execution. Saving does not wake the browser or guarantee a start time.',
  concurrency: 'Another tab may change the floor before or after this save. The returned result describes the saved record returned by the call, without exclusive ownership.',
  job: 'Queued batch',
  shortened: 'The batch name is shortened for display.',
  saved: 'Floor observed when opened',
  noFloor: 'No floor observed',
  draft: 'Fixed Earliest Start in Local Time',
  noDraft: 'Enter a valid delay to resolve a time.',
  delay: 'Delay in whole minutes',
  range: `Choose ${countNoun(1, 'minute')} through ${countNoun(JOB_START_REVIEW_MAX_MINUTES, 'minute')} (seven days). Editing the delay resolves a new fixed time; waiting or saving does not move it forward.`,
  presets: 'Delay presets',
  invalid: `Enter a whole-minute delay from ${countNoun(1, 'minute')} through seven days.`,
  elapsed: 'The displayed time has passed. Edit the delay or choose a preset to resolve a new time before saving.',
  horizon: 'The displayed time is outside the allowed seven-day horizon. Explicitly revise the delay before saving.',
  changed: 'The job or this review is no longer current. Return to Activity and open a new review.',
  save: 'Save Earliest Start',
  close: 'Return to Activity',
  clear: 'Use Start Now on the queued row to remove a saved floor. Removing it does not establish that execution started.',
  presetsList: [
    { minutes: 1, label: countNoun(1, 'Minute') },
    { minutes: 60, label: countNoun(1, 'Hour') },
    { minutes: 24 * 60, label: countNoun(1, 'Day') },
    { minutes: JOB_START_REVIEW_MAX_MINUTES, label: countNoun(7, 'Day') },
  ],
});
