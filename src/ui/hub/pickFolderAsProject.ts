import { MAX_DOCUMENT_TABS } from '@/lib/document/documentTabs';
import { countNoun } from '@/lib/shell/copyFormat';
import { BRING_BACK_COMMAND, showSafetyCopies } from '@/lib/shell/safetyCopiesOpen';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { pickFolderSource } from '@/lib/platform/folderSource';
import { pickDirectory, PROJECT_DIRECTORY_SCAN_MAX_DEPTH, scanOpenableFilesInDirectory } from '@/lib/platform/fsAccess';
import { getPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_FOLDER_SCAN_MAX_FILES, folderScanDepthNotice, folderScanLimitNotice, folderScanUnreadableSubfoldersNotice, folderScanWasTruncated } from '@/ui/projects/folderScanCopy';
import { projectImportFeedback } from '@/ui/projects/projectImportResult';
import { joinFolderNotes, requestDropProject } from './hubDropProject';
import { HUB_FOLDER_MATCH_COPY } from './hubFolderMatchCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';

type FolderProjectPickerDeps = Pick<CanvasActions, 'showToast' | 'openFileList'> & {
  beforeRequest?: () => void;
};

let pickingFolder = false;

/** A second pick while one is still reading is dropped, so this must not promise it will open later. */
export const FOLDER_PICK_BUSY_NOTICE = 'Already reading a folder. Try again when it finishes.';
/** "Open in tabs" when not one of the folder's photos could be read. */
export const FOLDER_TABS_UNREADABLE_NOTICE = 'Couldn’t read these photos from the folder. Check that it is still there and try again.';
/** Picking a safety copies folder with Import Folder would import checksum-named copies as raw photos. */
export const SAFETY_COPIES_FOLDER_NOTICE = 'This folder holds safety copies of projects, not a folder of photos.';

const SAFETY_COPIES_MARK_FILE = 'safety-copies.json';
const SAFETY_COPIES_MARK_FORMAT = 'gates-safety-copies';
const SAFETY_COPIES_SUBFOLDER = /^Project Copies(?: \d+)?$/iu;

function isSafetyCopiesMarkText(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && (parsed as { format?: unknown }).format === SAFETY_COPIES_MARK_FORMAT;
  } catch {
    return false;
  }
}

async function readSmallFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  if (typeof file.arrayBuffer === 'function') return new TextDecoder().decode(await file.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
    reader.readAsText(file);
  });
}

async function hasSafetyCopiesMark(directory: FileSystemDirectoryHandle): Promise<boolean> {
  if (typeof directory.getFileHandle !== 'function') return false;
  try {
    const handle = await directory.getFileHandle(SAFETY_COPIES_MARK_FILE);
    const file = await handle.getFile();
    return file.size < 4096 && isSafetyCopiesMarkText(await readSmallFileText(file));
  } catch {
    return false;
  }
}

/** True when `directory` is a safety copies folder itself, or holds only a `Project Copies` safety folder. */
async function isSafetyCopiesDirectory(directory: FileSystemDirectoryHandle): Promise<boolean> {
  if (await hasSafetyCopiesMark(directory)) return true;
  if (typeof directory.getDirectoryHandle !== 'function' || typeof directory.values !== 'function') return false;
  let foundCopies = false;
  try {
    for await (const entry of directory.values()) {
      if (entry.name.startsWith('.')) continue;
      if (entry.kind === 'directory' && SAFETY_COPIES_SUBFOLDER.test(entry.name)) {
        const sub = await directory.getDirectoryHandle(entry.name).catch(() => null);
        if (sub && await hasSafetyCopiesMark(sub)) { foundCopies = true; continue; }
      }
      return false;
    }
  } catch {
    return false;
  }
  return foundCopies;
}

function offerBringBackProjects(deps: FolderProjectPickerDeps, directory?: FileSystemDirectoryHandle): void {
  projectImportFeedback(() => deps.showToast(SAFETY_COPIES_FOLDER_NOTICE, 'info', {
    label: BRING_BACK_COMMAND,
    run: () => {
      useLibraryStore.getState().setHubSection('projects');
      useLibraryStore.getState().selectHubProject(null);
      showSafetyCopies('bring-back', directory ?? null);
    },
  }));
}

// The shell's listing caps: deepest level it enters and names it returns (folders included).
const GRANT_MAX_DEPTH = 6;
const GRANT_MAX_LISTED = 5000;

/** What a folder scan left out, a sentence each. */
function folderScanNotes({ limitReached, skippedDirectoriesAtMaxDepth, unreadableDirectories = 0 }: {
  limitReached: boolean; skippedDirectoriesAtMaxDepth: number; unreadableDirectories?: number;
}): string[] {
  return [
    ...(limitReached ? [folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES)] : []),
    ...(skippedDirectoriesAtMaxDepth > 0 ? [folderScanDepthNotice(skippedDirectoriesAtMaxDepth, PROJECT_DIRECTORY_SCAN_MAX_DEPTH)] : []),
    ...(unreadableDirectories > 0 ? [folderScanUnreadableSubfoldersNotice(unreadableDirectories)] : []),
  ];
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** What a granted folder holds that the project import reads: names and paths only, nothing read yet. */
export async function listGrantPhotos(folders: PlatformFoldersSection, grantId: string, accept: (name: string) => boolean): Promise<{
  readonly photos: { readonly path: string; readonly name: string; readonly modified: number; readonly size: number }[];
  readonly skippedImages: readonly { readonly name: string; readonly reason: string }[];
  /** The shell stopped at its cap, so names past it were never listed. */
  readonly listingCut: boolean;
  readonly skippedDirectoriesAtMaxDepth: number;
}> {
  // The shell counts 0 = the folder's own children; the browser scan counts 1.
  const hostDepth = Math.min(GRANT_MAX_DEPTH, Math.max(0, PROJECT_DIRECTORY_SCAN_MAX_DEPTH - 1));
  const listed = await folders.entries({ grantId, maxDepth: hostDepth, maxFiles: GRANT_MAX_LISTED });
  if (!listed.ok) throw new Error(`folder listing failed (${listed.code})`);
  return listGrantEntries(listed.value, accept);
}

function findGrantedSafetyCopiesMark(entries: readonly { readonly path: string; readonly kind: 'file' | 'folder' }[]): string | null {
  if (entries.some(entry => entry.kind === 'file' && entry.path === SAFETY_COPIES_MARK_FILE)) return SAFETY_COPIES_MARK_FILE;
  const subMark = entries.find(entry => entry.kind === 'file' && /^Project Copies(?: \d+)?\/safety-copies\.json$/iu.test(entry.path));
  if (!subMark) return null;
  const prefix = `${subMark.path.slice(0, subMark.path.indexOf('/') + 1)}`;
  const folderName = prefix.slice(0, -1);
  const onlyCopies = entries.every(entry => entry.path === folderName || entry.path.startsWith(prefix) || baseName(entry.path).startsWith('.'));
  return onlyCopies ? subMark.path : null;
}

async function listGrantEntries(entries: readonly { readonly path: string; readonly kind: 'file' | 'folder'; readonly size: number; readonly modified: number }[], accept: (name: string) => boolean): Promise<{
  readonly photos: { readonly path: string; readonly name: string; readonly modified: number; readonly size: number }[];
  readonly skippedImages: readonly { readonly name: string; readonly reason: string }[];
  /** The shell stopped at its cap, so names past it were never listed. */
  readonly listingCut: boolean;
  readonly skippedDirectoriesAtMaxDepth: number;
}> {
  const hostDepth = Math.min(GRANT_MAX_DEPTH, Math.max(0, PROJECT_DIRECTORY_SCAN_MAX_DEPTH - 1));
  const { skippedFolderImageReason } = await import('@/lib/library/bulkIngestSummary');
  const photos: { path: string; name: string; modified: number; size: number }[] = [];
  const skippedImages: { name: string; reason: string }[] = [];
  // The cap counts every name (folders and non-photos included) and a longer reply is refused, so a
  // full reply is a cut one: count it truncated however few photos it held, as the browser scan does.
  let listingCut = folderScanWasTruncated(entries.length, GRANT_MAX_LISTED);
  let skippedDirectoriesAtMaxDepth = 0;
  for (const entry of entries) {
    if (entry.kind === 'folder') {
      if (entry.path.split('/').length - 1 === hostDepth) skippedDirectoriesAtMaxDepth += 1;
      continue;
    }
    const name = baseName(entry.path);
    if (!accept(name)) {
      const reason = skippedFolderImageReason(name);
      if (reason) skippedImages.push({ name, reason });
      continue;
    }
    if (photos.length < PROJECT_FOLDER_SCAN_MAX_FILES) {
      photos.push({ path: entry.path, name, modified: entry.modified, size: entry.size });
    } else {
      listingCut = true;
    }
  }
  return { photos, skippedImages, listingCut, skippedDirectoriesAtMaxDepth };
}

/**
 * The desktop pick: the folder stays where it is and each photo is linked by the shell's grant and
 * its path. Only names are listed here; the import reads each photo when its turn comes.
 */
async function pickGrantedFolderAsProject(
  folders: PlatformFoldersSection,
  deps: FolderProjectPickerDeps,
): Promise<'requested' | 'cancelled' | 'empty'> {
  const source = await pickFolderSource({ folders });
  if (!source?.record) return 'cancelled';
  const folderSource = source.record;
  const { isIngestableFileName } = await import('@/lib/library/bulkIngest');
  const hostDepth = Math.min(GRANT_MAX_DEPTH, Math.max(0, PROJECT_DIRECTORY_SCAN_MAX_DEPTH - 1));
  const listedCheck = await folders.entries({ grantId: folderSource.grantId, maxDepth: hostDepth, maxFiles: GRANT_MAX_LISTED });
  if (!listedCheck.ok) throw new Error(`folder listing failed (${listedCheck.code})`);
  const markPath = findGrantedSafetyCopiesMark(listedCheck.value);
  if (markPath !== null) {
    const read = await folders.read({ grantId: folderSource.grantId, path: markPath }).catch(() => null);
    if (read?.ok && read.value.byteLength < 4096 && isSafetyCopiesMarkText(new TextDecoder().decode(read.value))) {
      offerBringBackProjects(deps);
      return 'empty';
    }
  }
  const { photos, skippedImages, listingCut, skippedDirectoriesAtMaxDepth } = await listGrantEntries(listedCheck.value, isIngestableFileName);
  const limitReached = listingCut;
  const notes = folderScanNotes({ limitReached, skippedDirectoriesAtMaxDepth });
  if (photos.length === 0) {
    // A cut listing with no photos in it is not an empty folder: the limit note says why.
    const reason = limitReached ? null : skippedImages.length > 0
      ? (await import('@/lib/library/bulkIngestSummary')).ingestSummaryToast({ added: 0, skipped: [...skippedImages], total: skippedImages.length, stopped: false })
      : PROJECTS_SECTION_COPY.importFolderEmpty;
    projectImportFeedback(() => deps.showToast(joinFolderNotes(reason, notes), 'info'));
    return 'empty';
  }
  // Names only: these hold no bytes.
  const files = photos.map((photo) => new File([], photo.name, { lastModified: photo.modified }));
  const paths = photos.map((photo) => photo.path);
  const sizes = photos.map((photo) => photo.size);
  deps.beforeRequest?.();
  requestDropProject({
    files,
    handles: files.map(() => null),
    folderName: folderSource.name,
    folderScan: { limitReached, notes },
    folderSource,
    paths,
    sizes,
    ...(skippedImages.length > 0 ? { preSkipped: skippedImages } : {}),
    openInTabs: () => { void openGrantedInTabs(folderSource.grantId, paths, deps); },
    onAlreadyInProject: (match) => {
      const open = () => useLibraryStore.getState().selectHubProject(match.projectId);
      projectImportFeedback(() => deps.showToast(HUB_FOLDER_MATCH_COPY.alreadyInProject(match.name), 'info', { label: HUB_FOLDER_MATCH_COPY.open, run: open }));
    },
  });
  return 'requested';
}

/**
 * "Open in tabs" for a granted folder: its photos are read only now, one at a time, and only as many
 * as the tabs can hold; the rest are reported skipped, as the browser pick's list is. Unreadable ones
 * are left out and the next photo takes their place.
 */
async function openGrantedInTabs(grantId: string, paths: readonly string[], deps: FolderProjectPickerDeps): Promise<void> {
  const files: File[] = [];
  let unreadable = 0;
  let next = 0;
  while (next < paths.length && files.length < MAX_DOCUMENT_TABS) {
    const path = paths[next];
    next += 1;
    try {
      const read = await readLinkedFile({ kind: 'folder', grantId, path }, { prompt: false });
      if (read.ok) files.push(read.file);
      else unreadable += 1;
    } catch {
      // Left out, as an unreadable file in a browser drop is.
      unreadable += 1;
    }
  }
  if (files.length === 0) {
    // Not one could be read: say so rather than open nothing in silence.
    if (paths.length > 0) projectImportFeedback(() => deps.showToast(FOLDER_TABS_UNREADABLE_NOTICE, 'error'));
    return;
  }
  await deps.openFileList(files, {});
  const unread = paths.length - next;
  const notices: string[] = [];
  if (unread > 0) notices.push(`${unread.toString()} file${unread === 1 ? '' : 's'} skipped — document tab limit`);
  if (unreadable > 0) notices.push(unread > 0 ? `${unreadable.toString()} couldn’t be read` : `${countNoun(unreadable, 'photo')} couldn’t be read`);
  if (notices.length > 0) deps.showToast(notices.join('; '), 'info');
}

export async function pickFolderAsProject(deps: FolderProjectPickerDeps): Promise<'requested' | 'cancelled' | 'empty' | 'failed' | 'busy'> {
  if (pickingFolder) {
    // The second pick is dropped, not queued: say so, or the click looks like it did nothing.
    projectImportFeedback(() => deps.showToast(FOLDER_PICK_BUSY_NOTICE, 'info'));
    return 'busy';
  }
  pickingFolder = true;
  try {
    // Desktop: the shell's own picker and a folder grant, so the photos stay linked where they are.
    const folders = getPlatformHost().folders;
    if (folders) return await pickGrantedFolderAsProject(folders, deps);
    // The native picker needs the click's user activation before loading the classifier.
    const directory = await pickDirectory();
    if (!directory) return 'cancelled';
    if (await isSafetyCopiesDirectory(directory)) {
      offerBringBackProjects(deps, directory);
      return 'empty';
    }

    const [{ isIngestableFileName }, { classifyError, ingestSummaryToast, skippedFolderImageReason }] = await Promise.all([
      import('@/lib/library/bulkIngest'),
      import('@/lib/library/bulkIngestSummary'),
    ]);
    const skippedImages: { name: string; reason: string }[] = [];
    const accept = (name: string): boolean => {
      if (isIngestableFileName(name)) return true;
      const reason = skippedFolderImageReason(name);
      if (reason) skippedImages.push({ name, reason });
      return false;
    };
    const { entries, skippedDirectoriesAtMaxDepth, unreadableFiles, unreadableDirectories } = await scanOpenableFilesInDirectory(directory, accept, {
      maxDepth: PROJECT_DIRECTORY_SCAN_MAX_DEPTH,
      maxFiles: PROJECT_FOLDER_SCAN_MAX_FILES,
    });
    const limitReached = folderScanWasTruncated(entries.length, PROJECT_FOLDER_SCAN_MAX_FILES);
    const notes = folderScanNotes({ limitReached, skippedDirectoriesAtMaxDepth, unreadableDirectories });
    if (entries.length === 0) {
      if (unreadableFiles.length > 0) {
        projectImportFeedback(() => deps.showToast(joinFolderNotes(PROJECTS_SECTION_COPY.importFolderFailed, notes), 'error'));
        return 'failed';
      }
      if (skippedImages.length > 0) {
        projectImportFeedback(() => deps.showToast(joinFolderNotes(ingestSummaryToast({
          added: 0, skipped: [...skippedImages], total: skippedImages.length, stopped: false,
        }), notes), 'info'));
        return 'empty';
      }
      projectImportFeedback(() => deps.showToast(joinFolderNotes(PROJECTS_SECTION_COPY.importFolderEmpty, notes), 'info'));
      return 'empty';
    }

    const preSkipped = [
      ...unreadableFiles.map((entry) => ({ name: entry.name, reason: classifyError(entry.error) })),
      ...skippedImages,
    ];

    const files = entries.map(entry => entry.file);
    const handles = entries.map(entry => entry.handle);
    deps.beforeRequest?.();
    requestDropProject({
      files,
      handles,
      folderName: directory.name,
      folderScan: { limitReached, notes },
      ...(preSkipped.length > 0 ? { preSkipped } : {}),
      openInTabs: () => { void deps.openFileList(files, {}, handles); },
      onAlreadyInProject: (match) => {
        const open = () => useLibraryStore.getState().selectHubProject(match.projectId);
        projectImportFeedback(() => deps.showToast(HUB_FOLDER_MATCH_COPY.alreadyInProject(match.name), 'info', { label: HUB_FOLDER_MATCH_COPY.open, run: open }));
      },
    });
    return 'requested';
  } catch {
    projectImportFeedback(() => deps.showToast(PROJECTS_SECTION_COPY.importFolderFailed, 'error'));
    return 'failed';
  } finally {
    pickingFolder = false;
  }
}
