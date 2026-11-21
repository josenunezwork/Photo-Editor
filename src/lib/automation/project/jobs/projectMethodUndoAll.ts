import { createProjectMethodJournalBatch, createProjectMethodUndo, type ProjectMethodKeepPorts, type ProjectMethodUndoOutcome } from './projectMethodKeep';
import { measureProjectMethodTiming } from './projectMethodTiming';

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
  /** Reports attempts as they finish, before the batch of successful journal settlements. */
  readonly onProgress?: (done: number, total: number) => void;
  readonly onResult?: (result: ProjectMethodUndoAllResult, done: number, total: number) => void | Promise<void>;
}

/**
 * Prefetch journals for the person's Undo All Kept action. Each restore still runs in order through the item lock,
 * photo write lock, live journal comparison, History check and stored-head comparison of the card's own Undo.
 */
export async function undoProjectMethodResults(jobId: string, ordinals: readonly number[], ports: ProjectMethodKeepPorts,
  options: ProjectMethodUndoAllOptions = {}): Promise<ProjectMethodUndoAllReport> {
  const selected = [...ordinals];
  if (!selected.length || selected.some(n => !Number.isSafeInteger(n) || n < 0)
    || new Set(selected).size !== selected.length || options.shouldStop?.()) {
    return { results: [], notTried: selected };
  }
  const results: ProjectMethodUndoAllResult[] = [];
  let prefetched: Awaited<ReturnType<ProjectMethodKeepPorts['database']['loadItemsWithJob']>> | undefined;
  if (selected.length > 1) {
    try { prefetched = await measureProjectMethodTiming('undo.prefetch', () => ports.database.loadItemsWithJob(jobId, selected)); }
    catch { /* The per-photo reader can still retry individual reads. */ }
  }
  const batch = !ports.durableLibraryJournal && options.onProgress && selected.length > 1
    ? createProjectMethodJournalBatch(jobId, ports.database, 'undo.journal-commit', ports.onStorageRefusal) : undefined;
  const undo = createProjectMethodUndo(jobId, ports, prefetched, batch);
  const notify = async (result: ProjectMethodUndoAllResult, done: number) => {
    try { await options.onResult?.(result, done, selected.length); } catch { /* The report still carries the outcome. */ }
  };
  let refused: ReadonlySet<number> | undefined;
  try {
    for (const ordinal of selected) {
      if (options.shouldStop?.()) break;
      let outcome: ProjectMethodUndoOutcome;
      try { outcome = await undo(ordinal); }
      catch { outcome = 'uncertain'; }
      const result = { ordinal, outcome };
      results.push(result);
      try { options.onProgress?.(results.length, selected.length); } catch { /* Progress is advisory. */ }
      if (!batch) await notify(result, results.length);
    }
  } finally {
    refused = await batch?.flush();
  }
  if (batch) {
    for (const [index, result] of results.entries()) {
      const acknowledged = refused?.has(result.ordinal) ? { ...result, outcome: 'uncertain' as const } : result;
      results[index] = acknowledged;
      await notify(acknowledged, index + 1);
    }
  }
  return { results, notTried: selected.slice(results.length) };
}
