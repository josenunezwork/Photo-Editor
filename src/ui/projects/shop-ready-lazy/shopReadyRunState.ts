import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { newestProjectChange, projectChangeUndone, recordedWrite, subscribeProjectChangeRetired } from '@/state/projectUndoStack';
import { peekPublishedCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectGoThrough } from '@/ui/projects/projectGoThrough';

import type { ProjectShopReadyOutcome, ProjectShopReadyProgress, runProjectShopReady } from './projectShopReadyRun';

export const SHOP_READY_RUNNING_REFUSAL = 'Make Shop-Ready is still running.';
export const SHOP_READY_CANCELLING = 'Putting the photos back…';
export const SHOP_READY_UNDO_FAILED = 'The photos could not be put back. Try again.';
export const SHOP_READY_FAILED = 'It could not be made shop-ready.';
export const SHOP_READY_NONE_CHANGED = 'No photo was changed';
export const shopReadyMadeCount = (count: number) => (count === 0 ? SHOP_READY_NONE_CHANGED : `${countNoun(count, 'photo')} made shop-ready`);
export const shopReadyHeldCount = (count: number) => `${countNoun(count, 'photo')} left as ${count === 1 ? 'it was' : 'they were'}`;
const NOTHING_YET: ProjectShopReadyProgress = { finished: 0, made: [], held: [] };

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

export interface BeginProjectShopReadyOptions {
  readonly skipped?: number;
  readonly notify?: ShopReadyNotify;
  readonly runner?: typeof runProjectShopReady;
}

const runs = new Map<string, ProjectShopReadyRun>();
const listeners = new Set<() => void>();
const openDialogs = new Set<string>();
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

function notifyWith(notify: ShopReadyNotify | undefined, message: string, tone: 'error' | 'success' | 'info'): void {
  const show = peekPublishedCanvasActions()?.showToast ?? notify;
  show?.(message, tone);
}

function isWatchingProject(projectId: string): boolean {
  if (openDialogs.has(projectId)) return true;
  const { hubOpen } = useEditorStore.getState();
  const { hubSection, hubProjectId } = useLibraryStore.getState();
  return hubOpen && hubSection === 'projects' && hubProjectId === projectId;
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

/** Marks whether the Make Shop-Ready window is open for this project, so ending while it is open never toasts. */
export function markProjectShopReadyDialogOpen(projectId: string, open: boolean): void {
  if (open) openDialogs.add(projectId);
  else openDialogs.delete(projectId);
}

/**
 * Starts a Make Shop-Ready run outside the dialog so closing the window lets it keep going.
 * Only one run may be active in the whole app; returns false when a run is already in progress or `refs` is empty.
 */
export function beginProjectShopReady(
  project: LibraryProject,
  refs: readonly LibraryDocumentRef[],
  options: BeginProjectShopReadyOptions = {},
): boolean {
  if (!refs.length || isAnyProjectShopReadyRunning()) return false;
  clearProjectGoThrough();
  const controller = new AbortController();
  const initial: ProjectShopReadyRun = {
    project,
    refs,
    skipped: options.skipped ?? 0,
    progress: NOTHING_YET,
    outcome: null,
    endedAway: false,
    stopping: false,
    controller,
  };
  runs.set(project.id, initial);
  publish();

  const finishRun = (current: ProjectShopReadyRun, outcome: ProjectShopReadyOutcome) => {
    const away = !isWatchingProject(project.id);
    const finished: ProjectShopReadyRun = { ...current, outcome, endedAway: away, stopping: false };
    runs.set(project.id, finished);
    publish();
    if (!away) return;
    const { made, held } = finished.progress;
    notifyWith(
      options.notify,
      shopReadyEndedSummary(made.length, held.length, outcome.stopped),
      outcome.stopped ? 'error' : made.length > 0 ? 'success' : 'info',
    );
  };

  void (async () => {
    try {
      const execute = options.runner ?? (await import('./projectShopReadyRun')).runProjectShopReady;
      const ended = await execute(project, refs, controller.signal, (progress) => {
        const current = runs.get(project.id);
        if (!current || current.controller !== controller) return;
        runs.set(project.id, { ...current, progress });
        publish();
      });
      const current = runs.get(project.id);
      if (!current || current.controller !== controller) return;
      if (controller.signal.aborted) {
        runs.delete(project.id);
        publish();
        if (ended.stopped) notifyWith(options.notify, ended.stopped, 'error');
        return;
      }
      finishRun(current, ended);
    } catch {
      const current = runs.get(project.id);
      if (!current || current.controller !== controller) return;
      if (controller.signal.aborted) {
        runs.delete(project.id);
        publish();
        notifyWith(options.notify, SHOP_READY_UNDO_FAILED, 'error');
        return;
      }
      finishRun(current, { change: null, stopped: SHOP_READY_FAILED });
    }
  })();

  return true;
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
