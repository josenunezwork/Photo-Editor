// The hot folder's ledger: what it has done with each photo it found, kept as a small JSON file inside
// the hot folder's own output subfolder, so a relaunch never runs a finished photo again and no
// IndexedDB schema changes. Keyed by the photo's relative path; a new size or modified time makes
// the photo new again. An earlier photo still pending when a re-shot file at its path is added as a
// new photo keeps a second key, `<path>:<documentId>` (see `hotFolderEarlierKey`). Parsing is strict. A file that
// is not the documented shape, or holds no entry in it, is refused as damaged and never read as an empty
// ledger (that would forget finished photos and run them again). One malformed entry among good ones is set
// aside in `unreadable`: nothing in it is trusted, its file is never run, and every save writes it back.

export const HOT_FOLDER_LEDGER_FILE = '.gimpshop-hotfolder.json';
export const HOT_FOLDER_LEDGER_VERSION = 1 as const;

/**
 * `queued`: added to the project, waiting for (or in) a Method run, or waiting for its result to be kept.
 * `done`: its kept result was written to the output subfolder.
 * `failed`: could not be read, added or run; tried again only when the file changes.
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
  readonly updatedAt: number;
}

export interface HotFolderLedger {
  readonly version: typeof HOT_FOLDER_LEDGER_VERSION;
  readonly entries: Readonly<Record<string, HotFolderLedgerEntry>>;
  /** Malformed entries as they were stored, by key; absent when there are none. */
  readonly unreadable?: Readonly<Record<string, unknown>>;
}

export const emptyHotFolderLedger = (): HotFolderLedger => ({ version: HOT_FOLDER_LEDGER_VERSION, entries: {} });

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
  if (raw.submitted !== undefined && raw.submitted !== true) return null;
  return {
    size: raw.size, modified: raw.modified, state: raw.state as HotFolderLedgerState, updatedAt: raw.updatedAt,
    ...(raw.documentId !== undefined ? { documentId: raw.documentId as string } : {}),
    ...(raw.head !== undefined ? { head: raw.head as string } : {}),
    ...(raw.submitted === true ? { submitted: true as const } : {}),
    ...(raw.output !== undefined ? { output: raw.output as string } : {}),
  };
}

/** The saved ledger exists but is not a version-1 ledger in the documented shape. */
export class HotFolderLedgerDamagedError extends Error {
  constructor(detail: string) {
    super(`The hot folder's ledger is damaged: ${detail}`);
    this.name = 'HotFolderLedgerDamagedError';
  }
}

/** Bytes from the ledger file become a ledger; no bytes (no file yet) an empty one. Throws `HotFolderLedgerDamagedError` otherwise. */
export function parseHotFolderLedger(bytes: Uint8Array | null): HotFolderLedger {
  if (!bytes || bytes.byteLength === 0) return emptyHotFolderLedger();
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new HotFolderLedgerDamagedError('not JSON'); }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new HotFolderLedgerDamagedError('not an object');
  const raw = parsed as Record<string, unknown>;
  if (raw.version !== HOT_FOLDER_LEDGER_VERSION) throw new HotFolderLedgerDamagedError('unsupported version');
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
    version: HOT_FOLDER_LEDGER_VERSION, entries: Object.fromEntries(entries),
    ...(unreadable.length ? { unreadable: Object.fromEntries(unreadable) } : {}),
  };
}

export function serializeHotFolderLedger(ledger: HotFolderLedger): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify({ version: ledger.version, entries: { ...ledger.unreadable, ...ledger.entries } })}\n`);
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

/** True when `output` is a path this hot folder wrote itself, so it may replace it. */
export function isHotFolderOwnOutput(ledger: HotFolderLedger, output: string): boolean {
  return Object.values(ledger.entries).some(entry => entry.output === output);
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
