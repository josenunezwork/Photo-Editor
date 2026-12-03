import { MAX_LIBRARY_PROJECT_DOCUMENTS } from '@/lib/library/libraryDb';
import { availableProjectName, reserveProjectName } from '@/lib/library/projectNames';
import { DIRECTORY_SCAN_MAX_DEPTH, DIRECTORY_SCAN_MAX_FILES, PROJECT_DIRECTORY_SCAN_MAX_DEPTH } from '@/lib/platform/fsAccess';

/**
 * Several photos dropped on the open Project Hub become one new project instead of one editor tab each.
 * `useDocumentIO` decides the route and hands the files over here; the Projects section creates the
 * project, imports the photos with the ordinary project import and opens Ask on the set.
 */

/** Fewer photos than this keep the editor path: one dropped photo opens in the editor as before. */
export const DROP_PROJECT_MIN_PHOTOS = 2;

const PHOTO_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'] as const;

/** Choose scan bounds at the drop, before the folder's contents determine the route. */
export function dropFolderScanOptions(hubOpenAtDrop: boolean) {
  return hubOpenAtDrop
    ? { maxDepth: PROJECT_DIRECTORY_SCAN_MAX_DEPTH, maxFiles: MAX_LIBRARY_PROJECT_DOCUMENTS }
    : { maxDepth: DIRECTORY_SCAN_MAX_DEPTH, maxFiles: DIRECTORY_SCAN_MAX_FILES };
}

/**
 * A flat photo the project import reads as a raster. Layered documents (PSD, OpenRaster, GIMPshop
 * projects) are not photos here: a drop that holds one keeps today's open-in-tabs behaviour.
 */
export function isDropProjectPhotoName(name: string): boolean {
  const lower = name.toLowerCase();
  return PHOTO_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/**
 * Whether a drop becomes a new project. The decision reads the hub's visibility at the moment of the
 * drop and the names of the files the editor could open; unsupported files in the same drop are
 * reported and left out either way, as they are for a drop into tabs.
 */
export function hubDropRoutesToProject(hubOpenAtDrop: boolean, openableNames: readonly string[]): boolean {
  return hubOpenAtDrop
    && openableNames.length >= DROP_PROJECT_MIN_PHOTOS
    && openableNames.every(isDropProjectPhotoName);
}

/**
 * The new project's name: the dropped folder's name when there was exactly one folder, otherwise the
 * day's date. A name already used on this device gets the next free ` (n)` suffix, so two drops on the
 * same day stay distinguishable on the project grid.
 */
export function dropProjectName(input: Readonly<{
  folderName?: string | null;
  now: Date;
  existingNames: readonly string[];
  locale?: string;
}>): string {
  return availableProjectName(dropProjectBaseName(input), new Set(input.existingNames));
}

function dropProjectBaseName(input: Pick<Parameters<typeof dropProjectName>[0], 'folderName' | 'now' | 'locale'>): string {
  const folder = input.folderName?.trim() ?? '';
  return folder || new Intl.DateTimeFormat(input.locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(input.now);
}

/**
 * Stands in for the project id while a drop's photos are read: the project is saved only once they are,
 * so the import writes into a list in memory and never into a stored project.
 */
export const DROP_STAGING_PROJECT_ID = 'hub-drop-staging';

/**
 * Chooses the new project's name as {@link dropProjectName} does and holds it until `release`, which the
 * caller runs once the project is saved (the Library then lists the name) or the drop ends without one.
 */
export function reserveDropProjectName(input: Parameters<typeof dropProjectName>[0]): ReturnType<typeof reserveProjectName> {
  return reserveProjectName(dropProjectBaseName(input), input.existingNames);
}

/** The dropped photos, already filtered to what the project import reads, and the way back to tabs. */
export interface DropProjectRequest {
  readonly files: readonly File[];
  /** Index-aligned with `files`; a handle makes the import a linked one that copies no pixels. */
  readonly handles: readonly (FileSystemFileHandle | null)[];
  readonly folderName: string | null;
  /** Present for an explicit folder picker import and its scan result. */
  readonly folderScan?: { readonly limitReached: boolean };
  /** Photos beyond the project limit, left out before the import reads them. */
  readonly omitted?: number;
  /** Opens the admitted files as editor tabs. */
  readonly openInTabs: () => void;
}

// Drops wait here while Projects loads and while an earlier drop still owns the progress controls.
const pending: DropProjectRequest[] = [];
const listeners = new Set<() => void>();
let reading = false;

export function requestDropProject(request: DropProjectRequest): void {
  pending.push(request);
  notifyDropProjectQueue();
}

export function takeDropProjectRequest(): DropProjectRequest | null {
  const request = pending.shift();
  if (request) notifyDropProjectQueue();
  return request ?? null;
}

export function getPendingDropProjectCount(): number {
  return pending.length;
}

export function clearPendingDropProjects(): void {
  if (pending.length === 0) return;
  pending.length = 0;
  notifyDropProjectQueue();
}

function notifyDropProjectQueue(): void {
  listeners.forEach((listener) => listener());
}

export async function processNextDropProject(start: (request: DropProjectRequest) => Promise<void>): Promise<void> {
  if (reading) return;
  reading = true;
  try {
    const request = takeDropProjectRequest();
    if (request) await start(request);
  } finally {
    reading = false;
    if (pending.length > 0) notifyDropProjectQueue();
  }
}

export function subscribeDropProjectRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
