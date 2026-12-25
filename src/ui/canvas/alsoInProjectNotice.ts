/** One quiet line when a file opened on its own is also a project's photo, whose edits live in the project and not in the file. */
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { shortenName } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { RECENT_WORK_COPY } from '@/ui/dialogs/recent/recentWorkCopy';
import { recentWorkHubParts, type RecentWorkActions } from '@/ui/dialogs/recent/recentWorkHubParts';

async function findProjectPhoto(handle: FileSystemFileHandle): Promise<{ project: LibraryProject; ref: LibraryDocumentRef } | null> {
  if (typeof handle.isSameEntry !== 'function') return null;
  for (const project of useLibraryStore.getState().projects) {
    if (project.deletedAt !== undefined || project.archivedAt !== undefined) continue;
    for (const ref of project.documents) {
      const known = ref.source.kind === 'handle' ? ref.source.handle : ref.originalHandle;
      // The name is compared first: asking the browser about every photo of a large library is slow.
      if (known?.name === handle.name && await handle.isSameEntry(known).catch(() => false)) return { project, ref };
    }
  }
  return null;
}

export async function noteAlsoInProject(handle: FileSystemFileHandle, readActions: () => RecentWorkActions): Promise<void> {
  const documentId = useEditorStore.getState().document?.id;
  const photo = await findProjectPhoto(handle);
  if (!photo || !documentId || useEditorStore.getState().document?.id !== documentId) return;
  readActions().showToast(`This file is also a photo in “${shortenName(photo.project.name, 32)}”.`, 'info', {
    label: 'Go to That Photo',
    run: () => {
      const actions = readActions();
      recentWorkHubParts().loadOpener().then((opener) => opener.openRecentPhoto(photo, actions))
        .catch(() => { actions.showToast(RECENT_WORK_COPY.openFailed, 'error'); });
    },
  }, undefined, operationNotificationPolicy(documentId, 'info'));
}
