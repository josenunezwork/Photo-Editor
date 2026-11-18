import type { Document } from '@/model/Document';
import type { LibraryDocumentRef, SnapshotFidelity } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { MAX_DOCUMENT_VERSIONS, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import { captureFittingLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { askPhotoConversationKey } from '@/lib/library/askPhotoConversations';
import { readAskPhotoEditMemory, rememberAskPhotoBakedSnapshot } from '@/lib/library/askPhotoEditMemory';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { readProjectCollectionSaveReceipt, recordProjectCollectionSave } from './projectCollectionSaveState';
import { projectAskPhotoBakeScopes } from './projectAskPhotoMemory';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

/** A Keep-bound capture installs one head, preserving all old versions and the original handle. */
export async function saveProjectEdit(projectId: string, ref: LibraryDocumentRef, document: Document, actions: CanvasActions,
  fidelity: SnapshotFidelity = 'editable', options: Readonly<{ assertMaySave?: () => boolean }> = {}) {
  const project = useLibraryStore.getState().projects.find(item => item.id === projectId);
  if (!project || project.documents.find(item => item.id === ref.id) !== ref) throw new Error(COPY.changed);
  const current = () => useEditorStore.getState().document === document && (options.assertMaySave?.() ?? true);
  if (!current()) throw new Error(COPY.changed);
  // Document values are immutable; a receipt matches only the exact value and saved head.
  const previous = readProjectCollectionSaveReceipt(document, projectId, ref.id);
  if (ref.source.kind === 'snapshot' && previous?.tileDocumentId === ref.source.tileDocumentId && previous.fidelity === fidelity) {
    actions.showToast?.(COPY.alreadySaved, 'info');
    return ref;
  }
  if (ref.source.kind === 'snapshot' && (ref.versions?.length ?? 0) >= MAX_DOCUMENT_VERSIONS) throw new Error(COPY.full);
  const { planCapacitySafeProjectDocumentVersionV1 } = await import('@/lib/library/libraryVersionActions');
  if (!current()) throw new Error(COPY.changed);
  const request = { documentId: document.id, expectedDocument: document, expectedRevision: document.revision };
  const thumbnail = await captureFittingLibraryThumbnail(async () => (await actions.snapshotComposite({ maxEdge: 192, ...request }))?.dataUrl ?? null);
  if (!thumbnail || !current()) throw new Error(COPY.changed);
  const saved = await actions.captureLibrarySnapshot(fidelity, request);
  if (!current()) throw new Error(COPY.changed);
  const memoryKey = askPhotoConversationKey(projectId, project.createdAt, ref.id);
  const scopes = projectAskPhotoBakeScopes(document.id);
  const bakedVisits = readAskPhotoEditMemory(memoryKey).filter(keep => keep.bakedIn?.some(scope => scopes.includes(scope)))
    .map(keep => keep.visit);
  // The project display name belongs to the item; a renamed photo keeps its name across saves.
  const next = { ...saved, title: ref.title, width: document.width, height: document.height, layerCount: document.layers.length, revision: document.revision };
  const now = Date.now();
  const result = await mutateProjectTileReferences(projectId, fresh => {
    const target = fresh.documents.find(item => item.id === ref.id);
    if (!current() || fresh.createdAt !== project.createdAt || fresh.updatedAt !== project.updatedAt || !target
      || target.source.kind !== ref.source.kind || target.revisionAtAdd !== ref.revisionAtAdd
      || (target.versions?.length ?? 0) !== (ref.versions?.length ?? 0)
      || (target.source.kind === 'snapshot' && ref.source.kind === 'snapshot' && target.source.tileDocumentId !== ref.source.tileDocumentId)) return null;
    if (target.source.kind === 'placeholder') return null;
    if (target.source.kind === 'handle') {
      const originalHandle = target.source.handle;
      return { ...fresh, updatedAt: Math.max(now, fresh.updatedAt + 1), documents: fresh.documents.map(item => item.id === ref.id ? {
        ...target, source: { kind: 'snapshot' as const, tileDocumentId: saved.tileDocumentId, fidelity: saved.fidelity },
        originalHandle, thumbnail, storageBytes: saved.estimatedBytes,
        width: document.width, height: document.height, layerCount: document.layers.length, revisionAtAdd: document.revision,
      } : item) };
    }
    const plan = planCapacitySafeProjectDocumentVersionV1(fresh, ref.id, next, createId('library-doc-version'), now, MAX_DOCUMENT_VERSIONS,
      { mode: 'archive-head', assertMaySave: current, expectedHeadTileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : undefined,
        expectedHeadRevisionAtAdd: ref.revisionAtAdd ?? null, expectedVersionCount: ref.versions?.length ?? 0 });
    if (plan.refusal === 'version-slots-full') throw new Error(COPY.full);
    return plan.project ? { ...plan.project, documents: plan.project.documents.map(item => item.id === ref.id ? { ...item, thumbnail } : item) } : null;
  }, 'version-eviction', now);
  if (result.status !== 'changed') throw new Error(COPY.changed);
  rememberAskPhotoBakedSnapshot(memoryKey, bakedVisits, saved.tileDocumentId);
  useLibraryStore.setState(state => ({ projects: state.projects.map(item => item.id === projectId && item.updatedAt <= result.project.updatedAt ? result.project : item) }));
  recordProjectCollectionSave(document, {
    projectId, projectName: result.project.name, refId: ref.id, tileDocumentId: saved.tileDocumentId, fidelity: saved.fidelity, savedAt: now,
  });
  return result.project.documents.find(item => item.id === ref.id)!;
}
