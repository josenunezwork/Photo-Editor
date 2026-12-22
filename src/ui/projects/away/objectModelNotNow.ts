// The person's Not Now to the look model's download, for one visit to one project page. It says that Apply should run
// without the model instead of asking again. It is never a yes: nothing here can start a download, and the model worker
// keeps its own no. In memory only, so a reload, or leaving the page, asks again.
//
// A leaf with no React and no imports: the project page reads it on its first load.

interface Visit {
  readonly notNow: boolean;
  /** Runs started on that Not Now, so their results can offer the download. */
  readonly runs: readonly string[];
}

const NONE: Visit = { notNow: false, runs: [] };
const visits = new Map<string, Visit>();
const listeners = new Set<() => void>();

function change(projectId: string, next: Visit | null): void {
  if (next) visits.set(projectId, next); else if (!visits.delete(projectId)) return;
  for (const listener of [...listeners]) listener();
}
const visit = (projectId: string): Visit => visits.get(projectId) ?? NONE;

export const objectModelNotNow = (projectId: string): boolean => visit(projectId).notNow;

export function setObjectModelNotNow(projectId: string, notNow: boolean): void {
  if (visit(projectId).notNow !== notNow) change(projectId, { ...visit(projectId), notNow });
}

/** Ignored once the Not Now is gone: a run whose photos were still being read when the person left the page. */
export function noteRunWithoutObjectModel(projectId: string, jobId: string): void {
  const now = visit(projectId);
  if (now.notNow && !now.runs.includes(jobId)) change(projectId, { ...now, runs: [...now.runs, jobId] });
}

export const ranWithoutObjectModel = (projectId: string, jobId: string): boolean => visit(projectId).runs.includes(jobId);

/** The project page closed: the next visit asks before its first run. */
export function endObjectModelVisit(projectId: string): void {
  change(projectId, null);
}

export function subscribeObjectModelNotNow(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
