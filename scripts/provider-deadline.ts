/** The maximum wall-clock time a single live provider attempt may consume. */
export const LIVE_PROVIDER_DEADLINE_MS = 60_000;

const LIVE_PROVIDER_DEADLINE_MESSAGE = 'The live provider request timed out.';

export class ProviderDeadlineError extends Error {
  constructor() {
    super(LIVE_PROVIDER_DEADLINE_MESSAGE);
    this.name = 'ProviderDeadlineError';
  }
}

export interface ProviderDeadlineTimerApi {
  clearTimeout: (timer: ReturnType<typeof setTimeout>) => void;
  setTimeout: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
}

export interface ProviderDeadline {
  readonly signal: AbortSignal;
  clear: () => void;
  race: <T>(attempt: Promise<T>) => Promise<T>;
}

/** Starts one shared wall-clock deadline for a complete live-provider run. */
export function createProviderDeadline(
  options: { timeoutMs?: number; timers?: ProviderDeadlineTimerApi } = {},
): ProviderDeadline {
  const controller = new AbortController();
  const timers: ProviderDeadlineTimerApi = options.timers ?? {
    clearTimeout: (timer) => globalThis.clearTimeout(timer),
    setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  };
  const timeoutMs = options.timeoutMs ?? LIVE_PROVIDER_DEADLINE_MS;
  let rejectDeadline: (reason: ProviderDeadlineError) => void = () => undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    rejectDeadline = reject as (reason: ProviderDeadlineError) => void;
  });
  const timer = timers.setTimeout(() => {
    controller.abort();
    rejectDeadline(new ProviderDeadlineError());
  }, timeoutMs);

  return {
    clear: () => timers.clearTimeout(timer),
    race: <T>(attempt: Promise<T>) => Promise.race([attempt, deadline]),
    signal: controller.signal,
  };
}

/**
 * Bounds the entire caller-provided provider attempt, including response-body
 * parsing. The signal lets transports cancel fetch, while the race still
 * settles if a transport or body reader ignores that signal.
 */
export async function withProviderDeadline<T>(
  attempt: (signal: AbortSignal) => Promise<T>,
  options: { timeoutMs?: number; timers?: ProviderDeadlineTimerApi } = {},
): Promise<T> {
  const deadline = createProviderDeadline(options);

  try {
    return await deadline.race(attempt(deadline.signal));
  } finally {
    deadline.clear();
  }
}
