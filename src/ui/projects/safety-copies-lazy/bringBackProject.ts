import { ingestFilesToProject, ingestSaveFailureSentence } from '@/lib/library/bulkIngest';
import { IMPORTED_ORIGINALS_DIRECTORY } from '@/lib/library/importedOriginals';
import { discardFreshProjectDocumentSnapshotV1, saveProjectDocumentSnapshotAtIdV1 } from '@/lib/library/projectDocuments';
import { contentHash, pastWith } from '@/lib/library/safetyCopies/copyContent';
import { photoKey, type CopiedProject } from '@/lib/library/safetyCopies/copyProject';
import { FolderSilentError, readStoredPhoto, writeWhole, type SafetyCopy, type SafetyCopyFolder, type SafetyCopyPhoto } from '@/lib/library/safetyCopies/safetyCopyFolder';
import { syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import { importProjectArchive, type ImportProjectArchiveResult } from '@/lib/project/projectArchive';
import { createId } from '@/model/Layer';
import { useLibraryStore } from '@/state/libraryStore';
import { saveRestoredProjectDetails } from '@/ui/projects/projectBackupDetails';
import { SAFETY_COPIES_COPY } from './safetyCopiesCopy';
import { forgetStarted, rememberStarted } from './safetyCopiesDb';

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

/** Adds the copy as a project beside those that are here. The names of `inPlaceOf` are free for it: the caller deletes those projects afterwards. */
export async function bringBackProject(
  folder: SafetyCopyFolder, copy: SafetyCopy, onPhoto: (done: number, total: number) => void, signal: AbortSignal, inPlaceOf: readonly string[] = [],
): Promise<BroughtBack> {
  const { manifest, unread } = copy;
  const byEntry = new Map(Object.values(copy.photos).map(photo => [photo.entry, photo]));
  const photos: Record<string, SafetyCopyPhoto> = {};
  let current = 0;
  const library = () => useLibraryStore.getState();
  const result = await importProjectArchive({
    manifest, unread,
    readEntry: async path => {
      const photo = byEntry.get(path);
      const bytes = photo ? await readUnlessStopped(readStoredPhoto(folder, photo), signal) : null;
      if (!bytes) throw new Error(SAFETY_COPIES_COPY.photoGone);
      return bytes;
    },
  }, {
    existingProjectNames: library().projects.filter(project => project.deletedAt === undefined && !inPlaceOf.includes(project.id)).map(project => project.name),
    createProject: async input => {
      const project = await library().createProject(input.name);
      // Without this note a half project may stay after a crash; that is no reason to bring nothing back.
      await rememberStarted(project.id, copy.id).catch(() => undefined);
      if (input.notes !== undefined) await library().setProjectNotes(project.id, input.notes);
      if (input.colorTag !== undefined) await library().setProjectColor(project.id, input.colorTag);
      return project;
    },
    saveDetails: saveRestoredProjectDetails,
    onProgress: (done, total) => { current = done; onPhoto(done, total); },
    addDocumentToProject: async (projectId, ref) => {
      await library().addDocumentToProject(projectId, ref);
      const last = copy.photos[manifest.documents[current]!.id];
      // An original's key holds its file's own date, which is new here. It is read once more and found to be the same.
      if (last) photos[ref.id] = { ...last, key: ref.source.kind === 'snapshot' ? photoKey(ref) : '' };
    },
    archiveToSnapshot: bytes => syncArchiveToSnapshot(bytes),
    saveSnapshot: input => saveProjectDocumentSnapshotAtIdV1(input, createId('library-doc')),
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
        addDocumentToProject: async (_id, ref) => {
          await library().addDocumentToProject(projectId, ref);
          const last = copy.photos[manifest.documents[current]!.id];
          if (last) photos[ref.id] = { ...last, key: '' };
        },
        // The copy decides what the project holds: a photo that was in it twice comes back twice.
        readProjectDocuments: async () => [],
      });
      if (summary.added === 0) await discard();
      return summary;
    },
  });
  // It came to its end, whole or with a list of what is missing.
  await forgetStarted([result.projectId]).catch(() => undefined);
  const whole = result.added === result.total && result.storageFull === undefined && result.details.unsaved.length === 0;
  return { result, known: whole ? { projectId: result.projectId, copyId: null, writeId: '', cameFrom: { copyId: copy.id, writeId: copy.writeId }, past: pastWith(copy.past ?? [], await contentHash(copy)), stamp: '', photos, uncopied: [] } : null };
}
