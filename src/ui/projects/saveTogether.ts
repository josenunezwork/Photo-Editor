/**
 * Holds the shared project for one Save All "One Project" run so only the new photos owned by
 * that run join the first photo's project instead of creating one project each. `saveAllPhotos.ts`
 * starts it and always clears it in the run's `finally`; only what the editor's own Save reads is here.
 */
export interface SaveTogetherRun {
  readonly name: string;
  currentDocumentId: string | null;
  projectId: string | null;
  projectName: string | null;
  savedCount: number;
}

export const saveTogether: { run: SaveTogetherRun | null } = { run: null };

export function readSaveTogether(documentId: string): SaveTogetherRun | null {
  return saveTogether.run?.currentDocumentId === documentId ? saveTogether.run : null;
}

export function recordSaveTogether(run: SaveTogetherRun, projectId: string, projectName: string): void {
  if (run.projectId !== projectId) {
    run.projectId = projectId;
    run.savedCount = 1;
  } else {
    run.savedCount += 1;
  }
  run.projectName = projectName;
}
