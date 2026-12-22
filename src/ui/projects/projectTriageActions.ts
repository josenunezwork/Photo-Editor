import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { PHOTO_TRIAGE_COPY, type PhotoTriageRequest } from '@/lib/library/projectPhotoTriage';
import { useLibraryStore } from '@/state/libraryStore';
import { projectChangeUndone, recordedWrite } from '@/state/projectChangeOrder';
import { useProjectTriageStore, type TriageFlagRefusal } from '@/state/projectTriageStore';

const REFUSED = { changed: PHOTO_TRIAGE_COPY.flagFailed, unread: PHOTO_TRIAGE_COPY.flagUnread, unsaved: PHOTO_TRIAGE_COPY.flagUnsaved } as const;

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

export interface PhotoTriageAnswer { readonly line: string; readonly found: number; readonly token: object }

/**
 * Resolves with the answer in a sentence, or null when the review was replaced, closed or failed (the page says which).
 * A review that found nothing leaves the page: its empty list would hide every photo to say what Ask just said.
 */
export async function reviewProjectPhotos(projectId: string, request: PhotoTriageRequest): Promise<string | null> {
  const answer = await (await import('./projectTriageReview')).reviewProjectPhotos(projectId, request);
  if (answer?.found === 0 && request.kind !== 'eyes' && useProjectTriageStore.getState().view?.token === answer.token) clearProjectTriage();
  return answer?.line ?? null;
}

/** The photos of `ids` that look dark, bright or soft beside each other, measured on this device; the page is left as it is. */
export async function photosThatLook(projectId: string, kind: 'dark' | 'bright' | 'blur', ids: readonly string[]): Promise<{ readonly ids: readonly string[]; readonly measured: number }> {
  const [{ readProjectPhotoEvidence }, { triageProjectPhotos }] = await Promise.all([import('./projectPhotoSubjectEvidence'), import('@/lib/library/projectPhotoTriage')]);
  const photos = await readProjectPhotoEvidence(projectId, { ids });
  return { ids: triageProjectPhotos(photos, { kind }).photos.map(photo => photo.id), measured: photos.filter(photo => photo.evidence !== null).length };
}

/** Runs the shown review's request again on the same photos. Like the first run it measures on this device only. */
export async function reviewProjectPhotosAgain(): Promise<void> {
  const view = useProjectTriageStore.getState().view;
  if (!view?.result || view.busy) return;
  try { await (await import('./projectTriageReview')).reviewProjectPhotos(view.projectId, view.result.request, view.scope); } catch {
    useProjectTriageStore.setState(state => state.view?.token === view.token ? { view: { ...state.view, message: PHOTO_TRIAGE_COPY.failed } } : {});
  }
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
  patch({ busy: true, undo: null, message: null, refused: null });
  const refuse = (refused: TriageFlagRefusal) => patch({ busy: false, refused, message: REFUSED[refused] });
  try {
    const { checkTriageFlags, writeTriageFlags } = await import('./projectTriageReview');
    const refused = await checkTriageFlags(view);
    if (refused) { refuse(refused); return; }
    const { result, change } = await recordedWrite(view.projectId, () => writeTriageFlags(view), (written): ProjectChange | null => {
      // The write refuses unless every flag still is `previous`, so these are the replaced values.
      const changes = written?.status === 'changed' && view.offer ? view.offer.targets.filter(target => target.previous !== view.offer!.flag)
        .map(target => ({ id: target.id, before: target.previous ?? null, after: view.offer!.flag })) : [];
      return changes.length > 0 ? { projectId: view.projectId, createdAt: view.createdAt, field: 'flag', changes } : null;
    });
    if (!result) return;
    if (result.status !== 'changed') { refuse('changed'); return; }
    patch({ busy: false, undo: change, message: change ? PHOTO_TRIAGE_COPY.flagsSaved : PHOTO_TRIAGE_COPY.flagsUnchanged });
    try { useLibraryStore.getState().applySyncProjectPostimage(result.project); } catch { /* The flags are saved; the page catches up on its next store read. */ }
  } catch { refuse('unsaved'); }
}
