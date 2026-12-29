import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink } from './projectDocumentLinkage';
import { documentShowsUnsaved, readProjectCollectionSaveReceipt } from './projectCollectionSaveState';
import { linkedProjectPhoto } from './projectDocumentLinkState';

/**
 * The one answer to "is this open photo unsaved in its project": the page, its Save, the question before Export and the
 * export all ask it. It is the tab's own dot, less what the project holds in another form. It goes by the exact document and
 * never by revision numbers: Undo and a different edit reach the saved number again, and `revisionAtAdd` can count other things.
 */
function openPhotoIsUnsaved(project: LibraryProject, ref: LibraryDocumentRef, tabId: string, document: Document, dirty: boolean): boolean {
  const receipt = readProjectCollectionSaveReceipt(document, project.id, ref.id);
  // A flattened copy can contain the saved appearance while its editable layers are still unsaved.
  if (ref.source.kind === 'snapshot' && receipt?.tileDocumentId === ref.source.tileDocumentId) return false;
  // Saved, then put behind a version made elsewhere: the project still holds it. Behind this tab's own later save, it is an Undo.
  if (receipt && getProjectDocumentLink(document.id)?.head?.tileDocumentId === receipt.tileDocumentId
    && ref.versions?.some(version => version.tileDocumentId === receipt.tileDocumentId)) return false;
  return documentShowsUnsaved(dirty, document, useDocumentTabsStore.getState().savedDocumentByTabId.has(tabId), [project]);
}

/** The open documents of this project that it does not hold yet; a photo open twice can be among them twice. */
export function projectUnsavedDocuments(project: LibraryProject, tabs: readonly DocumentTabSession[], activeTabId: string | null, live: Document | null, liveDirty: boolean): readonly { readonly refId: string; readonly documentId: string }[] {
  return tabs.flatMap(tab => {
    const active = tab.id === activeTabId;
    const document = active ? live : tab.session?.document;
    const link = document && getProjectDocumentLink(document.id);
    const ref = link?.projectId === project.id && linkedProjectPhoto(project, link);
    return document && ref && openPhotoIsUnsaved(project, ref, tab.id, document, active ? liveDirty : tab.dirty)
      ? [{ refId: ref.id, documentId: document.id }] : [];
  });
}

export function projectUnsavedPhotoIds(...open: Parameters<typeof projectUnsavedDocuments>): ReadonlySet<string> {
  return new Set(projectUnsavedDocuments(...open).map(({ refId }) => refId));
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
  const ref = sessions.length > 1 && useLibraryStore.getState().projects.find(project => project.id === projectId)?.documents.find(item => item.id === refId);
  const edited = ref ? sessions.filter(session => projectSessionHasUnsavedEdit(ref, session)) : [];
  return edited.find(session => session.tabId === activeTabId) ?? edited[0]
    ?? sessions.find(session => session.tabId === activeTabId) ?? sessions[0] ?? null;
}

const LOCAL_TAB_PREVIEW_PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/u;

/** The same answer for one open photo, with `ref` as the caller holds it. */
export function projectSessionHasUnsavedEdit(ref: LibraryDocumentRef, session: { readonly tabId: string; readonly document: Document } | null): boolean {
  if (!session) return false;
  const { tabId, document } = session;
  const editor = useEditorStore.getState();
  const dirty = editor.document === document ? editor.dirty : useDocumentTabsStore.getState().tabs.some(tab => tab.id === tabId && tab.dirty);
  const projectId = getProjectDocumentLink(document.id)?.projectId;
  const project = useLibraryStore.getState().projects.find(item => item.id === projectId);
  return project ? openPhotoIsUnsaved({ ...project, documents: [ref] }, ref, tabId, document, dirty) : dirty;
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
