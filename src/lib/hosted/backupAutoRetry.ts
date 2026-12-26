/**
 * Tries a Cloud backup again by itself while it cannot reach the service. Only projects whose backup is on and
 * whose last try failed for want of a connection are tried: a refusal (no room, too many photos) stays until the
 * person acts on it, because trying again cannot mend it. A try is the same `backupNow` the Try Again button runs,
 * so nothing new is sent and nothing is deleted or overwritten here.
 */

/** The first pause; each try that still fails doubles it, up to {@link BACKUP_RETRY_MAX_MS}. */
export const BACKUP_RETRY_FIRST_MS = 60_000;
export const BACKUP_RETRY_MAX_MS = 30 * 60_000;

/** The pause before try `attempt` (0-based): 1, 2, 4, 8, 16, then 30 minutes. */
export function backupRetryDelayMs(attempt: number): number {
  return Math.min(BACKUP_RETRY_MAX_MS, BACKUP_RETRY_FIRST_MS * 2 ** Math.min(attempt, 16));
}

export interface BackupAutoRetryDeps {
  /** Ids of projects whose backup is on and stopped for want of a connection. */
  listStopped(): readonly string[];
  /** The Try Again action; it records its own result and never throws to here. */
  retry(projectId: string): Promise<void>;
  isOnline(): boolean;
  /** Calls `onOnline` when the browser says the network is back; returns the unsubscribe. */
  watchOnline(onOnline: () => void): () => void;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface BackupAutoRetry {
  /** Call when a project's backup state may have changed: arms the next try if one is now stopped. */
  notifyChanged(): void;
  stop(): void;
}

export function startBackupAutoRetry(deps: BackupAutoRetryDeps): BackupAutoRetry {
  let attempt = 0;
  let timer: unknown = null;
  let running = false;
  let stopped = false;
  // The network came back while a pass was still waiting on a request sent before: run one more pass right after.
  let retryOnFinish = false;

  const clear = () => {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  };

  const arm = () => {
    if (stopped || running) return;
    // Checked before the armed-timer guard: once nothing is stopped (Try Again worked), a pending 30-minute pause
    // must go, or the next lost connection would wait it out instead of starting again at one minute.
    if (deps.listStopped().length === 0) {
      clear();
      attempt = 0;
      return;
    }
    // Offline: no timer; the browser's online event starts the next pass.
    if (!deps.isOnline()) {
      clear();
      return;
    }
    if (timer !== null) return;
    timer = deps.setTimer(() => {
      timer = null;
      void tryAll();
    }, backupRetryDelayMs(attempt));
  };

  // One pass at a time, one project after another; the next pass waits a longer pause, so a network that keeps
  // failing is never tried in a tight loop.
  const tryAll = async (): Promise<void> => {
    if (stopped) return;
    if (running) {
      retryOnFinish = true;
      return;
    }
    if (!deps.isOnline()) return;
    const ids = deps.listStopped();
    if (ids.length === 0) {
      attempt = 0;
      return;
    }
    running = true;
    retryOnFinish = false;
    attempt += 1;
    try {
      for (const projectId of ids) {
        if (stopped) return;
        await deps.retry(projectId).catch(() => undefined);
      }
    } finally {
      running = false;
    }
    if (retryOnFinish) {
      void tryAll();
      return;
    }
    arm();
  };

  const unwatch = deps.watchOnline(() => {
    // A new connection starts the pauses again from the shortest.
    clear();
    attempt = 0;
    void tryAll();
  });
  arm();

  return {
    notifyChanged: arm,
    stop() {
      stopped = true;
      clear();
      unwatch();
    },
  };
}
