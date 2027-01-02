/** Keeps finished pictures of a set as new versions of their photos: the versions before stay, and the whole Keep is one step of the project's Undo. */
import { keepsAtOnce, oneAfterAnother } from '@/lib/automation/askSet/sideBySide';
import type { Pixels } from '@/lib/automation/askSet/types';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { findArchivedHeadVersion } from '@/lib/library/projectHeadRevert';
import { addedPhotoMark } from '@/lib/library/projectChangeUndo';
import { matchesProjectPhotoHead, projectPhotoHead } from '@/lib/library/projectPhotoHead';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import type { ProjectSnapshotHashScope } from '@/lib/library/projectDocuments';
import { withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import { pixelsToLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { StorageFullError } from '@/lib/platform/storageFullCopy';
import { beginHubKeep } from '@/lib/shell/agentWorkspaceLayout';
import { createDocument } from '@/model/Document';
import { createId, createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { StoredAskSetKeepEntry } from '@/ui/automation/agentRun/creative/partner/askSetKeepAllBatch';
import type { AskSetKeptPhoto } from '@/ui/automation/agentRun/creative/partner/askSetKeepStep';
import { followProjectPhotos } from '@/ui/projects/openPhotoFollowsProject';
import { projectUnsavedPhotoIds } from '@/ui/projects/projectEditorSession';
import { isProjectPhotoConflictMessage, PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';

import { askParts } from './setRunAskParts';
import { SET_RUN_COPY as COPY } from './setRunCopy';
import type { FileFacts } from './setRunPhotos';

export interface ToKeep { readonly tileId: string; /** As it was at Send. */ readonly ref: LibraryDocumentRef; readonly file: FileFacts | null; readonly picture: () => Promise<Pixels> }
export type KeptOne = { readonly tileId: string; readonly tile: string } | { readonly tileId: string; readonly refused: string };

export const unsavedIn = (projectId: string): ReadonlySet<string> => {
  const project = useLibraryStore.getState().projects.find((one) => one.id === projectId), { activeTabId, tabs } = useDocumentTabsStore.getState(), { dirty, document } = useEditorStore.getState();
  return project ? projectUnsavedPhotoIds(project, tabs, activeTabId, document, dirty) : new Set();
};

/** How Undo finds the way back from what Keep installed. */
export function entryOf(before: LibraryDocumentRef, saved: LibraryDocumentRef, file: FileFacts | null): StoredAskSetKeepEntry | null {
  if (saved.source.kind !== 'snapshot') return null;
  const { source } = before, own = { refId: before.id, title: before.title, keptTileDocumentId: saved.source.tileDocumentId };
  if (source.kind === 'snapshot') { const archived = findArchivedHeadVersion(before, saved); return archived ? { ...own, kind: 'version', archivedVersionId: archived.id, beforeImportedSnapshot: before.importedSnapshot } : null; }
  if (source.kind !== 'handle' && source.kind !== 'folder') return null;
  return {
    ...own, kind: source.kind, ...(source.kind === 'folder' ? { folder: { grantId: source.grantId, path: source.path } } : {}),
    keptFidelity: saved.source.fidelity, keptStorageBytes: saved.storageBytes, keptRevision: saved.revisionAtAdd ?? 1,
    beforeWidth: before.width, beforeHeight: before.height, beforeLayerCount: before.layerCount, beforeRevisionAtAdd: before.revisionAtAdd, beforeStorageBytes: before.storageBytes,
    ...(file ? { beforeSourceByteHash: file.hash, beforeFileSize: file.size } : { keepReadFailed: true as const }),
  };
}

/** A picture as a photo of one layer. */
export function onePhoto(name: string, { data, height, width }: Pixels) {
  const composite = { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, size = { name, width, height }, layer = createRasterLayer(size), document = createDocument({ ...size, layers: [layer], activeLayerId: layer.id });
  return { composite, document, reads: { readLayerPixels: ({ id }: { readonly id: string }) => (id === layer.id ? composite : null), readMaskPixels: () => null } };
}

/** Confirms against IndexedDB that the project is still live and this photo really moved or left it. */
async function isPhotoChangedInStored(projectId: string, createdAt: number, sent: LibraryDocumentRef): Promise<boolean> {
  const at = projectPhotoHead(sent);
  if (!at) return false;
  const loaded = await loadProjectStrict(projectId).catch(() => undefined);
  if (!loaded || loaded.createdAt !== createdAt || loaded.deletedAt !== undefined) return false;
  const ref = loaded.documents.find((one) => one.id === sent.id);
  return !ref || !matchesProjectPhotoHead(ref, { tileDocumentId: at.tileDocumentId });
}

/** What the photos of one Keep share: the list of what is stored, and whose turn it is to enter the project. */
interface KeepTogether { readonly stored: ProjectSnapshotHashScope; readonly turn: () => Promise<void> }
async function keepOne(projectId: string, projectCreatedAt: number, { file, picture, ref: sent }: ToKeep, { stored, turn }: KeepTogether): Promise<{ readonly saved: LibraryDocumentRef; readonly entry: StoredAskSetKeepEntry | null } | string> {
  if (unsavedIn(projectId).has(sent.id)) return COPY.unsaved;
  const project = useLibraryStore.getState().projects.find((one) => one.id === projectId);
  if (!project || project.createdAt !== projectCreatedAt || project.deletedAt !== undefined) return COPY.failed;
  const at = projectPhotoHead(sent), ref = project.documents.find((one) => one.id === sent.id);
  if (!at) return COPY.changed;
  if (!ref || !matchesProjectPhotoHead(ref, { tileDocumentId: at.tileDocumentId })) {
    return await isPhotoChangedInStored(projectId, projectCreatedAt, sent) ? COPY.changed : COPY.failed;
  }
  const { composite, document, reads } = onePhoto(ref.title, await picture());
  const saved = await withProjectPhotoWrite(projectId, ref.id, () => saveProjectEdit(projectId, ref, document, { showToast: () => undefined } as unknown as Parameters<typeof saveProjectEdit>[3], 'editable', {
    expectedHead: projectPhotoHead(ref), bakedAskVisits: Promise.resolve(undefined),
    photo: {
      document, thumbnail: () => Promise.resolve(pixelsToLibraryThumbnail(composite)),
      store: async () => { const saved = await (await loadProjectDocuments()).saveProjectDocumentSnapshotAtIdV1({ document, fidelity: 'editable', composite, ...reads }, createId('library-doc'), stored); await turn(); return saved; },
    },
  }));
  return typeof saved === 'string' ? COPY.isOpen : { saved, entry: entryOf(ref, saved, file) };
}

/** Gives the name of the Keep, for Undo All. After each photo its way back is stored, so that a Keep that is cut off can be undone as far as it came. */
export async function keepSet(projectId: string, all: readonly ToKeep[], words: string, signal: AbortSignal, tell: (one: KeptOne) => void, /** New photos that belong to the same step, put in after the others: each is handed to `add`. `most`: how many there are at the most, with those that were refused above. */ more?: { readonly most: number; readonly put: (add: (ref: LibraryDocumentRef) => void) => Promise<void> }): Promise<string | null> {
  const project = useLibraryStore.getState().projects.find((one) => one.id === projectId);
  if (!project || project.deletedAt !== undefined) {
    for (const one of all) tell({ tileId: one.tileId, refused: COPY.failed });
    return null;
  }
  const { keepStep: { beginAskSetKeepStep }, keepUndo: { tellAskProject, undoStoredAskSetKeepBatch }, keptBatches: { recordAskSetKeepBatch } } = askParts();
  const actionId = createId('ask-set'), finish = beginAskSetKeepStep(projectId, actionId, undoStoredAskSetKeepBatch, words), release = useEditorStore.getState().hubOpen ? beginHubKeep() : null, kept: AskSetKeptPhoto[] = [], of = more?.most ?? all.length;
  const add = (one: AskSetKeptPhoto): void => {
    kept.push(one);
    recordAskSetKeepBatch({ actionId, projectId, projectCreatedAt: project.createdAt, entries: kept.flatMap(({ entry }) => (entry ? [entry] : [])) });
    // Its Undo All hangs on this line, also after the app was closed in the middle.
    tellAskProject({ projectId, projectCreatedAt: project.createdAt }, COPY.keptOf(kept.length, of), actionId);
  };
  try {
    // Photos are read and stored side by side, but enter the project and its way back one at a time: a Keep that is cut off never leaves more than one photo without the other.
    const stored: ProjectSnapshotHashScope = {}, turns = oneAfterAnother();
    let next = 0, isFull = false;
    const keepNext = async (): Promise<void> => { while (next < all.length && !signal.aborted && !isFull) {
      const one = all[next]!, { end, turn } = turns();
      next += 1;
      try {
        const done = await keepOne(projectId, project.createdAt, one, { stored, turn });
        if (typeof done === 'string') { tell({ tileId: one.tileId, refused: done }); continue; }
        add({ refId: one.ref.id, title: one.ref.title, entry: done.entry });
        tell({ tileId: one.tileId, tile: done.saved.source.kind === 'snapshot' ? done.saved.source.tileDocumentId : '' });
      } catch (error) {
        const refused = error instanceof StorageFullError ? error.message
          : error instanceof Error && isProjectPhotoConflictMessage(error.message) ? COPY.changed
          : error instanceof Error && error.message === PROJECT_LINKED_COPY.changed
            ? (await isPhotoChangedInStored(projectId, project.createdAt, one.ref) ? COPY.changed : COPY.failed)
          : COPY.failed;
        tell({ tileId: one.tileId, refused });
        if (error instanceof StorageFullError) isFull = true;
      } finally { end(); }
    } };
    await Promise.all(Array.from({ length: Math.min(all.length, keepsAtOnce(navigator.hardwareConcurrency || 1)) }, keepNext));
    if (kept.length) await followProjectPhotos(projectId, new Set(kept.map(({ refId }) => refId)));
    await more?.put((ref) => { if (ref.source.kind === 'snapshot') add({ refId: ref.id, title: ref.title, entry: { refId: ref.id, title: ref.title, keptTileDocumentId: ref.source.tileDocumentId, kind: 'added', addedMark: addedPhotoMark(ref) } }); });
    return kept.length ? actionId : null;
  } finally { try { await finish(kept); } finally { release?.(); } }
}
