import { countNoun } from '@/lib/shell/copyFormat';

const timeLeft = (seconds: number) => seconds < 60 ? `about ${Math.max(1, Math.round(seconds))} s left`
  : `about ${Math.round(seconds / 60)} min left`;

/**
 * A live run's pace words, shared by the project band (install-precached) and the run's own view in the methods
 * dialog. They live here, not in project-methods-lazy, so the band never statically loads the methods chunk.
 */
export const RUN_PACE_COPY = {
  pace: (perMinute: number, secondsLeft: number) => `About ${countNoun(perMinute, 'photo')} a minute · ${timeLeft(secondsLeft)}`,
  estimating: 'Working out the time left…',
  starting: 'Starting… the first photo takes longest while the on-device models load.',
  almostDone: 'Almost done.',
  stillOnNext: 'Still on the next photo…',
} as const;
