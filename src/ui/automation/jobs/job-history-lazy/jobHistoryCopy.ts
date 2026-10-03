import type { AutomationJobEventPayload } from '@/lib/automation/project/jobs/types';
import { arrowText, countNoun } from '@/lib/shell/copyFormat';

export const JOB_HISTORY_COPY = Object.freeze({
  title: 'Batch History',
  description: 'Inspect recorded local evidence. This review does not certify safe Resume or prove exported files reached disk.',
  attempts: 'Attempts', phases: 'Current Execution Phases', events: 'Recorded Events',
  attemptsHelp: 'Attempts appear in their stored order. An interrupted attempt can represent a requested pause; its recorded reason is shown without classifying it as a crash.',
  phasesHelp: 'These are current captured phases, not phases from each attempt. Resume can reset phase state.',
  eventsHelp: 'Recorded events are sparse and progress may be sampled. Events have no attempt identifiers, so they cannot be assigned to attempts. Job and event reads are separate snapshots, not an atomic timeline.',
  loadEvents: 'Load Recorded Events', refresh: 'Refresh', returnToJobs: 'Return to Jobs', close: 'Close Batch History',
  reading: 'Reading recorded evidence… Previous captures, if shown, remain unchanged until each read succeeds.',
  changed: 'The live Jobs row differs from this job capture or is no longer available. This is advisory only; use Refresh to request new evidence.',
  missing: 'The job was not found. Any previous job capture remains visible.',
  unreadable: 'The stored job could not be read as a valid job. Any previous job capture remains visible.',
  unsupported: 'The saved record is no longer the requested project batch. Any previous job capture remains visible.',
  jobFailed: 'The job read failed. Any previous job capture remains visible.',
  eventsFailed: 'The recorded-event read failed. Any previous event capture remains visible.',
  noAttempts: 'No attempts are recorded in this capture. A queued job may not have started.',
  noPhases: 'No current execution phases are recorded in this capture.',
  noEvents: 'No readable events are recorded in this capture. This does not prove that no work or control request occurred.',
  eventsNotRequested: 'Recorded events have not been requested. Loading them reads a separate local capture.',
  shortened: 'Some text in this row is shortened; the omitted text is not displayed.',
  noReason: 'No reason recorded', noStart: 'Not started', noEnd: 'No end recorded',
  invalidTime: 'Recorded time cannot be displayed',
  reason: 'Recorded Reason', started: 'Started', ended: 'Ended',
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
    case 'progress': return `${payload.completed.toLocaleString()} / ${payload.total.toLocaleString()} · ${payload.message.slice(0, maxText)}${payload.stepId === null ? '' : ` · Phase ID: ${payload.stepId.slice(0, maxText)}`}`;
    default: return payload.message.slice(0, maxText);
  }
}

export function jobHistoryTime(time: number): string {
  const date = new Date(time);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : JOB_HISTORY_COPY.invalidTime;
}

export function jobHistoryCapture(kind: 'job' | 'events', time: number): string {
  return `${kind === 'job' ? 'Job' : 'Events'} captured ${jobHistoryTime(time)}.`;
}
export function jobHistoryAttempt(number: number): string { return `Attempt ${number.toLocaleString()}`; }
export function jobHistoryPhase(ordinal: number, label: string): string { return `Phase ${(ordinal + 1).toLocaleString()} · ${label}`; }
export function jobHistoryEvent(sequence: number): string { return `Sequence ${sequence.toLocaleString()}`; }
export function jobHistoryOmitted(count: number, noun: string): string {
  return `${countNoun(count, noun)} omitted by this review’s display limit. This evidence is incomplete.`;
}
export function jobHistoryUnreadable(count: number): string {
  return `${countNoun(count, 'unreadable event entry', 'unreadable event entries')} excluded from this event capture.`;
}
export function jobHistoryPage(page: number, pages: number, rows: number): string {
  return `Page ${(page + 1).toLocaleString()} of ${pages.toLocaleString()} · ${countNoun(rows, 'retained row')}`;
}
