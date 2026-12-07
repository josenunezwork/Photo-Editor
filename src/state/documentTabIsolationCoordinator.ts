/**
 * App-neutral unwind boundary for a transient document tab.  It intentionally
 * knows no React, canvas, or editor-store details: callers provide the exact
 * capability operations and postcondition witness required by their runtime.
 */
export interface TransientIsolationPorts<Token, Lease, Result> {
  acquire: () => Token;
  publishLease: (lease: Lease, token: Token) => void;
  clearLease: (lease: Lease) => void;
  work: (lease: Lease) => Promise<Result>;
  assertActive: (token: Token) => void;
  restore: (token: Token) => void;
  restorationHolds: () => boolean;
  release: (token: Token, restorationHolds: () => boolean, onReleased: () => void) => void;
  /** Invoked only by a successful release after its postcondition has held. */
  disposeTransient: () => void;
  quarantine: (token: Token, reason: string) => void;
  finish: () => void;
}

export class TransientIsolationCleanupError extends Error {
  constructor(readonly errors: unknown[]) {
    super('Transient automation cleanup was incomplete.');
    this.name = 'TransientIsolationCleanupError';
  }
}

/** Runs work and always restores/releases or quarantines the exact capability. */
export async function runTransientDocumentIsolation<Token, Lease, Result>(
  lease: Lease,
  ports: TransientIsolationPorts<Token, Lease, Result>,
): Promise<Result> {
  let token: Token | undefined;
  let result: Result | undefined;
  // A flag, not `workError` truthiness: a reasonless rejection must not resolve as success.
  let workFailed = false;
  let workError: unknown;
  const cleanup: unknown[] = [];
  let released = false;
  try {
    token = ports.acquire();
    ports.publishLease(lease, token);
    ports.assertActive(token);
    result = await ports.work(lease);
    ports.assertActive(token);
  } catch (error) {
    workFailed = true;
    workError = error;
  } finally {
    try { ports.clearLease(lease); } catch (error) { cleanup.push(error); }
    if (token !== undefined) {
      try {
        ports.restore(token);
      } catch (error) { cleanup.push(error); }
      try {
        if (cleanup.length === 0) {
          ports.release(token, ports.restorationHolds, ports.disposeTransient);
          released = true;
        }
      } catch (error) { cleanup.push(error); }
      if (!released) {
        try { ports.quarantine(token, 'restore-integrity-failed'); } catch (error) { cleanup.push(error); }
      }
    }
    try { ports.finish(); } catch (error) { cleanup.push(error); }
  }
  if (workFailed && cleanup.length) throw new TransientIsolationCleanupError([workError, ...cleanup]);
  if (workFailed) throw workError;
  if (cleanup.length) throw new TransientIsolationCleanupError(cleanup);
  return result as Result;
}
