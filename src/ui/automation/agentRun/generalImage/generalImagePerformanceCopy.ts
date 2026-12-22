import { countNoun } from '@/lib/shell/copyFormat';
import { durationText } from '@/lib/shell/timeFormat';
import type { GeneralImageJournalEntry, GeneralImageModelRoute } from '@/lib/automation/generalImage/types';
import { formatSeconds, generalImageModelMoney } from './generalImageSetupCopy';

export const GENERAL_IMAGE_PERFORMANCE_COPY = Object.freeze({
  title: 'Time and Model Usage',
  elapsed: (ms: number | null) => `Current request elapsed: ${ms === null ? 'unknown' : formatSeconds(ms / 1_000)}`,
  elapsedMeaning: 'Elapsed includes model work, local work and waiting until the recorded outcome, and resumes if the request starts working again. The timing of each finished model call is not recorded.',
  stagesMeaning: 'Recorded activity entries for this request; only recent activity may be kept. These are events, not call counts, execution times or evidence of parallel work.',
  activityTask: (step: number) => `Request ${String(step)}`,
  activityMeaning: 'A finished request or completed review does not by itself mean the result was accepted or kept.',
  workCountsMeaning: 'Inspection counts are admitted close-up requests, not distinct image views delivered to the model: one can supply several views, and repeated views may be deduplicated. Model-call counts include admitted calls that fail or are cancelled; they do not establish completed reviews or billed charges.',
  /** The closed row that holds each long explanation beside the numbers it explains. */
  aboutNumbers: 'About these numbers',
  noStages: 'No activity stage entries recorded yet.',
  held: (ms: number, count: number) => `Completed recorded holds: ${durationText(ms)} across ${countNoun(count, 'interval')}`,
  openHold: 'An unmatched hold is excluded from completed hold time.',
  receiptMeaning: 'Model receipts cover this request and its follow-ups. Missing or unfinished calls may have no receipt. Usage estimates and conservative reservations are separate; neither is a provider invoice.',
  noReceipts: 'No model usage receipts recorded yet.',
  stage: (stage: GeneralImageJournalEntry['stage'], count: number) => `${({ plan: 'Planning', experiment: 'Local work and generation', review: 'Review', question: 'Questions', failure: 'Failures and stops', publish: 'Publication' })[stage]}: ${countNoun(count, 'entry', 'entries')}`,
  route: (route: GeneralImageModelRoute) => ({ routine: 'Routine planning', repair: 'Repair planning', critic: 'Review', 'expert-critic': 'Expert review' })[route],
  receipts: (count: number) => countNoun(count, 'receipt'),
  observed: (micros: number, count: number) => `${generalImageModelMoney(micros)} estimated from ${countNoun(count, 'usage receipt')}`,
  unknown: (micros: number, count: number) => `${generalImageModelMoney(micros)} conservatively reserved across ${countNoun(count, 'receipt')} with unknown usage`,
});
