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
