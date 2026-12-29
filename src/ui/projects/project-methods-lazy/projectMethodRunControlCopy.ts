import { APP_SHORT_NAME } from '@/lib/brand';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { PROJECT_RUN_STATUS_COPY } from '@/ui/projects/projectRunStatusCopy';

export type ProjectMethodUnreadableSource = { readonly title: string; readonly state: 'missing' | 'no-access' | 'replaced' | 'unreadable' };

const NAMED = 3;

/** "1 photo is missing: A (moved or deleted). 2 photos need access again: B, C". */
function unreadableSummary(sources: readonly ProjectMethodUnreadableSource[]): string {
  const part = (state: ProjectMethodUnreadableSource['state'], say: (count: number) => string, after = '') => {
    const titles = sources.filter(source => source.state === state).map(source => source.title);
    if (!titles.length) return [];
    const more = titles.length - NAMED;
    return [`${countNoun(titles.length, 'photo')} ${say(titles.length)}: ${titles.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}${after}`];
  };
  return [
    ...part('missing', count => count === 1 ? 'is missing' : 'are missing', ' (moved or deleted)'),
    ...part('no-access', count => count === 1 ? 'needs access again' : 'need access again'),
    ...part('replaced', count => count === 1 ? 'has another file now' : 'have other files now', ' (replaced after they were added)'),
    ...part('unreadable', () => 'couldn’t be read'),
  ].join('. ');
}

export const PROJECT_METHOD_RUN_CONTROL_COPY = {
  pause: 'Pause',
  pausing: 'Pausing…',
  paused: PROJECT_RUN_STATUS_COPY.paused,
  resume: 'Resume',
  checkingSources: (done: number, total: number) =>
    total <= 10 ? 'Checking remaining photos…' : `Checking ${countText(done)} of ${countNoun(total, 'remaining photo')}…`,
  /** After the live progress line once one photo has been in a worker for a while. */
  stillWorking: (photo: string) => `Still working on ${photo}…`,
  resuming: 'Resuming…',
  cancelRun: 'Stop Run',
  cancelling: 'Stopping…',
  pausedProgress: (done: number, total: number, waiting: number) =>
    `Paused. ${countText(done)} of ${countNoun(total, 'photo')} prepared or checked. ${countNoun(waiting, 'photo')} waiting.`,
  invalidTransition: 'This run can’t accept that request right now.',
  lockUnavailable: 'The editor couldn’t reserve access to resume this run. Try again in a moment.',
  attemptLimit: 'This run has reached its resume limit.',
  /** After the progress line when a run paused itself because prepared results filled their room. */
  storageHold: 'Stopped because prepared results filled the room on this device. Free space, then Resume.',
  stoppedResumable: (done: number, total: number, remaining: number) =>
    `Stopped when the tab closed after ${done} of ${total}. Resume to prepare the remaining ${remaining}.`,
  unavailableSource: 'A remaining photo changed, left this project or isn’t on this device. Run the look again to continue.',
  resumedWithUnreadable: (sources: readonly ProjectMethodUnreadableSource[]) => `Resumed. ${unreadableSummary(sources)}.`,
  noneReadable: (sources: readonly ProjectMethodUnreadableSource[]) => `None of the remaining photos can be read. ${unreadableSummary(sources)}.`,
  lostAccess: `${APP_SHORT_NAME} lost access to the folder. Grant access to resume.`,
  grantAccess: 'Grant Access…',
  unconfirmed: 'The editor couldn’t confirm the request. Check the run status before trying again.',
};
