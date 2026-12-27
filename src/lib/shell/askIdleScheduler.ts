/**
 * Input-aware cooperative scheduling for Ask background preparation and CPU loops.
 *
 * Keeps background readback, digesting and thumbnail work behind keyboard input so typing in
 * the composer never waits behind a long main-thread slice. Callers pass an `AbortSignal` and
 * stop immediately when `yieldToAskInput` resolves `false`.
 */

interface BrowserScheduling {
  readonly isInputPending?: (options?: { readonly includeContinuous?: boolean }) => boolean;
}

interface BrowserTaskScheduler {
  readonly yield?: () => Promise<void>;
}

const TYPING_BURST_WINDOW_MS = 160;
const DEFAULT_SLICE_BUDGET_MS = 8;
const DEFAULT_TYPING_SLICE_BUDGET_MS = 4;
const DEFAULT_MIN_PROGRESS_MS = 1.5;

let lastUserInputAtMs = -Infinity;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function readBrowserScheduling(): BrowserScheduling | null {
  try {
    const nav = globalThis.navigator as (Navigator & { readonly scheduling?: BrowserScheduling }) | undefined;
    return nav?.scheduling ?? null;
  } catch {
    return null;
  }
}

function readTaskScheduler(): BrowserTaskScheduler | null {
  try {
    const holder = globalThis as typeof globalThis & { readonly scheduler?: BrowserTaskScheduler };
    return holder.scheduler ?? null;
  } catch {
    return null;
  }
}

/** Records discrete composer or pointer activity so background slices shorten their budget. */
export function noteAskUserInput(timestampMs = nowMs()): void {
  if (Number.isFinite(timestampMs)) {
    lastUserInputAtMs = timestampMs;
  }
}

/** Clears recorded input timestamps between isolated unit tests. */
export function resetAskUserInputForTests(): void {
  lastUserInputAtMs = -Infinity;
}

/** True while the person has typed within the active keystroke burst window. */
export function isAskUserTyping(timestampMs = nowMs()): boolean {
  return timestampMs >= lastUserInputAtMs && timestampMs - lastUserInputAtMs <= TYPING_BURST_WINDOW_MS;
}

/** True when discrete browser input is queued or the composer is mid-burst. */
export function isAskInputPending(timestampMs = nowMs()): boolean {
  if (isAskUserTyping(timestampMs)) return true;
  const scheduling = readBrowserScheduling();
  try {
    return scheduling?.isInputPending?.({ includeContinuous: false }) === true;
  } catch {
    return false;
  }
}

export interface AskSliceBudgetOptions {
  readonly budgetMs?: number;
  readonly typingBudgetMs?: number;
  readonly minProgressMs?: number;
}

/** Decides whether the current synchronous slice should yield before doing another unit of work. */
export function shouldYieldAskSlice(sliceStartMs: number, options?: AskSliceBudgetOptions): boolean {
  const current = nowMs();
  const elapsed = Math.max(0, current - sliceStartMs);
  const typing = isAskUserTyping(current);
  const budget = typing
    ? (options?.typingBudgetMs ?? DEFAULT_TYPING_SLICE_BUDGET_MS)
    : (options?.budgetMs ?? DEFAULT_SLICE_BUDGET_MS);
  if (elapsed >= budget) return true;
  const minProgress = options?.minProgressMs ?? DEFAULT_MIN_PROGRESS_MS;
  if (elapsed >= minProgress && isAskInputPending(current)) return true;
  return false;
}

export interface YieldToAskInputOptions {
  readonly background?: boolean;
  readonly preferSchedulerYield?: boolean;
  /** Yields a normal task turn via `MessageChannel` to avoid `setTimeout(0)` 4 ms clamping and 1 s hidden-tab throttling. */
  readonly preferMessageChannel?: boolean;
}

/**
 * Yields the main thread so queued keystrokes and paints run before the next slice.
 * Background idle work uses a timer turn so it stays behind normal UI updates; foreground work
 * uses `scheduler.yield()` when available and not actively competing with typing.
 */
export async function yieldToAskInput(
  signal?: AbortSignal,
  options?: YieldToAskInputOptions,
): Promise<boolean> {
  if (signal?.aborted) return false;
  if (options?.preferMessageChannel === true && typeof MessageChannel !== 'undefined') {
    return new Promise<boolean>(resolve => {
      let settled = false;
      const channel = new MessageChannel();
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        channel.port1.onmessage = null;
        channel.port1.close();
        channel.port2.close();
        resolve(ok);
      };
      const onAbort = () => finish(false);
      if (signal) {
        if (signal.aborted) {
          finish(false);
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      channel.port1.onmessage = () => finish(!signal?.aborted);
      channel.port2.postMessage(null);
    });
  }
  const background = options?.background === true;
  const taskScheduler = !background && options?.preferSchedulerYield !== false && options?.preferMessageChannel !== true && !isAskUserTyping()
    ? readTaskScheduler()
    : null;

  if (typeof taskScheduler?.yield === 'function') {
    let cleanup: () => void = () => undefined;
    const aborted = signal
      ? new Promise<false>(resolve => {
          const onAbort = () => resolve(false);
          cleanup = () => signal.removeEventListener('abort', onAbort);
          signal.addEventListener('abort', onAbort, { once: true });
        })
      : null;
    try {
      const outcome = aborted
        ? await Promise.race([taskScheduler.yield().then(() => true), aborted])
        : await taskScheduler.yield().then(() => true);
      return outcome && !signal?.aborted;
    } catch {
      return !signal?.aborted;
    } finally {
      cleanup();
    }
  }

  return new Promise<boolean>(resolve => {
    let settled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      if (timerId !== null) clearTimeout(timerId);
      resolve(false);
    };
    if (signal) {
      if (signal.aborted) {
        resolve(false);
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    timerId = setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      resolve(!signal?.aborted);
    }, 0);
  });
}
