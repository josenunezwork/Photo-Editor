import type { AutomationJobCriticId } from '@/lib/automation/project/jobs/types';
import { ASK_STATUS_COPY as STATUS } from '@/ui/automation/agentRun/creative/partner/activity/askStatusCopy';
import type { ProjectSeriesReviewCategoryV1 } from './projectSeriesReviewModel';

export const PROJECT_SERIES_REVIEW_COPY = Object.freeze({
  heading: 'Review This Series',
  introduction: 'Review incomplete checks and possible problems first. Every result stays available below; pixel checks do not decide what you should keep.',
  loading: 'Reading this series…',
  failed: 'This series could not be read. Refresh the review to try again.',
  empty: 'There are no readable results in this series yet.',
  refresh: 'Refresh Review',
  results: 'All series results',
  comparison: 'Saved before and after',
  before: 'Before this rollout',
  after: 'After this rollout',
  previewLoading: 'Loading the saved comparison…',
  previewUnavailable: 'The complete saved comparison is unavailable. No decision can be made here until both versions can be read.',
  previewCaveat: 'These small comparisons are approximate. They do not certify fine detail.',
  keep: 'Keep This Result',
  putBack: 'Put Back the Previous Version',
  saving: 'Recording Your Decision…',
  restoreBoundary: 'Put Back restores the saved previous version and keeps this rollout as another version. Later manual work is never replaced by this action.',
  laterWork: 'This result is no longer the exact saved head, or its previous version is missing. Compare what remains; this review cannot replace later work.',
  putBackAlready: 'The previous version has been put back. The rollout remains saved for comparison.',
  keptAlready: 'You kept this result.',
  updated: 'Your decision was recorded.',
  conflict: 'The saved versions changed since this review. Later work was preserved. Review the refreshed comparison before deciding again.',
  unavailable: 'This decision is unavailable in the current context. No successful change was recorded.',
  uncertain: 'Could not confirm your decision. Refresh this review to check the saved versions before doing anything else.',
  recovery: 'An earlier decision still needs you. Refresh to check the saved versions; you can decide again once it is confirmed.',
  pending: 'No completed change is recorded for this photo. It was still waiting when this series stopped.',
  skipped: 'This photo was skipped. No completed change is recorded for it in this series.',
  unconfirmed: 'This photo may not have finished. Check its saved versions before preparing more work.',
  pendingLabel: 'Waiting when stopped',
  skippedLabel: 'Skipped',
  unconfirmedLabel: STATUS.mayNotHaveFinished,
  unknown: 'One or more checks are missing; this result has not been fully measured.',
  target: (ordinal: number) => `Photo ${ordinal + 1}`,
  corrupt: (count: number) => `${count} result ${count === 1 ? 'record could' : 'records could'} not be read. This series is not described as clear.`,
  inspect: (title: string) => `Inspect “${title}”`,
});

export const PROJECT_SERIES_CATEGORY_COPY: Readonly<Record<ProjectSeriesReviewCategoryV1, string>> = Object.freeze({
  'not-fully-measured': 'Not fully measured',
  clipping: 'Clipping finding',
  findings: 'Measured findings',
  'no-findings': 'No findings in these checks',
});

export const PROJECT_SERIES_FINDING_COPY: Readonly<Record<AutomationJobCriticId, string>> = Object.freeze({
  'highlight-clipping-introduced': 'More highlight detail may be clipped.',
  'shadow-clipping-introduced': 'More shadow detail may be clipped.',
  'white-balance-drifted': 'Measured color balance changed.',
  'perceptual-change-negligible': 'The measured change is very small.',
  'perceptual-change-large': 'The measured change is large.',
  'zone-contrast-collapsed': 'Measured local contrast decreased.',
  'chroma-gamut-clipped': 'Some colors may be clipped.',
  'tone-banding-suspected': 'The checks found possible tone banding.',
});
