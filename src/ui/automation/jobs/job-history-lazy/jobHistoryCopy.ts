import type { AutomationJobEventPayload } from '@/lib/automation/project/jobs/types';
import { storedRunReason } from '@/ui/automation/jobs/storedRunReason';
import { arrowText, countNoun } from '@/lib/shell/copyFormat';
import { exactTimeText } from '@/lib/shell/timeFormat';

export const JOB_HISTORY_COPY = Object.freeze({
  title: 'Run History',
  description: 'Review recorded attempts and events saved on this device. This view does not confirm whether resuming is safe or whether exported files reached disk.',
  attempts: 'Attempts', phases: 'Current Steps', events: 'Recorded Events',
  attemptsHelp: 'Attempts appear in the order they ran. An interrupted attempt can mean a requested pause; open Details to read its reason as saved.',
  phasesHelp: 'Shows the latest recorded steps for this run, not separate steps per attempt. Resuming can reset step progress.',
  eventsHelp: 'Recorded events are a summary of notable moments and sampled progress. Events are not tied to individual attempts, and run details and events are read separately.',
  loadEvents: 'Load Recorded Events', refresh: 'Refresh', close: 'Close',
  reading: 'Reading saved details… Previous details, if shown, remain visible until each read finishes.',
  changed: 'This run changed since it was loaded or is no longer in Activity. Choose Refresh to load the latest saved details.',
  missing: 'This run could not be found. Any previously loaded details remain visible.',
  unreadable: 'The saved run record could not be read. Any previously loaded details remain visible.',
  unsupported: 'The saved record is no longer a project run. Any previously loaded details remain visible.',
  jobFailed: 'Could not read the saved run details. Any previously loaded details remain visible.',
  eventsFailed: 'Could not read the recorded events. Any previously loaded events remain visible.',
  noAttempts: 'No attempts are recorded yet. A queued run may not have started.',
  noPhases: 'No steps are recorded yet.',
  noEvents: 'No readable events are recorded here. This does not prove that no work or control request occurred.',
  eventsNotRequested: 'Recorded events have not been loaded yet. Choose Load Recorded Events to read them.',
  shortened: 'Some text in this row is shortened; the omitted text is not displayed.',
  noReason: 'No reason recorded', noStart: 'Not started', noEnd: 'No end recorded',
  reason: 'Reason', started: 'Started', ended: 'Ended',
  previous: 'Previous Page', next: 'Next Page',
});

export function jobHistoryStatus(status: string): string {
  switch (status) {
    case 'queued': return 'Queued'; case 'running': return 'Running'; case 'paused': return 'Paused';
    case 'interrupted': return 'Interrupted'; case 'succeeded': return 'Succeeded'; case 'failed': return 'Failed';
    case 'cancelled': return 'Cancelled'; case 'pending': return 'Pending'; case 'uncertain': return 'Uncertain';
    case 'skipped': return 'Skipped'; default: return status;
  }
}

export function jobHistoryEventLabel(type: AutomationJobEventPayload['type']): string {
  switch (type) {
    case 'lifecycle': return 'Lifecycle'; case 'control': return 'Control'; case 'progress': return 'Progress';
    case 'warning': return 'Warning'; case 'error': return 'Error'; case 'info': return 'Information';
  }
}

export function jobHistoryEventMessage(payload: AutomationJobEventPayload, maxText: number): string {
  switch (payload.type) {
    case 'lifecycle': return arrowText(payload.from === null ? 'No prior state recorded' : jobHistoryStatus(payload.from), jobHistoryStatus(payload.to));
    case 'control': return `Recorded ${payload.request} request. Requested by: ${payload.requestedBy.slice(0, maxText)}`;
    case 'progress': return `${payload.completed.toLocaleString()} / ${payload.total.toLocaleString()} · ${storedRunReason(payload.message, 'note').text.slice(0, maxText)}${payload.stepId === null ? '' : ` · Phase ID: ${payload.stepId.slice(0, maxText)}`}`;
    default: return storedRunReason(payload.message, payload.type === 'error' ? 'run' : 'note').text.slice(0, maxText);
  }
}

export function jobHistoryTime(time: number): string {
  return exactTimeText(time, { seconds: true });
}

export function jobHistoryCapture(kind: 'job' | 'events', time: number): string {
  return `${kind === 'job' ? 'Run' : 'Events'} captured ${jobHistoryTime(time)}.`;
}
export function jobHistoryAttempt(number: number): string { return `Attempt ${number.toLocaleString()}`; }
export function jobHistoryPhase(ordinal: number, label: string): string { return `Step ${(ordinal + 1).toLocaleString()} · ${label}`; }
export function jobHistoryEvent(sequence: number): string { return `Sequence ${sequence.toLocaleString()}`; }
export function jobHistoryOmitted(count: number, noun: string): string {
  return `${countNoun(count, noun)} hidden by the display limit, so this list is incomplete.`;
}
export function jobHistoryUnreadable(count: number): string {
  return `${countNoun(count, 'unreadable event', 'unreadable events')} could not be shown.`;
}
export function jobHistoryPage(page: number, pages: number, rows: number): string {
  return `Page ${(page + 1).toLocaleString()} of ${pages.toLocaleString()} · ${countNoun(rows, 'entry', 'entries')}`;
}
