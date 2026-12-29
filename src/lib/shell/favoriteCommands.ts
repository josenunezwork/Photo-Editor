// Pinned command-palette commands. Mirrors recentCommands but favorites are an
// explicit, user-curated set (toggled with a star) rather than usage-evicted.

import { listJsonKeepingUnreadable } from '@/lib/platform/storedList';
import { withRowsOfOtherWindows } from './savedColors';

export const MAX_FAVORITE_COMMANDS = 24;
export const FAVORITE_COMMANDS_STORAGE_KEY = 'gimpshop.favoriteCommands.v1';

function normalizedCommandIds(ids: readonly string[]): string[] {
  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const rawId of ids) {
    const id = rawId.trim();

    if (id.length === 0 || seen.has(id)) {
      continue;
    }

    seen.add(id);
    normalized.push(id);

    if (normalized.length >= MAX_FAVORITE_COMMANDS) {
      break;
    }
  }

  return normalized;
}

function browserStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function isFavoriteCommand(ids: readonly string[], id: string): boolean {
  return ids.includes(id);
}

/** Toggle a command's favorite state, returning the new list (newest pin first). */
export function toggleFavoriteCommand(ids: readonly string[], id: string): string[] {
  const trimmed = id.trim();

  if (trimmed.length === 0) {
    return normalizedCommandIds(ids);
  }

  if (ids.includes(trimmed)) {
    return normalizedCommandIds(ids.filter((existing) => existing !== trimmed));
  }

  return normalizedCommandIds([trimmed, ...ids]);
}

const readableCommandId = (item: unknown): string | null => typeof item === 'string' && item.trim() ? item.trim() : null;

function storedCommandIds(raw: string | null | undefined): string[] {
  const parsed: unknown = raw ? JSON.parse(raw) : [];
  return Array.isArray(parsed) ? parsed.map(readableCommandId).filter((id) => id !== null) : [];
}

/** The pins as this window last read or stored them, which tells its own unpinning from another window's new pin. */
let seenCommandIds: readonly string[] = [];

export function loadFavoriteCommands(): string[] {
  let ids: string[] = [];
  try {
    ids = normalizedCommandIds(storedCommandIds(browserStorage()?.getItem(FAVORITE_COMMANDS_STORAGE_KEY)));
  } catch { /* Blocked or damaged storage reads as no pins. */ }
  seenCommandIds = ids;
  return ids;
}

/** Entries this version cannot read stay stored; a value that is not a list is left alone. */
export function persistFavoriteCommands(ids: readonly string[]): void {
  const storage = browserStorage();

  if (!storage) {
    return;
  }

  try {
    const raw = storage.getItem(FAVORITE_COMMANDS_STORAGE_KEY);
    const next = normalizedCommandIds(ids);
    const merged = normalizedCommandIds(withRowsOfOtherWindows(next, storedCommandIds(raw), seenCommandIds, String));
    storage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, listJsonKeepingUnreadable(merged, raw, readableCommandId));
    seenCommandIds = next;
  } catch {
    // Best effort only: running a command must never fail because pinning could not persist.
  }
}
