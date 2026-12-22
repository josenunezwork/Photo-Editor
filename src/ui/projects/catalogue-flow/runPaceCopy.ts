import { countNoun } from '@/lib/shell/copyFormat';
import { timeLeftText } from '@/lib/shell/timeFormat';

/**
 * A live run's pace words, shared by the project band (install-precached) and the run's own view in the methods
 * dialog. They live here, not in project-methods-lazy, so the band never statically loads the methods chunk.
 */
export const RUN_PACE_COPY = {
  pace: (perMinute: number, secondsLeft: number) => `About ${countNoun(perMinute, 'photo')} a minute · ${timeLeftText(secondsLeft * 1000)}`,
  estimating: 'Working out the time left…',
  starting: 'Starting… the first photo takes longest while the on-device models load.',
  almostDone: 'Almost done.',
  stillOnNext: 'Still on the next photo…',
} as const;
