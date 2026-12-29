/**
 * Pure view helpers for the Home dashboard recents card grid (IMP6). Kept in a
 * dedicated module — separate from the React `HomeDashboard` component — so the
 * thumbnail-selection logic is unit-testable in the Node
 * vitest env.
 */

import type { RecentFileEntry } from '@/lib/recent/recentFiles';
import { exactTimeTitle } from '@/lib/shell/timeFormat';

import type { LibraryDocumentFolderSource, LibraryDocumentRef, LibraryProject, RecentAsset } from './types';

/** How long ago a recent file, project or export was, for every hub surface: the app's one rule (`timeFormat.ts`). */
export { whenText as formatRecentRelativeTime, whenText as formatRecentWhen } from '@/lib/shell/timeFormat';

/** The exact date and time behind {@link formatRecentWhen}, or null when there is none to show. */
export function formatRecentExactTime(timestamp: number): string | null {
  return exactTimeTitle(timestamp) ?? null;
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

// The folder file a photo reopens from: a live folder source, or a kept photo's `originalFolder`
// (a handle original wins, as everywhere else a record carries both).
function refFolderLink(ref: LibraryDocumentRef): LibraryDocumentFolderSource | undefined {
  if (ref.source.kind === 'folder') return ref.source;
  if (ref.source.kind === 'handle' || ref.originalHandle || !ref.originalFolder) return undefined;
  return { kind: 'folder', grantId: ref.originalFolder.grantId, path: ref.originalFolder.path };
}

interface LibraryMatch {
  readonly handle?: FileSystemFileHandle;
  readonly project: LibraryProject;
  readonly ref: LibraryDocumentRef;
}

/** Every reopenable Library photo that shares the entry's name, by its file name or its title. */
function libraryMatches(entry: RecentFileEntry, projects: readonly LibraryProject[]): LibraryMatch[] {
  if (entry.kind !== 'image') return [];
  const matches: LibraryMatch[] = [];
  for (const project of projects) {
    for (const ref of project.documents) {
      const handle = ref.source.kind === 'handle' ? ref.source.handle : ref.originalHandle;
      const link = handle ? undefined : refFolderLink(ref);
      const fileName = handle ? handle.name : link?.path.slice(link.path.lastIndexOf('/') + 1);
      if (fileName !== undefined && (fileName === entry.name || ref.title === entry.name)) matches.push({ handle, project, ref });
    }
  }
  return matches;
}

/** Name is the MRU identity; refuse ambiguous Library matches rather than opening a different photo. */
export function recentLibraryHandle(entry: RecentFileEntry, projects: readonly LibraryProject[]): FileSystemFileHandle | undefined {
  const matches = libraryMatches(entry, projects).filter(match => match.handle);
  return matches.length === 1 ? matches[0].handle : undefined;
}

/**
 * The desktop folder file a recent entry reopens from, when its Library photo is linked by folder
 * grant (live or kept). Callers try `recentLibraryHandle` first; this answers only when that has no
 * handle. Same name identity and ambiguity refusal: one matching photo, counting handle and folder
 * photos together, or nothing. Read it with `readLinkedFile(link, { mustBe: ref, prompt: false })`.
 */
export function recentLibraryLink(entry: RecentFileEntry, projects: readonly LibraryProject[]): LibraryDocumentFolderSource | undefined {
  const matches = libraryMatches(entry, projects);
  return matches.length === 1 ? refFolderLink(matches[0].ref) : undefined;
}

/**
 * What a row may say about the Library photo it reopens: its project's name and thumbnail. Ask only
 * for an entry with no captured handle of its own: that handle is what opens, and a project photo
 * that merely shares its file name may be a different picture. A project in Recently Deleted is not named.
 */
export function recentLibraryPhoto(
  entry: RecentFileEntry,
  projects: readonly LibraryProject[],
): { projectName?: string; thumbnail?: string } | undefined {
  const matches = libraryMatches(entry, projects);
  const handled = matches.filter(match => match.handle);
  const match = handled.length === 1 ? handled[0] : matches.length === 1 ? matches[0] : undefined;
  if (!match) return undefined;
  return {
    projectName: match.project.deletedAt === undefined ? match.project.name : undefined,
    thumbnail: match.ref.thumbnail ?? undefined,
  };
}
