/**
 * Pure view helpers for the Home dashboard recents card grid (IMP6). Kept in a
 * dedicated module — separate from the React `HomeDashboard` component — so the
 * relative-time and thumbnail-selection logic is unit-testable in the Node
 * vitest env. Mirrors the `notificationAgeLabel` style from `notifications.ts`.
 */

import type { RecentFileEntry } from '@/lib/recent/recent';

import type { LibraryDocumentFolderSource, LibraryDocumentRef, LibraryProject, RecentAsset } from './types';

/**
 * A short, human-friendly "time since" label for a recent entry's timestamp,
 * e.g. "Just now", "5 minutes ago", "3 hours ago", "2 days ago". Falls back to
 * an em dash for non-finite input. `now` is injectable for deterministic tests.
 */
export function formatRecentRelativeTime(timestamp: number, now: number = Date.now()): string {
  if (!Number.isFinite(timestamp)) {
    return '—';
  }

  const ageMs = Math.max(0, now - timestamp);

  if (ageMs < 60_000) {
    return 'Just now';
  }

  const minutes = Math.floor(ageMs / 60_000);

  if (minutes < 60) {
    return `${minutes.toString()} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  }

  const hours = Math.floor(minutes / 60);

  if (hours < 24) {
    return `${hours.toString()} ${hours === 1 ? 'hour' : 'hours'} ago`;
  }

  const days = Math.floor(hours / 24);

  if (days < 7) {
    return `${days.toString()} ${days === 1 ? 'day' : 'days'} ago`;
  }

  const weeks = Math.floor(days / 7);
  return `${weeks.toString()} ${weeks === 1 ? 'week' : 'weeks'} ago`;
}

const RELATIVE_LIMIT_MS = 28 * 24 * 60 * 60_000;

/** A stored timestamp is only checked to be a number, and Intl throws on one outside the Date range. */
function recentDate(timestamp: number): Date | null {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** When a recent file was last used: relative for four weeks, then the date ("Nov 3", with the year once it differs). */
export function formatRecentWhen(timestamp: number, now: number = Date.now()): string {
  const date = recentDate(timestamp);
  if (!date) return '—';
  if (now - timestamp < RELATIVE_LIMIT_MS) return formatRecentRelativeTime(timestamp, now);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) }).format(date);
}

/** The exact date and time behind {@link formatRecentWhen}, or null when there is none to show. */
export function formatRecentExactTime(timestamp: number): string | null {
  const date = recentDate(timestamp);
  return date ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date) : null;
}

/**
 * The preview thumbnail data URL for a recent entry, looked up from the library
 * `recentAssets` side-table by the entry's stable id, or `undefined` when no
 * thumbnail was captured (e.g. a downloaded export, or a fallback browser).
 */
export function recentAssetThumbnail(
  recentAssets: Record<string, RecentAsset>,
  entry: RecentFileEntry,
): string | undefined {
  return recentAssets[entry.id]?.thumbnail;
}

/**
 * True when a recent entry has a re-grantable file handle cached — i.e. clicking
 * its card can reopen the file losslessly instead of falling back to the picker.
 */
export function recentAssetHasHandle(
  recentAssets: Record<string, RecentAsset>,
  entry: RecentFileEntry,
): boolean {
  return Boolean(recentAssets[entry.id]?.handle);
}

/** Name is the MRU identity; refuse ambiguous Library matches rather than opening a different photo. */
export function recentLibraryHandle(entry: RecentFileEntry, projects: readonly LibraryProject[]): FileSystemFileHandle | undefined {
  if (entry.kind !== 'image') return undefined;
  const refs = projects.flatMap(project => project.documents).filter(ref => {
    const handle = ref.source.kind === 'handle' ? ref.source.handle : ref.originalHandle;
    return !!handle && (handle.name === entry.name || ref.title === entry.name);
  });
  if (refs.length !== 1) return undefined;
  return refs[0].source.kind === 'handle' ? refs[0].source.handle : refs[0].originalHandle;
}

// The folder file a photo reopens from: a live folder source, or a kept photo's `originalFolder`
// (a handle original wins, as everywhere else a record carries both).
function refFolderLink(ref: LibraryDocumentRef): LibraryDocumentFolderSource | undefined {
  if (ref.source.kind === 'folder') return ref.source;
  if (ref.source.kind === 'handle' || ref.originalHandle || !ref.originalFolder) return undefined;
  return { kind: 'folder', grantId: ref.originalFolder.grantId, path: ref.originalFolder.path };
}

/**
 * The desktop folder file a recent entry reopens from, when its Library photo is linked by folder
 * grant (live or kept). Callers try `recentLibraryHandle` first; this answers only when that has no
 * handle. Same name identity and ambiguity refusal: one matching photo, counting handle and folder
 * photos together, or nothing. Read it with `readLinkedFile(link, { prompt: false })`.
 */
export function recentLibraryLink(entry: RecentFileEntry, projects: readonly LibraryProject[]): LibraryDocumentFolderSource | undefined {
  if (entry.kind !== 'image') return undefined;
  const refs = projects.flatMap(project => project.documents).filter(ref => {
    const handle = ref.source.kind === 'handle' ? ref.source.handle : ref.originalHandle;
    if (handle) return handle.name === entry.name || ref.title === entry.name;
    const link = refFolderLink(ref);
    return !!link && (link.path.slice(link.path.lastIndexOf('/') + 1) === entry.name || ref.title === entry.name);
  });
  return refs.length === 1 ? refFolderLink(refs[0]) : undefined;
}
