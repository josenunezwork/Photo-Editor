/**
 * Project exports running in this tab, so Activity can show and stop them while the project page that started
 * them keeps running the export. Memory only: nothing here is stored, synced or sent anywhere; an export's
 * lasting record is its receipt in `projectExportActivity.ts`, written when it settles or, if its tab closed first, by the
 * next page to read Activity.
 *
 * The export workflow publishes an entry when an attempt starts, updates its counts as progress arrives and
 * clears it when the attempt settles or stops presenting. `stop` is the workflow's own Stop Export, so Activity
 * cannot stop an export any differently from the project page.
 */

export interface RunningProjectExport {
  /** The receipt id the attempt will record when it settles. */
  readonly id: string;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly processed: number;
  readonly total: number;
  readonly stopping: boolean;
  readonly stop: () => void;
}

let entries: readonly RunningProjectExport[] = [];
const listeners = new Set<() => void>();

function emit(next: readonly RunningProjectExport[]): void {
  entries = next;
  for (const listener of [...listeners]) listener();
}

/** Adds the attempt, or replaces the entry with the same id. */
export function publishRunningProjectExport(entry: RunningProjectExport): void {
  emit([...entries.filter(existing => existing.id !== entry.id), entry]);
}

export function clearRunningProjectExport(id: string): void {
  if (entries.some(entry => entry.id === id)) emit(entries.filter(entry => entry.id !== id));
}

/** A stable snapshot (same array until something changes), oldest first. */
export function readRunningProjectExports(): readonly RunningProjectExport[] {
  return entries;
}

export function subscribeRunningProjectExports(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
