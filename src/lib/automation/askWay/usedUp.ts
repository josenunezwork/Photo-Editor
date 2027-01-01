import { upcomingTimeText } from '@/lib/shell/timeFormat';

export const USED_UP = 'Your Claude plan is used up';
/** A Claude plan with nothing left, and when it starts again where Claude said so. */
export const usedUpWords = (until: number | null | undefined, now = Date.now()): string => (typeof until === 'number' && until > now
  ? `${USED_UP}. It starts again at ${upcomingTimeText(until, now)}.` : `${USED_UP} for now. It starts again by itself.`);
export const KEY_GOES_ON = 'With an API key Ask can go on: add one under Power in Preferences.';
