/** Session-only selection handoff: leaving or sharing the Library with Ask retains the person's selected photos. */
const selections = new Map<string, readonly string[]>();
let selectionRevision = 0;
const selectionListeners = new Set<() => void>();

export function rememberProjectPhotoSelection(projectId: string, ids: readonly string[]): void {
  const previous = selections.get(projectId);
  if (previous && previous.length === ids.length && previous.every((id, index) => id === ids[index])) return;
  selections.set(projectId, [...ids]);
  selectionRevision += 1;
  selectionListeners.forEach(listener => listener());
}
export function projectPhotoSelection(projectId: string): readonly string[] { return selections.get(projectId) ?? []; }
export function projectPhotoSelectionRevision(): number { return selectionRevision; }
export function anyProjectPhotoSelected(): boolean { return [...selections.values()].some(ids => ids.length > 0); }
export function subscribeProjectPhotoSelection(listener: () => void): () => void {
  selectionListeners.add(listener);
  return () => { selectionListeners.delete(listener); };
}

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
