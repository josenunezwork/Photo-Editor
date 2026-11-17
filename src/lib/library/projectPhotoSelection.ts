/** Session-only selection handoff: leaving the Library for Ask retains the person's selected photos. */
const selections = new Map<string, readonly string[]>();
export function rememberProjectPhotoSelection(projectId: string, ids: readonly string[]): void { selections.set(projectId, [...ids]); }
export function projectPhotoSelection(projectId: string): readonly string[] { return selections.get(projectId) ?? []; }

const reviewListeners = new Set<(projectId: string, ids: readonly string[]) => void>();

/** Returning from job review selects its photos in the still-mounted project grid. */
export function selectProjectReviewPhotos(projectId: string, ids: readonly string[]): void {
  rememberProjectPhotoSelection(projectId, ids);
  reviewListeners.forEach(listener => listener(projectId, ids));
}

export function subscribeProjectReviewPhotos(listener: (projectId: string, ids: readonly string[]) => void): () => void {
  reviewListeners.add(listener);
  return () => { reviewListeners.delete(listener); };
}
