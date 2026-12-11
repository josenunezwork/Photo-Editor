/**
 * Keeps the screen awake while a long run works in this tab. A hidden page
 * loses its sentinel (the browser releases it), so the lock is requested again
 * when the page becomes visible. Every failure is silent: a missing API, a
 * refusal (battery saver, permissions policy) or a lost sentinel leaves the run
 * working exactly as it would without the lock.
 *
 * Where the host offers a background section (the desktop app), `acquire` also takes one hold
 * there, so the app is not suspended or put to sleep while the run works; `release` gives it
 * back. In a browser there is no such section and nothing else happens.
 */

import { getPlatformHost, type PlatformBackgroundSection } from './host/platformHost';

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
  /** The host's background section, read when a run starts; defaults to the installed platform host's. */
  readonly background?: (() => PlatformBackgroundSection | null) | null;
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
  const background = environment.background === undefined ? () => getPlatformHost().background : environment.background;
  let wanted = false;
  // One hold per acquire. `holdRun` tells a hold still being taken from a newer acquire's.
  let holdRun = 0;
  let heldBy = null as { readonly section: PlatformBackgroundSection; id: string | null } | null;

  const giveBack = (section: PlatformBackgroundSection, id: string): void => {
    try {
      void Promise.resolve(section.release({ id })).catch(() => undefined);
    } catch {
      // A hold the shell already dropped has nothing left to release.
    }
  };

  const takeHold = (): void => {
    let section: PlatformBackgroundSection | null = null;
    try {
      section = background?.() ?? null;
    } catch {
      return;
    }
    if (!section) return;
    const mine = { section, id: null as string | null };
    heldBy = mine;
    const run = ++holdRun;
    try {
      void Promise.resolve(section.hold({})).then((reply) => {
        if (!reply || reply.ok !== true) {
          if (heldBy === mine) heldBy = null;
          return;
        }
        if (heldBy === mine && run === holdRun) mine.id = reply.value.id;
        else giveBack(section, reply.value.id);
      }, () => {
        if (heldBy === mine) heldBy = null;
      });
    } catch {
      heldBy = null;
    }
  };

  const dropHold = (): void => {
    const held = heldBy;
    heldBy = null;
    holdRun += 1;
    if (held?.id) giveBack(held.section, held.id);
  };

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
      takeHold();
      request();
    },
    release() {
      if (!wanted) return;
      wanted = false;
      page?.removeEventListener('visibilitychange', onVisibilityChange);
      dropHold();
      const held = sentinel;
      sentinel = null;
      if (held && !held.released) releaseQuietly(held);
    },
  };
}
