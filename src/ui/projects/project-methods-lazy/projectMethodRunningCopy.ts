import { countNoun } from '@/lib/shell/copyFormat';

const timeLeft = (seconds: number) => seconds < 60 ? `about ${Math.max(1, Math.round(seconds))} s left`
  : `about ${Math.round(seconds / 60)} min left`;

export const PROJECT_METHOD_RUNNING_COPY = {
  progressLabel: 'Photos prepared or checked',
  progressCount: (completed: number, total: number) => `${completed} of ${total}`,
  pace: (perMinute: number, secondsLeft: number) => `About ${countNoun(perMinute, 'photo')} a minute · ${timeLeft(secondsLeft)}`,
  estimating: 'Working out the time left…',
  starting: 'Starting… the first photo takes longest while the on-device models load.',
  almostDone: 'Almost done.',
  stillOnNext: 'Still on the next photo…',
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
  recentHeading: 'Just prepared',
  makingHeading: 'Being made',
  making: (titles: readonly string[]) => titles.length === 1 ? `Making ${titles[0]}` : `Making ${countNoun(titles.length, 'photo')}`,
  slotMaking: (title: string) => `${title} · Being made`,
  slotReady: (title: string) => `${title} · Ready`,
  slotHeld: (title: string) => `${title} · Needs a check`,
  runInBackground: 'Run in Background',
  watchHere: 'Watch Here',
} as const;
