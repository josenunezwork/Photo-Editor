/**
 * Holds the shared project for one Save All "One Project" run so only the new photos owned by
 * that run join the first photo's project instead of creating one project each. Always cleared in
 * the run's `finally`.
 */
export interface SaveTogetherRun {
  readonly name: string;
  readonly documentIds: ReadonlySet<string>;
  currentDocumentId: string | null;
  projectId: string | null;
  projectName: string | null;
  savedCount: number;
}

let activeRun: SaveTogetherRun | null = null;

/** Default project name for a Save All "One Project" run, using today's date in the person's language. */
export function defaultSaveTogetherName(now: Date = new Date(), locale?: string): string {
  const date = new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric' }).format(now);
  return `Photos, ${date}`;
}

export function beginSaveTogether(
  documentIds: ReadonlySet<string>,
  name: string = defaultSaveTogetherName(),
): SaveTogetherRun {
  const run: SaveTogetherRun = {
    name,
    documentIds,
    currentDocumentId: null,
    projectId: null,
    projectName: null,
    savedCount: 0,
  };
  activeRun = run;
  return run;
}

export function setSaveTogetherDocument(run: SaveTogetherRun | null, documentId: string | null): void {
  if (run && activeRun === run) run.currentDocumentId = documentId;
}

export function readSaveTogether(documentId: string): SaveTogetherRun | null {
  if (!activeRun) return null;
  return activeRun.currentDocumentId === documentId && activeRun.documentIds.has(documentId) ? activeRun : null;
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

export function endSaveTogether(run: SaveTogetherRun): void {
  if (activeRun === run) {
    run.currentDocumentId = null;
    activeRun = null;
  }
}
