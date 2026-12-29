/** Typed words are stored after a short pause, so that a sentence is one write and not fifty. */
const PAUSE_MS = 600;
/** Someone who types on without a pause loses at most this much to a crash. */
const LONGEST_MS = 3_000;

/** How long the next save waits, when the oldest words not handed to storage yet were typed at `waitingSince`. */
export function typedWordsSaveDelay(waitingSince: number): number {
  return Math.max(0, Math.min(PAUSE_MS, waitingSince + LONGEST_MS - Date.now()));
}
