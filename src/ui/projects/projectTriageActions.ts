import type { PhotoTriageRequest } from '@/lib/library/projectPhotoTriage';
import { useProjectTriageStore } from '@/state/projectTriageStore';

// The installed project grid keeps only Clear; measuring, ranking and flagging load at first use.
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

export async function flagProjectTriage(undo = false): Promise<void> {
  return (await import('./projectTriageReview')).flagProjectTriage(undo);
}
