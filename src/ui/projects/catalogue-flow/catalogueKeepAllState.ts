/**
 * A Keep All Ready started from the project page, per project, for as long as it runs. It lives outside the page
 * because keeping borrows each photo in a transient tab, which can remount the page mid-run: the band must still
 * show the run and its Stop, and must not offer a second Keep over the first.
 */
export interface CatalogueKeepAllProgress {
  readonly done: number;
  readonly total: number;
  readonly stopping: boolean;
}

interface Run { progress: CatalogueKeepAllProgress; readonly controller: AbortController }

const runs = new Map<string, Run>();
const listeners = new Set<() => void>();
const publish = () => { for (const listener of listeners) listener(); };

export function subscribeCatalogueKeepAll(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function catalogueKeepAllProgress(projectId: string): CatalogueKeepAllProgress | null {
  return runs.get(projectId)?.progress ?? null;
}

/** Starts tracking a run and returns its abort signal, or null when one is already running for this project. */
export function beginCatalogueKeepAll(projectId: string, total: number): AbortSignal | null {
  if (runs.has(projectId)) return null;
  const controller = new AbortController();
  runs.set(projectId, { progress: { done: 0, total, stopping: false }, controller });
  publish();
  return controller.signal;
}

export function reportCatalogueKeepAll(projectId: string, done: number, total: number): void {
  const run = runs.get(projectId);
  if (!run) return;
  run.progress = { ...run.progress, done, total };
  publish();
}

/** Stops after the photo being kept; kept photos stay kept, as Review's Stop leaves them. */
export function stopCatalogueKeepAll(projectId: string): void {
  const run = runs.get(projectId);
  if (!run || run.progress.stopping) return;
  run.progress = { ...run.progress, stopping: true };
  run.controller.abort();
  publish();
}

export function endCatalogueKeepAll(projectId: string): void {
  if (runs.delete(projectId)) publish();
}
