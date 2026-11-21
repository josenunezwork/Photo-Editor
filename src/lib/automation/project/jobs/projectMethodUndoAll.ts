import { createProjectMethodUndo, type ProjectMethodKeepPorts, type ProjectMethodUndoOutcome } from './projectMethodKeep';

export interface ProjectMethodUndoAllResult {
  readonly ordinal: number;
  readonly outcome: ProjectMethodUndoOutcome;
}

export interface ProjectMethodUndoAllReport {
  /** One entry per photo that was tried, in the order given. */
  readonly results: readonly ProjectMethodUndoAllResult[];
  /** Photos a Stop left untouched: their journals and stored photos were never read for writing. */
  readonly notTried: readonly number[];
}

export interface ProjectMethodUndoAllOptions {
  /** Read before each photo. The photo already under way finishes through its own fences. */
  readonly shouldStop?: () => boolean;
  readonly onResult?: (result: ProjectMethodUndoAllResult, done: number, total: number) => void | Promise<void>;
}

/**
 * Called only by the person's Undo All Kept action. It is the per-photo Undo, run for each photo in order and one at a
 * time, so every photo passes the same item lock, photo write lock, History check and stored-head comparison inside the
 * write transaction as the card's own Undo. There is deliberately no batch write: a batch would need fences of its own,
 * and a refusal or failure on one photo must leave that photo kept, with its journal as its own Undo left it, while the
 * rest continue.
 */
export async function undoProjectMethodResults(jobId: string, ordinals: readonly number[], ports: ProjectMethodKeepPorts,
  options: ProjectMethodUndoAllOptions = {}): Promise<ProjectMethodUndoAllReport> {
  const selected = [...ordinals];
  if (selected.some(n => !Number.isSafeInteger(n) || n < 0) || new Set(selected).size !== selected.length) {
    return { results: [], notTried: selected };
  }
  const results: ProjectMethodUndoAllResult[] = [];
  const undo = createProjectMethodUndo(jobId, ports);
  for (const [index, ordinal] of selected.entries()) {
    if (options.shouldStop?.()) return { results, notTried: selected.slice(index) };
    let outcome: ProjectMethodUndoOutcome;
    try { outcome = await undo(ordinal); }
    // The per-photo Undo settles its own journal; an escaped error means its result is unknown, never that it was undone.
    catch { outcome = 'uncertain'; }
    const result = { ordinal, outcome };
    results.push(result);
    // A display failure must not stop the photos still waiting.
    try { await options.onResult?.(result, results.length, selected.length); } catch { /* The report still carries the outcome. */ }
  }
  return { results, notTried: [] };
}
