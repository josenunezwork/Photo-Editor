export const MAX_RECENT_COMMANDS = 20;
export const RECENT_COMMANDS_STORAGE_KEY = 'gimpshop.recentCommands.v1';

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

    if (normalized.length >= MAX_RECENT_COMMANDS) {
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

export function recentCommandsWith(ids: readonly string[], id: string): string[] {
  return normalizedCommandIds([id, ...ids]);
}

export function loadRecentCommands(): string[] {
  const storage = browserStorage();

  if (!storage) {
    return [];
  }

  try {
    const raw = storage.getItem(RECENT_COMMANDS_STORAGE_KEY);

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

export function persistRecentCommands(ids: readonly string[]): void {
  const storage = browserStorage();

  if (!storage) {
    return;
  }

  try {
    storage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify(normalizedCommandIds(ids)));
  } catch {
    // Best effort only: command execution should never fail because command history could not persist.
  }
}

export function clearRecentCommands(): void {
  const storage = browserStorage();

  if (!storage) {
    return;
  }

  try {
    storage.removeItem(RECENT_COMMANDS_STORAGE_KEY);
  } catch {
    // Best effort only: clearing recents should never interrupt palette use.
  }
}
