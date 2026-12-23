import type { Document } from '@/model/Document';
import type { LibraryDocumentRef, LibraryProject, SnapshotFidelity } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { loadProjectStrict, MAX_DOCUMENT_VERSIONS, mutateProjectTileReferences, ProjectFromNewerVersionError, projectMetadataBytes } from '@/lib/library/libraryDb';
import { STORAGE_FULL_OPERATION, storageFullErrorFor, type StorageFullError } from '@/lib/platform/storageFullCopy';
import { matchesProjectPhotoHead, projectPhotoHead, type ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { recordProjectDocumentCommit, getProjectDocumentLink } from './projectDocumentLinkage';
import { projectPhotoConflictOrigin, tellOf8BitProjectSave } from './projectDocumentLinkState';
import { askToKeepProjectsAfterSave } from '@/lib/library/storagePersistence';
import { captureFittingLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { askPhotoConversationKey } from '@/lib/library/askPhotoConversations';
import { readAskPhotoEditMemory, rememberAskPhotoBakedSnapshot } from '@/lib/library/askPhotoEditMemory';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { readProjectCollectionSaveReceipt } from './projectCollectionSaveState';
import { projectAskPhotoBakeScopes } from './projectAskPhotoMemory';
import { projectPhotoConflictMessage, PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

/** A Keep-bound capture installs one head, preserving all old versions and the original handle. */
export async function saveProjectEdit(projectId: string, ref: LibraryDocumentRef, document: Document,
  actions: Pick<CanvasActions, 'snapshotComposite' | 'captureLibrarySnapshot' | 'showToast'>,
  fidelity: SnapshotFidelity = 'editable', options: Readonly<{ assertMaySave?: () => boolean; expectedHead?: ProjectPhotoHead }> = {}) {
  const project = useLibraryStore.getState().projects.find(item => item.id === projectId);
  const link = getProjectDocumentLink(document.id);
  if (!project || project.deletedAt !== undefined) throw new Error(COPY.changed);
  const linked = link?.projectId === projectId && link.refId === ref.id ? link : undefined;
  const projectCreatedAt = linked?.projectCreatedAt ?? project.createdAt;
  const expectedHead = options.expectedHead ?? linked?.head ?? projectPhotoHead(ref);
  if (!expectedHead) throw new Error(COPY.changed);
  const current = () => useEditorStore.getState().document === document && (options.assertMaySave?.() ?? true);
  if (!current()) throw new Error(COPY.changed);
  // Document values are immutable; a receipt matches only the exact value and saved head.
  const previous = readProjectCollectionSaveReceipt(document, projectId, ref.id);
  if (ref.source.kind === 'snapshot' && previous?.tileDocumentId === ref.source.tileDocumentId && previous.fidelity === fidelity && !previous.leftPictureOut) {
    const fresh = await loadProjectStrict(projectId);
    const target = fresh?.documents.find(item => item.id === ref.id);
    if (!current() || !fresh || fresh.createdAt !== projectCreatedAt || fresh.deletedAt !== undefined || !target) throw new Error(COPY.changed);
    if (!matchesProjectPhotoHead(target, expectedHead) || target.source.kind !== 'snapshot'
      || target.source.tileDocumentId !== previous.tileDocumentId) {
      refreshProjectPhotoCache(fresh);
      throw new Error(projectPhotoConflictMessage(projectPhotoConflictOrigin(fresh, target, document)));
    }
    actions.showToast?.(COPY.alreadySaved, 'info');
    return ref;
  }
  if (project.unreadablePhotos) throw new ProjectFromNewerVersionError();

  const [{ planCapacitySafeProjectDocumentVersionV1 }, { discardFreshProjectDocumentSnapshotV1 }] = await Promise.all([
    import('@/lib/library/libraryVersionActions'),
    import('@/lib/library/projectDocuments'),
  ]);
  if (!current()) throw new Error(COPY.changed);
  const request = { documentId: document.id, expectedDocument: document, expectedRevision: document.revision };
  const thumbnail = await captureFittingLibraryThumbnail(async () => (await actions.snapshotComposite({ maxEdge: 192, ...request }))?.dataUrl ?? null);
  if (!current()) throw new Error(COPY.changed);

  const memoryKey = askPhotoConversationKey(projectId, project.createdAt, ref.id);
  const scopes = projectAskPhotoBakeScopes(document.id);
  const bakedVisits = readAskPhotoEditMemory(memoryKey).filter(keep => keep.bakedIn?.some(scope => scopes.includes(scope)))
    .map(keep => keep.visit);
  const saved = await actions.captureLibrarySnapshot(fidelity, { ...request, ownedFresh: true, pictureOptional: true });
  let committed = false;
  let stale = false;
  let quota: StorageFullError | null = null;
  let postimage: LibraryProject | null = null;
  const now = Date.now();
  let result: Awaited<ReturnType<typeof mutateProjectTileReferences>>;
  try {
    result = await mutateProjectTileReferences(projectId, fresh => {
      const target = fresh.documents.find(item => item.id === ref.id);
      if (!current() || fresh.createdAt !== projectCreatedAt || fresh.deletedAt !== undefined || !target) return null;
      if (!matchesProjectPhotoHead(target, expectedHead)) {
        stale = true;
        return null;
      }
      if (target.source.kind === 'handle') {
        const { handle } = target.source;
        const { sourceByteHash: _priorSourceByteHash, importedSnapshot: _priorImportedSnapshot, ...editedBase } = target;
        postimage = { ...fresh, updatedAt: Math.max(now, fresh.updatedAt + 1), documents: fresh.documents.map(item => item.id === ref.id ? {
          ...editedBase, source: { kind: 'snapshot' as const, tileDocumentId: saved.tileDocumentId, fidelity: saved.fidelity },
          originalHandle: handle, thumbnail: thumbnail ?? target.thumbnail, storageBytes: saved.estimatedBytes,
          width: document.width, height: document.height, layerCount: document.layers.length, revisionAtAdd: document.revision,
        } : item) };
        return postimage;
      }
      if (target.source.kind === 'folder') {
        // `originalHandle`'s twin: the folder link moves into `originalFolder` so Undo can restore it.
        const { grantId, path } = target.source;
        const { sourceByteHash: _priorSourceByteHash, importedSnapshot: _priorImportedSnapshot, ...editedBase } = target;
        postimage = { ...fresh, updatedAt: Math.max(now, fresh.updatedAt + 1), documents: fresh.documents.map(item => item.id === ref.id ? {
          ...editedBase, source: { kind: 'snapshot' as const, tileDocumentId: saved.tileDocumentId, fidelity: saved.fidelity },
          originalFolder: { grantId, path }, thumbnail: thumbnail ?? target.thumbnail, storageBytes: saved.estimatedBytes,
          width: document.width, height: document.height, layerCount: document.layers.length, revisionAtAdd: document.revision,
        } : item) };
        return postimage;
      }
      const next = { ...saved, ...(thumbnail ? { thumbnail } : {}), width: document.width, height: document.height,
        layerCount: document.layers.length, revision: document.revision };
      const plan = planCapacitySafeProjectDocumentVersionV1(fresh, ref.id, next, createId('library-doc-version'), now, MAX_DOCUMENT_VERSIONS);
      if (plan.refusal === 'version-slots-full') throw new Error(COPY.full);
      postimage = plan.project;
      return postimage;
    }, 'version-eviction', now);
    committed = result.status === 'changed';
  } catch (error) {
    quota = storageFullErrorFor(error, STORAGE_FULL_OPERATION.savePhoto, projectMetadataBytes(postimage ?? project));
    throw quota ?? error;
  } finally {
    if (!committed) await discardFreshProjectDocumentSnapshotV1(saved).catch((error: unknown) => {
      if (!quota) throw error;
    });
  }
  if (result.status !== 'changed') {
    if (stale && result.status === 'no-op') {
      refreshProjectPhotoCache(result.project);
      const target = result.project.documents.find(item => item.id === ref.id)!;
      throw new Error(projectPhotoConflictMessage(projectPhotoConflictOrigin(result.project, target, document)));
    }
    throw new Error(COPY.changed);
  }
  rememberAskPhotoBakedSnapshot(memoryKey, bakedVisits, saved.tileDocumentId);
  const installed = result.project.documents.find(item => item.id === ref.id)!;
  recordProjectDocumentCommit(document, result.project, installed);
  refreshProjectPhotoCache(result.project);
  askToKeepProjectsAfterSave();
  tellOf8BitProjectSave(document, actions.showToast);
  return installed;
}

export function refreshProjectPhotoCache(project: LibraryProject): void {
  useLibraryStore.setState(state => ({
    projects: state.projects.map(item => item.id === project.id && item.createdAt === project.createdAt
      && item.updatedAt <= project.updatedAt ? project : item),
  }));
}
