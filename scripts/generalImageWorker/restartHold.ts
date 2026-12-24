/**
 * Whether the app may restart this engine by itself, for a choice changed on the Power screen. Only the engine knows what
 * is open: work can come from any window, and a Method, a set or a batch is not a task on Ask's panel.
 *
 * A yes also closes the door: new work is refused for `RESTART_HOLD_MS`, so nothing can be sent, and paid for, between
 * the answer and the stop that follows it. If no stop comes the hold runs out and the engine serves again.
 */
export const RESTART_HOLD_PATH = '/v1/restart-hold';
export const RESTART_HOLD_MS = 15_000;
/**
 * How long after its last request the engine still counts as in use. A batch or a Method works on the device between two
 * requests, and in that gap the engine holds nothing that would show it.
 */
export const RESTART_QUIET_MS = 5 * 60_000;

/** Everything a stop would end or wait for. Each is a count, and any of them above zero is a no. */
export interface OpenEngineWork {
  /** Requests being served, a Method being written included. */
  readonly requests: number;
  /** Tasks with a live grant, one waiting for the person's answer included. */
  readonly tasks: number;
  /** Tasks being admitted or cleaned up. */
  readonly settlingTasks: number;
  readonly sets: number;
  /** Paid calls that were sent and have not reported their cost, even if nobody waits for the picture. */
  readonly paidCalls: number;
}

export function createRestartHold(openWork: () => OpenEngineWork, now: () => number = () => Date.now()) {
  let lastRequest = null as number | null;
  let heldUntil = 0;
  return {
    /** A request for work arrived or finished. */
    used(): void { lastRequest = now(); },
    /** True while new work must be refused. */
    held: (): boolean => now() < heldUntil,
    /** Takes the hold and answers true only when nothing is open. Synchronous, so no request can come in between. */
    take(): boolean {
      const work = openWork();
      const open = work.requests + work.tasks + work.settlingTasks + work.sets + work.paidCalls;
      if (open !== 0 || (lastRequest !== null && now() - lastRequest < RESTART_QUIET_MS)) return false;
      heldUntil = now() + RESTART_HOLD_MS;
      return true;
    },
  };
}
