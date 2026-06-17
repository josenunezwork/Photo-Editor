export type RecentFileKind = 'image' | 'project' | 'export';

export interface RecentFileEntry {
  name: string;
  kind: RecentFileKind;
  timestamp: number;
}

const RECENT_FILES_KEY = 'gimpshop.recentFiles.v1';
const MAX_RECENT_FILES = 8;

export function loadRecentFiles(): RecentFileEntry[] {
  try {
    const raw = window.localStorage.getItem(RECENT_FILES_KEY);

    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter(isRecentFileEntry).slice(0, MAX_RECENT_FILES);
  } catch {
    return [];
  }
}

export function rememberRecentFile(entry: Omit<RecentFileEntry, 'timestamp'>): RecentFileEntry[] {
  const nextEntry: RecentFileEntry = {
    ...entry,
    timestamp: Date.now(),
  };
  const deduped = loadRecentFiles().filter((candidate) => candidate.name !== entry.name || candidate.kind !== entry.kind);
  const next = [nextEntry, ...deduped].slice(0, MAX_RECENT_FILES);
  window.localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(next));
  return next;
}

function isRecentFileEntry(value: unknown): value is RecentFileEntry {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const record = value as Record<string, unknown>;
  return (
    typeof record.name === 'string' &&
    (record.kind === 'image' || record.kind === 'project' || record.kind === 'export') &&
    typeof record.timestamp === 'number'
  );
}
