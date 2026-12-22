import type { ScheduledRunState } from '@/lib/automation/project/schedule/runSchedule';

// Words for the project page's schedule dialog (desktop app only).
export const SCHEDULE_RUN_COPY = {
  launch: 'Schedule…',
  launchScheduled: (count: number) => `Scheduled (${count})`,
  title: 'Schedule a run',
  /** The name goes last: the line is cut at its end when it does not fit. */
  subtitle: (projectName: string): string => `Runs on photos that don’t have the look yet · ${projectName}`,
  onDevice: 'Photos stay on this device. Nothing is uploaded.',
  close: 'Close schedule dialog',
  cancel: 'Close',
  openLooks: 'Open Looks…',
  retry: 'Try Again',
  loadingLooks: 'Loading saved looks…',
  look: 'Look',
  noLooks: 'Save a look for this project before scheduling a run.',
  looksUnavailable: 'Saved looks could not be read. Try again.',
  whenHeading: 'When to run',
  when: 'Start at',
  presetTonight: 'Tonight',
  /** The first card's label close to midnight, when its time falls on the next day. */
  presetTomorrowNight: 'Tomorrow Night',
  /** The time under it says morning; "Tomorrow Morning" would be cut off in a card this narrow. */
  presetTomorrow: 'Tomorrow',
  presetCustom: 'Another Time',
  presetCustomHint: 'Pick a day and time',
  chooseLook: 'Choose a saved look first.',
  timeInvalid: 'Choose a day and time.',
  timePast: 'Choose a time that has not passed.',
  closedHeading: 'If the app is closed',
  mustBeOpen: 'A run starts only while the app is open.',
  catchUp: 'Run when the app next opens if missed',
  openAtLogin: 'Open app when I log in to this Mac',
  openAtLoginFailed: 'The Mac would not change that setting.',
  schedule: 'Schedule Run',
  saveFailed: 'The schedule could not be saved. Try again.',
  cancelRun: 'Cancel Run',
  cancelRunLabel: (look: string, when: string) => `Cancel the ${look} run at ${when}`,
  scheduledHeading: 'Scheduled',
  earlierRuns: (count: number) => `Earlier runs (${count})`,
  unreadableRuns: (count: number) => (count === 1 ? 'A scheduled run couldn’t be read, so it won’t start. It’s still on this device, unchanged.'
    : `${count.toLocaleString('en-US')} scheduled runs couldn’t be read, so they won’t start. They’re still on this device, unchanged.`),
  viewInActivity: 'View in Activity',
  viewInActivityLabel: (look: string, when: string) => `View the ${look} run at ${when} in Activity`,
  savedLookFallback: 'Saved Look',
  row: (look: string, when: string, state: ScheduledRunState): string => `${look} · ${when} · ${SCHEDULE_RUN_COPY.state(state)}`,
  state: (state: ScheduledRunState): string => {
    switch (state) {
      case 'waiting': return 'Waiting';
      case 'starting': return 'Starting';
      case 'started': return 'Started';
      case 'missed': return 'Missed';
      case 'interrupted': return 'Interrupted';
      default: return 'Could not start';
    }
  },
} as const;
