/**
 * Brings only the changed photos and metadata from another computer's safety copy into the matching local project, as
 * one step of Undo. Untouched photos are never read from disk or rewritten.
 */
import { ingestFilesToProject } from '@/lib/library/bulkIngest';
import { IMPORTED_ORIGINALS_DIRECTORY } from '@/lib/library/importedOriginals';
import { mutateProject } from '@/lib/library/libraryDb';
import { discardFreshProjectDocumentSnapshotV1, saveProjectDocumentSnapshotAtIdV1, type AuthoritativeSavedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { ProjectChange, ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import { photoKey, type CopiedProject } from '@/lib/library/safetyCopies/copyProject';
import type { SafetyCopyDiff } from '@/lib/library/safetyCopies/safetyCopyDiff';
import { readStoredPhoto, writeWhole, type SafetyCopy, type SafetyCopyFolder, type SafetyCopyPhoto } from '@/lib/library/safetyCopies/safetyCopyFolder';
import { syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import { pixelsToLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { ProjectArchiveDocumentEntry } from '@/lib/project/projectArchive';
import { createId } from '@/model/Layer';
import { refreshCachedProjectFromStorage, useLibraryStore } from '@/state/libraryStore';
import { inProjectTurn, recordProjectChangeAt, retireProjectChange } from '@/state/projectUndoStack';
import { SAFETY_COPIES_COPY } from './safetyCopiesCopy';

async function keepOriginal(file: File): Promise<{ handle: FileSystemFileHandle; discard: () => Promise<void> }> {
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle(IMPORTED_ORIGINALS_DIRECTORY, { create: true });
  const dot = file.name.lastIndexOf('.');
  const name = crypto.randomUUID() + (dot < 0 ? '' : file.name.slice(dot).toLowerCase());
  await writeWhole(directory, name, new Uint8Array(await file.arrayBuffer()));
  return { handle: await directory.getFileHandle(name), discard: () => directory.removeEntry(name).catch(() => undefined) };
}

function entryFileName(entry: string): string {
  const slash = entry.lastIndexOf('/');
  return slash >= 0 ? entry.slice(slash + 1) : entry;
}

export interface AppliedSafetyCopyChanges {
  readonly projectId: string;
  readonly projectName: string;
  readonly updatedPhotos: number;
  readonly addedPhotos: number;
  readonly updatedMetadata: number;
  readonly skipped: readonly { readonly title: string; readonly reason: string }[];
  readonly known: CopiedProject | null;
  /** Reverts the project back to its exact state before this merge, in one step. */
  readonly undo: () => Promise<boolean>;
}

/**
 * Applies only the changed photos, added photos, ratings, flags, titles, and project notes/color from `copy` onto
 * `localProject`. Registers one Undo step on the project undo stack and returns a direct `undo` callback.
 */
export async function applySafetyCopyChanges(
  folder: SafetyCopyFolder,
  copy: SafetyCopy,
  localProject: LibraryProject,
  localKnown: CopiedProject | null,
  diff: SafetyCopyDiff,
  onPhoto: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<AppliedSafetyCopyChanges> {
  const toRead = diff.edited.length + diff.added.length;
  let done = 0;
  const skipped: { title: string; reason: string }[] = [];
  const replacements = new Map<string, LibraryDocumentRef>();
  const additions: LibraryDocumentRef[] = [];
  const createdSnapshots: AuthoritativeSavedProjectDocumentSnapshot[] = [];
  const createdOriginals: (() => Promise<void>)[] = [];
  const nextPhotos: Record<string, SafetyCopyPhoto> = { ...(localKnown?.photos ?? {}) };

  const materialize = async (
    incoming: ProjectArchiveDocumentEntry,
    photo: SafetyCopyPhoto,
    targetRefId: string,
  ): Promise<LibraryDocumentRef | null> => {
    signal.throwIfAborted();
    const bytes = await readStoredPhoto(folder, photo);
    if (!bytes) {
      skipped.push({ title: incoming.title, reason: SAFETY_COPIES_COPY.photoGone });
      return null;
    }
    if (incoming.sourceKind === 'snapshot') {
      const snapshot = await syncArchiveToSnapshot(bytes);
      const saved = await saveProjectDocumentSnapshotAtIdV1({
        document: snapshot.document,
        ...(snapshot.savedSelections !== undefined ? { savedSelections: snapshot.savedSelections } : {}),
        composite: snapshot.composite,
        readLayerPixels: layer => snapshot.layerPixels.get(layer.id) ?? null,
        ...(snapshot.layerDeepPixels?.size ? { readLayerDeepPixels: layer => snapshot.layerDeepPixels?.get(layer.id) ?? null } : {}),
        readMaskPixels: layer => snapshot.maskPixels.get(layer.id) ?? null,
      }, createId('library-doc'));
      createdSnapshots.push(saved);
      const ref: LibraryDocumentRef = {
        id: targetRefId,
        title: incoming.title,
        width: incoming.width,
        height: incoming.height,
        layerCount: incoming.layerCount,
        thumbnail: pixelsToLibraryThumbnail(snapshot.composite),
        source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, ...(saved.fidelity !== undefined ? { fidelity: saved.fidelity } : {}) },
        addedAt: incoming.addedAt,
        revisionAtAdd: snapshot.document.revision,
        storageBytes: saved.estimatedBytes,
        ...(incoming.rating !== undefined ? { rating: incoming.rating } : {}),
        ...(incoming.flag !== undefined ? { flag: incoming.flag } : {}),
        ...(incoming.edited ? { edited: true } : {}),
        ...(incoming.product ? { product: incoming.product } : {}),
        ...(incoming.productFamily ? { productFamily: incoming.productFamily } : {}),
      };
      nextPhotos[targetRefId] = { ...photo, key: photoKey(ref) };
      return ref;
    }
    const file = new File([bytes as Uint8Array<ArrayBuffer>], entryFileName(incoming.entry));
    const { handle, discard } = await keepOriginal(file);
    let created: LibraryDocumentRef | null = null;
    const summary = await ingestFilesToProject([{
      file,
      handle,
      refId: targetRefId,
      title: incoming.title,
      addedAt: incoming.addedAt,
      ...(incoming.rating !== undefined ? { rating: incoming.rating } : {}),
      ...(incoming.flag !== undefined ? { flag: incoming.flag } : {}),
      ...(incoming.product ? { product: incoming.product } : {}),
      ...(incoming.productFamily ? { productFamily: incoming.productFamily } : {}),
    }], localProject.id, {
      addDocumentToProject: async (_projectId, ref) => { created = ref; },
      readProjectDocuments: async () => [],
    });
    if (summary.added === 0 || !created) {
      await discard();
      skipped.push({ title: incoming.title, reason: summary.skipped[0]?.reason ?? SAFETY_COPIES_COPY.photoGone });
      return null;
    }
    createdOriginals.push(discard);
    nextPhotos[targetRefId] = { ...photo, key: '' };
    return created;
  };

  try {
    for (const item of diff.edited) {
      onPhoto(done, toRead);
      const materialized = await materialize(item.incoming, item.photo, item.localRefId);
      if (materialized) replacements.set(item.localRefId, materialized);
      done += 1;
    }
    for (const item of diff.added) {
      onPhoto(done, toRead);
      const materialized = await materialize(item.incoming, item.photo, createId('library-doc-ref'));
      if (materialized) additions.push(materialized);
      done += 1;
    }
    onPhoto(toRead, toRead);
  } catch (error) {
    for (const saved of createdSnapshots) await discardFreshProjectDocumentSnapshotV1(saved).catch(() => undefined);
    for (const discard of createdOriginals) await discard().catch(() => undefined);
    throw error;
  }

  const ratingById = new Map(diff.ratings.map(item => [item.localRefId, item.rating]));
  const flagById = new Map(diff.flags.map(item => [item.localRefId, item.flag]));
  const titleById = new Map(diff.renamed.map(item => [item.localRefId, item.title]));

  let beforeSnapshot: LibraryProject | null = null;
  let afterSnapshot: LibraryProject | null = null;
  await inProjectTurn(localProject.id, async () => {
    await mutateProject(localProject.id, current => {
      if (current.deletedAt !== undefined || current.createdAt !== localProject.createdAt) return null;
      beforeSnapshot = current;
      const updatedDocs = current.documents.map(ref => {
        const replaced = replacements.get(ref.id);
        let next: LibraryDocumentRef = replaced ? { ...replaced } : { ...ref };
        if (ratingById.has(ref.id)) {
          const rating = ratingById.get(ref.id);
          if (rating === undefined) delete next.rating; else next.rating = rating;
        }
        if (flagById.has(ref.id)) {
          const flag = flagById.get(ref.id);
          if (flag === undefined) delete next.flag; else next.flag = flag;
        }
        if (titleById.has(ref.id)) next = { ...next, title: titleById.get(ref.id)! };
        return next;
      });
      const nextProject: LibraryProject = {
        ...current,
        updatedAt: Math.max(Date.now(), current.updatedAt + 1),
        documents: [...updatedDocs, ...additions],
        ...(diff.notesChanged ? { notes: copy.manifest.project.notes } : {}),
        ...(diff.colorTagChanged ? { colorTag: copy.manifest.project.colorTag } : {}),
      };
      if (diff.notesChanged && copy.manifest.project.notes === undefined) delete nextProject.notes;
      if (diff.colorTagChanged && copy.manifest.project.colorTag === undefined) delete nextProject.colorTag;
      afterSnapshot = nextProject;
      return nextProject;
    });
  });

  if (!beforeSnapshot || !afterSnapshot) {
    for (const saved of createdSnapshots) await discardFreshProjectDocumentSnapshotV1(saved).catch(() => undefined);
    for (const discard of createdOriginals) await discard().catch(() => undefined);
    throw new Error('The project could not be updated.');
  }

  await refreshCachedProjectFromStorage(localProject.id).catch(() => undefined);

  const savedBefore: LibraryProject = beforeSnapshot;
  const savedAfter: LibraryProject = afterSnapshot;
  let reverted = false;

  const performUndo = async (): Promise<ProjectChangeUndo> => {
    if (reverted) return { status: 'done', restored: 0, changedSince: 0, missing: 0 };
    let restored = false;
    await mutateProject(localProject.id, current => {
      if (current.deletedAt !== undefined || current.createdAt !== savedBefore.createdAt) return null;
      restored = true;
      return { ...savedBefore, updatedAt: Math.max(Date.now(), current.updatedAt + 1) };
    });
    if (!restored) return { status: 'gone', restored: 0, changedSince: 0, missing: 0 };
    reverted = true;
    await refreshCachedProjectFromStorage(localProject.id).catch(() => undefined);
    return {
      status: 'done',
      restored: replacements.size + additions.length + diff.ratings.length + diff.flags.length + diff.renamed.length + (diff.notesChanged ? 1 : 0),
      changedSince: 0,
      missing: 0,
      said: 'Undid changes brought in from safety copy.',
    };
  };

  const change: ProjectChange = {
    projectId: localProject.id,
    createdAt: localProject.createdAt,
    field: 'photos',
    changes: [
      ...[...replacements.keys(), ...additions.map(ref => ref.id)].map(id => ({ id, before: null, after: null })),
      ...(replacements.size === 0 && additions.length === 0 ? [{ id: localProject.id, before: null, after: null }] : []),
    ],
    kept: {
      name: 'Bring in changes from safety copy',
      undo: performUndo,
      redo: async () => {
        if (!reverted) return null;
        let reapplied = false;
        await mutateProject(localProject.id, current => {
          if (current.deletedAt !== undefined || current.createdAt !== savedAfter.createdAt) return null;
          reapplied = true;
          return { ...savedAfter, updatedAt: Math.max(Date.now(), current.updatedAt + 1) };
        });
        if (!reapplied) return null;
        reverted = false;
        await refreshCachedProjectFromStorage(localProject.id).catch(() => undefined);
        return change;
      },
    },
  };
  recordProjectChangeAt(change);

  const undo = async (): Promise<boolean> => {
    if (reverted) return false;
    const outcome = await inProjectTurn(localProject.id, performUndo);
    if (outcome.status === 'done' && outcome.restored > 0) {
      retireProjectChange(change);
      return true;
    }
    return false;
  };

  const live = useLibraryStore.getState().projects.find(project => project.id === localProject.id);
  const whole = skipped.length === 0 && live !== undefined;
  const known: CopiedProject | null = whole && localKnown ? {
    ...localKnown,
    cameFrom: { copyId: copy.id, writeId: copy.writeId },
    stamp: '',
    photos: nextPhotos,
  } : null;

  const updatedMetadata = diff.ratings.length + diff.flags.length + diff.renamed.length + (diff.notesChanged ? 1 : 0) + (diff.colorTagChanged ? 1 : 0);
  return {
    projectId: localProject.id,
    projectName: localProject.name,
    updatedPhotos: replacements.size,
    addedPhotos: additions.length,
    updatedMetadata,
    skipped,
    known,
    undo,
  };
}
