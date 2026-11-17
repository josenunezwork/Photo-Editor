import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { projectEditorSession, projectSessionHasUnsavedEdit } from './projectEditorSession';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

/**
 * Resolves the earliest preserved snapshot tile id for a snapshot-backed photo
 * without a linked file handle. When an earlier version was restored back to
 * the head, the head's revision predates every archived version and stays the
 * earliest state.
 */
export function projectOriginalSnapshotTileId(ref: LibraryDocumentRef): string | null {
  if (ref.source.kind !== 'snapshot' || ref.originalHandle) return null;
  const versions = ref.versions ?? [];
  if (versions.length === 0) return ref.source.tileDocumentId;
  const earliest = [...versions].sort(
    (left, right) =>
      (left.savedAt - right.savedAt)
      || (left.revisionAtSave - right.revisionAtSave)
      || left.id.localeCompare(right.id),
  )[0]!;
  if (ref.revisionAtAdd !== undefined && ref.revisionAtAdd < earliest.revisionAtSave) {
    return ref.source.tileDocumentId;
  }
  return earliest.tileDocumentId;
}

/**
 * True when a project photo has a distinct edited appearance alongside a
 * preserved original file or earlier saved snapshot version, or an unsaved edit
 * in an open editor tab.
 */
export function projectDocumentHasEdits(
  ref: LibraryDocumentRef,
  session: ReturnType<typeof projectEditorSession> | null = null,
): boolean {
  if (ref.originalHandle || (session !== null && projectSessionHasUnsavedEdit(ref, session))) return true;
  if (ref.source.kind !== 'snapshot' || (ref.versions?.length ?? 0) === 0) return false;
  return projectOriginalSnapshotTileId(ref) !== ref.source.tileDocumentId;
}

export async function projectEditExportFile(projectId: string, ref: LibraryDocumentRef, choice: 'edited' | 'originals', actions: CanvasActions, original: (ref: LibraryDocumentRef) => Promise<File | null>): Promise<File | null> {
  if (choice === 'originals') {
    const handle = ref.source.kind === 'handle' ? ref.source.handle : ref.originalHandle;
    if (handle) {
      if (!await ensureReadPermission(handle)) throw new Error(COPY.changed);
      return handle.getFile();
    }
    const originalTileId = projectOriginalSnapshotTileId(ref);
    if (originalTileId && ref.source.kind === 'snapshot' && originalTileId !== ref.source.tileDocumentId) {
      return original({ ...ref, source: { ...ref.source, tileDocumentId: originalTileId } });
    }
    return original(ref);
  }
  const tabs = useDocumentTabsStore.getState();
  const session = projectEditorSession(projectId, ref.id, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document);
  if (!session) return original(ref);
  try {
    await actions.switchDocumentTab(session.tabId);
    if (useEditorStore.getState().document !== session.document) throw new Error(COPY.changed);
    const document = session.document;
    const snapshot = await actions.snapshotComposite({ documentId: document.id, expectedDocument: document, expectedRevision: document.revision,
      includeDataUrl: false, maxEdge: Math.max(document.width, document.height) });
    if (!snapshot || snapshot.width !== document.width || snapshot.height !== document.height) throw new Error(COPY.changed);
    return new File([snapshot.blob], `${ref.title.replace(/\.[^.]+$/, '')}-edited.png`, { type: 'image/png' });
  } finally {
    if (tabs.activeTabId && useDocumentTabsStore.getState().tabs.some(tab => tab.id === tabs.activeTabId)) await actions.switchDocumentTab(tabs.activeTabId);
  }
}
