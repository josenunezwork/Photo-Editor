import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectGoThrough } from '@/ui/projects/projectGoThrough';

import { PROJECT_SHOP_READY_COPY as COPY } from './projectShopReadyCopy';
import type { ProjectShopReadyOutcome, ProjectShopReadyProgress, runProjectShopReady } from './projectShopReadyRun';
import {
  isAnyProjectShopReadyRunning,
  notifyWith,
  readProjectShopReady,
  shopReadyEndedSummary,
  writeProjectShopReady,
  type ProjectShopReadyRun,
  type ShopReadyNotify,
} from './shopReadyRunState';

// Starting a run, which only the Make Shop-Ready window does. The project page reads `shopReadyRunState`, not this.

const NOTHING_YET: ProjectShopReadyProgress = { finished: 0, made: [], held: [] };
const openDialogs = new Set<string>();

export interface BeginProjectShopReadyOptions {
  readonly skipped?: number;
  readonly notify?: ShopReadyNotify;
  readonly runner?: typeof runProjectShopReady;
}

/** Marks whether the Make Shop-Ready window is open for this project, so ending while it is open never toasts. */
export function markProjectShopReadyDialogOpen(projectId: string, open: boolean): void {
  if (open) openDialogs.add(projectId);
  else openDialogs.delete(projectId);
}

function isWatchingProject(projectId: string): boolean {
  if (openDialogs.has(projectId)) return true;
  const { hubOpen } = useEditorStore.getState();
  const { hubSection, hubProjectId } = useLibraryStore.getState();
  return hubOpen && hubSection === 'projects' && hubProjectId === projectId;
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
  writeProjectShopReady(project.id, {
    project,
    refs,
    skipped: options.skipped ?? 0,
    progress: NOTHING_YET,
    outcome: null,
    endedAway: false,
    stopping: false,
    controller,
  });
  /** This run's record, or null once it is gone or another one took its place. */
  const readOwnRun = () => {
    const run = readProjectShopReady(project.id);
    return run?.controller === controller ? run : null;
  };

  const finishRun = (current: ProjectShopReadyRun, outcome: ProjectShopReadyOutcome) => {
    const away = !isWatchingProject(project.id);
    writeProjectShopReady(project.id, { ...current, outcome, endedAway: away, stopping: false });
    if (!away) return;
    const { made, held } = current.progress;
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
        const current = readOwnRun();
        if (current) writeProjectShopReady(project.id, { ...current, progress });
      });
      const current = readOwnRun();
      if (!current) return;
      if (controller.signal.aborted) {
        writeProjectShopReady(project.id, null);
        if (ended.stopped) notifyWith(options.notify, ended.stopped, 'error');
        return;
      }
      finishRun(current, ended);
    } catch {
      const current = readOwnRun();
      if (!current) return;
      if (controller.signal.aborted) {
        writeProjectShopReady(project.id, null);
        notifyWith(options.notify, COPY.undoFailed, 'error');
        return;
      }
      finishRun(current, { change: null, stopped: COPY.reasons.failed });
    }
  })();

  return true;
}
