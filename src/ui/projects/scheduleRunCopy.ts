import type { ScheduledRunState } from '@/lib/automation/project/schedule/runSchedule';

// Words for the project page's schedule dialog (desktop app only).
export const SCHEDULE_RUN_COPY = {
  launch: 'Schedule…',
  launchScheduled: (count: number) => `Scheduled (${count})`,
  title: 'Schedule a run',
  intro: 'Run a saved Look on every photo in this project at a time you choose. The app has to be open at that time. Photos stay on this device, and nothing is sent anywhere.',
  look: 'Look',
  noLooks: 'Save a Look for this project first.',
  looksUnavailable: 'Saved Looks could not be read. Try again.',
  when: 'Start at',
  chooseLook: 'Choose a saved Look first.',
  timeInvalid: 'Choose a day and time.',
  timePast: 'Choose a time that has not passed.',
  catchUp: 'Run it when the app next opens if it was closed at that time',
  openAtLogin: 'Open the app when I log in to this Mac',
  openAtLoginFailed: 'The Mac would not change that setting.',
  schedule: 'Schedule Run',
  saveFailed: 'The schedule could not be saved. Try again.',
  cancelRun: 'Cancel Run',
  cancelRunLabel: (look: string, when: string) => `Cancel the ${look} run at ${when}`,
  scheduledHeading: 'Scheduled',
  none: 'Nothing is scheduled.',
  row: (look: string, when: string, state: ScheduledRunState): string => `${look} · ${when} · ${SCHEDULE_RUN_COPY.state(state)}`,
  state: (state: ScheduledRunState): string => {
    switch (state) {
      case 'waiting': return 'waiting';
      case 'starting': return 'starting';
      case 'started': return 'started';
      case 'missed': return 'missed: the app was closed';
      case 'interrupted': return 'may not have started: the app closed';
      default: return 'could not start';
    }
  },
} as const;
