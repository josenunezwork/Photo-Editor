/** The sizes and dates of the files in a granted desktop folder: the shell's own read of a file gives no date. */
import type { LibraryDocumentFolderSource, LinkedFileDate } from '@/lib/library/types';
import type { DESKTOP_MAX_DEPTH, DESKTOP_MAX_FILES, DesktopFolderEntry } from '@/lib/platform/host/desktopBridgeContract';
import { getPlatformHost } from '@/lib/platform/host/platformHost';

// The contract's caps, held equal by their types: its code belongs to the desktop app alone.
const MAX_DEPTH: typeof DESKTOP_MAX_DEPTH = 6;
const MAX_FILES: typeof DESKTOP_MAX_FILES = 5000;

export type FolderDates = ReadonlyMap<string, LinkedFileDate>;

export async function datesInFolder(grantId: string): Promise<FolderDates> {
  const listed = await getPlatformHost().folders?.entries({ grantId, maxDepth: MAX_DEPTH, maxFiles: MAX_FILES });
  // A bare list: the shell sends its report form only to a caller that asks for it.
  const entries = listed?.ok ? listed.value as readonly DesktopFolderEntry[] : [];
  return new Map(entries.flatMap((entry) => (entry.kind === 'folder' ? [] : [[entry.path, { size: entry.size, modified: entry.modified }] as const])));
}

/** One listing serves the photos of an export that are read within this time. */
const LISTING_MS = 5_000;
const recent = new Map<string, { readonly at: number; readonly dates: Promise<FolderDates> }>();

/** Undefined when the file is not listed, so its date is not known. */
export async function dateInFolder({ grantId, path }: LibraryDocumentFolderSource): Promise<LinkedFileDate | undefined> {
  let listing = recent.get(grantId);
  if (!listing || Date.now() - listing.at > LISTING_MS) {
    listing = { at: Date.now(), dates: datesInFolder(grantId) };
    recent.set(grantId, listing);
  }
  return (await listing.dates.catch(() => null))?.get(path);
}
