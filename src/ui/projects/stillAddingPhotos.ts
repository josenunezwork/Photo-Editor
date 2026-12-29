/** ⌘Z while photos are still being added: says so, and lets the person stop it. Loaded when that happens. */
import { addedPhotoMark, type ProjectChange } from '@/lib/library/projectChangeUndo';
import type { PhotosArriving } from '@/lib/library/photosArriving';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { UNDOABLE_NOTIFICATION_DELAY_MS, type ShowNotification } from '@/lib/platform/notifications';
import { useLibraryStore } from '@/state/libraryStore';
import { addedStepWith, inProjectTurn } from '@/state/projectUndoStack';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { UNDO_CARD, undoProjectGridChange } from './projectGridUndo';

const projectNow = (id: string) => useLibraryStore.getState().projects.find(project => project.id === id);

async function takeOutArrived(projectId: string, refs: readonly LibraryDocumentRef[], show: ShowNotification): Promise<void> {
  const createdAt = projectNow(projectId)?.createdAt;
  if (createdAt === undefined || refs.length === 0) return;
  try {
    show(await inProjectTurn(projectId, () => {
      // Photos put into a project just made are no step of their own: they are named here by what arrived.
      const arrived: ProjectChange = { projectId, createdAt, field: 'added', changes: refs.map(ref => ({ id: ref.id, before: null, after: addedPhotoMark(ref) })) };
      return undoProjectGridChange(addedStepWith(projectId, refs[0]!.id) ?? arrived);
    }), 'info', undefined, undefined, UNDO_CARD);
  } catch { show(COPY.addedStayed, 'error', undefined, undefined, UNDO_CARD); }
}

export function tellStillAdding(arriving: PhotosArriving, show: ShowNotification): void {
  const { projectId } = arriving;
  const takeOut = { label: COPY.stopAndTakeOut, run: () => arriving.stop(refs => takeOutArrived(projectId, refs, show)) };
  show(COPY.stillAdding, 'info', {
    label: COPY.stopAndKeep, run: () => arriving.stop(),
    // A drop that makes a new project has no project yet to take photos out of.
    ...(projectNow(projectId) ? { second: takeOut } : {}),
  }, undefined, { ...UNDO_CARD, ending: { kind: 'timed', delayMs: UNDOABLE_NOTIFICATION_DELAY_MS } });
}
