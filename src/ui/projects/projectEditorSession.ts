import type { LibraryDocumentRef } from '@/lib/library/types';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { Document } from '@/model/Document';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { getProjectDocumentLink } from './projectDocumentLinkage';

/** Resolves only live tabs: a remembered id alone never makes a closed edit available. */
export function projectEditorSession(projectId: string, refId: string, tabs: readonly DocumentTabSession[], activeTabId: string | null, live: Document | null) {
  for (const tab of [...tabs].reverse()) {
    const document = tab.id === activeTabId ? live : tab.session?.document;
    if (!document) continue;
    const link = getProjectDocumentLink(document.id);
    if (link?.projectId === projectId && link.refId === refId) return { tabId: tab.id, document, preview: tab.preview, revisionAtOpen: link.revisionAtOpen };
  }
  return null;
}

/** Tab previews are local 1024px PNGs; the smaller durable-metadata budget does not apply to them. */
export function projectEditorThumbnail(ref: LibraryDocumentRef, preview?: string): string | null {
  if (preview && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/u.test(preview)) return preview;
  return isBoundedLocalLibraryThumbnail(ref.thumbnail) ? ref.thumbnail : null;
}

export function projectSessionHasUnsavedEdit(ref: LibraryDocumentRef, session: ReturnType<typeof projectEditorSession>): boolean {
  return !!session && session.document.revision !== (ref.revisionAtAdd ?? session.revisionAtOpen ?? session.document.revision);
}
