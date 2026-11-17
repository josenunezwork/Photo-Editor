import type { LibraryDocumentRef } from '@/lib/library/types';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { Document } from '@/model/Document';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { getProjectDocumentLink } from './projectDocumentLinkage';

/** An original opened later never hides a live edit; closed tabs cannot supply an appearance. */
export function projectEditorSession(projectId: string, refId: string, tabs: readonly DocumentTabSession[], activeTabId: string | null, live: Document | null) {
  const sessions = [...tabs].reverse().flatMap(tab => {
    const document = tab.id === activeTabId ? live : tab.session?.document;
    if (!document) return [];
    const link = getProjectDocumentLink(document.id);
    return link?.projectId === projectId && link.refId === refId
      ? [{ tabId: tab.id, document, preview: tab.preview, revisionAtOpen: link.revisionAtOpen }] : [];
  });
  const edited = sessions.filter(session => session.revisionAtOpen !== undefined && session.document.revision !== session.revisionAtOpen);
  return edited.find(session => session.tabId === activeTabId) ?? edited[0]
    ?? sessions.find(session => session.tabId === activeTabId) ?? sessions[0] ?? null;
}

/** Tab previews are local 1024px PNGs; the smaller durable-metadata budget does not apply to them. */
export function projectEditorThumbnail(ref: LibraryDocumentRef, preview?: string): string | null {
  if (preview && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/u.test(preview)) return preview;
  return isBoundedLocalLibraryThumbnail(ref.thumbnail) ? ref.thumbnail : null;
}

export function projectSessionHasUnsavedEdit(ref: LibraryDocumentRef, session: ReturnType<typeof projectEditorSession>): boolean {
  return !!session && session.document.revision !== (ref.revisionAtAdd ?? session.revisionAtOpen ?? session.document.revision);
}
