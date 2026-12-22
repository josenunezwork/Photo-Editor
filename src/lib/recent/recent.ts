import { countNoun } from '@/lib/shell/copyFormat';

export type RecentFileKind = 'image' | 'project' | 'export';

export interface RecentFileEntry {
  id: string;
  name: string;
  kind: RecentFileKind;
  timestamp: number;
}

/**
 * Deterministic join key for a recent entry, stable across re-opens because the
 * dedupe identity has always been (name, kind). The Home grid and the
 * `recentAssets` IndexedDB store use this to associate thumbnails/handles with a
 * localStorage MRU entry.
 */
export function recentEntryId(name: string, kind: RecentFileKind): string {
  return kind + ':' + name;
}

export interface RecentFilesClearSummary {
  body: string;
  confirmLabel: string;
  exportCount: number;
  imageCount: number;
  projectCount: number;
  title: string;
  totalCount: number;
}

export type RecentFilesEmptyStateKind = 'open-file' | 'clear-search';

export interface RecentFilesEmptyState {
  /** Null when the dialog footer already offers the action (Open…), so it is not offered twice. */
  actionLabel: string | null;
  body: string;
  kind: RecentFilesEmptyStateKind;
  title: string;
}

export interface RecentFileActionMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

export interface RecentFilesOverviewMeta {
  ariaLabel: string;
  countLabel: string;
  kindBreakdown: string;
  newestLabel: string;
  tooltip: string;
}

const RECENT_FILES_KEY = 'gimpshop.recentFiles.v1';
const MAX_RECENT_FILES = 12;
/** Entries this session lists but the browser refused to store. */
const unstoredIds = new Set<string>();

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

    // Migrate v1 entries in place: older entries were persisted without a stable
    // `id`. Since the dedupe identity has always been (name, kind), we can derive
    // the id deterministically without a new storage key or version bump.
    // Dedupe on the derived id (first occurrence wins, the list is newest first):
    // a hand-edited or interleaved-tab write can persist the same (name, kind)
    // twice, which would repeat a Home tile and collide on its React key.
    const seen = new Set<string>();
    const entries: RecentFileEntry[] = [];
    for (const entry of parsed.filter(isPersistedRecentFileEntry)) {
      const id = recentEntryId(entry.name, entry.kind);
      if (seen.has(id)) continue;
      seen.add(id);
      entries.push({ id, name: entry.name, kind: entry.kind, timestamp: entry.timestamp });
    }
    return entries.slice(0, MAX_RECENT_FILES);
  } catch {
    return [];
  }
}

export function rememberRecentFile(entry: Omit<RecentFileEntry, 'id' | 'timestamp'>): RecentFileEntry[] {
  const nextEntry: RecentFileEntry = {
    ...entry,
    id: recentEntryId(entry.name, entry.kind),
    timestamp: Date.now(),
  };
  const deduped = loadRecentFiles().filter((candidate) => candidate.id !== nextEntry.id);
  const next = [nextEntry, ...deduped].slice(0, MAX_RECENT_FILES);
  // MRU persistence is only a convenience. In particular, callers may invoke
  // this after a browser download has already been initiated; quota/privacy
  // failures must not turn that irreversible side effect into a thrown error.
  try {
    window.localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(next));
    unstoredIds.delete(nextEntry.id);
  } catch {
    unstoredIds.add(nextEntry.id);
    // Keep the freshly computed list for the current session even when the
    // browser refuses persistent storage.
  }
  return next;
}

/** Tells a listed entry that was never stored from one another tab has since removed. */
export function isUnstoredRecentFile(id: string): boolean {
  return unstoredIds.has(id);
}

/**
 * Drops one entry from the list as it is stored now, never from a caller's older copy: another tab may have
 * written since. An entry whose time is no longer `timestamp` was opened again, so it stays. Returns the
 * stored list, or null when the browser would not read or write it.
 */
export function forgetRecentFile(id: string, timestamp: number | undefined): RecentFileEntry[] | null {
  try {
    // loadRecentFiles reads refused storage as an empty list, which here would report a removal that never happened.
    window.localStorage.getItem(RECENT_FILES_KEY);
    const stored = loadRecentFiles();
    const next = stored.filter((entry) => entry.id !== id || entry.timestamp !== timestamp);
    if (next.length !== stored.length) {
      window.localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(next));
    }
    return next;
  } catch {
    return null;
  }
}

/** Returns whether the persisted MRU is known to have been erased. */
export function clearRecentFiles(): boolean {
  try {
    window.localStorage.removeItem(RECENT_FILES_KEY);
    return true;
  } catch {
    return false;
  }
}

export function filterRecentFiles(entries: RecentFileEntry[], query: string): RecentFileEntry[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return [...entries];
  }

  return entries.filter((entry) =>
    entry.name.toLowerCase().includes(normalizedQuery) ||
    entry.kind.toLowerCase().startsWith(normalizedQuery),
  );
}

export function recentFileKindLabel(kind: RecentFileKind): string {
  if (kind === 'project') {
    return 'Project';
  }

  if (kind === 'export') {
    return 'Export';
  }

  return 'Image';
}

/** Where a file lives, for one that reopens from a project's photo. */
export function recentFileProjectLabel(projectName: string): string {
  return 'From ' + projectName;
}

export function recentFilePickAgainMeta(entry: RecentFileEntry): RecentFileActionMeta {
  return {
    ariaLabel: 'Choose “' + entry.name + '” again',
    label: 'Choose…',
    tooltip: 'Find “' + entry.name + '” in your files again',
  };
}

export function recentFilesOverviewMeta(entries: RecentFileEntry[]): RecentFilesOverviewMeta | null {
  if (entries.length === 0) {
    return null;
  }

  const { kindParts } = recentFileKindCounts(entries);
  const newest = entries.reduce((latest, entry) => (entry.timestamp > latest.timestamp ? entry : latest), entries[0]);
  const countText = countNoun(entries.length, 'recent item');
  const kindBreakdown = formatList(kindParts);
  const newestText = 'Newest: ' + newest.name;
  const tooltip = countText + ' remembered' + (kindBreakdown ? ' (' + kindBreakdown + ')' : '') + '. ' + newestText + '.';

  return {
    ariaLabel: tooltip,
    countLabel: countText,
    kindBreakdown,
    newestLabel: newestText,
    tooltip,
  };
}

export function recentFilesEmptyState({
  hasEntries,
  query,
}: {
  hasEntries: boolean;
  query: string;
}): RecentFilesEmptyState | null {
  const trimmedQuery = query.trim();

  if (!hasEntries) {
    return {
      actionLabel: null,
      body: 'Photos and projects you open, save or export appear here.',
      kind: 'open-file',
      title: 'No recent files yet',
    };
  }

  if (trimmedQuery.length > 0) {
    return {
      actionLabel: 'Clear Search',
      body: 'No recent files match “' + trimmedQuery + '”.',
      kind: 'clear-search',
      title: 'No matching recent files',
    };
  }

  return null;
}

/** Per-kind counts plus their non-zero labels, in image, project, export order. */
function recentFileKindCounts(entries: readonly RecentFileEntry[]): {
  exportCount: number;
  imageCount: number;
  kindParts: string[];
  projectCount: number;
} {
  const imageCount = entries.filter((entry) => entry.kind === 'image').length;
  const projectCount = entries.filter((entry) => entry.kind === 'project').length;
  const exportCount = entries.filter((entry) => entry.kind === 'export').length;
  const kindParts = [
    imageCount > 0 ? countNoun(imageCount, 'image') : null,
    projectCount > 0 ? countNoun(projectCount, 'project') : null,
    exportCount > 0 ? countNoun(exportCount, 'export') : null,
  ].filter((part): part is string => part !== null);

  return { exportCount, imageCount, kindParts, projectCount };
}

function formatList(items: string[]): string {
  if (items.length === 0) {
    return '';
  }

  if (items.length === 1) {
    return items[0];
  }

  if (items.length === 2) {
    return items[0] + ' and ' + items[1];
  }

  return items.slice(0, -1).join(', ') + ', and ' + items[items.length - 1];
}

export function recentFilesClearSummary(entries: RecentFileEntry[]): RecentFilesClearSummary | null {
  if (entries.length === 0) {
    return null;
  }

  const { exportCount, imageCount, kindParts, projectCount } = recentFileKindCounts(entries);
  const kindSentence = kindParts.length > 0 ? ' (' + formatList(kindParts) + ')' : '';

  return {
    body:
      'Clear ' +
      countNoun(entries.length, 'recent item') +
      kindSentence +
      '? This only removes the Open Recent list; it does not delete files from disk or change the current document.',
    confirmLabel: 'Clear Recent',
    exportCount,
    imageCount,
    projectCount,
    title: 'Clear Recent Files',
    totalCount: entries.length,
  };
}

// The persisted shape validated on load. `id` is intentionally not required so
// legacy v1 entries (name/kind/timestamp only) still parse and get migrated.
type PersistedRecentFileEntry = Omit<RecentFileEntry, 'id'>;

function isPersistedRecentFileEntry(value: unknown): value is PersistedRecentFileEntry {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const record = value as Record<string, unknown>;
  return (
    typeof record.name === 'string' &&
    (record.kind === 'image' || record.kind === 'project' || record.kind === 'export') &&
    typeof record.timestamp === 'number' && Number.isFinite(record.timestamp)
  );
}
