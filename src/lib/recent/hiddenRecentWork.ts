/**
 * Local-only record of project and photo entries a person removed from Recents.
 * Stored as `{ [workId]: dismissedAt }` under `gimpshop.hiddenRecentWork.v1` so
 * taking a project photo out of Recents never deletes or edits the project, its
 * tile snapshot, its versions, or Cloud backup; opening or saving the photo again
 * advances its timestamp past `dismissedAt` and brings it back naturally.
 */

const HIDDEN_RECENT_WORK_KEY = 'gimpshop.hiddenRecentWork.v1';
const MAX_HIDDEN_RECENT_WORK = 64;

export type HiddenRecentWorkMap = Readonly<Record<string, number>>;

const EMPTY: HiddenRecentWorkMap = Object.freeze({});
const listeners = new Set<() => void>();
let cachedRaw: string | null = null;
let cachedSnapshot: HiddenRecentWorkMap = EMPTY;
let storageBound = false;

function parseHiddenMap(raw: string | null): HiddenRecentWorkMap {
  if (!raw) return EMPTY;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return EMPTY;
    const entries: [string, number][] = [];
    for (const [id, at] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof at === 'number' && Number.isFinite(at)) entries.push([id, at]);
    }
    if (entries.length === 0) return EMPTY;
    if (entries.length > MAX_HIDDEN_RECENT_WORK) {
      entries.sort((a, b) => b[1] - a[1]);
      return Object.freeze(Object.fromEntries(entries.slice(0, MAX_HIDDEN_RECENT_WORK)));
    }
    return Object.freeze(Object.fromEntries(entries));
  } catch {
    return EMPTY;
  }
}

function readRaw(): string | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(HIDDEN_RECENT_WORK_KEY);
  } catch {
    return null;
  }
}

function notify(): void {
  listeners.forEach((listener) => listener());
}

function bindStorageListener(): void {
  if (storageBound || typeof window === 'undefined') return;
  storageBound = true;
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key === HIDDEN_RECENT_WORK_KEY) {
      cachedRaw = readRaw();
      cachedSnapshot = parseHiddenMap(cachedRaw);
      notify();
    }
  });
}

/** Stable snapshot for `useSyncExternalStore`. */
export function getHiddenRecentWorkSnapshot(): HiddenRecentWorkMap {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedSnapshot = parseHiddenMap(raw);
  }
  return cachedSnapshot;
}

export function subscribeHiddenRecentWork(listener: () => void): () => void {
  bindStorageListener();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** True when `id` was removed from Recents at or after its current timestamp `at`. */
export function isRecentWorkHidden(hidden: HiddenRecentWorkMap | undefined, id: string, at: number): boolean {
  if (!hidden) return false;
  const dismissedAt = hidden[id];
  return typeof dismissedAt === 'number' && dismissedAt >= at;
}

/**
 * Records that `id` (at timestamp `at`) was removed from Recents. Returns false
 * if browser storage refused to read or write, leaving the entry visible.
 */
export function hideRecentWork(id: string, at: number): boolean {
  if (typeof window === 'undefined' || !Number.isFinite(at)) return false;
  try {
    const raw = window.localStorage.getItem(HIDDEN_RECENT_WORK_KEY);
    const current = parseHiddenMap(raw);
    const nextAt = Math.max(current[id] ?? -Infinity, at);
    // Keep the newly hidden id unconditionally so hiding an older photo never evicts itself.
    const others = Object.entries(current)
      .filter(([key]) => key !== id)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_HIDDEN_RECENT_WORK - 1);
    const next = Object.fromEntries([[id, nextAt] as const, ...others]);
    const serialized = JSON.stringify(next);
    window.localStorage.setItem(HIDDEN_RECENT_WORK_KEY, serialized);
    cachedRaw = serialized;
    cachedSnapshot = Object.freeze(next);
    notify();
    return true;
  } catch {
    return false;
  }
}
