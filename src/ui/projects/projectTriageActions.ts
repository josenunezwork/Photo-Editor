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

/**
 * Flags the reviewed photos. The project's turn starts with the click, before the write's own code has loaded, so an
 * Undo pressed meanwhile takes these flags back and not the change before them.
 */
export async function flagProjectTriage(): Promise<void> {
  const view = useProjectTriageStore.getState().view;
  if (!view || view.busy || !view.result || (view.undo && !projectChangeUndone(view.undo)) || view.result.photos.length === 0) return;
  const patch = (values: Partial<typeof view>) =>
    useProjectTriageStore.setState(state => state.view?.token === view.token ? { view: { ...state.view, ...values } } : {});
  // Flags undone earlier are no longer what this review saved: kept here, they would hide the outcome below.
  patch({ busy: true, undo: null, message: null });
  try {
    const { result, change } = await recordedWrite(view.projectId, async () => (await import('./projectTriageReview')).writeTriageFlags(view), (written): ProjectChange | null => {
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
