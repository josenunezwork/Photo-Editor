import { AGENT_SHIFT_NOT_BEFORE_HORIZON_MS } from '@/lib/automation/project/jobs/database';

export const JOB_START_REVIEW_MAX_MINUTES = Math.floor(AGENT_SHIFT_NOT_BEFORE_HORIZON_MS / 60_000);
export const JOB_START_REVIEW_INPUT_LIMIT = 5;

export interface JobStartDraft {
  readonly text: string;
  readonly notBeforeAt: number | null;
  readonly problem: 'invalid' | 'elapsed' | 'horizon' | 'changed' | null;
}

/** Only explicit draft changes resolve a timestamp; rendering and Save keep it fixed. */
export function jobStartDraft(text: string, now: number): JobStartDraft {
  const bounded = text.slice(0, JOB_START_REVIEW_INPUT_LIMIT);
  const minutes = Number(bounded);
  if (text !== bounded || !/^\d{1,5}$/.test(bounded) || !Number.isInteger(minutes)
    || minutes < 1 || minutes > JOB_START_REVIEW_MAX_MINUTES || !Number.isSafeInteger(now)) {
    return { text: bounded, notBeforeAt: null, problem: 'invalid' };
  }
  const notBeforeAt = now + minutes * 60_000;
  return Number.isSafeInteger(notBeforeAt)
    ? { text: bounded, notBeforeAt, problem: null }
    : { text: bounded, notBeforeAt: null, problem: 'invalid' };
}

export function jobStartDraftProblem(notBeforeAt: number | null, now: number): JobStartDraft['problem'] {
  if (notBeforeAt === null || !Number.isSafeInteger(notBeforeAt) || !Number.isSafeInteger(now)) return 'invalid';
  if (notBeforeAt <= now) return 'elapsed';
  if (notBeforeAt > now + AGENT_SHIFT_NOT_BEFORE_HORIZON_MS) return 'horizon';
  return null;
}
