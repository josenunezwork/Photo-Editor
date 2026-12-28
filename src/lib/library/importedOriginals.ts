/**
 * Original photo files the app copied into its own browser storage at import (`automationProjectOriginal.ts`). A saved
 * project points at its copy through a file handle, exactly as it points at a linked file on disk, so a copy may go
 * only when no saved project names it. Every read failure keeps the files: these can be a photo's only copy.
 */
import { idbRequestResult } from '@/lib/platform/indexedDb';
import { IMAGE_COLLECTION_STORES } from './imageCollectionSchema';

export const IMPORTED_ORIGINALS_DIRECTORY = 'gimpshop-imported-originals';
/** An import writes the file just before its project names it. */
const JUST_WRITTEN_MS = 60_000;
/** Where a saved project names files: its row, its split-off handles, and the photos of its image collections. */
const NAMING_STORES = ['projects', 'projectFileHandles', IMAGE_COLLECTION_STORES.sources] as const;

/** Opens the Library's database; the caller owns that access and passes it in. */
export type OpenLibrary = () => Promise<IDBDatabase>;

/** The names of every file handle inside a stored value. Unknown and damaged rows are searched too, so none is missed. */
export function fileHandleNames(value: unknown, found = new Set<string>(), seen = new WeakSet<object>()): Set<string> {
  if (typeof value !== 'object' || value === null || seen.has(value) || ArrayBuffer.isView(value)) return found;
  seen.add(value);
  const { kind, name } = value as { kind?: unknown; name?: unknown };
  if (kind === 'file' && typeof name === 'string') found.add(name);
  const children: Iterable<unknown> = value instanceof Map || value instanceof Set ? value : Object.values(value);
  for (const child of children) fileHandleNames(child, found, seen);
  return found;
}

/** Null when this browser has no private file storage or never imported an original. */
async function originalsDirectory(): Promise<FileSystemDirectoryHandle | null> {
  const root = await globalThis.navigator?.storage?.getDirectory?.();
  if (!root) return null;
  try { return await root.getDirectoryHandle(IMPORTED_ORIGINALS_DIRECTORY); }
  catch (error) {
    if ((error as { name?: unknown } | null)?.name === 'NotFoundError') return null;
    throw error;
  }
}

async function namesInSavedProjects(openLibrary: OpenLibrary): Promise<ReadonlySet<string>> {
  const db = await openLibrary();
  try {
    const tx = db.transaction(NAMING_STORES, 'readonly');
    const rows = await Promise.all(NAMING_STORES.map(name =>
      idbRequestResult<unknown[]>(tx.objectStore(name).getAll(), 'Saved projects could not be read.')));
    return fileHandleNames(rows);
  } finally { db.close(); }
}

/**
 * Removes the named copies, or with null every copy, that no saved project uses. Resolves true when none of them is
 * left. Throws, with nothing removed, when the folder or the saved projects cannot be read.
 */
export async function removeUnusedImportedOriginals(openLibrary: OpenLibrary, names: readonly string[] | null, now = Date.now()): Promise<boolean> {
  if (names?.length === 0) return true;
  const directory = await originalsDirectory();
  if (!directory) return true;
  const wanted = names && new Set(names);
  const stored: string[] = [];
  for await (const name of directory.keys()) if (!wanted || wanted.has(name)) stored.push(name);
  if (stored.length === 0) return true;
  const used = await namesInSavedProjects(openLibrary);
  let complete = true;
  for (const name of stored) {
    if (used.has(name)) continue;
    try {
      if (!wanted && now - (await (await directory.getFileHandle(name)).getFile()).lastModified < JUST_WRITTEN_MS) complete = false;
      else await directory.removeEntry(name);
    } catch { complete = false; }
  }
  return complete;
}
