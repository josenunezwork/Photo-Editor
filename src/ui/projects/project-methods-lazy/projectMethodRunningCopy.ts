import { countNoun } from '@/lib/shell/copyFormat';
import { RUN_PACE_COPY } from '@/ui/projects/catalogue-flow/runPaceCopy';

export const PROJECT_METHOD_RUNNING_COPY = {
  progressLabel: 'Photos prepared or checked',
  progressCount: (completed: number, total: number) => `${completed} of ${total}`,
  ...RUN_PACE_COPY,
  ready: (count: number) => `Ready (${count})`,
  needsCheck: (count: number) => `Need a check (${count})`,
  settled: (count: number) => `Kept or set aside (${count})`,
  retried: (count: number) => `Retried (${count})`,
  reasonsLead: 'Why photos need a check so far:',
  reason: (title: string, count: number) => `${title} (${count})`,
  walkAway: 'Safe to switch tabs or run in the background. Keep this browser tab open until the run finishes.',
  notifyMe: 'Notify Me When It Finishes',
  notifyOn: 'You will get a notice when the run finishes.',
  notifyUnavailable: 'This browser will not send notices from this site, so check back here.',
  recentHeading: 'Just finished',
  makingHeading: 'Being made',
  making: (titles: readonly string[]) => titles.length === 1 ? `Making ${titles[0]}` : `Making ${countNoun(titles.length, 'photo')}`,
  slotMaking: (title: string) => `${title} · Being made`,
  slotReady: (title: string) => `${title} · Ready`,
  slotHeld: (title: string) => `${title} · Needs a check`,
  runInBackground: 'Run in Background',
  watchHere: 'Watch Here',
} as const;
