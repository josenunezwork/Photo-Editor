export const RESTART_HOLD_PATH = '/v1/restart-hold';
export const RESTART_HOLD_MS = 15_000;
export const RESTART_COOLDOWN_MS = 5 * 60_000;
export const RESTART_QUIET_MS = 5 * 60_000;

export interface OpenEngineWork {
  readonly requests: number;
  readonly tasks: number;
  readonly settlingTasks: number;
  readonly sets: number;
  readonly paidCalls: number;
}

export function createRestartHold(openWork: () => OpenEngineWork, now: () => number = () => Date.now()) {
  let lastRequest = null as number | null;
  let heldFrom = null as number | null;
  const since = (from: number | null): number => (from === null ? Infinity : now() - from);
  return {
    used(): void { lastRequest = now(); },
    held: (): boolean => since(heldFrom) < RESTART_HOLD_MS,
    // Must stay synchronous so no new paid request can arrive between checking open work and acquiring the restart hold.
    take(): boolean {
      const work = openWork();
      const open = work.requests + work.tasks + work.settlingTasks + work.sets + work.paidCalls;
      if (open !== 0 || since(lastRequest) < RESTART_QUIET_MS || since(heldFrom) < RESTART_COOLDOWN_MS) return false;
      heldFrom = now();
      return true;
    },
  };
}
