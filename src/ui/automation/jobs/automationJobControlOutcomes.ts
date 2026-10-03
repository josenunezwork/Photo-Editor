import type { AutomationJobMutationResult } from '@/lib/automation/project/jobs/database';
import type { AutomationJobRecord, AutomationJobStatus } from '@/lib/automation/project/jobs/types';

import {
  AUTOMATION_JOB_CONTROL_OUTCOME_COPY,
  automationJobControlPendingText,
  automationJobControlReturnedText,
  automationJobControlRefusalText,
} from './automationJobControlOutcomeCopy';

export type AutomationJobControlCommand =
  | { readonly kind: 'pause'; readonly requested: 'pause' }
  | { readonly kind: 'resume'; readonly requested: 'resume' }
  | { readonly kind: 'start-now'; readonly requested: null }
  | { readonly kind: 'pin'; readonly requested: boolean };

export type AutomationJobControlKind = AutomationJobControlCommand['kind'] | 'check';

export interface AutomationJobSavedControlState {
  readonly status: AutomationJobStatus;
  readonly control: AutomationJobRecord['control']['kind'];
  readonly pinned: boolean;
  readonly notBeforeAt: number | null;
  readonly updatedAt: number;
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

export function automationJobSavedControlState(job: AutomationJobRecord): AutomationJobSavedControlState {
  return { status: job.status, control: job.control.kind, pinned: job.pinned,
    notBeforeAt: job.notBeforeAt ?? null, updatedAt: job.updatedAt };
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
  return { command, phase: 'acknowledged',
    text: automationJobControlReturnedText(command, automationJobSavedControlState(result.job)) };
}
