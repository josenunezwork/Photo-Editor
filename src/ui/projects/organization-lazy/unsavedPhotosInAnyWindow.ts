import type { LibraryProject } from '@/lib/library/types';
import { isTiledRecoverySession, readRecoveryInventory } from '@/lib/platform/lazySessionRecovery';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { linkedProjectPhoto } from '@/ui/projects/projectDocumentLinkState';
import { projectUnsavedPhotoIds } from '@/ui/projects/projectEditorSession';

/**
 * The project's photos with unsaved work: in this window's tabs, and in every recovery copy on this device. Another
 * window's tabs cannot be read from here, but it writes a copy within seconds of a change; a crashed window leaves one too.
 */
export async function unsavedPhotoIdsInAnyWindow(project: LibraryProject): Promise<ReadonlySet<string>> {
  const tabs = useDocumentTabsStore.getState(), editor = useEditorStore.getState();
  const unsaved = new Set(projectUnsavedPhotoIds(project, tabs.tabs, tabs.activeTabId, editor.document, editor.dirty));
  // With its lock manager the inventory leaves out the copies of open windows, which are the ones asked for here.
  const copies = await readRecoveryInventory({ lockManager: null });
  for (const copy of copies.status === 'read' ? copies.sessions : []) {
    const link = isTiledRecoverySession(copy) ? copy.projectLink : undefined;
    const photo = link?.projectId === project.id ? linkedProjectPhoto(project, link) : undefined;
    if (photo) unsaved.add(photo.id);
  }
  return unsaved;
}
