/**
 * Keeps the screen awake while a long run works in this tab. A hidden page
 * loses its sentinel (the browser releases it), so the lock is requested again
 * when the page becomes visible. Every failure is silent: a missing API, a
 * refusal (battery saver, permissions policy) or a lost sentinel leaves the run
 * working exactly as it would without the lock.
 */

interface WakeLockSentinelLike {
  readonly released?: boolean;
  release(): Promise<void>;
  addEventListener?(type: 'release', listener: () => void): void;
}

interface WakeLockLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

export interface RunWakeLockEnvironment {
  readonly wakeLock?: WakeLockLike | null;
  readonly document?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> | null;
}

export interface RunWakeLock {
  acquire(): void;
  release(): void;
}

function releaseQuietly(sentinel: WakeLockSentinelLike): void {
  try {
    void Promise.resolve(sentinel.release()).catch(() => undefined);
  } catch {
    // A sentinel the browser already dropped has nothing left to release.
  }
}

function browserEnvironment(): RunWakeLockEnvironment {
  const wakeLock = typeof navigator === 'undefined'
    ? null
    : (navigator as Navigator & { wakeLock?: WakeLockLike }).wakeLock ?? null;
  return { wakeLock, document: typeof document === 'undefined' ? null : document };
}

export function createRunWakeLock(environment: RunWakeLockEnvironment = browserEnvironment()): RunWakeLock {
  const { wakeLock, document: page } = environment;
  let wanted = false;
  let pending = false;
  let sentinel = null as WakeLockSentinelLike | null;

  const request = (): void => {
    if (!wanted || pending || sentinel || !wakeLock || typeof wakeLock.request !== 'function') return;
    if (page && page.visibilityState !== 'visible') return;
    pending = true;
    let requested: Promise<WakeLockSentinelLike>;
    try {
      requested = wakeLock.request('screen');
    } catch {
      pending = false;
      return;
    }
    void Promise.resolve(requested).then((acquired) => {
      pending = false;
      if (!wanted) {
        releaseQuietly(acquired);
        return;
      }
      sentinel = acquired;
      acquired.addEventListener?.('release', () => {
        if (sentinel === acquired) sentinel = null;
      });
    }, () => {
      pending = false;
    });
  };

  const onVisibilityChange = (): void => {
    if (page?.visibilityState === 'visible') request();
  };

  return {
    acquire() {
      if (wanted) return;
      wanted = true;
      page?.addEventListener('visibilitychange', onVisibilityChange);
      request();
    },
    release() {
      if (!wanted) return;
      wanted = false;
      page?.removeEventListener('visibilitychange', onVisibilityChange);
      const held = sentinel;
      sentinel = null;
      if (held && !held.released) releaseQuietly(held);
    },
  };
}
