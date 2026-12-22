// The person's Not Now to the look model's download, for one visit to one project page. It says that Apply should run
// without the model instead of asking again. It is never a yes: nothing here can start a download, and the model worker
// keeps its own no. In memory only, so a reload, or leaving the page, asks again.
//
// A leaf with no React and no imports: the project page reads it on its first load.

interface Visit {
  readonly notNow: boolean;
  /** Runs started without the model, on that Not Now or on a check that no photo needs it, so their results can offer the download. */
  readonly runs: readonly string[];
  /** The person asked for the download from such a run's line and has not applied a look since. */
  readonly applyAgain: boolean;
}

const NONE: Visit = { notNow: false, runs: [], applyAgain: false };
const visits = new Map<string, Visit>();
const listeners = new Set<() => void>();

function change(projectId: string, next: Visit | null): void {
  if (next) visits.set(projectId, next); else if (!visits.delete(projectId)) return;
  for (const listener of [...listeners]) listener();
}
const visit = (projectId: string): Visit => visits.get(projectId) ?? NONE;

export const objectModelNotNow = (projectId: string): boolean => visit(projectId).notNow;

export function setObjectModelNotNow(projectId: string, notNow: boolean): void {
  if (visit(projectId).notNow !== notNow) change(projectId, { ...visit(projectId), notNow, applyAgain: false });
}

/** `Download…` under a run's results: forgets the Not Now, and lets that line say what to do once the model is here. */
export function askAgainFromRun(projectId: string): void {
  change(projectId, { ...visit(projectId), notNow: false, applyAgain: true });
}

export const objectModelApplyAgain = (projectId: string): boolean => visit(projectId).applyAgain;

/** A look is being applied: the line that says to apply it again has nothing left to say. */
export function noteLookApplied(projectId: string): void {
  if (visit(projectId).applyAgain) change(projectId, { ...visit(projectId), applyAgain: false });
}

/**
 * Ignored once the Not Now is gone: a run whose photos were still being read when the person left the page.
 * `checkedPlain`: nobody was asked, because every photo read as plain. Should one be held for the model after all, the
 * run's line asks then, and after the download says to apply the look again.
 */
export function noteRunWithoutObjectModel(projectId: string, jobId: string, checkedPlain = false): void {
  const now = visit(projectId);
  if (!now.notNow && !checkedPlain) return;
  change(projectId, { ...now, runs: now.runs.includes(jobId) ? now.runs : [...now.runs, jobId], applyAgain: now.applyAgain || checkedPlain });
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
