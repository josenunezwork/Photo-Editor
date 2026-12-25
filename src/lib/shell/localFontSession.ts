import {
  localFontAccessCapability,
  type LocalFontDiscoveryResult,
  type LocalFontFaceMetadata,
} from './fontCatalog';

export type FontDiscoveryViewStatus = 'idle' | 'loading' | LocalFontDiscoveryResult['status'];

export interface LocalFontSessionSnapshot {
  readonly faces: readonly LocalFontFaceMetadata[];
  readonly message: string;
  readonly status: FontDiscoveryViewStatus;
}

const listeners = new Set<() => void>();
let snapshot: LocalFontSessionSnapshot | null = null;
let inFlight: Promise<LocalFontSessionSnapshot> | null = null;
let epoch = 0;

function initialSnapshot(): LocalFontSessionSnapshot {
  const capability = localFontAccessCapability();

  if (capability.status === 'available') {
    return { faces: [], status: 'idle', message: capability.message };
  }

  return { faces: [], status: capability.status, message: capability.message };
}

function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

export function canLoadSessionLocalFonts(status: FontDiscoveryViewStatus): boolean {
  return status === 'idle' || status === 'denied' || status === 'error';
}

/** Current session-wide local font discovery state; never prompts on read. */
export function getLocalFontSessionSnapshot(): LocalFontSessionSnapshot {
  if (snapshot === null) {
    snapshot = initialSnapshot();
  }

  return snapshot;
}

export function subscribeLocalFontSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Queries installed local fonts once per browser session on explicit user
 * action and shares the loaded faces across every mounted FontBrowser. The list
 * brings `discover` along, so its code waits for the list too.
 */
export function loadSessionLocalFonts(discover: () => Promise<LocalFontDiscoveryResult>): Promise<LocalFontSessionSnapshot> {
  if (inFlight !== null) {
    return inFlight;
  }

  const current = getLocalFontSessionSnapshot();

  if (!canLoadSessionLocalFonts(current.status)) {
    return Promise.resolve(current);
  }

  const requestEpoch = epoch;
  snapshot = {
    faces: current.faces,
    status: 'loading',
    message: 'Waiting for permission to list installed fonts…',
  };
  notify();

  const request = (async (): Promise<LocalFontSessionSnapshot> => {
    try {
      const result = await discover();

      if (epoch !== requestEpoch) {
        return getLocalFontSessionSnapshot();
      }

      const next: LocalFontSessionSnapshot = {
        faces: result.status === 'loaded' ? result.faces : current.faces,
        status: result.status,
        message: result.message,
      };
      snapshot = next;
      inFlight = null;
      notify();
      return next;
    } catch {
      if (epoch !== requestEpoch) {
        return getLocalFontSessionSnapshot();
      }

      const next: LocalFontSessionSnapshot = {
        faces: current.faces,
        status: 'error',
        message: 'Installed fonts could not be loaded. Built-in fonts are still available.',
      };
      snapshot = next;
      inFlight = null;
      notify();
      return next;
    } finally {
      if (epoch === requestEpoch) {
        inFlight = null;
      }
    }
  })();

  inFlight = request;
  return request;
}

export function resetLocalFontSessionForTests(): void {
  epoch += 1;
  snapshot = null;
  inFlight = null;
  notify();
}
