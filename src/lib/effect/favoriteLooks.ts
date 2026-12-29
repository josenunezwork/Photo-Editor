import { useSyncExternalStore } from 'react';
import { listJsonKeepingUnreadable, withRowsOfOtherWindows } from '@/lib/platform/storedList';

/** Ids of the looks a person starred, on this device only. A look that no longer exists is simply never listed. */
export const FAVORITE_LOOKS_STORAGE_KEY = 'gimpshop:favoriteLooks';

const NONE: ReadonlySet<string> = new Set();
let current: ReadonlySet<string> | null = null;
const listeners = new Set<() => void>();

function readFavoriteLooks(): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(FAVORITE_LOOKS_STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? new Set(parsed.filter((id): id is string => typeof id === 'string')) : NONE;
  } catch {
    return NONE;
  }
}

export function favoriteLookIds(): ReadonlySet<string> {
  return current ??= readFavoriteLooks();
}

/** A refused write still changes the list for this visit: a star is not worth an error. */
export function setFavoriteLook(id: string, favorite: boolean): void {
  if (favoriteLookIds().has(id) === favorite) return;
  const next = new Set(favoriteLookIds());
  if (favorite) next.add(id); else next.delete(id);
  try {
    const raw = localStorage.getItem(FAVORITE_LOOKS_STORAGE_KEY);
    const merged = withRowsOfOtherWindows([...next], [...readFavoriteLooks()], [...favoriteLookIds()], String);
    current = new Set(merged);
    localStorage.setItem(FAVORITE_LOOKS_STORAGE_KEY, listJsonKeepingUnreadable(merged, raw, entry => typeof entry === 'string' ? entry : null));
  } catch { current = next; }
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useFavoriteLookIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, favoriteLookIds, () => NONE);
}

export function resetFavoriteLooksForTests(): void {
  current = null;
}
