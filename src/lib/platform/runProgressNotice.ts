import { getPlatformHost, type PlatformNotifySection } from '@/lib/platform/host/platformHost';

/**
 * Run progress for the desktop app's Dock badge and menu-bar item. A long run in a hidden window shows
 * nothing else, so the desktop host's `notify.progress` carries the counts there. Counts only: no file or
 * project name is ever sent. In a browser there is no notify section, and every call here does nothing.
 */

export interface RunProgressCounts {
  readonly done: number;
  readonly total: number;
  /** Photos held for a person's check. */
  readonly held: number;
}

/** The most often progress is sent to the shell. */
export const RUN_PROGRESS_MIN_INTERVAL_MS = 1000;

export interface RunProgressReporterEnvironment {
  /** The host's notify section, read at each send; defaults to the installed platform host's. */
  readonly notify?: () => PlatformNotifySection | null;
  readonly now?: () => number;
  readonly setTimer?: (run: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export interface RunProgressReporter {
  /** A count, or `null` when no run works here: `null` clears at once, a count is sent at most once a second. */
  report(counts: RunProgressCounts | null): void;
  /** Clears whatever is shown. Safe to call more than once. */
  dispose(): void;
}

/** Whole, ordered counts the shell's contract accepts: done and held never exceed total. */
export function normalizeRunProgress(counts: RunProgressCounts): RunProgressCounts | null {
  const whole = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0);
  const total = whole(counts.total);
  if (total === 0) return null;
  return { done: Math.min(whole(counts.done), total), total, held: Math.min(whole(counts.held), total) };
}

/**
 * What each reporter on the platform host shows now. The Dock has one badge and one bar, so work going on side by side
 * (a run and an export) is shown as one sum, and the end of one leaves the other's counts there.
 */
const shownOnHost = new Map<object, RunProgressCounts>();

function sumOnHost(): RunProgressCounts | null {
  let sum = null as RunProgressCounts | null;
  for (const { done, held, total } of shownOnHost.values()) {
    sum = { done: (sum?.done ?? 0) + done, held: (sum?.held ?? 0) + held, total: (sum?.total ?? 0) + total };
  }
  return sum;
}

export function createRunProgressReporter(environment: RunProgressReporterEnvironment = {}): RunProgressReporter {
  const notify = environment.notify ?? (() => getPlatformHost().notify);
  const now = environment.now ?? (() => Date.now());
  const setTimer = environment.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = environment.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let lastSentAt = null as number | null;
  let pending = null as RunProgressCounts | null;
  let timer = null as unknown;
  let shown = false;
  const self = {};

  const send = (own: RunProgressCounts | null): void => {
    let value = own;
    if (!environment.notify) {
      if (own) shownOnHost.set(self, own);
      else shownOnHost.delete(self);
      value = sumOnHost();
    }
    const section = notify();
    if (section === null) return;
    try {
      void section.progress(value).catch(() => undefined);
    } catch {
      // A shell that refuses leaves the run exactly as it was.
    }
  };
  const cancelTimer = (): void => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const flush = (): void => {
    timer = null;
    const value = pending;
    pending = null;
    if (value === null) return;
    lastSentAt = now();
    shown = true;
    send(value);
  };
  const clear = (): void => {
    cancelTimer();
    pending = null;
    lastSentAt = null;
    if (!shown) return;
    shown = false;
    send(null);
  };

  return {
    report(counts) {
      if (counts === null) { clear(); return; }
      const value = normalizeRunProgress(counts);
      if (value === null) { clear(); return; }
      pending = value;
      const wait = lastSentAt === null ? 0 : lastSentAt + RUN_PROGRESS_MIN_INTERVAL_MS - now();
      if (wait <= 0) { cancelTimer(); flush(); return; }
      if (timer === null) timer = setTimer(flush, wait);
    },
    dispose: clear,
  };
}
