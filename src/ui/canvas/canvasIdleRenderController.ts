const DEFAULT_IDLE_RETIREMENT_MS = 15_000;

/**
 * Wraps a boolean dirty ref's `.current` property so every `dirtyRef.current = true`
 * (in `CanvasView` or any hook handed the ref) wakes the on-demand render scheduler
 * without requiring a perpetual idle animation-frame loop.
 */
export function installObservedDirtyRef(
  ref: { current: boolean },
  onDirty: () => void,
): void {
  let value = ref.current;
  Object.defineProperty(ref, 'current', {
    configurable: true,
    enumerable: true,
    get() {
      return value;
    },
    set(next: boolean) {
      value = next;
      if (next) onDirty();
    },
  });
}

/**
 * Wraps a nullable ref's `.current` property so null <-> non-null transitions
 * (such as starting or ending a Quick Mask paint stroke) wake the on-demand render loop.
 */
export function installObservedPresenceRef<T>(
  ref: { current: T | null },
  onToggle: () => void,
): void {
  let value = ref.current;
  Object.defineProperty(ref, 'current', {
    configurable: true,
    enumerable: true,
    get() {
      return value;
    },
    set(next: T | null) {
      const toggled = (value === null) !== (next === null);
      value = next;
      if (toggled) onToggle();
    },
  });
}

export interface IdleRetirablePool {
  readonly idleRetirementMs?: number;
  retireIdle(nowMs: number): void;
  nextIdleRetirementDelayMs?(nowMs: number): number | null;
}

export interface CanvasIdleRenderControllerOptions {
  readonly onFrame: (nowMs: number) => void;
  readonly canWake: () => boolean;
  readonly needsAnotherFrame: () => boolean;
  readonly requestFrame?: (callback: FrameRequestCallback) => number;
  readonly cancelFrame?: (id: number) => void;
  readonly setTimer?: (callback: () => void, delayMs: number) => number;
  readonly clearTimer?: (id: number) => void;
  readonly now?: () => number;
}

export interface CanvasIdleRenderController {
  schedule(): void;
  beginPass(): boolean;
  endPass(): void;
  armIdleRetirement(
    pool: IdleRetirablePool,
    isLive: () => boolean,
    runRetire: (nowMs: number) => boolean,
  ): void;
  cancelIdleRetirement(): void;
  dispose(): void;
}

/**
 * Coordinates on-demand `requestAnimationFrame` scheduling and cancellable
 * idle FBO retirement so `CanvasView` stops waking the main thread while idle.
 */
export function createCanvasIdleRenderController(
  options: CanvasIdleRenderControllerOptions,
): CanvasIdleRenderController {
  const requestFrame = options.requestFrame ?? ((cb) => window.requestAnimationFrame(cb));
  const cancelFrame = options.cancelFrame ?? ((id) => window.cancelAnimationFrame(id));
  const setTimer = options.setTimer ?? ((cb, delayMs) => window.setTimeout(cb, delayMs));
  const clearTimer = options.clearTimer ?? ((id) => window.clearTimeout(id));
  const now = options.now ?? (() => performance.now());

  let frame = 0;
  let renderDepth = 0;
  let disposed = false;
  let idleRetirementTimer: number | null = null;

  const cancelIdleRetirement = () => {
    if (idleRetirementTimer !== null) {
      clearTimer(idleRetirementTimer);
      idleRetirementTimer = null;
    }
  };

  const schedule = () => {
    if (disposed || renderDepth > 0 || frame !== 0 || !options.canWake()) return;
    frame = requestFrame((nowMs) => {
      frame = 0;
      if (disposed) return;
      options.onFrame(nowMs);
    });
  };

  const beginPass = () => {
    if (disposed) return false;
    renderDepth += 1;
    return true;
  };

  const endPass = () => {
    renderDepth -= 1;
    if (disposed || renderDepth > 0) return;
    if (options.needsAnotherFrame()) {
      schedule();
    } else if (frame !== 0) {
      cancelFrame(frame);
      frame = 0;
    }
  };

  const scheduleRetirementTick = (
    pool: IdleRetirablePool,
    isLive: () => boolean,
    runRetire: (nowMs: number) => boolean,
    armedAt: number,
    targetDurationMs: number,
    delayMs: number,
  ) => {
    idleRetirementTimer = setTimer(() => {
      idleRetirementTimer = null;
      if (disposed || !isLive()) return;
      const fireNow = now();
      const remainingMs = targetDurationMs - (fireNow - armedAt);
      if (remainingMs > 0) {
        scheduleRetirementTick(pool, isLive, runRetire, armedAt, targetDurationMs, Math.ceil(remainingMs));
        return;
      }
      if (!runRetire(fireNow)) return;
      const followUpMs = pool.nextIdleRetirementDelayMs?.(fireNow) ?? null;
      if (followUpMs !== null) {
        const nextDelayMs = Math.max(1, Math.ceil(followUpMs));
        scheduleRetirementTick(pool, isLive, runRetire, fireNow, nextDelayMs, nextDelayMs);
      }
    }, delayMs);
  };

  const armIdleRetirement = (
    pool: IdleRetirablePool,
    isLive: () => boolean,
    runRetire: (nowMs: number) => boolean,
  ) => {
    cancelIdleRetirement();
    if (disposed || !isLive()) return;
    const retirementMs = pool.idleRetirementMs ?? DEFAULT_IDLE_RETIREMENT_MS;
    const armedAt = now();
    if (!runRetire(armedAt)) return;
    scheduleRetirementTick(pool, isLive, runRetire, armedAt, retirementMs, retirementMs);
  };

  const dispose = () => {
    disposed = true;
    cancelIdleRetirement();
    if (frame !== 0) {
      cancelFrame(frame);
      frame = 0;
    }
  };

  return { schedule, beginPass, endPass, armIdleRetirement, cancelIdleRetirement, dispose };
}
