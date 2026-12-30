import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export interface StandinJournalEntry {
  readonly seq: number;
  readonly t: number;
  readonly kind: 'turn' | 'image-edit' | 'aborted';
  readonly role: 'planner' | 'critic' | null;
  readonly mode: string | null;
  readonly taskId: string;
  readonly sendIndex: number;
  readonly sent: boolean;
  readonly pictureIndex: number | null;
  readonly inFlight: number;
  readonly behaviour: string;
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

export function standinReportedMicros(entries: readonly StandinJournalEntry[], taskIds?: Iterable<string>): number {
  const only = taskIds === undefined ? null : new Set(taskIds);
  return entries.filter(entry => only === null || only.has(entry.taskId)).reduce((sum, entry) => sum + entry.reportedMicros, 0);
}

export function taskIdsOf(snapshot: Readonly<{ calls?: readonly Readonly<{ taskId: string }>[] }>): Set<string> {
  return new Set((snapshot.calls ?? []).map(call => call.taskId));
}

export function standinSentPhotos(entries: readonly StandinJournalEntry[]): StandinJournalEntry[] {
  return entries.filter(entry => entry.sent);
}

export function standinMaxInFlight(entries: readonly StandinJournalEntry[]): number {
  return entries.reduce((max, entry) => Math.max(max, entry.kind === 'aborted' ? 0 : entry.inFlight), 0);
}
