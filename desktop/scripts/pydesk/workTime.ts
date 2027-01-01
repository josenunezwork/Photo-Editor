/** Time that counts as work. Where more wants to run than this Mac has cores, a second gives each only a share of itself: whoever waits behind other programs is not late. */
import { availableParallelism, loadavg } from 'node:os';

/** So often it is asked how crowded the Mac is. */
const LOOK_MS = 1000;
/** Whatever hangs ends by the clock, too: however crowded the Mac is, a limit is over after twice its time. */
const LEAST = 0.5;

const shareNow = (): number => Math.min(1, Math.max(LEAST, availableParallelism() / Math.max(1, loadavg()[0]!)));

/** Calls `onOver` once so many milliseconds of work have gone by; what it gives back stops that. It keeps no process alive. */
export function afterWork(ms: number, onOver: () => void, share = shareNow): () => void {
  let left = ms, timer: ReturnType<typeof setTimeout> | undefined;
  const look = (): void => {
    const wait = Math.max(1, Math.min(LOOK_MS, left)), from = performance.now();
    timer = setTimeout(() => {
      // What this process did itself in the meantime, or slept through with the Mac, is not the time of whoever it waits for.
      left -= Math.min(performance.now() - from, 2 * wait) * share();
      if (left >= 1) look(); else onOver();
    }, wait);
    timer.unref();
  };
  look();
  return () => { clearTimeout(timer); };
}
