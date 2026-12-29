import { STORAGE_FULL_OPERATION, StorageFullError, storageFullErrorFor } from '@/lib/platform/storageFullCopy';
import type { ShowNotification } from '@/lib/platform/notifications';
import { saveIngestFileSnapshot } from '@/lib/library/bulkIngest';
import { linkedFileFacts } from '@/lib/library/linkedSource';
import { MAX_DOCUMENT_VERSIONS, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import { planCapacitySafeProjectDocumentVersionV1, planRestoreProjectDocumentVersionV1 } from '@/lib/library/libraryVersionActions';
import type { ProjectChange, ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import { discardFreshProjectDocumentSnapshotV1, loadProjectDocumentFittedComposite } from '@/lib/library/projectDocuments';
import { matchesProjectPhotoHead, photoReplacementEpoch, readPhotoReplacement, versionEpochInReplacement } from '@/lib/library/projectPhotoHead';
import { withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import { PROJECT_PHOTO_TAB_COPY } from '@/lib/library/projectPhotoTabCopy';
import { pixelsToLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryDocumentVersion, LibraryProject } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { createId } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { recordedWrite } from '@/state/projectUndoStack';
import { projectExportOriginalSource, readProjectExportOriginalSource } from './projectEditExport';
import { projectUnsavedPhotoIds } from './projectEditorSession';
import { PROJECT_LINKED_COPY, projectLinkedFailureMessage } from './projectLinkedCopy';
import { followProjectPhotos } from './openPhotoFollowsProject';
import { refreshProjectPhotoCache } from './saveProjectEdit';

const COPY = {
  done: (count: number) => `${countNoun(count, 'photo')} back to the original. Each edit is kept as a version, and Undo brings it back.`,
  already: (count: number) => count === 1 ? 'This photo is the original already.' : 'These photos are the originals already.',
  partly: (done: number, left: number) => `${done > 0 ? `${countNoun(done, 'photo')} back to the original. ` : ''}${countNoun(left, 'photo')} left as ${left === 1 ? 'it was' : 'they were'}.`,
  unsaved: 'It is open with unsaved changes. Save or close it first.',
  noOriginal: 'The project holds no original of it.',
  changed: 'It changed meanwhile. Try again.',
  busy: 'It is being saved. Try again in a moment.',
  pictureMissing: 'This version’s picture is no longer on this device. The photo stays as it is.',
  failed: 'The original could not be read.',
} as const;

interface HeadMove { readonly refId: string; readonly edit: string; readonly original: string }
class LeftAlone extends Error {}

const storedProject = (projectId: string, createdAt: number): LibraryProject | undefined =>
  useLibraryStore.getState().projects.find(item => item.id === projectId && item.createdAt === createdAt && item.deletedAt === undefined);
const headOf = (ref: LibraryDocumentRef | undefined): string | null => ref?.source.kind === 'snapshot' ? ref.source.tileDocumentId : null;

/** Only an import carries the hash of the file it came from; a save of an edit drops it. */
function originalVersion(ref: LibraryDocumentRef): LibraryDocumentVersion | undefined {
  const replacement = readPhotoReplacement(ref);
  const epoch = photoReplacementEpoch(ref);
  // A photo that took a newer file keeps the earlier original as a version; its original is the file now.
  const hash = linkedFileFacts(ref)?.hash;
  return ref.versions?.find(version => version.sourceByteHash !== undefined && (hash === undefined || version.sourceByteHash === hash)
    && (!replacement || versionEpochInReplacement(replacement, version.id) === epoch));
}

/**
 * Puts one stored version in front and archives the head it replaces, in one write. The photo keeps the name it has
 * now. Refuses, writing nothing, when the version's stored picture cannot be read or the photo moved.
 */
export async function swapHead(projectId: string, createdAt: number, refId: string, from: string, to: string): Promise<'changed' | 'changed-since' | 'picture-missing'> {
  const fitted = await loadProjectDocumentFittedComposite(to, 192).catch(() => null);
  if (!fitted) return 'picture-missing';
  const thumbnail = pixelsToLibraryThumbnail(fitted.pixels);
  const written = await mutateProjectTileReferences(projectId, fresh => {
    const ref = fresh.documents.find(item => item.id === refId);
    const version = ref?.versions?.find(item => item.tileDocumentId === to);
    if (!ref || !version || headOf(ref) !== from || fresh.createdAt !== createdAt || fresh.deletedAt !== undefined) return null;
    return planRestoreProjectDocumentVersionV1(fresh, refId, version.id, createId('library-doc-version'), Date.now(),
      undefined, undefined, thumbnail ?? undefined).project;
  }, 'version-eviction');
  if (written.status !== 'changed') return 'changed-since';
  refreshProjectPhotoCache(written.project);
  return 'changed';
}

/** A linked photo's original is its file: it is stored as the new head, and the edit is archived like any earlier head. */
async function installFile(projectId: string, createdAt: number, ref: LibraryDocumentRef, file: File): Promise<string> {
  const edit = headOf(ref);
  const saved = await saveIngestFileSnapshot(file);
  let committed = false;
  let full = false;
  try {
    const written = await mutateProjectTileReferences(projectId, fresh => {
      const target = fresh.documents.find(item => item.id === ref.id);
      if (!target || headOf(target) !== edit || fresh.createdAt !== createdAt || fresh.deletedAt !== undefined
        || !matchesProjectPhotoHead(target, { tileDocumentId: edit ?? undefined, revisionAtAdd: ref.revisionAtAdd ?? null })) return null;
      const plan = planCapacitySafeProjectDocumentVersionV1(fresh, ref.id, {
        ...saved.receipt, thumbnail: saved.thumbnail, width: saved.width, height: saved.height, layerCount: saved.layerCount,
        revision: saved.revision, title: target.title, ...(saved.sourceByteHash !== undefined ? { sourceByteHash: saved.sourceByteHash } : {}),
      }, createId('library-doc-version'), Date.now(), MAX_DOCUMENT_VERSIONS);
      full = plan.refusal === 'version-slots-full';
      return plan.project;
    }, 'version-eviction');
    committed = written.status === 'changed';
    if (written.status !== 'changed') throw new LeftAlone(full ? PROJECT_LINKED_COPY.full : COPY.changed);
    refreshProjectPhotoCache(written.project);
    return saved.receipt.tileDocumentId;
  } finally {
    if (!committed) await discardFreshProjectDocumentSnapshotV1(saved.receipt).catch(() => undefined);
  }
}

/** Null when the photo is the original already. */
async function toOriginal(projectId: string, createdAt: number, refId: string): Promise<HeadMove | null> {
  const outcome = await withProjectPhotoWrite<HeadMove | null>(projectId, refId, async () => {
    const project = storedProject(projectId, createdAt);
    const ref = project?.documents.find(item => item.id === refId);
    if (!project || !ref) throw new LeftAlone(COPY.changed);
    const edit = headOf(ref);
    if (edit === null || ref.sourceByteHash !== undefined) return null;
    const { tabs, activeTabId } = useDocumentTabsStore.getState();
    const editor = useEditorStore.getState();
    if (projectUnsavedPhotoIds(project, tabs, activeTabId, editor.document, editor.dirty).has(refId)) throw new LeftAlone(COPY.unsaved);
    const version = originalVersion(ref);
    if (version) {
      const swapped = await swapHead(projectId, createdAt, refId, edit, version.tileDocumentId);
      if (swapped === 'picture-missing') throw new LeftAlone(COPY.pictureMissing);
      if (swapped !== 'changed') throw new LeftAlone(COPY.changed);
      return { refId, edit, original: version.tileDocumentId };
    }
    const source = projectExportOriginalSource(ref);
    if (!source) throw new LeftAlone(COPY.noOriginal);
    return { refId, edit, original: await installFile(projectId, createdAt, ref, await readProjectExportOriginalSource(source, ref)) };
  });
  if (typeof outcome === 'string') throw new LeftAlone(outcome === 'editor-busy' ? COPY.busy : PROJECT_PHOTO_TAB_COPY[outcome]);
  return outcome;
}

/** Moves the heads one way, or back, and counts what could not move, as the project's Undo reports it. */
async function moveHeads(projectId: string, createdAt: number, moves: readonly HeadMove[], back: boolean): Promise<ProjectChangeUndo> {
  let restored = 0, changedSince = 0, missing = 0;
  for (const { refId, edit, original } of moves) {
    if (!storedProject(projectId, createdAt)?.documents.some(ref => ref.id === refId)) { missing += 1; continue; }
    const moved = await withProjectPhotoWrite(projectId, refId, () => swapHead(projectId, createdAt, refId, back ? original : edit, back ? edit : original));
    if (moved === 'changed') restored += 1; else changedSince += 1;
  }
  await followProjectPhotos(projectId, new Set(moves.map(({ refId }) => refId)));
  return { status: storedProject(projectId, createdAt) ? 'done' : 'gone', restored, changedSince, missing };
}

function changeOf(projectId: string, createdAt: number, moves: readonly HeadMove[]): ProjectChange {
  return {
    projectId, createdAt, field: 'picture', changes: moves.map(({ refId, edit, original }) => ({ id: refId, before: edit, after: original })),
    kept: {
      undo: () => moveHeads(projectId, createdAt, moves, true),
      redo: async () => {
        const documents = storedProject(projectId, createdAt)?.documents;
        if (!moves.every(({ refId, edit }) => headOf(documents?.find(ref => ref.id === refId)) === edit)) return null;
        const { restored } = await moveHeads(projectId, createdAt, moves, false);
        return restored === moves.length ? changeOf(projectId, createdAt, moves) : null;
      },
    },
  };
}

/** Shows the picture each photo came with. The edit it replaces stays in the photo's versions, and is one Undo away. */
export async function photosBackToOriginal(project: Pick<LibraryProject, 'id' | 'createdAt'>, photos: readonly LibraryDocumentRef[],
  mayGoOn: () => boolean, showToast: ShowNotification): Promise<void> {
  const { id, createdAt } = project;
  const moves: HeadMove[] = [];
  const left: { layerName: string; message: string }[] = [];
  for (const photo of photos) {
    if (!mayGoOn()) break;
    try {
      const move = await toOriginal(id, createdAt, photo.id);
      if (move) moves.push(move);
    } catch (error) {
      const full = error instanceof StorageFullError ? error : storageFullErrorFor(error, STORAGE_FULL_OPERATION.savePhoto);
      left.push({ layerName: photo.title, message: error instanceof LeftAlone ? error.message : full?.message ?? projectLinkedFailureMessage(error, COPY.failed) });
      if (full) break;
    }
  }
  if (moves.length > 0) {
    await recordedWrite(id, async () => null, () => changeOf(id, createdAt, moves));
    await followProjectPhotos(id, new Set(moves.map(({ refId }) => refId)));
  }
  if (left.length > 0) showToast(COPY.partly(moves.length, left.length), 'error', undefined, left);
  else if (moves.length > 0) showToast(COPY.done(moves.length), 'success');
  else showToast(COPY.already(photos.length), 'info');
}
