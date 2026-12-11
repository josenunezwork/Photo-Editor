// The hot folder's ledger: what it has done with each photo it found, kept as a small JSON file inside
// the hot folder's own output subfolder, so a relaunch never runs a finished photo again and no
// IndexedDB schema changes. Keyed by the photo's relative path; a new size or modified time makes
// the photo new again. Parsing is tolerant: an entry that is not exactly the documented shape is
// dropped, never trusted.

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

/** Bytes from the ledger file become a ledger; anything unreadable becomes an empty one. */
export function parseHotFolderLedger(bytes: Uint8Array | null): HotFolderLedger {
  if (!bytes || bytes.byteLength === 0) return emptyHotFolderLedger();
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder().decode(bytes)); } catch { return emptyHotFolderLedger(); }
  if (typeof parsed !== 'object' || parsed === null) return emptyHotFolderLedger();
  const raw = parsed as Record<string, unknown>;
  if (raw.version !== HOT_FOLDER_LEDGER_VERSION || typeof raw.entries !== 'object' || raw.entries === null || Array.isArray(raw.entries)) {
    return emptyHotFolderLedger();
  }
  const entries: Record<string, HotFolderLedgerEntry> = {};
  for (const [path, value] of Object.entries(raw.entries as Record<string, unknown>)) {
    if (!isShortString(path)) continue;
    const entry = readEntry(value);
    if (entry) entries[path] = entry;
  }
  return { version: HOT_FOLDER_LEDGER_VERSION, entries };
}

export function serializeHotFolderLedger(ledger: HotFolderLedger): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify({ version: ledger.version, entries: ledger.entries })}\n`);
}

/** True when the ledger has no record of this exact file (new path, or a new size or modified time). */
export function isNewToHotFolderLedger(ledger: HotFolderLedger, path: string, size: number, modified: number): boolean {
  const entry = ledger.entries[path];
  return !entry || entry.size !== size || entry.modified !== modified;
}

/** True when `output` is a path this hot folder wrote itself, so it may replace it. */
export function isHotFolderOwnOutput(ledger: HotFolderLedger, output: string): boolean {
  return Object.values(ledger.entries).some(entry => entry.output === output);
}

export function withHotFolderLedgerEntry(ledger: HotFolderLedger, path: string, entry: HotFolderLedgerEntry): HotFolderLedger {
  // Entries are never dropped: a forgotten finished photo would run again. A listing holds at most 5,000 files.
  return { version: ledger.version, entries: { ...ledger.entries, [path]: entry } };
}
