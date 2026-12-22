import { automationJobOutcomeLabel } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import type { AutomationJobRecord, AutomationJobEventRecord } from '@/lib/automation/project/jobs/types';

import { jobHistoryEventMessage } from './jobHistoryCopy';

export const JOB_HISTORY_LIMITS = Object.freeze({ attempts: 100, phases: 1_000, events: 1_000, page: 50, text: 512 });

export interface JobHistoryPhase {
  readonly ordinal: number;
  readonly label: string;
  readonly status: string;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly reason: string | null;
  readonly shortened: boolean;
}
export interface JobHistoryAttempt extends Omit<JobHistoryPhase, 'label'> { readonly number: number }
export interface JobHistoryJobCapture {
  readonly capturedAt: number;
  readonly updatedAt: number;
  readonly status: AutomationJobRecord['status'];
  readonly outcomeLabel?: string;
  readonly attempts: readonly JobHistoryAttempt[];
  readonly phases: readonly JobHistoryPhase[];
  readonly omittedAttempts: number;
  readonly omittedPhases: number;
}
export interface JobHistoryEvent {
  readonly sequence: number;
  readonly createdAt: number;
  readonly type: AutomationJobEventRecord['payload']['type'];
  readonly message: string;
  /** The message as saved, when it is shown in other words. */
  readonly stored: string | null;
  readonly shortened: boolean;
}
export interface JobHistoryEventCapture {
  readonly capturedAt: number;
  readonly rows: readonly JobHistoryEvent[];
  readonly unreadable: number;
  readonly omitted: number;
}

function boundedText(text: string): string {
  return text.length > JOB_HISTORY_LIMITS.text ? text.slice(0, JOB_HISTORY_LIMITS.text - 1) + '…' : text;
}

/** Only scalar presentation survives the read; native plans, attachments and resource graphs are never retained. */
export function projectJobHistory(job: AutomationJobRecord, capturedAt: number): JobHistoryJobCapture {
  return {
    capturedAt, updatedAt: job.updatedAt, status: job.status, outcomeLabel: automationJobOutcomeLabel(job),
    attempts: job.attempts.slice(0, JOB_HISTORY_LIMITS.attempts).map((attempt, ordinal) => ({
      ordinal, number: attempt.number, status: attempt.status, startedAt: attempt.startedAt, endedAt: attempt.endedAt,
      reason: attempt.error === null ? null : boundedText(attempt.error),
      shortened: (attempt.error?.length ?? 0) > JOB_HISTORY_LIMITS.text,
    })),
    phases: job.steps.slice(0, JOB_HISTORY_LIMITS.phases).map((phase, ordinal) => ({
      ordinal, label: boundedText(phase.label), status: phase.status, startedAt: phase.startedAt, endedAt: phase.endedAt,
      reason: phase.error === null ? null : boundedText(phase.error),
      shortened: phase.label.length > JOB_HISTORY_LIMITS.text || (phase.error?.length ?? 0) > JOB_HISTORY_LIMITS.text,
    })),
    omittedAttempts: Math.max(0, job.attempts.length - JOB_HISTORY_LIMITS.attempts),
    omittedPhases: Math.max(0, job.steps.length - JOB_HISTORY_LIMITS.phases),
  };
}

export function projectJobHistoryEvents(
  events: readonly AutomationJobEventRecord[], jobId: string, corruptCount: number, capturedAt: number,
): JobHistoryEventCapture {
  const rows: JobHistoryEvent[] = [];
  let unreadable = corruptCount;
  let omitted = 0;
  for (const event of events) {
    if (event.jobId !== jobId) { unreadable += 1; continue; }
    if (rows.length >= JOB_HISTORY_LIMITS.events) { omitted += 1; continue; }
    const payload = event.payload;
    const message = jobHistoryEventMessage(payload, JOB_HISTORY_LIMITS.text);
    const shortened = message.length > JOB_HISTORY_LIMITS.text
      || ('message' in payload && payload.message.length > JOB_HISTORY_LIMITS.text)
      || (payload.type === 'progress' && (payload.stepId?.length ?? 0) > JOB_HISTORY_LIMITS.text)
      || (payload.type === 'control' && payload.requestedBy.length > JOB_HISTORY_LIMITS.text);
    rows.push({ sequence: event.sequence, createdAt: event.createdAt, type: event.payload.type,
      message: boundedText(message), shortened,
      stored: 'message' in payload && !message.includes(payload.message.slice(0, JOB_HISTORY_LIMITS.text)) ? boundedText(payload.message) : null });
  }
  return { capturedAt, rows, unreadable, omitted };
}

export function jobHistoryRowsPage<T>(rows: readonly T[], requestedPage: number) {
  const pages = Math.max(1, Math.ceil(rows.length / JOB_HISTORY_LIMITS.page));
  const page = Math.min(pages - 1, Math.max(0, requestedPage));
  return { page, pages, rows: rows.slice(page * JOB_HISTORY_LIMITS.page, (page + 1) * JOB_HISTORY_LIMITS.page) };
}
