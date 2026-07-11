// Pinned command-palette commands. Mirrors recentCommands but favorites are an
// explicit, user-curated set (toggled with a star) rather than usage-evicted.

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

export function loadFavoriteCommands(): string[] {
  const storage = browserStorage();

  if (!storage) {
    return [];
  }

  try {
    const raw = storage.getItem(FAVORITE_COMMANDS_STORAGE_KEY);

    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return normalizedCommandIds(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return [];
  }
}

export function persistFavoriteCommands(ids: readonly string[]): void {
  const storage = browserStorage();

  if (!storage) {
    return;
  }

  try {
    storage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify(normalizedCommandIds(ids)));
  } catch {
    // Best effort only: running a command must never fail because pinning could not persist.
  }
}
