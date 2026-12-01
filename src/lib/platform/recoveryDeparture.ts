import { MAX_RECOVERY_SESSION_RECORDS } from './sessionRecovery';

const STORAGE_KEY = 'gimpshop-recovery-departure-v1';
export type RecoveryDepartureEntry = readonly [tabId: string, checkpointIds: readonly string[]];

export function readRecoveryDeparture(): Map<string, readonly string[]> {
  try {
    const stored = window.sessionStorage.getItem(STORAGE_KEY);
    const entries: unknown = stored === null ? [] : JSON.parse(stored);
    if (!Array.isArray(entries)) return new Map();
    return new Map(entries.slice(-MAX_RECOVERY_SESSION_RECORDS).flatMap((entry): RecoveryDepartureEntry[] =>
      Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string'
        && Array.isArray(entry[1]) && entry[1].length <= 2 && entry[1].every((id) => typeof id === 'string')
        ? [[entry[0], entry[1]]] : [],
    ));
  } catch {
    return new Map();
  }
}

function writeDeparture(entries: ReadonlyMap<string, readonly string[]>): void {
  try {
    if (entries.size === 0) window.sessionStorage.removeItem(STORAGE_KEY);
    else window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...entries].slice(-MAX_RECOVERY_SESSION_RECORDS)));
  } catch {
    // The browser can disable session storage independently of IndexedDB.
  }
}

/** Carries only coverage information across reloads in this browser tab. */
export function recordRecoveryDeparture(entries: readonly RecoveryDepartureEntry[]): void {
  if (entries.length === 0) return;
  const pending = readRecoveryDeparture();
  for (const [tabId, checkpointIds] of entries) {
    pending.delete(tabId);
    pending.set(tabId, checkpointIds);
  }
  writeDeparture(pending);
}

export function forgetRecoveryDeparture(tabIds: readonly string[]): void {
  if (tabIds.length === 0) return;
  const pending = readRecoveryDeparture();
  const previousSize = pending.size;
  for (const tabId of tabIds) pending.delete(tabId);
  if (pending.size !== previousSize) writeDeparture(pending);
}
