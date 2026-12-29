import { ingestFilesToProject, ingestSaveFailureSentence } from '@/lib/library/bulkIngest';
import { IMPORTED_ORIGINALS_DIRECTORY } from '@/lib/library/importedOriginals';
import { discardFreshProjectDocumentSnapshotV1, saveProjectDocumentSnapshotAtIdV1 } from '@/lib/library/projectDocuments';
import { contentHash, pastWith } from '@/lib/library/safetyCopies/copyContent';
import { photoKey, type CopiedProject } from '@/lib/library/safetyCopies/copyProject';
import { FolderSilentError, readStoredPhoto, writeWhole, type SafetyCopy, type SafetyCopyFolder, type SafetyCopyPhoto } from '@/lib/library/safetyCopies/safetyCopyFolder';
import { readProjectBackupLooks } from '@/lib/library/projectBackupLooks';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import { importProjectArchive, type ImportProjectArchiveResult } from '@/lib/project/projectArchive';
import type { ProjectArchiveProjectDetails } from '@/lib/project/projectArchiveDetails';
import { createId } from '@/model/Layer';
import { useLibraryStore } from '@/state/libraryStore';
import { saveRestoredProjectDetails } from '@/ui/projects/projectBackupDetails';
import { PROJECT_GRID_VIEW_STORAGE_PREFIX } from '@/ui/projects/projectGridScrollState';
import { SAFETY_COPIES_COPY } from './safetyCopiesCopy';
import type { FoundProject } from './ownThingsHere';
import { forgetStarted, loadStarted, rememberStarted, type StartedPhotos } from './safetyCopiesDb';

/** The original goes into the app's own storage as the file it was, so it is not unpacked into pixels and copies as the same file. */
async function keepOriginal(file: File): Promise<{ handle: FileSystemFileHandle; discard: () => Promise<void> }> {
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle(IMPORTED_ORIGINALS_DIRECTORY, { create: true });
  const dot = file.name.lastIndexOf('.');
  const name = crypto.randomUUID() + (dot < 0 ? '' : file.name.slice(dot).toLowerCase());
  await writeWhole(directory, name, new Uint8Array(await file.arrayBuffer()));
  return { handle: await directory.getFileHandle(name), discard: () => directory.removeEntry(name).catch(() => undefined) };
}

export interface BroughtBack {
  readonly result: ImportProjectArchiveResult;
  /** What this device now knows of the copy; null when something is missing. The project gets a copy of its own; this one stays as it is. */
  readonly known: CopiedProject | null;
  readonly found: FoundProject;
  /** An earlier try had left a half, and this one completed it. */
  readonly wentOn: boolean;
}

const AFTER_STOP_MS = 3_000;
class StoppedError extends Error {}

/** After Stop, a file that is slow to come is not waited for. */
function readUnlessStopped<T>(read: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => { timer = setTimeout(() => reject(new StoppedError(SAFETY_COPIES_COPY.stopped)), AFTER_STOP_MS); };
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
    read.then(resolve, reject).finally(() => { clearTimeout(timer); signal.removeEventListener('abort', stop); });
  });
}

type ArchiveDeps = Parameters<typeof importProjectArchive>[1];

/** Reads photos of the copy into this browser. `add` gets each one with its id in the copy, and puts it into a project or keeps it. */
export function importFromCopy(
  folder: SafetyCopyFolder, copy: SafetyCopy, manifest: SafetyCopy['manifest'], signal: AbortSignal, onPhoto: (done: number, total: number) => void,
  { add, undo, ...deps }: Pick<ArchiveDeps, 'createProject' | 'saveDetails' | 'existingProjectNames'> & { readonly newIds: ReadonlyMap<string, string>; readonly add: (projectId: string, ref: LibraryDocumentRef, copyPhotoId: string) => Promise<void>;
    /** Gets a way to take each stored photo away again, for a caller that may end up not using them. */
    readonly undo?: (() => Promise<unknown>)[] },
): Promise<ImportProjectArchiveResult> {
  const byEntry = new Map(Object.values(copy.photos).map(photo => [photo.entry, photo]));
  let current = 0;
  const addCurrent = (projectId: string, ref: LibraryDocumentRef) => add(projectId, ref, manifest.documents[current]!.id);
  return importProjectArchive({
    manifest, unread: copy.unread,
    readEntry: async path => {
      const photo = byEntry.get(path);
      const bytes = photo ? await readUnlessStopped(readStoredPhoto(folder, photo), signal) : null;
      if (!bytes) throw new Error(SAFETY_COPIES_COPY.photoGone);
      return bytes;
    },
  }, {
    ...deps,
    onProgress: (done, total) => { current = done; onPhoto(done, total); },
    addDocumentToProject: addCurrent,
    archiveToSnapshot: bytes => syncArchiveToSnapshot(bytes),
    saveSnapshot: async input => {
      const saved = await saveProjectDocumentSnapshotAtIdV1(input, createId('library-doc'));
      undo?.push(() => discardFreshProjectDocumentSnapshotV1(saved));
      return saved;
    },
    discardSnapshot: async saved => {
      await discardFreshProjectDocumentSnapshotV1(saved as Parameters<typeof discardFreshProjectDocumentSnapshotV1>[0]);
    },
    // Ends the project here: with the folder silent, each further photo would wait its full time for nothing.
    storageFullSentence: async error => error instanceof FolderSilentError ? SAFETY_COPIES_COPY.silentFolder
      : error instanceof StoppedError ? error.message : ingestSaveFailureSentence(error),
    ingestFiles: async (sources, projectId) => {
      const source = sources[0]!;
      const { handle, discard } = await keepOriginal(source.file);
      const summary = await ingestFilesToProject([{ ...source, handle }], projectId, {
        addDocumentToProject: addCurrent,
        // The copy decides what the project holds: a photo that was in it twice comes back twice.
        readProjectDocuments: async () => [],
      });
      if (summary.added === 0) await discard(); else undo?.push(discard);
      return summary;
    },
  });
}

export interface HalfBrought { readonly projectId: string; readonly photos: StartedPhotos }

/** The half of this copy that an earlier try left, as long as each of its photos is still the one in the copy. */
export async function halfOf(copy: SafetyCopy): Promise<HalfBrought | null> {
  const { projects } = useLibraryStore.getState();
  const halves = Object.entries(await loadStarted()).flatMap(([projectId, { copyId, photos }]) => {
    const project = projects.find(entry => entry.id === projectId && entry.deletedAt === undefined);
    if (!project || copyId !== copy.id) return [];
    const here = new Set(project.documents.map(ref => ref.id));
    const fits = Object.entries(photos).every(([id, [refId, file]]) => !here.has(refId) || copy.photos[id]?.file === file);
    return fits ? [{ projectId, photos, count: here.size }] : [];
  });
  return halves.sort((a, b) => b.count - a.count)[0] ?? null;
}

/** What the half has already is the person's by now, also where it differs from the copy. */
function detailsMissingIn(project: LibraryProject, { brief, decisions, view, looks, record }: ProjectArchiveProjectDetails): ProjectArchiveProjectDetails {
  const missing = Object.fromEntries(Object.entries(record ?? {}).filter(([key]) => (project as unknown as Record<string, unknown>)[key] === undefined));
  return {
    ...(brief && !project.brief ? { brief } : {}), ...(decisions && !project.decisions?.length ? { decisions } : {}),
    ...(view && !hasGridView(project.id) ? { view } : {}), ...(looks && readProjectBackupLooks(project.id).length === 0 ? { looks } : {}),
    ...(Object.keys(missing).length > 0 ? { record: missing } : {}),
  };
}

/** Adds the copy as a project beside those that are here, or goes on in the half that an earlier try left. */
export async function bringBackProject(
  folder: SafetyCopyFolder, copy: SafetyCopy, onPhoto: (done: number, total: number) => void, signal: AbortSignal,
): Promise<BroughtBack> {
  const { manifest } = copy;
  const library = () => useLibraryStore.getState();
  const projectHere = (id: string) => library().projects.find(entry => entry.id === id);
  const half = await halfOf(copy).catch(() => null);
  const newIds = new Map(manifest.documents.map(({ id }) => [id, half?.photos[id]?.[0] ?? createId('library-doc-ref')]));
  const started = { copyId: copy.id, photos: Object.fromEntries([...newIds].map(([id, refId]) => [id, [refId, copy.photos[id]?.file ?? ''] as const])) };
  const before = new Set(half ? projectHere(half.projectId)?.documents.map(ref => ref.id) : []);
  const missing = manifest.documents.filter(({ id }) => !before.has(newIds.get(id)!));
  const photos: Record<string, SafetyCopyPhoto> = {};
  // An original's key holds its file's own date, which is new here. It is read once more and found to be the same.
  for (const { id } of manifest.documents) if (before.has(newIds.get(id)!) && copy.photos[id]) photos[newIds.get(id)!] = { ...copy.photos[id], key: '' };
  const result = await importFromCopy(folder, copy, { ...manifest, documents: missing }, signal, onPhoto, {
    newIds,
    existingProjectNames: library().projects.filter(project => project.deletedAt === undefined).map(project => project.name),
    createProject: async input => {
      const project = half ? projectHere(half.projectId)! : await library().createProject(input.name);
      // Without this note a half project may stay after a crash; that is no reason to bring nothing back.
      await rememberStarted(project.id, started).catch(() => undefined);
      if (input.notes !== undefined && project.notes === undefined) await library().setProjectNotes(project.id, input.notes);
      if (input.colorTag !== undefined && project.colorTag === undefined) await library().setProjectColor(project.id, input.colorTag);
      return project;
    },
    saveDetails: async (projectId, details) => saveRestoredProjectDetails(projectId, half ? detailsMissingIn(projectHere(projectId)!, details) : details),
    add: async (projectId, ref, copyPhotoId) => {
      await library().addDocumentToProject(projectId, ref);
      const last = copy.photos[copyPhotoId];
      if (last) photos[ref.id] = { ...last, key: ref.source.kind === 'snapshot' ? photoKey(ref) : '' };
    },
  });
  const whole = result.added === result.total && result.storageFull === undefined && result.details.unsaved.length === 0;
  // Until it is whole, the same copy goes on in it: after Stop, a full browser, or a photo that could not be read this time.
  if (whole) await forgetStarted(result.projectId).catch(() => undefined);
  return {
    result, found: foundIn(result.projectId, copy, newIds), wentOn: half !== null,
    known: whole ? { projectId: result.projectId, copyId: null, writeId: '', cameFrom: { copyId: copy.id, writeId: copy.writeId }, past: pastWith(copy.past ?? [], await contentHash(copy)), stamp: '', photos, uncopied: [] } : null,
  };
}

export const foundIn = (projectId: string, copy: SafetyCopy, newIds: ReadonlyMap<string, string>): FoundProject =>
  ({ projectId, photos: new Map([...newIds].map(([id, refId]) => [id, { id: refId, file: copy.photos[id]?.file ?? null }])) });

function hasGridView(projectId: string): boolean {
  try { return localStorage.getItem(PROJECT_GRID_VIEW_STORAGE_PREFIX + projectId) !== null; } catch { return false; }
}
