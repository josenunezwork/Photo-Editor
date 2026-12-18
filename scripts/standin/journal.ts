/**
 * The stand-in engine's own count of what it was sent and what cost it reported, kept apart from the page and from
 * the engine's spend ledger so a run can compare three independent sources.
 *
 * Each entry is written (and, with a file, appended synchronously) before the scripted answer leaves, so a crash
 * mid-answer still leaves the call counted. The file is JSON lines; `readStandinJournal` reads it back.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export interface StandinJournalEntry {
  readonly seq: number;
  /** Wall-clock milliseconds when the call arrived (or, for `aborted`, when its abort signal fired). */
  readonly t: number;
  /** `turn` = a model turn; `image-edit` = an image-service call; `aborted` = a scripted wait whose abort signal fired. */
  readonly kind: 'turn' | 'image-edit' | 'aborted';
  readonly role: 'planner' | 'critic' | null;
  /** The layer-program mode of a turn (`plan`, `review`, `repair`, …), or null for a turn without one. */
  readonly mode: string | null;
  /**
   * The page's task id. There is no assignment id: the service strips the page's assignment fields before a turn
   * reaches any backend, so per-assignment sums map task ids through the ledger's own call list (`taskIdsOf`).
   */
  readonly taskId: string;
  /** 1-based order in which this task's photo first reached the stand-in. */
  readonly sendIndex: number;
  /** True on exactly one entry per task: its first planner turn, the point a real engine would call a provider. */
  readonly sent: boolean;
  /** Which code-drawn picture was sent, decoded from the pixels by the `identify` hook; null without one. */
  readonly pictureIndex: number | null;
  /** Scripted answers outstanding at this moment, this one included. */
  readonly inFlight: number;
  readonly behaviour: string;
  /**
   * What the scripted answer reports as spent, in micro-dollars; 0 when nothing is reported. An `aborted` entry
   * carries the negative of its turn's figure: the turn line is written before the wait, and an aborted turn reports
   * nothing, so the sum stays what was reported.
   */
  readonly reportedMicros: number;
}

export type StandinJournalInput = Omit<StandinJournalEntry, 'seq' | 't'>;

export interface StandinJournal {
  readonly path: string | null;
  record(entry: StandinJournalInput): StandinJournalEntry;
  entries(): readonly StandinJournalEntry[];
}

/**
 * A journal in memory, mirrored line by line to `path` when one is given. The file is created empty at start; a
 * file that already holds entries is refused, so one run's count never mixes with another's.
 */
export function createStandinJournal(path: string | null, now: () => number = Date.now): StandinJournal {
  const entries: StandinJournalEntry[] = [];
  if (path) {
    if (existsSync(path) && statSync(path).size > 0) throw new Error(`The journal ${path} already holds entries; pass a new --journal path.`);
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, '', 'utf8');
  }
  return {
    path,
    record(input) {
      const entry: StandinJournalEntry = { seq: entries.length + 1, t: now(), ...input };
      entries.push(entry);
      if (path) appendFileSync(path, `${JSON.stringify(entry)}\n`, 'utf8');
      return entry;
    },
    entries: () => entries.slice(),
  };
}

export function readStandinJournal(path: string): StandinJournalEntry[] {
  return readFileSync(path, 'utf8').split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as StandinJournalEntry);
}

/** Sum of reported cost, optionally only for the given tasks. */
export function standinReportedMicros(entries: readonly StandinJournalEntry[], taskIds?: Iterable<string>): number {
  const only = taskIds === undefined ? null : new Set(taskIds);
  return entries.filter(entry => only === null || only.has(entry.taskId)).reduce((sum, entry) => sum + entry.reportedMicros, 0);
}

/** The task ids an assignment's ledger snapshot lists, to pass to `standinReportedMicros`. */
export function taskIdsOf(snapshot: Readonly<{ calls?: readonly Readonly<{ taskId: string }>[] }>): Set<string> {
  return new Set((snapshot.calls ?? []).map(call => call.taskId));
}

/** The photos sent, in order: one entry per task, its first planner turn. */
export function standinSentPhotos(entries: readonly StandinJournalEntry[]): StandinJournalEntry[] {
  return entries.filter(entry => entry.sent);
}

export function standinMaxInFlight(entries: readonly StandinJournalEntry[]): number {
  return entries.reduce((max, entry) => Math.max(max, entry.kind === 'aborted' ? 0 : entry.inFlight), 0);
}
