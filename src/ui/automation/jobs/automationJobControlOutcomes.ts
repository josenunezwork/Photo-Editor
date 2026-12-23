import { automationJobOutcomeLabel } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import type { AutomationJobMutationResult } from '@/lib/automation/project/jobs/database';
import { automationJobNeedsAttention, type AutomationJobRecord, type AutomationJobStatus } from '@/lib/automation/project/jobs/types';

import {
  AUTOMATION_JOB_CONTROL_OUTCOME_COPY,
  automationJobControlPendingText,
  automationJobControlReturnedText,
  automationJobControlRefusalText,
} from './automationJobControlOutcomeCopy';

export type AutomationJobControlCommand =
  | { readonly kind: 'cancel'; readonly requested: 'cancel' }
  | { readonly kind: 'pause'; readonly requested: 'pause' }
  | { readonly kind: 'resume'; readonly requested: 'resume' }
  | { readonly kind: 'start-now'; readonly requested: null }
  | { readonly kind: 'earliest-start'; readonly requested: number }
  | { readonly kind: 'acknowledge'; readonly requested: null }
  | { readonly kind: 'pin'; readonly requested: boolean };

export type AutomationJobControlKind = AutomationJobControlCommand['kind'] | 'check';

export interface AutomationJobSavedControlState {
  readonly status: AutomationJobStatus;
  readonly outcomeLabel?: string;
  readonly control: AutomationJobRecord['control']['kind'];
  readonly pinned: boolean;
  readonly notBeforeAt: number | null;
  readonly updatedAt: number;
  readonly attentionReviewedAt: number | null;
  readonly needsAttention: boolean;
}

export interface AutomationJobControlAcknowledgement {
  readonly command: AutomationJobControlCommand;
  readonly phase: 'pending' | 'acknowledged' | 'refused' | 'unconfirmed';
  readonly text: string;
}

export interface AutomationJobSavedStateInspection {
  readonly phase: 'pending' | 'captured' | 'missing' | 'corrupt' | 'unavailable';
  readonly state: AutomationJobSavedControlState | null;
  readonly text: string;
}

/** Scalar results survive row moves; completed entries never retain the native job graph. */
export interface AutomationJobControlOutcomeRecord {
  readonly sequence: number;
  readonly jobId: string;
  readonly jobName: string;
  readonly acknowledgement: AutomationJobControlAcknowledgement | null;
  readonly inspection: AutomationJobSavedStateInspection | null;
}

export const AUTOMATION_JOB_CONTROL_OUTCOME_LIMIT = 32;

/** What a run's own row shows: a confirmed alert acknowledgement already read out in the latest-result panel is not repeated. */
export function automationJobRowControlOutcome(
  outcome: AutomationJobControlOutcomeRecord | null,
  latest: AutomationJobControlOutcomeRecord | null,
): AutomationJobControlOutcomeRecord | null {
  const said = outcome?.acknowledgement;
  if (!outcome || outcome.sequence !== latest?.sequence || said?.phase !== 'acknowledged' || said.command.kind !== 'acknowledge') return outcome;
  return outcome.inspection ? { ...outcome, acknowledgement: null } : null;
}

export function automationJobSavedControlState(job: AutomationJobRecord): AutomationJobSavedControlState {
  return { status: job.status, outcomeLabel: automationJobOutcomeLabel(job), control: job.control.kind, pinned: job.pinned,
    notBeforeAt: job.notBeforeAt ?? null, updatedAt: job.updatedAt,
    attentionReviewedAt: job.attentionReviewedAt ?? null, needsAttention: automationJobNeedsAttention(job) };
}

export function automationJobPendingControl(command: AutomationJobControlCommand): AutomationJobControlAcknowledgement {
  return { command, phase: 'pending', text: automationJobControlPendingText(command) };
}

export function automationJobReturnedControl(
  command: AutomationJobControlCommand,
  jobId: string,
  result: AutomationJobMutationResult,
): AutomationJobControlAcknowledgement {
  if (result.status !== 'updated') return {
    command, phase: 'refused', text: automationJobControlRefusalText(result.status),
  };
  if (result.job.id !== jobId) return {
    command, phase: 'unconfirmed', text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.unconfirmed,
  };
  if (command.kind === 'cancel' && result.job.status !== 'cancelled'
    && !((result.job.status === 'running' || result.job.status === 'succeeded' || result.job.status === 'failed')
      && result.job.control.kind === 'cancel')) return {
    command, phase: 'unconfirmed', text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.cancelUnconfirmed,
  };
  if (command.kind === 'acknowledge' && result.job.attentionReviewedAt === undefined) return {
    command, phase: 'unconfirmed', text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.acknowledgementUnconfirmed,
  };
  if (command.kind === 'earliest-start' && result.job.notBeforeAt !== command.requested) return {
    command, phase: 'unconfirmed', text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.earliestStartUnconfirmed,
  };
  return { command, phase: 'acknowledged',
    text: automationJobControlReturnedText(command, automationJobSavedControlState(result.job)) };
}
