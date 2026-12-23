import { useEditorStore } from '@/state/editorStore';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { detachedProjectPhotos, getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkState';
import { savedRevertFileFor } from './savedRevertSource';

/** The handle each non-project file was opened with, only to recognise that file again. Never a place Save may write. */
const openedImageHandles = new WeakMap<File, FileSystemFileHandle>();

export function rememberOpenedFileHandle(file: File, handle: FileSystemFileHandle): void {
  openedImageHandles.set(file, handle);
}

/**
 * The tab that already shows this very file, or null when a new tab is right: another file, a file changed on disk
 * since the tab read or wrote it, a project's photo (its edits belong to the project), or a browser that cannot tell.
 */
export async function findTabShowingFile(
  file: File,
  handle: FileSystemFileHandle,
  tabs: readonly DocumentTabSession[],
  activeTabId: string,
  projectFileHandles: ReadonlyMap<string, FileSystemFileHandle>,
): Promise<string | null> {
  if (typeof handle.isSameEntry !== 'function') return null;
  const activeFirst = [...tabs].sort((left, right) => Number(right.id === activeTabId) - Number(left.id === activeTabId));
  for (const tab of activeFirst) {
    const document = tab.id === activeTabId ? useEditorStore.getState().document : tab.session?.document;
    if (!document || getProjectDocumentLink(document.id) || detachedProjectPhotos.has(document.id)) continue;
    const known = savedRevertFileFor(document.id);
    if (!known || known.file.size !== file.size || known.file.lastModified !== file.lastModified) continue;
    // A tab saved to a project file shows that file now, no longer the image it was opened from.
    const shown = projectFileHandles.get(tab.id) ?? (known.kind === 'project' ? undefined : openedImageHandles.get(known.file));
    try {
      if (shown && (shown === handle || await handle.isSameEntry(shown))) return tab.id;
    } catch { /* Cannot tell: open it as a file of its own. */ }
  }
  return null;
}
