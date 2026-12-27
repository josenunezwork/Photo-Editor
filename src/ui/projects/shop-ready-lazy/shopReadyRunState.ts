import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { newestProjectChange, projectChangeUndone, recordedWrite, subscribeProjectChangeRetired } from '@/state/projectUndoStack';
import { peekPublishedCanvasActions } from '@/ui/canvas/CanvasActionsContext';

import type { ProjectShopReadyOutcome, ProjectShopReadyProgress } from './projectShopReadyRun';

export const SHOP_READY_RUNNING_REFUSAL = 'Make Shop-Ready is still running.';
export const SHOP_READY_CANCELLING = 'Putting the photos back…';
export const SHOP_READY_NONE_CHANGED = 'No photo was changed';
export const shopReadyMadeCount = (count: number) => (count === 0 ? SHOP_READY_NONE_CHANGED : `${countNoun(count, 'photo')} made shop-ready`);
export const shopReadyHeldCount = (count: number) => `${countNoun(count, 'photo')} left as ${count === 1 ? 'it was' : 'they were'}`;

export type ShopReadyNotify = (message: string, tone: 'error' | 'success' | 'info') => void;

export interface ProjectShopReadyRun {
  readonly project: LibraryProject;
  readonly refs: readonly LibraryDocumentRef[];
  readonly skipped: number;
  readonly progress: ProjectShopReadyProgress;
  readonly outcome: ProjectShopReadyOutcome | null;
  /** True when the run finished while the person was away from this project page. */
  readonly endedAway: boolean;
  readonly stopping: boolean;
  readonly controller: AbortController;
}

const runs = new Map<string, ProjectShopReadyRun>();
const listeners = new Set<() => void>();
const restoredUndo = new WeakSet<ProjectChange>();

const publish = () => {
  for (const listener of listeners) listener();
};

// Clear a finished run as soon as its Undo step is retired (Cmd+Z / Edit > Undo Make Shop-Ready).
subscribeProjectChangeRetired((change) => {
  const run = runs.get(change.projectId);
  if (run?.outcome?.change !== change) return;
  runs.delete(change.projectId);
  publish();
});

// Purge finished runs (and their thumbnails/undo closures) if the project is archived, deleted, or replaced.
// A run still going stops when its project is deleted or replaced: this page refuses that, another tab does not.
useLibraryStore.subscribe((next, previous) => {
  if (runs.size === 0 || next.projects === previous.projects) return;
  let changed = false;
  for (const [id, run] of runs) {
    const current = next.projects.find((project) => project.id === id);
    const gone = !current || current.createdAt !== run.project.createdAt || current.deletedAt !== undefined;
    if (run.outcome === null) {
      if (gone && previous.projects.some((project) => project.id === id)) stopProjectShopReady(id);
      continue;
    }
    if (gone || current.archivedAt !== undefined) {
      runs.delete(id);
      changed = true;
    }
  }
  if (changed) publish();
});

export function notifyWith(notify: ShopReadyNotify | undefined, message: string, tone: 'error' | 'success' | 'info'): void {
  const show = peekPublishedCanvasActions()?.showToast ?? notify;
  show?.(message, tone);
}

/** One-line summary of a finished run, shared by the project page line and the away toast. */
export function shopReadyEndedSummary(made: number, held: number, stopped: string | null): string {
  const counts = made > 0 && held > 0
    ? `${made.toLocaleString()} made shop-ready, ${held.toLocaleString()} left as ${held === 1 ? 'it was' : 'they were'}`
    : made > 0
      ? shopReadyMadeCount(made)
      : held > 0
        ? shopReadyHeldCount(held)
        : null;
  if (stopped) return counts ? `${counts} · ${stopped}` : stopped;
  return counts ?? SHOP_READY_NONE_CHANGED;
}

export function subscribeProjectShopReady(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function readProjectShopReady(projectId: string): ProjectShopReadyRun | null {
  return runs.get(projectId) ?? null;
}

/** The project currently running Make Shop-Ready, or null when no run is in progress. */
export function activeProjectShopReadyId(): string | null {
  for (const [id, run] of runs) {
    if (run.outcome === null) return id;
  }
  return null;
}

export function isProjectShopReadyRunning(projectId: string): boolean {
  return runs.get(projectId)?.outcome === null;
}

export function isAnyProjectShopReadyRunning(): boolean {
  return activeProjectShopReadyId() !== null;
}

/** Shows the running refusal toast and returns true when Make Shop-Ready is active on this project. */
export function refuseIfShopReadyRunning(projectId: string, notify?: ShopReadyNotify): boolean {
  if (!isProjectShopReadyRunning(projectId)) return false;
  notifyWith(notify, SHOP_READY_RUNNING_REFUSAL, 'info');
  return true;
}

/** Puts a run's newest record, or null when it is gone. Only `startProjectShopReady` calls it. */
export function writeProjectShopReady(projectId: string, run: ProjectShopReadyRun | null): void {
  if (run) runs.set(projectId, run);
  else runs.delete(projectId);
  publish();
}

/** Stops the running pass and puts back every photo it changed (except any saved again since). */
export function stopProjectShopReady(projectId: string): void {
  const run = runs.get(projectId);
  if (!run || run.outcome !== null || run.stopping) return;
  runs.set(projectId, { ...run, stopping: true });
  run.controller.abort();
  publish();
}

/** Clears a finished run from the project page. Ignored while a run is still in progress. */
export function dismissProjectShopReady(projectId: string): void {
  const run = runs.get(projectId);
  if (!run || run.outcome === null) return;
  runs.delete(projectId);
  publish();
}

/**
 * Entering a project page from another section clears its Undo stack (`libraryStore`). When Make Shop-Ready
 * finished while the person was away, put its single Undo step back once on return so Cmd+Z and Edit > Undo work.
 */
export function ensureShopReadyUndoStep(projectId: string, change: ProjectChange): void {
  if (restoredUndo.has(change) || projectChangeUndone(change)) return;
  restoredUndo.add(change);
  // Only re-record when leaving to another section cleared the project's Undo stack; returning from the editor keeps it.
  if (newestProjectChange(projectId, change.createdAt) !== null) return;
  void recordedWrite(projectId, () => Promise.resolve(), () => change);
}
