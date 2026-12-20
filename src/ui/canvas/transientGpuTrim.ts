/** Grace period after `document.visibilityState === 'hidden'` before releasing transient compositor VRAM. */
export const HIDDEN_TRANSIENT_GPU_TRIM_DELAY_MS = 5_000;

/** Poll interval while waiting for an active edit, tab transition, or async export/readback to settle. */
export const BUSY_TRANSIENT_GPU_TRIM_RETRY_MS = 500;

export interface TransientGpuTrimControllerOptions {
  /** True while releasing transient targets would disturb an edit, drag, export/readback, tab switch, or context restore. */
  readonly isBusy: () => boolean;
  /** Releases recomputable transient GPU allocations; returns true when a live compositor was trimmed. */
  readonly releaseTransientGpuMemory: () => boolean;
  /** Clears trimmed state and wakes the canvas render loop when returning to a visible editor after a trim. */
  readonly wakeAfterTrim: () => void;
  readonly hiddenDelayMs?: number;
  readonly busyRetryMs?: number;
  readonly setTimer?: (callback: () => void, delayMs: number) => number;
  readonly clearTimer?: (id: number) => void;
}

export interface TransientGpuTrimController {
  setHubOpen(nextHubOpen: boolean): void;
  setHidden(nextHidden: boolean): void;
  /** Clears trimmed state and pending timers (e.g. on WebGL context loss) without waking render. */
  reset(): void;
  /** Re-applies the current Hub/visibility trim policy after a new or restored compositor becomes ready. */
  sync(): void;
  isTrimmed(): boolean;
  dispose(): void;
}

/**
 * Coordinates guarded transient-VRAM release when the canvas is hidden behind the
 * Project Hub or backgrounded in an inactive browser tab.
 */
export function createTransientGpuTrimController(
  options: TransientGpuTrimControllerOptions,
): TransientGpuTrimController {
  const hiddenDelayMs = options.hiddenDelayMs ?? HIDDEN_TRANSIENT_GPU_TRIM_DELAY_MS;
  const busyRetryMs = options.busyRetryMs ?? BUSY_TRANSIENT_GPU_TRIM_RETRY_MS;
  const setTimer = options.setTimer ?? ((cb, delay) => globalThis.setTimeout(cb, delay) as unknown as number);
  const clearTimer = options.clearTimer ?? ((id) => globalThis.clearTimeout(id));

  let hubOpen = false;
  let hidden = false;
  let trimmed = false;
  let timerId: number | null = null;
  let disposed = false;

  const cancelTimer = (): void => {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
  };

  const armTimer = (delayMs: number): void => {
    cancelTimer();
    if (disposed) return;
    timerId = setTimer(() => {
      timerId = null;
      attemptTrim();
    }, delayMs);
  };

  const attemptTrim = (): void => {
    if (disposed || trimmed || (!hubOpen && !hidden)) {
      return;
    }
    if (options.isBusy()) {
      armTimer(busyRetryMs);
      return;
    }
    if (options.releaseTransientGpuMemory()) {
      trimmed = true;
    }
  };

  const wakeIfVisible = (): void => {
    if (disposed || hubOpen || hidden) {
      return;
    }
    cancelTimer();
    if (trimmed) {
      trimmed = false;
      options.wakeAfterTrim();
    }
  };

  return {
    setHubOpen(nextHubOpen: boolean): void {
      if (disposed) return;
      hubOpen = nextHubOpen;
      if (hubOpen) {
        cancelTimer();
        if (!trimmed) {
          attemptTrim();
        }
        return;
      }
      if (hidden) {
        if (!trimmed && timerId === null) {
          armTimer(hiddenDelayMs);
        }
        return;
      }
      wakeIfVisible();
    },

    setHidden(nextHidden: boolean): void {
      if (disposed) return;
      hidden = nextHidden;
      if (hidden) {
        if (trimmed) return;
        if (hubOpen) {
          if (timerId === null) {
            attemptTrim();
          }
          return;
        }
        armTimer(hiddenDelayMs);
        return;
      }
      wakeIfVisible();
    },

    reset(): void {
      if (disposed) return;
      cancelTimer();
      trimmed = false;
    },

    sync(): void {
      if (disposed || trimmed) return;
      if (hubOpen) {
        cancelTimer();
        attemptTrim();
        return;
      }
      if (hidden && timerId === null) {
        armTimer(hiddenDelayMs);
      }
    },

    isTrimmed(): boolean {
      return trimmed;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      cancelTimer();
    },
  };
}
