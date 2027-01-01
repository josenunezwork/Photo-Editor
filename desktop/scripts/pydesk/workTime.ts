/** Time that counts as work. Where more wants to run than this Mac has cores, a second gives each only a share of itself: whoever waits behind other programs is not late. */
import { availableParallelism, loadavg } from 'node:os';

/** So often it is asked how crowded the Mac is. */
const LOOK_MS = 1000;
/** What is stuck on a crowded Mac ends all the same, at most four times as late. */
const LEAST = 0.25;

const shareNow = (): number => Math.min(1, Math.max(LEAST, availableParallelism() / Math.max(1, loadavg()[0]!)));

/** Calls `onOver` once so many milliseconds of work have gone by; what it gives back stops that. It keeps no process alive. */
export function afterWork(ms: number, onOver: () => void, share = shareNow): () => void {
  let left = ms, timer: ReturnType<typeof setTimeout> | undefined;
  const look = (): void => {
    const wait = Math.max(1, Math.min(LOOK_MS, left)), from = performance.now();
    timer = setTimeout(() => {
      // After a pause of the whole process, as when the Mac slept, no more than twice the wait counts.
      left -= Math.min(performance.now() - from, 2 * wait) * share();
      if (left >= 1) look(); else onOver();
    }, wait);
    timer.unref();
  };
  look();
  return () => { clearTimeout(timer); };
}
