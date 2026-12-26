import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';

/**
 * Cross-tab coordination required before an automation command may mutate an
 * editor document. The browser implementation intentionally relies on Web
 * Locks: a same-realm queue cannot make concurrent tabs safe.
 */
export interface AutomationLockManager {
  request: <T>(
    name: string,
    options: { mode: 'exclusive'; signal?: AbortSignal },
    callback: () => Promise<T> | T,
  ) => Promise<T>;
}

export type AutomationExecutionUnavailableReason =
  | 'insecure-context'
  | 'web-locks-missing'
  | 'web-locks-rejected';

/**
 * `test-fifo` is deliberately not browser-safe. It exists only as an explicit
 * seam for Node/unit tests, where there is no browser origin to coordinate.
 */
export type AutomationExecutionCapability =
  | { available: true; mode: 'web-locks' | 'test-fifo' }
  | { available: false; reason: AutomationExecutionUnavailableReason };

export class AutomationExecutionUnavailableError extends Error {
  readonly code = 'cross_tab_coordination_unavailable';
  readonly reason: AutomationExecutionUnavailableReason;
  readonly cause?: unknown;

  constructor(reason: AutomationExecutionUnavailableReason, cause?: unknown) {
    super('Automation execution requires cross-tab coordination through the Web Locks API.');
    this.name = 'AutomationExecutionUnavailableError';
    this.reason = reason;
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

/**
 * The two origin-wide locks, one holder each across every tab.
 * - `editor`: something is changing an open document (open, place, publish, Keep, a recipe step), or the job runner
 *   is recovering and claiming. Held for that step only, except by a job that drives the editor: for its whole run.
 * - `run-host`: this tab is the origin's job runner. Held across recovery, claim and the whole run.
 *
 * Lock order: `run-host`, then `editor`. Never ask for `run-host` while holding `editor`: the runner waits for
 * `editor` while it holds `run-host`, so the reverse order would leave both waiting for ever. A run that never touches
 * an open document (a saved Look) must not hold `editor` while it works, or nobody can open a photo until it ends.
 */
export type AutomationExecutionLock = 'editor' | 'run-host';

export interface AutomationExecutionGateOptions {
  /** Which ambient lock this gate takes. Defaults to `editor`. */
  lock?: AutomationExecutionLock;
  lockManager?: AutomationLockManager | null;
  lockName?: string;
  /** Explicit test-only same-realm queue. Never enables a browser realm. */
  fallbackMode?: 'test-fifo';
}

/** Cancellation is honored only while waiting to enter the mutation gate. */
export interface AutomationExecutionRunOptions {
  signal?: AbortSignal;
}

/**
 * Explicit capability passed only across a call chain which already owns the
 * shared execution gate.  It prevents nested Web Locks requests (which are
 * non-reentrant in the browser) without silently weakening the normal gate.
 */
export interface AutomationExecutionAlreadyExclusive {
  readonly kind: 'automation-execution-already-exclusive-v1';
}

export const AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE: AutomationExecutionAlreadyExclusive = Object.freeze({
  kind: 'automation-execution-already-exclusive-v1',
});

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('Automation execution was aborted.', 'AbortError');
}

function isBrowserRealm(): boolean {
  return typeof window !== 'undefined' && typeof window.document !== 'undefined';
}

function browserLockManager(): AutomationLockManager | null {
  if (!isBrowserRealm() || typeof navigator === 'undefined' || !('locks' in navigator)) {
    return null;
  }

  const locks = navigator.locks;
  return typeof locks?.request === 'function'
    ? locks as unknown as AutomationLockManager
    : null;
}

export class AutomationExecutionGate {
  private fallbackTail: Promise<void> = Promise.resolve();
  private readonly lockManager: AutomationLockManager | null;
  private readonly lockName: string;
  private readonly lock: AutomationExecutionLock;
  private readonly scopeAmbientName: boolean;
  private readonly useTestFifo: boolean;
  private readonly unavailableReason: AutomationExecutionUnavailableReason | null;
  private requestRejected = false;

  constructor(options: AutomationExecutionGateOptions = {}) {
    const insecureBrowser = isBrowserRealm() && globalThis.isSecureContext === false;
    const requestedLockManager = options.lockManager === undefined ? browserLockManager() : options.lockManager;
    this.lockManager = insecureBrowser ? null : requestedLockManager;
    this.lock = options.lock ?? 'editor';
    this.lockName = options.lockName ?? this.lockNameFor(PROCESS_RESOURCE_NAMES.automationExecution);
    // Explicit managers/names already delegate resource identity to the caller.
    this.scopeAmbientName = options.lockManager === undefined && options.lockName === undefined;

    // A test queue is never a browser fallback, even when a test happens to
    // install a partial DOM. Browser automation must fail closed instead.
    this.useTestFifo = !isBrowserRealm() && options.fallbackMode === 'test-fifo' && !this.lockManager;
    this.unavailableReason = this.lockManager || this.useTestFifo
      ? null
      : this.resolveUnavailableReason();
  }

  getCapability(): AutomationExecutionCapability {
    if (this.requestRejected) return { available: false, reason: 'web-locks-rejected' };
    if (this.lockManager) return { available: true, mode: 'web-locks' };
    if (this.useTestFifo) return { available: true, mode: 'test-fifo' };
    return { available: false, reason: this.unavailableReason ?? 'web-locks-missing' };
  }

  assertAvailable(): void {
    const capability = this.getCapability();
    if (!capability.available) {
      throw new AutomationExecutionUnavailableError(capability.reason);
    }
  }

  async runExclusive<T>(
    work: () => Promise<T> | T,
    options: AutomationExecutionRunOptions = {},
  ): Promise<T> {
    this.assertAvailable();
    if (options.signal?.aborted) throw abortReason(options.signal);
    if (this.lockManager) {
      return this.runWithWebLock(work, options.signal);
    }
    return this.runWithFallbackQueue(work, options.signal);
  }

  private lockNameFor(editorName: string): string {
    // Tabs still open on an older build know only the `editor` name, so that one must never change.
    return this.lock === 'editor' ? editorName : `${editorName}:run-host`;
  }

  private resolveUnavailableReason(): AutomationExecutionUnavailableReason {
    if (isBrowserRealm() && globalThis.isSecureContext === false) {
      return 'insecure-context';
    }
    return 'web-locks-missing';
  }

  private async runWithWebLock<T>(work: () => Promise<T> | T, signal?: AbortSignal): Promise<T> {
    const lockManager = this.lockManager;
    if (!lockManager) {
      throw new AutomationExecutionUnavailableError(this.unavailableReason ?? 'web-locks-missing');
    }

    let callbackInvoked = false;
    let callbackFailed = false;
    let callbackError: unknown;
    try {
      const name = this.scopeAmbientName
        ? this.lockNameFor(scopedResourceName(PROCESS_RESOURCE_NAMES.automationExecution))
        : this.lockName;
      const result = await lockManager.request(name, { mode: 'exclusive', signal }, async () => {
        callbackInvoked = true;
        try {
          return await work();
        } catch (error) {
          callbackFailed = true;
          callbackError = error;
          throw error;
        }
      });
      if (!callbackInvoked) {
        this.requestRejected = true;
        throw new AutomationExecutionUnavailableError('web-locks-rejected');
      }
      return result;
    } catch (error) {
      if (callbackFailed) throw callbackError;
      if (error instanceof AutomationExecutionUnavailableError) throw error;
      // A rejected request due to caller cancellation says nothing about the
      // availability of Web Locks. In particular, do not poison capability
      // for the next Automation Run.
      if (!callbackInvoked && signal?.aborted) throw abortReason(signal);
      if (!callbackInvoked) {
        this.requestRejected = true;
        throw new AutomationExecutionUnavailableError('web-locks-rejected', error);
      }
      throw error;
    }
  }

  private runWithFallbackQueue<T>(work: () => Promise<T> | T, signal?: AbortSignal): Promise<T> {
    const previous = this.fallbackTail;
    let release: (() => void) | undefined;
    const slot = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Keep every caller's place in the queue. An aborted waiter settles to
    // its caller immediately, but its inert slot is released only after its
    // predecessor completes, so a later mutation can never overtake it.
    this.fallbackTail = previous.then(() => slot, () => slot);

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      let started = false;

      const removeAbortListener = () => signal?.removeEventListener('abort', onAbort);
      const releaseAfterPredecessor = () => {
        void previous.then(
          () => release?.(),
          () => release?.(),
        );
      };
      const rejectForAbort = () => {
        if (settled || started || !signal) return;
        settled = true;
        removeAbortListener();
        reject(abortReason(signal));
        releaseAfterPredecessor();
      };
      function onAbort(): void {
        rejectForAbort();
      }

      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) {
        rejectForAbort();
        return;
      }

      void (async () => {
        try {
          await previous;
          if (settled) return;
          if (signal?.aborted) {
            rejectForAbort();
            return;
          }
          // From this point onward the callback owns the critical section.
          // Later cancellation is intentionally ignored by the gate.
          started = true;
          removeAbortListener();
          const result = await work();
          settled = true;
          resolve(result);
        } catch (error) {
          if (!settled) {
            settled = true;
            removeAbortListener();
            reject(error);
          }
        } finally {
          if (started) release?.();
        }
      })();
    });
  }
}

/**
 * Shared browser gate. Node-only runtime tests explicitly receive FIFO because
 * there is no browser origin; production browser realms fail closed without
 * Web Locks.
 */
export const automationExecutionGate = new AutomationExecutionGate({ fallbackMode: 'test-fifo' });

/** Held by the one tab that runs automation jobs, for as long as it runs one. See `AutomationExecutionLock` for the order. */
export const automationRunHostGate = new AutomationExecutionGate({ lock: 'run-host', fallbackMode: 'test-fifo' });

let syncOwnedEditorGateDepth = 0;

/**
 * True only during the synchronous call that launches a command already inside `automationExecutionGate`
 * (such as `runEditorCommandInSession`). Async commands capture this before their first `await` so they
 * do not deadlock on the non-reentrant Web Lock while unrelated concurrent callers still queue behind it.
 */
export function isEditorExecutionGateOwnedSynchronously(): boolean {
  return syncOwnedEditorGateDepth > 0;
}

export function withSynchronouslyOwnedEditorExecutionGate<T>(run: () => T): T {
  syncOwnedEditorGateDepth += 1;
  try {
    return run();
  } finally {
    syncOwnedEditorGateDepth -= 1;
  }
}
