import { countNoun, countText } from '@/lib/shell/copyFormat';

export const AUTOMATION_CURRENT_RUN_TITLE = 'This Run';

export const AUTOMATION_CURRENT_RUN_STALE_COPY =
  'Activity could not refresh. The status and any progress shown here are the last known local values and may be out of date. Open Activity and choose Refresh to check the saved record.';

export const AUTOMATION_CURRENT_RUN_COPY = {
  loading: 'Loading this run…',
  missing: 'This run isn’t in the Activity list. Open Activity and choose Refresh. If it still isn’t there, its record is gone from this device.',
  error: 'Activity couldn’t load its saved records. Open Activity and choose Refresh to check this run.',
  controls: 'Pause, resume or cancel it in Activity.',
  stopped: 'Open Activity to see why it stopped and what you can do.',
  waiting: 'Counts appear once the first photo is done.',
  progress: (run: { readonly completed: number; readonly total: number; readonly skipped: number; readonly exported: number }) => [
    `${countText(run.completed)} of ${countNoun(run.total, 'photo')} done`,
    ...(run.skipped > 0 ? [`${run.skipped} skipped`] : []),
    ...(run.exported > 0 ? [`${countNoun(run.exported, 'file')} exported`] : []),
  ].join(' · '),
} as const;
