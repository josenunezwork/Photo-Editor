import { countNoun } from '@/lib/shell/copyFormat';
import { NO_TIME, exactTimeText, exactTimeTitle } from '@/lib/shell/timeFormat';

import type {
  AutomationJobControlCommand,
  AutomationJobSavedControlState,
} from './automationJobControlOutcomes';
import { AUTOMATION_JOBS_RESUME_SAVED_COPY } from './automationJobsCopy';

export const AUTOMATION_JOB_CONTROL_OUTCOME_COPY = {
  latestHeading: 'Latest Run Control Result',
  check: 'Check Saved State',
  checking: 'Checking Saved State…',
  checkPending: 'Reading this run’s saved state.',
  captured: 'Saved state captured by this read. It may change after the read; it does not establish what caused the saved state.',
  missing: 'This read found no saved run record.',
  corrupt: 'This read found an unreadable run record.',
  readUnavailable: 'This run’s saved state could not be read. The prior control result remains unchanged.',
  unconfirmed: 'The control result is unconfirmed. The change may have been saved before the call ended. Check Saved State before deciding what to do next.',
  cancelPending: 'Cancel requested. Its saved result is pending; a running one must reach a safe checkpoint before it can stop.',
  cancelPendingAtRead: 'The Cancel call was still pending when this read began. Its result remains unconfirmed by this read.',
  cancelUnconfirmed: 'The returned record does not show a cancelled state or a recorded Cancel request. The result remains unconfirmed. Check Saved State before deciding what to do next.',
  cancelRecorded: 'The returned record is still running and contains a Cancel request for a safe checkpoint. This return does not confirm that the run has stopped.',
  cancelSettled: 'The returned record is cancelled. This return does not establish which request cancelled it or whether earlier effects occurred.',
  cancelAfterSuccess: 'The returned record succeeded before cancellation could apply. The Cancel request is recorded; it did not prevent that completion.',
  cancelAfterFailure: 'The returned record failed before cancellation could apply. The Cancel request is recorded; it did not prevent that failure or undo earlier effects.',
  acknowledgementUnconfirmed: 'The returned record does not contain an alert acknowledgement. The acknowledgement result remains unconfirmed. Check Saved State before deciding what to do next.',
  earliestStartUnconfirmed: 'The returned record does not contain the requested earliest start. The result remains unconfirmed. Check Saved State before deciding what to do next.',
  priorUnconfirmed: 'The earlier control result remains unconfirmed; this read does not confirm that request.',
  savedHeading: 'Captured Saved State',
  status: 'Saved status',
  control: 'Pending control',
  pinned: 'Saved pin',
  startFloor: 'Start time floor',
  updated: 'Record updated',
  acknowledgement: 'Saved alert acknowledgement',
  attention: 'Unresolved attention condition',
  noAcknowledgement: 'No acknowledgement saved',
  attentionUnresolved: 'Present',
  attentionResolved: 'None awaiting acknowledgement; acknowledgement does not clear uncertainty',
  noControl: 'None',
  pauseControl: 'Pause requested',
  cancelControl: 'Cancel requested',
  pinOn: 'Pinned',
  pinOff: 'Unpinned',
  noStartFloor: 'None saved',
} as const;

export function automationJobControlPendingText(command: AutomationJobControlCommand): string {
  if (command.kind === 'cancel') return AUTOMATION_JOB_CONTROL_OUTCOME_COPY.cancelPending;
  if (command.kind === 'pause') return 'Saving the Pause request.';
  if (command.kind === 'resume') return 'Saving the Resume request.';
  if (command.kind === 'start-now') return 'Removing the queued run’s start time floor.';
  if (command.kind === 'earliest-start') return `Saving the earliest start of ${automationJobEarliestStartTime(command.requested)}.`;
  if (command.kind === 'acknowledge') return 'Saving the alert acknowledgement.';
  return command.requested ? 'Saving the pinned state.' : 'Saving the unpinned state.';
}

export function automationJobControlReturnedText(
  command: AutomationJobControlCommand,
  state: AutomationJobSavedControlState,
): string {
  if (command.kind === 'cancel') {
    if (state.status === 'cancelled') return AUTOMATION_JOB_CONTROL_OUTCOME_COPY.cancelSettled;
    if (state.control === 'cancel') {
      if (state.status === 'running') return AUTOMATION_JOB_CONTROL_OUTCOME_COPY.cancelRecorded;
      if (state.status === 'succeeded') return AUTOMATION_JOB_CONTROL_OUTCOME_COPY.cancelAfterSuccess;
      if (state.status === 'failed') return AUTOMATION_JOB_CONTROL_OUTCOME_COPY.cancelAfterFailure;
    }
    return AUTOMATION_JOB_CONTROL_OUTCOME_COPY.cancelUnconfirmed;
  }
  if (command.kind === 'resume') return AUTOMATION_JOBS_RESUME_SAVED_COPY;
  if (command.kind === 'earliest-start') return state.notBeforeAt === command.requested
    ? `The returned record contains an earliest start of ${automationJobEarliestStartTime(command.requested)}. ${command.requested <= Date.now()
      ? 'That time has already passed; it no longer delays execution.'
      : 'This is a start time floor; saving it does not start execution.'} Another tab may change the saved state. Check Saved State to inspect it again.`
    : AUTOMATION_JOB_CONTROL_OUTCOME_COPY.earliestStartUnconfirmed;
  if (command.kind === 'acknowledge') return state.attentionReviewedAt !== null
    ? `The returned record contains an alert acknowledgement saved at ${automationJobSavedStateTime(state.attentionReviewedAt)}. Acknowledgement does not change execution or uncertainty evidence.`
    : AUTOMATION_JOB_CONTROL_OUTCOME_COPY.acknowledgementUnconfirmed;
  if (command.kind === 'pin') return state.pinned
    ? 'The returned record is pinned; local retention protects it.'
    : 'The returned record is unpinned; normal local retention applies.';
  if (command.kind === 'start-now') return state.notBeforeAt === null
    ? 'The returned record has no start time floor. The queued run may start when the local runner next checks.'
    : 'The returned record still has a start time floor. Check Saved State before trying again.';
  if (state.control === 'cancel') return 'Cancellation already owns control in the returned record; this Pause request did not replace it.';
  if (state.status === 'paused') return 'Paused.';
  if (state.control === 'pause') return 'Pausing after this photo.';
  return 'The returned record does not show a paused state or a pending Pause request. Check Saved State before trying again.';
}

export function automationJobControlRefusalText(status: 'missing' | 'corrupt' | 'fenced' | 'invalid-transition'): string {
  if (status === 'missing') return 'This run no longer exists. Refresh Activity.';
  if (status === 'corrupt') return 'This run cannot be safely changed because its local record is unreadable.';
  if (status === 'fenced') return 'Another runner now owns this run. Refresh Activity before trying again.';
  return 'That action is no longer safe for this run. Review its current state.';
}

export function automationJobSavedStateTime(value: number): string {
  return exactTimeText(value);
}

export function automationJobEarliestStartTime(value: number): string {
  if (exactTimeTitle(value) === undefined) return NO_TIME;
  return new Date(value).toLocaleString(undefined, {
    year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit',
    second: '2-digit', timeZoneName: 'longOffset', hour12: false,
  });
}

export function automationJobControlAnnouncement(jobName: string, text: string): string {
  return `“${jobName}”: ${text}`;
}

export function automationJobResumeSavedAnnouncement(count: number): string {
  return count === 1 ? AUTOMATION_JOBS_RESUME_SAVED_COPY : `${countNoun(count, 'Resume request')} saved.`;
}

export function automationJobAlertAcknowledgementAnnouncement(count: number, singleAnnouncement: string): string {
  return count === 1 ? singleAnnouncement
    : `${countNoun(count, 'alert acknowledgement')} confirmed. Acknowledgement does not change execution or uncertainty evidence.`;
}

export function automationJobMixedControlSuccessAnnouncement(resumeSavedCount: number, alertAcknowledgedCount: number): string {
  return `${countNoun(alertAcknowledgedCount, 'alert acknowledgement')} confirmed. ${countNoun(resumeSavedCount, 'Resume request')} saved. Acknowledgement does not change execution or uncertainty evidence.`;
}
