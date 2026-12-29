/** Ctrl+C or SIGTERM during `catalogue:release`: says what is kept and how to go on, then the process ends by that signal, as it would without this. */
import { writeSync } from 'node:fs';

const SIGNALS = ['SIGINT', 'SIGTERM'] as const;

/** Where the release is. Prepare and Method each save a photo as soon as it is done. */
export interface ReleasePlace { stage: string; done: number; count: number }

export function stopText(place: ReleasePlace | null): string {
  return 'Stopped by you. Finished photos are saved. Run the same command again to go on.\n'
    + (place ? `  ${place.stage} had finished ${place.done} of ${place.count} photos.\n` : '');
}

/** Returns what takes the listeners away again. */
export function sayWhenStopped(place: () => ReleasePlace | null): () => void {
  const listeners = SIGNALS.map(signal => [signal, () => {
    quiet();
    // Written at once: the process ends before a stream would be emptied.
    try { writeSync(2, stopText(place())); } catch { /* Nobody reads it. */ }
    // A browser of this process closes itself and then ends the process on the same signal.
    if (!process.listenerCount(signal)) process.kill(process.pid, signal);
  }] as const);
  const quiet = () => { for (const [signal, listener] of listeners) process.off(signal, listener); };
  for (const [signal, listener] of listeners) process.prependListener(signal, listener);
  return quiet;
}
