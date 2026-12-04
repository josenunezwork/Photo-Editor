import { countNoun } from '@/lib/shell/copyFormat';
import { PROJECT_RUN_STATUS_COPY } from '@/ui/projects/projectRunStatusCopy';

export const PROJECT_METHOD_RUN_CONTROL_COPY = {
  pause: 'Pause',
  pausing: 'Pausing…',
  paused: PROJECT_RUN_STATUS_COPY.paused,
  resume: 'Resume',
  checkingSources: 'Checking remaining photos…',
  resuming: 'Resuming…',
  cancelRun: 'Cancel Run',
  cancelling: 'Cancelling…',
  pausedProgress: (done: number, total: number, waiting: number) =>
    `Paused. ${done} of ${countNoun(total, 'photo')} prepared or checked. ${countNoun(waiting, 'photo')} waiting.`,
  invalidTransition: 'This run can’t accept that request right now.',
  lockUnavailable: 'The editor couldn’t reserve access to resume this run. Try again in a moment.',
  attemptLimit: 'This run has reached its resume limit.',
  unavailableSource: 'A remaining photo couldn’t be read. Re-grant each original file and review this automation again before queueing it.',
  unconfirmed: 'The editor couldn’t confirm the request. Check the run status before trying again.',
};
