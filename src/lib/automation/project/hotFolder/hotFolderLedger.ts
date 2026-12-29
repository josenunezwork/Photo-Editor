import { HOT_FOLDER_LEDGER_FILE } from './hotFolderLedgerFile';

/** Version 2 names the project whose record it is; a build from before refuses it as damaged instead of taking it for its own. */
export const HOT_FOLDER_LEDGER_VERSION = 2 as const;

/** The project a record belongs to. The time tells a project apart from another one with its id. */
export interface HotFolderLedgerProject {
  readonly id: string;
  readonly createdAt: number;
}

/** Where a project keeps its record when the folder's first one, `HOT_FOLDER_LEDGER_FILE`, belongs to another project. */
export const hotFolderOwnLedgerFile = ({ id, createdAt }: HotFolderLedgerProject): string =>
  HOT_FOLDER_LEDGER_FILE.replace(/\.json$/u, `-${id.replace(/[^\w-]/gu, '-').slice(0, 100)}-${createdAt}.json`);

/** Whether a file name is a record's, the folder's first one or a further project's own. */
export const isHotFolderLedgerFile = (name: string): boolean =>
  name === HOT_FOLDER_LEDGER_FILE || (name.startsWith(HOT_FOLDER_LEDGER_FILE.replace(/\.json$/u, '-')) && name.endsWith('.json'));

/**
 * `queued`: added to the project, waiting for (or in) a Method run, or waiting for its result to be kept.
 * `done`: its kept result was written to the output subfolder.
 * `failed`: could not be read, added or run; tried again when the file changes or the person starts the folder again.
 */
export type HotFolderLedgerState = 'queued' | 'done' | 'failed';

export interface HotFolderLedgerEntry {
  readonly size: number;
  readonly modified: number;
  readonly state: HotFolderLedgerState;
  /** The project photo it became. */
  readonly documentId?: string;
  /** The photo's head when it was added; a different head means a result was kept. */
  readonly head?: string;
  /** True once a Method run was started for it. */
  readonly submitted?: true;
  /** The relative path of the result this hot folder wrote. */
  readonly output?: string;
  /** SHA-256 of what was written there. Without it, or when the file no longer matches, the file is not replaced. */
  readonly outputSha256?: string;
  /**
   * On a `done` entry, the head last answered for: the one its file was written from, or one a move that is no Keep left.
   * Absent on entries written before this was recorded; which version their file holds is not known.
   */
  readonly keptHead?: string;
  /** The heads the photo had before `keptHead`. A photo back at one of them was put back by Undo or a restored version, not kept. */
  readonly earlierHeads?: readonly string[];
  readonly updatedAt: number;
}

export interface HotFolderLedger {
  /** Absent on a version-1 record, which does not say whose it is. */
  readonly project?: HotFolderLedgerProject;
  readonly entries: Readonly<Record<string, HotFolderLedgerEntry>>;
  /** Malformed entries as they were stored, by key; absent when there are none. */
  readonly unreadable?: Readonly<Record<string, unknown>>;
}

export const emptyHotFolderLedger = (): HotFolderLedger => ({ entries: {} });

const STATES: readonly HotFolderLedgerState[] = ['queued', 'done', 'failed'];
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isShortString = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 1024;

function readEntry(value: unknown): HotFolderLedgerEntry | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!isCount(raw.size) || !isCount(raw.modified) || !isCount(raw.updatedAt)) return null;
  if (typeof raw.state !== 'string' || !(STATES as readonly string[]).includes(raw.state)) return null;
  if (raw.documentId !== undefined && !isShortString(raw.documentId)) return null;
  if (raw.head !== undefined && !isShortString(raw.head)) return null;
  if (raw.output !== undefined && !isShortString(raw.output)) return null;
  if (raw.outputSha256 !== undefined && !isShortString(raw.outputSha256)) return null;
  if (raw.keptHead !== undefined && !isShortString(raw.keptHead)) return null;
  if (raw.earlierHeads !== undefined && !(Array.isArray(raw.earlierHeads) && raw.earlierHeads.every(isShortString))) return null;
  if (raw.submitted !== undefined && raw.submitted !== true) return null;
  return {
    size: raw.size, modified: raw.modified, state: raw.state as HotFolderLedgerState, updatedAt: raw.updatedAt,
    ...(raw.documentId !== undefined ? { documentId: raw.documentId as string } : {}),
    ...(raw.head !== undefined ? { head: raw.head as string } : {}),
    ...(raw.submitted === true ? { submitted: true as const } : {}),
    ...(raw.output !== undefined ? { output: raw.output as string } : {}),
    ...(raw.outputSha256 !== undefined ? { outputSha256: raw.outputSha256 as string } : {}),
    ...(raw.keptHead !== undefined ? { keptHead: raw.keptHead as string } : {}),
    ...(raw.earlierHeads !== undefined ? { earlierHeads: raw.earlierHeads as string[] } : {}),
  };
}

function readProject(value: unknown): HotFolderLedgerProject | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, createdAt } = value as Record<string, unknown>;
  return isShortString(id) && isCount(createdAt) ? { id, createdAt } : null;
}

/**
 * Whether a record is this project's. One without a project (version 1) is when it names one of the project's photos,
 * or no photo at all: every photo of another project's record would count as removed here, and none be added.
 */
export function isHotFolderLedgerOf(ledger: HotFolderLedger, project: HotFolderLedgerProject, inProject: (documentId: string) => boolean): boolean {
  if (ledger.project) return ledger.project.id === project.id && ledger.project.createdAt === project.createdAt;
  const photos = Object.values(ledger.entries).flatMap(entry => entry.documentId ?? []);
  return photos.length === 0 || photos.some(inProject);
}

/** The saved ledger exists but is not a version 1 or 2 ledger in the documented shape. */
export class HotFolderLedgerDamagedError extends Error {
  constructor(detail: string) {
    super(`The hot folder's ledger is damaged: ${detail}`);
    this.name = 'HotFolderLedgerDamagedError';
  }
}

/**
 * Bytes from the ledger file become a ledger; null (no file yet) an empty one. Throws `HotFolderLedgerDamagedError`
 * otherwise, also for an emptied file: it held finished photos.
 */
export function parseHotFolderLedger(bytes: Uint8Array | null): HotFolderLedger {
  if (!bytes) return emptyHotFolderLedger();
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new HotFolderLedgerDamagedError('not JSON'); }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new HotFolderLedgerDamagedError('not an object');
  const raw = parsed as Record<string, unknown>;
  if (raw.version !== 1 && raw.version !== HOT_FOLDER_LEDGER_VERSION) throw new HotFolderLedgerDamagedError('unsupported version');
  const project = raw.version === HOT_FOLDER_LEDGER_VERSION ? readProject(raw.project) : null;
  if (raw.version === HOT_FOLDER_LEDGER_VERSION && !project) throw new HotFolderLedgerDamagedError('no project');
  if (typeof raw.entries !== 'object' || raw.entries === null || Array.isArray(raw.entries)) throw new HotFolderLedgerDamagedError('no entries');
  const entries: [string, HotFolderLedgerEntry][] = [];
  const unreadable: [string, unknown][] = [];
  for (const [path, value] of Object.entries(raw.entries as Record<string, unknown>)) {
    const entry = isShortString(path) ? readEntry(value) : null;
    if (entry) entries.push([path, entry]);
    else unreadable.push([path, value]);
  }
  if (unreadable.length && !entries.length) throw new HotFolderLedgerDamagedError('no readable entry');
  return {
    ...(project ? { project } : {}), entries: Object.fromEntries(entries),
    ...(unreadable.length ? { unreadable: Object.fromEntries(unreadable) } : {}),
  };
}

export function serializeHotFolderLedger(ledger: HotFolderLedger): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify({ ...(ledger.project ? { version: HOT_FOLDER_LEDGER_VERSION, project: ledger.project } : { version: 1 }), entries: { ...ledger.unreadable, ...ledger.entries } })}\n`);
}

/**
 * True when the ledger has no record of this exact file (new path, or a new size or modified time). A path whose entry
 * is unreadable is never new: it may be a finished photo.
 */
export function isNewToHotFolderLedger(ledger: HotFolderLedger, path: string, size: number, modified: number): boolean {
  if (ledger.unreadable && Object.hasOwn(ledger.unreadable, path)) return false;
  const entry = ledger.entries[path];
  return !entry || entry.size !== size || entry.modified !== modified;
}

/** SHA-256 of what this hot folder wrote at `output`, by its entries; empty when it wrote nothing there. */
export function hotFolderOutputMarks(ledger: HotFolderLedger, output: string): ReadonlySet<string> {
  return new Set(Object.values(ledger.entries).flatMap(entry => (entry.output === output && entry.outputSha256 ? [entry.outputSha256] : [])));
}

/**
 * Where an earlier photo's still-pending entry moves when a re-shot file at its path is added as a new photo,
 * so the earlier photo's later Keep is still written. A relative path never holds ':', so no listed file has
 * this key. Null when the key would be longer than the parser accepts (the entry is then not carried).
 */
export function hotFolderEarlierKey(path: string, documentId: string): string | null {
  const key = `${path}:${documentId}`;
  return isShortString(key) ? key : null;
}

/** The watched file an entry belongs to: its key, or the path inside a key made by `hotFolderEarlierKey`. */
export function hotFolderSourcePath(key: string, entry: HotFolderLedgerEntry): string {
  const suffix = entry.documentId ? `:${entry.documentId}` : '';
  return suffix && key.length > suffix.length && key.endsWith(suffix) ? key.slice(0, -suffix.length) : key;
}

export function withHotFolderLedgerEntry(ledger: HotFolderLedger, path: string, entry: HotFolderLedgerEntry): HotFolderLedger {
  // Entries are never dropped: a forgotten finished photo would run again. A listing holds at most 5,000 files.
  return { ...ledger, entries: { ...ledger.entries, [path]: entry } };
}
