import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { inProjectTurn, recordProjectChangeAt, takeProjectSeat } from './projectUndoStack';

/** Steps begun and not finished, per project. */
const running = new Map<string, number>();

/**
 * For a step of the project's Undo that takes long (a Keep). Apart from `projectUndoStack`, which every start loads.
 * It stands in the order where it was pressed, so what the person does while it runs is
 * newer. Call the returned function once when it ends, with the change it made or null. Until then Undo and Redo must
 * wait (`projectStepRunning`): they would pass over it to an older change. Never call either inside a turn.
 */
export function beginProjectStep(projectId: string): (change: ProjectChange | null) => Promise<void> {
  running.set(projectId, (running.get(projectId) ?? 0) + 1);
  const seated = inProjectTurn(projectId, async () => takeProjectSeat());
  return async change => {
    try {
      const seat = await seated;
      if (change) await inProjectTurn(projectId, async () => recordProjectChangeAt(change, seat));
    } finally {
      const left = (running.get(projectId) ?? 1) - 1;
      if (left > 0) running.set(projectId, left); else running.delete(projectId);
    }
  };
}

export function projectStepRunning(projectId: string): boolean {
  return running.has(projectId);
}

/** One kept photo in a project: the photo id and the stored version id Keep wrote. */
export interface KeptPhotoId { readonly id: string; readonly tile: string }
/** What Undo did to one kept photo after its write settled: taken back, or left alone because it changed since. */
export type KeptPhotoSettled = 'undone' | 'changed';
export type KeptPhotoSettledListener = (projectId: string, refId: string, tileDocumentId: string | undefined, outcome: KeptPhotoSettled) => void;

const settledListeners = new Set<KeptPhotoSettledListener>();

/** Hears of each kept photo as soon as Undo settles it: taken back (`undone`), or left alone (`changed`). */
export function subscribeKeptPhotoSettled(listener: KeptPhotoSettledListener): () => void {
  settledListeners.add(listener);
  return () => { settledListeners.delete(listener); };
}

export function notifyKeptPhotoSettled(projectId: string, refId: string, tileDocumentId: string | undefined, outcome: KeptPhotoSettled): void {
  for (const listener of [...settledListeners]) listener(projectId, refId, tileDocumentId, outcome);
}
