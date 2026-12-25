import { createRunProgressReporter } from '@/lib/platform/runProgressNotice';
import { titleWithRunProgress } from '@/lib/shell/runProgressTitle';

/**
 * Project exports running in this tab, so Activity can show and stop them while the project page that started
 * them keeps running the export. Memory only: nothing here is stored, synced or sent anywhere; an export's
 * lasting record is its receipt in `projectExportActivity.ts`, written when it settles or, if its tab closed first, by the
 * next page to read Activity.
 *
 * The export workflow publishes an entry when an attempt starts, updates its counts as progress arrives and
 * clears it when the attempt settles or stops presenting. `stop` is the workflow's own Stop Export, so Activity
 * cannot stop an export any differently from the project page.
 *
 * The same entries put the counts on the desktop app's Dock icon and in the tab title. An export being stopped leaves
 * both at once: the person has already said it is over.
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

const dock = createRunProgressReporter();
let inTitle = false;

function showOutside(): void {
  const going = entries.filter(entry => !entry.stopping);
  const counts = going.length === 0 ? null : {
    done: going.reduce((sum, entry) => sum + entry.processed, 0),
    held: 0,
    total: going.reduce((sum, entry) => sum + entry.total, 0),
  };
  dock.report(counts);
  // Written only as counts arrive, never on a title change: a run in this tab keeps its own percentage in the title by
  // watching it, and two watchers would answer each other without end.
  if (typeof document === 'undefined' || (!counts && !inTitle)) return;
  inTitle = counts !== null;
  const title = titleWithRunProgress(document.title, counts);
  if (title !== document.title) document.title = title;
}

function emit(next: readonly RunningProjectExport[]): void {
  entries = next;
  showOutside();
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
