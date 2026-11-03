import { countNoun } from '@/lib/shell/copyFormat';
import type { GeneralImageJournalEntry, GeneralImageModelRoute } from '@/lib/automation/generalImage/types';
import { formatSeconds, generalImageModelMoney } from './generalImageSetupCopy';

export const GENERAL_IMAGE_PERFORMANCE_COPY = Object.freeze({
  title: 'Time and Model Usage',
  elapsed: (ms: number | null) => `Current task elapsed: ${ms === null ? 'unknown' : formatSeconds(ms / 1_000)}`,
  elapsedMeaning: 'Elapsed includes model work, local work and waiting until the recorded task outcome. It resumes if the task starts working again. Completed request timing is not recorded.',
  stagesMeaning: 'Recorded activity entries for this task; the journal may retain only recent activity. These are events, not request counts, execution times or evidence of parallel work.',
  activityTask: (step: number) => `Task ${String(step)}`,
  activityMeaning: 'Activity records attempts and reviews. A finished task or completed review does not by itself mean the result was accepted or kept.',
  workCountsMeaning: 'Inspection counts are admitted requests, not distinct image views delivered to the model. A request can supply multiple views, and repeated views may be deduplicated. Model-call counts include admitted requests that fail or are cancelled; they do not establish completed reviews or billed charges.',
  noStages: 'No activity stage entries recorded yet.',
  held: (ms: number, count: number) => `Completed recorded holds: ${formatSeconds(ms / 1_000)} across ${countNoun(count, 'interval')}`,
  openHold: 'An unmatched hold is excluded from completed hold time.',
  receiptMeaning: 'Model receipts cover the assignment, including earlier tasks. Missing or unfinished requests may have no receipt. Usage estimates and conservative reservations are separate; neither is a provider invoice.',
  noReceipts: 'No model usage receipts recorded yet.',
  stage: (stage: GeneralImageJournalEntry['stage'], count: number) => `${({ plan: 'Planning', experiment: 'Local work and generation', review: 'Review', question: 'Questions', failure: 'Failures and stops', publish: 'Publication' })[stage]}: ${countNoun(count, 'entry', 'entries')}`,
  route: (route: GeneralImageModelRoute) => ({ routine: 'Routine planning', repair: 'Repair planning', critic: 'Critic', 'expert-critic': 'Expert critic' })[route],
  receipts: (count: number) => countNoun(count, 'receipt'),
  observed: (micros: number, count: number) => `${generalImageModelMoney(micros)} estimated from ${countNoun(count, 'usage receipt')}`,
  unknown: (micros: number, count: number) => `${generalImageModelMoney(micros)} conservatively reserved across ${countNoun(count, 'receipt')} with unknown usage`,
});
