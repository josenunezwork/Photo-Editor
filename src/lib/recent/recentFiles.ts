import { storedRows } from '@/lib/platform/storedList';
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

const RECENT_FILES_KEY = 'gimpshop.recentFiles.v1';
const MAX_RECENT_FILES = 12;
/** Entries this session lists but the browser refused to store. */
const unstoredIds = new Set<string>();

/** The oldest entries were stored without an id; it always follows from name and kind. The list is newest first. */
const recentFiles = storedRows<RecentFileEntry>({
  key: RECENT_FILES_KEY, strict: true,
  row: entry => isPersistedRecentFileEntry(entry) ? { id: recentEntryId(entry.name, entry.kind), name: entry.name, kind: entry.kind, timestamp: entry.timestamp } : null,
  tidy: entries => entries.filter((entry, at) => entries.findIndex(({ id }) => id === entry.id) === at).slice(0, MAX_RECENT_FILES),
});

export const loadRecentFiles = (): RecentFileEntry[] => [...recentFiles.read()];

export function rememberRecentFile(entry: Omit<RecentFileEntry, 'id' | 'timestamp'>): RecentFileEntry[] {
  const nextEntry: RecentFileEntry = {
    ...entry,
    id: recentEntryId(entry.name, entry.kind),
    timestamp: Date.now(),
  };
  let next: readonly RecentFileEntry[] = [];
  const { stored } = recentFiles.change(entries => next = [nextEntry, ...entries.filter(({ id }) => id !== nextEntry.id)].slice(0, MAX_RECENT_FILES));
  // A file that could not be stored stays on the list of this visit, with a mark that says so.
  if (stored) unstoredIds.delete(nextEntry.id); else unstoredIds.add(nextEntry.id);
  return [...next];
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
  const { stored, value } = recentFiles.change(entries => entries.filter((entry) => entry.id !== id || entry.timestamp !== timestamp));
  return stored ? [...value] : null;
}

export const clearRecentFiles = (): boolean => recentFiles.change(() => []).stored;

export function recentFileKindLabel(kind: RecentFileKind): string {
  if (kind === 'project') {
    return 'Project';
  }

  if (kind === 'export') {
    return 'Export';
  }

  return 'Image';
}

/** Per-kind counts plus their non-zero labels, in image, project, export order. */
export function recentFileKindCounts(entries: readonly RecentFileEntry[]): {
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

export function formatList(items: string[]): string {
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
      countNoun(entries.length, 'recent file') +
      kindSentence +
      '? Your files and open photos stay as they are. Photos saved in projects and recovery copies stay in the list.',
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
