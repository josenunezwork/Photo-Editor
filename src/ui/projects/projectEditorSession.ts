import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { getProjectDocumentLink } from './projectDocumentLinkage';
import { documentTabHasUnsavedWork, readProjectCollectionSaveReceipt } from './projectCollectionSaveState';
import { linkedProjectPhoto, projectDocumentsAtOpen } from './projectDocumentLinkState';

export function projectUnsavedPhotoIds(project: LibraryProject, tabs: readonly DocumentTabSession[], activeTabId: string | null, live: Document | null, liveDirty: boolean): ReadonlySet<string> {
  const unsaved = new Set<string>();
  for (const tab of tabs) {
    const active = tab.id === activeTabId;
    const document = active ? live : tab.session?.document;
    if (!document) continue;
    const link = getProjectDocumentLink(document.id);
    if (link?.projectId !== project.id) continue;
    const ref = linkedProjectPhoto(project, link);
    if (!ref) continue;
    const receipt = readProjectCollectionSaveReceipt(document, project.id, ref.id);
    // A flattened copy can contain the saved appearance while its editable layers are still unsaved.
    if (ref.source.kind === 'snapshot' && receipt?.tileDocumentId === ref.source.tileDocumentId) continue;
    // Saved, then put behind a version made elsewhere: the project still holds it. Behind this tab's own later save, it is an Undo.
    if (receipt && link.head?.tileDocumentId === receipt.tileDocumentId && ref.versions?.some(version => version.tileDocumentId === receipt.tileDocumentId)) continue;
    if (documentTabHasUnsavedWork({ dirty: active ? liveDirty : tab.dirty, session: { document } }, [project])) unsaved.add(link.refId);
  }
  return unsaved;
}

/** An original opened later never hides a live edit; closed tabs cannot supply an appearance. */
export function projectEditorSession(projectId: string, refId: string, tabs: readonly DocumentTabSession[], activeTabId: string | null, live: Document | null) {
  const sessions = [...tabs].reverse().flatMap(tab => {
    const document = tab.id === activeTabId ? live : tab.session?.document;
    if (!document) return [];
    const link = getProjectDocumentLink(document.id);
    return link?.projectId === projectId && link.refId === refId
      ? [{
          tabId: tab.id,
          document,
          preview: tab.preview,
          ...(tab.previewRevision !== undefined ? { previewRevision: tab.previewRevision } : {}),
          ...(link.revisionAtOpen !== undefined ? { revisionAtOpen: link.revisionAtOpen } : {}),
        }] : [];
  });
  const edited = sessions.filter(session => session.revisionAtOpen !== undefined && session.document.revision !== session.revisionAtOpen);
  return edited.find(session => session.tabId === activeTabId) ?? edited[0]
    ?? sessions.find(session => session.tabId === activeTabId) ?? sessions[0] ?? null;
}

const LOCAL_TAB_PREVIEW_PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/u;

export function projectSessionHasUnsavedEdit(ref: LibraryDocumentRef, session: ReturnType<typeof projectEditorSession>): boolean {
  if (!session) return false;
  // Revert to Saved puts the saved version back under a later revision, so the count alone would call it edited.
  const opened = projectDocumentsAtOpen.get(session.document);
  if (opened?.head && matchesProjectPhotoHead(ref, opened.head)) return false;
  const link = getProjectDocumentLink(session.document.id);
  const savedRevision = link?.head && !matchesProjectPhotoHead(ref, link.head) ? session.revisionAtOpen : ref.revisionAtAdd;
  return session.document.revision !== (savedRevision ?? session.revisionAtOpen ?? session.document.revision);
}

/**
 * Returns a live tab preview only while the tab holds an unsaved edit and its
 * captured preview matches the live revision. Once a version is saved, `null`
 * lets the saved head thumbnail and DPR cache render instead of a pre-save frame.
 */
export function projectUnsavedSessionPreview(
  ref: LibraryDocumentRef,
  session: ReturnType<typeof projectEditorSession>,
): string | null {
  if (!session || !projectSessionHasUnsavedEdit(ref, session)) return null;
  if (session.previewRevision !== undefined && session.previewRevision !== session.document.revision) return null;
  return session.preview && LOCAL_TAB_PREVIEW_PNG.test(session.preview) ? session.preview : null;
}
