/**
 * What the app wrote into which folder: for each file its name and the SHA-256 of its bytes. "Replace it" asks here
 * whether a file it finds is its own. The folder's handle tells folders apart; nothing here is synced or sent. A lost
 * row costs nothing: the file then counts as somebody's.
 */
import { exportNameKey } from '@/lib/library/batchExportNames';
import { createIndexedDbEnvelope, idbRequestResult, type IndexedDbEnvelope } from '@/lib/platform/indexedDb';

export const EXPORT_RECEIPTS_DB_NAME = 'gimpshop-export-receipts';
const FOLDERS = 'folders';
const FILES = 'files';
const FAILED = 'The list of exported files could not be read.';

interface FolderRow {
  readonly id: string;
  readonly name: string;
  readonly handle: FileSystemDirectoryHandle;
  /** When the first receipt was written here. Missing on rows of versions that did not say. */
  readonly since?: number;
}
interface FileRow {
  readonly folder: string;
  readonly name: string;
  readonly sha256: string;
  /** The planned name another file held, when this one was written beside it. */
  readonly besideOf?: string;
  /** When it was written. Missing on rows of versions that did not say. */
  readonly at?: number;
}

export interface FolderReceipts {
  /**
   * SHA-256 of what was written under `name`. When `name` is not `planned` itself, only of a file written beside
   * `planned`: a numbered name can also hold a copy the person chose to keep.
   */
  readonly marks: (name: string, planned: string) => Promise<ReadonlySet<string>>;
  readonly record: (name: string, planned: string, sha256: string) => Promise<void>;
  /** All recorded file keys in this folder (lowercased) mapped to the SHA-256 digests this app wrote under them. */
  readonly list?: () => Promise<ReadonlyMap<string, ReadonlySet<string>>>;
  /** When each file here was last written, by the same keys; a file whose receipt does not say is left out. */
  readonly writtenAt?: () => Promise<ReadonlyMap<string, number>>;
}

export interface KnownExportFolder {
  readonly name: string;
  /** Its files as `list` gives them. */
  readonly files: ReadonlyMap<string, ReadonlySet<string>>;
  /** When the app began to write receipts here; null when the row does not say. */
  readonly since: number | null;
}

let shared = null as IndexedDbEnvelope | null;
const database = () => shared ??= createIndexedDbEnvelope({
  databaseName: EXPORT_RECEIPTS_DB_NAME,
  version: 1,
  syncOpenFailureFallback: FAILED,
  upgrade: db => {
    db.createObjectStore(FOLDERS, { keyPath: 'id' }).createIndex('name', 'name');
    db.createObjectStore(FILES, { keyPath: ['folder', 'name'] });
  },
  messages: { unavailable: FAILED, openFailed: FAILED, blocked: FAILED, timeout: FAILED, transactionAborted: FAILED, transactionFailed: FAILED },
});
const ask = <T>(request: IDBRequest<T>): Promise<T> => idbRequestResult(request, FAILED);

function digestsByName(groups: readonly (readonly FileRow[])[]): ReadonlyMap<string, ReadonlySet<string>> {
  const out = new Map<string, Set<string>>();
  for (const row of groups.flat()) {
    const set = out.get(row.name) ?? new Set<string>();
    set.add(row.sha256);
    out.set(row.name, set);
  }
  return out;
}

/** Every folder with receipts. No folder is opened, so nothing asks for access. */
export async function listExportFolders(): Promise<readonly KnownExportFolder[]> {
  const { folders, files } = await database().transact([FOLDERS, FILES], 'readonly', async tx => ({
    folders: await ask<FolderRow[]>(tx.objectStore(FOLDERS).getAll()), files: await ask<FileRow[]>(tx.objectStore(FILES).getAll()),
  }));
  return folders.map(({ id, name, since }) => ({ name, since: since ?? null, files: digestsByName([files.filter(file => file.folder === id)]) }));
}

/** The receipts of one folder. Two windows can give a folder two rows; both are read. */
export function openFolderReceipts(directory: FileSystemDirectoryHandle): FolderReceipts {
  let known = null as Promise<string[]> | null;
  const folderIds = () => known ??= (async () => {
    // A transaction ends while a handle is compared, so the rows are read first.
    const rows = await database().transact(FOLDERS, 'readonly', tx =>
      ask<FolderRow[]>(tx.objectStore(FOLDERS).index('name').getAll(directory.name)));
    const same = await Promise.all(rows.map(row => row.handle.isSameEntry(directory).catch(() => false)));
    return rows.filter((_row, index) => same[index]).map(row => row.id);
  })();
  const fileRows = async () => {
    const ids = await folderIds();
    if (ids.length === 0) return [];
    return database().transact(FILES, 'readonly', tx =>
      Promise.all(ids.map(id => ask<FileRow[]>(tx.objectStore(FILES).getAll(IDBKeyRange.bound([id, ''], [id, '\uffff']))))));
  };
  return {
    async marks(name, planned) {
      const ids = await folderIds();
      const key = exportNameKey(name);
      const besideOf = exportNameKey(planned);
      if (ids.length === 0) return new Set();
      const rows = await database().transact(FILES, 'readonly', tx =>
        Promise.all(ids.map(id => ask<FileRow | undefined>(tx.objectStore(FILES).get([id, key])))));
      return new Set(rows.flatMap(row => (row && (key === besideOf || row.besideOf === besideOf) ? [row.sha256] : [])));
    },
    async record(name, planned, sha256) {
      const ids = await folderIds();
      const folder = ids[0] ?? crypto.randomUUID();
      const key = exportNameKey(name);
      const besideOf = exportNameKey(planned);
      const at = Date.now();
      await database().transact([FOLDERS, FILES], 'readwrite', async tx => {
        if (ids.length === 0) await ask(tx.objectStore(FOLDERS).put({ id: folder, name: directory.name, handle: directory, since: at } satisfies FolderRow));
        for (const id of ids.slice(1)) await ask(tx.objectStore(FILES).delete([id, key]));
        await ask(tx.objectStore(FILES).put({ folder, name: key, sha256, at, ...(key === besideOf ? {} : { besideOf }) } satisfies FileRow));
      });
      if (ids.length === 0) ids.push(folder);
    },
    async list() { return digestsByName(await fileRows()); },
    async writtenAt() {
      const times = new Map<string, number>();
      for (const { at, name } of (await fileRows()).flat()) if (at !== undefined) times.set(name, Math.max(at, times.get(name) ?? 0));
      return times;
    },
  };
}
