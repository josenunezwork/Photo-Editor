import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { PHOTO_TRIAGE_COPY, type PhotoTriageRequest } from '@/lib/library/projectPhotoTriage';
import { useLibraryStore } from '@/state/libraryStore';
import { projectChangeUndone, recordedWrite } from '@/state/projectChangeOrder';
import { useProjectTriageStore } from '@/state/projectTriageStore';

// The installed project grid keeps Clear and the order of its flags; measuring, ranking and writing flags load at first use.
let activeReview: AbortController | null = null;
/** Aborts any running review and tracks the new one. */
export function startTriageReview(): AbortController {
  activeReview?.abort();
  activeReview = new AbortController();
  return activeReview;
}
export function finishTriageReview(review: AbortController): void { if (activeReview === review) activeReview = null; }

export function clearProjectTriage() { activeReview?.abort(); activeReview = null; useProjectTriageStore.setState({ view: null }); }

export async function reviewProjectPhotos(projectId: string, request: PhotoTriageRequest): Promise<void> {
  return (await import('./projectTriageReview')).reviewProjectPhotos(projectId, request);
}

/** Whether Ask is checking or writing flags for this project. Until they are in the order, an Undo would take back the change before them. */
export function projectTriageFlagging(projectId: string): boolean {
  const view = useProjectTriageStore.getState().view;
  return view?.projectId === projectId && view.busy;
}

/** Flags the reviewed photos. Only the write takes the project's turn: the checks before it can read every photo's file. */
export async function flagProjectTriage(): Promise<void> {
  const view = useProjectTriageStore.getState().view;
  if (!view || view.busy || !view.result || (view.undo && !projectChangeUndone(view.undo)) || view.result.photos.length === 0) return;
  const patch = (values: Partial<typeof view>) =>
    useProjectTriageStore.setState(state => state.view?.token === view.token ? { view: { ...state.view, ...values } } : {});
  // Flags undone earlier are no longer what this review saved: kept here, they would hide the outcome below.
  patch({ busy: true, undo: null, message: null });
  try {
    const { checkTriageFlags, writeTriageFlags } = await import('./projectTriageReview');
    await checkTriageFlags(view);
    const { result, change } = await recordedWrite(view.projectId, () => writeTriageFlags(view), (written): ProjectChange | null => {
      // The write refuses unless every flag still is `previous`, so these are the replaced values.
      const changes = written?.status === 'changed' && view.offer ? view.offer.targets.filter(target => target.previous !== view.offer!.flag)
        .map(target => ({ id: target.id, before: target.previous ?? null, after: view.offer!.flag })) : [];
      return changes.length > 0 ? { projectId: view.projectId, createdAt: view.createdAt, field: 'flag', changes } : null;
    });
    if (!result) return;
    if (result.status !== 'changed') throw new Error('Flag targets changed.');
    patch({ busy: false, undo: change, message: change ? PHOTO_TRIAGE_COPY.flagsSaved : PHOTO_TRIAGE_COPY.flagsUnchanged });
    try { useLibraryStore.getState().applySyncProjectPostimage(result.project); } catch { /* The flags are saved; the page catches up on its next store read. */ }
  } catch { patch({ busy: false, message: PHOTO_TRIAGE_COPY.flagFailed }); }
}
