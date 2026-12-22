import { onTestFinished, vi } from 'vitest';

/** Real event-loop turns after a jump: finishes IndexedDB and import work that a fired timer started. */
const SETTLE_TURNS = 10;

/**
 * For a test that must let a product delay pass (a debounce, a tooltip rest, "nothing happens on its own"). Call it
 * first in the test or in `beforeEach`: a timer made earlier is real, and `passTime` does not reach it.
 *
 * The clock still runs by itself at real speed, so `waitFor`, user-event and the product need no changes.
 * Microtasks and `setImmediate` stay real. Real timers come back when the test ends.
 */
export function skippableClock(): void {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    shouldAdvanceTime: true,
    advanceTimeDelta: 5,
  });
  onTestFinished(() => { vi.useRealTimers(); });
}

/**
 * Moves a `skippableClock` `ms` ahead at once: every timer due in that time fires, in order, as in a real wait.
 * Throws without one, so a forgotten clock cannot turn "nothing happened" into an empty check.
 */
export async function passTime(ms: number): Promise<void> {
  if (!vi.isFakeTimers()) throw new Error('passTime needs skippableClock() at the start of the test.');
  await vi.advanceTimersByTimeAsync(ms);
  for (let turn = 0; turn < SETTLE_TURNS; turn += 1) await new Promise<void>((resolve) => { setImmediate(resolve); });
}
