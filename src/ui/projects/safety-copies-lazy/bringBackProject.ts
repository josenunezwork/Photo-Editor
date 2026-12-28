import { ingestFilesToProject, ingestSaveFailureSentence } from '@/lib/library/bulkIngest';
import { IMPORTED_ORIGINALS_DIRECTORY } from '@/lib/library/importedOriginals';
import { discardFreshProjectDocumentSnapshotV1, saveProjectDocumentSnapshotAtIdV1 } from '@/lib/library/projectDocuments';
import { photoKey, type CopiedProject } from '@/lib/library/safetyCopies/copyProject';
import { readStoredPhoto, writeWhole, type SafetyCopy, type SafetyCopyFolder, type SafetyCopyPhoto } from '@/lib/library/safetyCopies/safetyCopyFolder';
import { syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import { importProjectArchive, type ImportProjectArchiveResult } from '@/lib/project/projectArchive';
import { createId } from '@/model/Layer';
import { useLibraryStore } from '@/state/libraryStore';
import { saveRestoredProjectDetails } from '@/ui/projects/projectBackupDetails';
import { SAFETY_COPIES_COPY } from './safetyCopiesCopy';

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

/** Adds the copy as a project beside those that are here. Nothing is replaced. */
export async function bringBackProject(folder: SafetyCopyFolder, copy: SafetyCopy, onPhoto: (done: number, total: number) => void): Promise<BroughtBack> {
  const { manifest, unread } = copy;
  const byEntry = new Map(Object.values(copy.photos).map(photo => [photo.entry, photo]));
  const photos: Record<string, SafetyCopyPhoto> = {};
  let current = 0;
  const library = () => useLibraryStore.getState();
  const result = await importProjectArchive({
    manifest, unread,
    readEntry: async path => {
      const photo = byEntry.get(path);
      const bytes = photo ? await readStoredPhoto(folder, photo) : null;
      if (!bytes) throw new Error(SAFETY_COPIES_COPY.photoGone);
      return bytes;
    },
  }, {
    existingProjectNames: library().projects.filter(project => project.deletedAt === undefined).map(project => project.name),
    createProject: async input => {
      const project = await library().createProject(input.name);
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
    storageFullSentence: ingestSaveFailureSentence,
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
  const whole = result.added === result.total && result.storageFull === undefined && result.details.unsaved.length === 0;
  return { result, known: whole ? { projectId: result.projectId, copyId: null, writeId: '', cameFrom: { copyId: copy.id, writeId: copy.writeId }, stamp: '', photos, uncopied: [] } : null };
}
