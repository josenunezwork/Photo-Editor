/** Session-only selection handoff: leaving the Library for Ask retains the person's selected photos. */
const selections = new Map<string, readonly string[]>();
export function rememberProjectPhotoSelection(projectId: string, ids: readonly string[]): void { selections.set(projectId, [...ids]); }
export function projectPhotoSelection(projectId: string): readonly string[] { return selections.get(projectId) ?? []; }
