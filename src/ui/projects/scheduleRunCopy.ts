import type { ScheduledRunState } from '@/lib/automation/project/schedule/runSchedule';
import { countNoun } from '@/lib/shell/copyFormat';

// Words for the project page's schedule dialog (desktop app only).
export const SCHEDULE_RUN_COPY = {
  launch: 'Schedule…',
  launchScheduled: (count: number) => `Scheduled (${count})`,
  title: 'Schedule a run',
  subtitle: (projectName: string, photoCount: number): string =>
    photoCount > 0
      ? `${projectName} · ${countNoun(photoCount, 'photo')} · runs locally`
      : 'Runs a saved Look locally while the app is open',
  close: 'Close schedule dialog',
  cancel: 'Close',
  done: 'Done',
  openLooks: 'Open Looks…',
  retry: 'Try Again',
  loadingLooks: 'Loading saved Looks…',
  look: 'Look',
  noLooks: 'Save a Look for this project before scheduling a run.',
  looksUnavailable: 'Saved Looks could not be read. Try again.',
  whenHeading: 'When to run',
  when: 'Start at',
  presetTonight: 'Tonight',
  presetTomorrow: 'Tomorrow',
  presetCustom: 'Custom…',
  presetTomorrowHint: (time: string) => `Morning · ${time}`,
  presetNextHint: (time: string) => `Next · ${time}`,
  presetCustomHint: 'Pick date & time',
  chooseLook: 'Choose a saved Look first.',
  timeInvalid: 'Choose a day and time.',
  timePast: 'Choose a time that has not passed.',
  catchUp: 'Run when the app next opens if missed',
  openAtLogin: 'Open app when I log in to this Mac',
  openAtLoginFailed: 'The Mac would not change that setting.',
  schedule: 'Schedule Run',
  saveFailed: 'The schedule could not be saved. Try again.',
  cancelRun: 'Cancel Run',
  cancelRunLabel: (look: string, when: string) => `Cancel the ${look} run at ${when}`,
  scheduledHeading: 'Scheduled',
  none: 'Nothing is scheduled.',
  savedLookFallback: 'Saved Look',
  detailsSummary: 'How scheduled runs work',
  detailLocalLabel: 'Photos stay on this device',
  detailLocalValue: 'Nothing uploaded',
  detailOpenLabel: 'App stays open at run time',
  detailOpenValue: 'Or use catch-up',
  detailScopeLabel: 'Applies to every photo',
  detailScopeValue: (photoCount: number): string =>
    photoCount > 0 ? countNoun(photoCount, 'photo') : 'Current project',
  supportIdsHeading: 'Schedule references',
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
