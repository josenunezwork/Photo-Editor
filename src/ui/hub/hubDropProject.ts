import { FOREIGN_IMAGE_EXTENSIONS } from '@/lib/image/foreignImageFormat';
import { RASTER_IMAGE_EXTENSIONS } from '@/lib/image/openableImageFile';
import { MAX_LIBRARY_PROJECT_DOCUMENTS } from '@/lib/library/libraryDb';
import { availableProjectName, reserveProjectName } from '@/lib/library/projectNames';
import { DIRECTORY_SCAN_MAX_DEPTH, DIRECTORY_SCAN_MAX_FILES, PROJECT_DIRECTORY_SCAN_MAX_DEPTH } from '@/lib/platform/fsAccess';
import { useLibraryStore } from '@/state/libraryStore';
import type { LibraryProjectFolderSource } from '@/lib/library/types';
import { findProjectContainingPhotos, findProjectLinkingFolder, type FolderMatch } from './hubFolderMatch';
import { dropProjectBaseName } from '@/ui/hub/hubDropPreviews';

/**
 * Several photos dropped on the open Project Hub become one new project instead of one editor tab each.
 * `useDocumentIO` decides the route and hands the files over here; the Projects section creates the
 * project, imports the photos with the ordinary project import and opens Ask on the set.
 */

/** Fewer photos than this keep the editor path: one dropped photo opens in the editor as before. */
export const DROP_PROJECT_MIN_PHOTOS = 2;

const PHOTO_EXTENSIONS: readonly string[] = [...RASTER_IMAGE_EXTENSIONS, ...FOREIGN_IMAGE_EXTENSIONS];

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
  readonly folderScan?: {
    readonly limitReached: boolean;
    /** What the scan left out, in sentences for the import's one notice. */
    readonly notes?: readonly string[];
  };
  /**
   * A desktop folder grant (desktop only). With it, each photo is linked by grant and the path at its
   * index in `paths`; `files` then only name the photos and hold no bytes, and the new project keeps
   * the grant as its folder.
   */
  readonly folderSource?: LibraryProjectFolderSource;
  /** Index-aligned with `files`: each photo's path inside `folderSource`'s folder. */
  readonly paths?: readonly string[];
  /** Index-aligned with `files`: each granted file's byte size as reported by the desktop shell. */
  readonly sizes?: readonly number[];
  /** Photos beyond the project limit, left out before the import reads them. */
  readonly omitted?: number;
  /** Entries skipped during folder scanning (unreadable files, unsupported images) to include in Import Results. */
  readonly preSkipped?: readonly { readonly name: string; readonly reason: string }[];
  /** Opens the admitted files as editor tabs. */
  readonly openInTabs: () => void;
  /**
   * When present, photos that a stored project already holds (same linked files) skip project creation and
   * this runs with that project instead. Anything uncertain still creates the project.
   */
  readonly onAlreadyInProject?: (match: FolderMatch) => void;
}

/** One folder gets one notice: what happened first, then what the scan left out. */
export function joinFolderNotes(message: string | null, notes: readonly string[] = []): string {
  return [...(message ? [message] : []), ...notes].join(' ');
}

/** Saved with the new project: the desktop folder grant it was imported from, when there is one. */
export function dropProjectFolderSource(drop: Pick<DropProjectRequest, 'folderSource' | 'paths'>): LibraryProjectFolderSource | null {
  return drop.folderSource && drop.paths ? drop.folderSource : null;
}

// Drops wait here while Projects loads and while an earlier drop still owns the progress controls.
const pending: DropProjectRequest[] = [];
const listeners = new Set<() => void>();
let reading = false;

// Requests that may match an existing project are checked in arrival order; later ones wait behind them,
// so the queue keeps the order the drops happened in.
let matching: Promise<void> | null = null;
let matchingCount = 0;

function enqueueDropProject(request: DropProjectRequest): void {
  pending.push(request);
  notifyDropProjectQueue();
}

async function enqueueUnlessMatched(request: DropProjectRequest): Promise<void> {
  let match: FolderMatch | null = null;
  if (request.onAlreadyInProject) {
    const { projects } = useLibraryStore.getState();
    const folder = grantPhotos(request);
    match = folder ? findProjectLinkingFolder(projects, folder) : await findProjectContainingPhotos(projects, request.handles);
  }
  if (match) {
    try { request.onAlreadyInProject?.(match); } catch { enqueueDropProject(request); }
    return;
  }
  enqueueDropProject(request);
}

function grantPhotos(request: DropProjectRequest): { grantId: string; paths: readonly string[] } | null {
  return request.folderSource && request.paths ? { grantId: request.folderSource.grantId, paths: request.paths } : null;
}

export function requestDropProject(request: DropProjectRequest): void {
  // Only a stored project with linked photos can match; with none, the request queues at once as before.
  const linkedKind = grantPhotos(request) ? 'folder' : 'handle';
  const needsCheck = request.onAlreadyInProject !== undefined
    && (linkedKind === 'folder' || request.handles.some((handle) => handle != null))
    && useLibraryStore.getState().projects.some((project) => project.archivedAt === undefined && project.deletedAt === undefined
      && project.documents.some((doc) => doc.source.kind === linkedKind));
  if (!needsCheck && matchingCount === 0) {
    enqueueDropProject(request);
    return;
  }
  matchingCount += 1;
  matching = (matching ?? Promise.resolve())
    .then(() => (needsCheck ? enqueueUnlessMatched(request) : enqueueDropProject(request)))
    .catch(() => enqueueDropProject(request))
    .finally(() => { matchingCount -= 1; });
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

/** A multi-photo drop on Start: holds the complete project-creation request alongside all dropped photo files. */
export interface StartDropChoice {
  readonly projectRequest: DropProjectRequest;
  readonly convertFiles: readonly File[];
}

type StartDropChoiceHandler = (choice: StartDropChoice) => void;
let startDropChoiceHandler: StartDropChoiceHandler | null = null;

/** Registers Start's Open / Convert choice banner so multi-photo drops reuse `useDocumentIO`'s full scan and refusal flow. */
export function registerStartDropChoiceHandler(handler: StartDropChoiceHandler | null): () => void {
  startDropChoiceHandler = handler;
  return () => {
    if (startDropChoiceHandler === handler) startDropChoiceHandler = null;
  };
}

/** Offers a Start-screen multi-photo drop to Start's inline choice banner; returns false when Start is not active. */
export function offerStartDropChoice(choice: StartDropChoice): boolean {
  if (!startDropChoiceHandler) return false;
  startDropChoiceHandler(choice);
  return true;
}

/**
 * The dropped files themselves, shown on the landing's tiles while their import runs. One object URL
 * per file the browser can draw among the first `limit`, by its position in the drop; `null` for the
 * rest. A URL is revoked once that photo's stored thumbnail replaces it, and every one left is revoked
 * when the landing ends.
 */
export interface DropPreviews {
  readonly urls: readonly (string | null)[];
  /** Revokes the URL at `index`; a second call, or a file without one, does nothing. */
  release(index: number): void;
  /** Revokes every URL still held. Safe to call more than once. */
  releaseAll(): void;
  /**
   * The drop position of each written file name, matching repeated names in drop order and skipping
   * positions already claimed; `-1` when no unclaimed file has that name.
   */
  claim(fileName: string): number;
}

export type ObjectUrlApi = Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>;

