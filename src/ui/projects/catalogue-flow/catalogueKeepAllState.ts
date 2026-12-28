import { addExportPaceSample, exportPace, type ExportPace, type ExportPaceSample } from '@/ui/projects/projectBatchExportPace';
import { PROJECT_STATUS_BAND_COPY as COPY } from './projectStatusBandCopy';

/**
 * A Keep All Ready started from the project page, per project, for as long as it runs. It lives outside the page
 * because keeping borrows each photo in a transient tab, which can remount the page mid-run: the band must still
 * show the run and its Stop, and must not offer a second Keep over the first.
 */
export interface CatalogueKeepAllProgress {
  readonly done: number;
  readonly total: number;
  readonly stopping: boolean;
  /** Undo of a Keep runs here too: the same photos, the same Stop, other words. */
  readonly undoing?: true;
  /** Photos a minute and time left, the export's measure; absent until enough photos and time have passed. */
  readonly pace?: ExportPace | null;
}

/** The pace samples live with the run, not the page, so a remount mid-run keeps the pace. */
interface Run { progress: CatalogueKeepAllProgress; samples: ExportPaceSample[]; readonly controller: AbortController }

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
export function beginCatalogueKeepAll(projectId: string, total: number, undoing = false): AbortSignal | null {
  if (runs.has(projectId)) return null;
  const controller = new AbortController();
  runs.set(projectId, { progress: { done: 0, total, stopping: false, ...(undoing ? { undoing } : {}) }, samples: [{ at: Date.now(), processed: 0 }], controller });
  publish();
  return controller.signal;
}

export function reportCatalogueKeepAll(projectId: string, done: number, total: number): void {
  const run = runs.get(projectId);
  if (!run) return;
  run.samples = addExportPaceSample(run.samples, Date.now(), done);
  // No pace key until there is one, so a reader comparing the old three fields sees them unchanged.
  const pace = exportPace(run.samples, total);
  run.progress = { ...run.progress, done, total, ...(pace ? { pace } : {}) };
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

/**
 * The one toast that closes a band run, from what the keep returned, whether Stop was pressed and the last reported
 * count. A stopped run counts what was reported kept, never the total. Null when there is nothing to say.
 */
export function catalogueKeepAllEndToast(result: { readonly requested: number; readonly kept: number; readonly earlierLook?: number;
  readonly editorUpdated?: number } | null, stopped: boolean,
  last: CatalogueKeepAllProgress | null): { readonly message: string; readonly tone: 'info' | 'error' } | null {
  if (!result) return { message: COPY.keepUnavailable, tone: 'error' };
  if (stopped && result.kept < result.requested) {
    const done = Math.min(last?.done ?? 0, result.kept);
    return { message: done > 0 ? COPY.keepStopped(done, result.requested) : COPY.keepStoppedNone, tone: 'info' };
  }
  // Drafts Keep left because they were made with an earlier look or editor: news with the way back, not an error.
  if (result.earlierLook) return { message: COPY.keptWithEarlierLook(result.kept, result.earlierLook), tone: 'info' };
  if (result.editorUpdated) return { message: COPY.keptWithEarlierEditor(result.kept, result.editorUpdated), tone: 'info' };
  if (result.kept < result.requested) return { message: COPY.keptSome(result.kept, result.requested), tone: 'error' };
  return result.kept > 0 ? { message: COPY.keptAll(result.kept), tone: 'info' } : null;
}
