import { openFolderReceipts, type FolderReceipts } from '@/lib/library/exportReceipts';
import { folderNameKey, type FileInFolder, type ReplaceCheck } from '@/lib/export/folderConflictWriter';
import { mayReplaceFile } from '@/lib/export/replaceRule';
import { sha256Blob } from '@/lib/automation/core/digest';
import { loadKnownOriginals, type FoundFile, type KnownOriginals } from '@/lib/library/knownOriginals';

/** What the rule asks: the receipts of a folder, and the originals of every project. Tests bring their own. */
export interface ReplaceEvidenceSource {
  readonly receipts: (directory: FileSystemDirectoryHandle) => FolderReceipts;
  readonly originals: () => Promise<KnownOriginals>;
}

export const REPLACE_EVIDENCE: ReplaceEvidenceSource = { receipts: openFolderReceipts, originals: loadKnownOriginals };

/** The file under the name the disk has for it: asked for `a.jpg`, a Mac opens `A.JPG` and still calls it `a.jpg`. */
async function handleAsOnDisk(directory: FileSystemDirectoryHandle, found: FileInFolder): Promise<FileSystemFileHandle> {
  const key = folderNameKey(found.name);
  let other = null as string | null;
  for await (const name of directory.keys()) {
    if (name === found.name) return found.handle;
    if (folderNameKey(name) === key) other = name;
  }
  return other === null ? found.handle : directory.getFileHandle(other);
}

const asFound = (directory: FileSystemDirectoryHandle, found: FileInFolder): FoundFile =>
  ({ name: found.name, file: found.file, handle: () => handleAsOnDisk(directory, found) });

/** Whether a file in this folder is an earlier export nobody changed, or one the person agreed to replace. */
export function replaceCheck(
  directory: FileSystemDirectoryHandle, receipts: FolderReceipts, originals: () => Promise<KnownOriginals>,
  agreedFor: (name: string) => string | undefined = () => undefined,
): ReplaceCheck {
  return async (found, plannedName) => {
    const isOriginal = (strict: boolean) => async () => (await originals()).has(asFound(directory, found), strict);
    const own = await receipts.marks(found.name, plannedName).catch(() => new Set<string>());
    if (await mayReplaceFile({ existing: found.file, marks: own, isOriginal: isOriginal(false) })) return true;
    const agreed = found.name === plannedName ? agreedFor(plannedName) : undefined;
    return agreed !== undefined && mayReplaceFile({ existing: found.file, marks: new Set([agreed]), isOriginal: isOriginal(true) });
  };
}

export interface UnknownFiles {
  /** Path as planned → SHA-256, of files no receipt proves. The person may agree to replace them. */
  readonly unknown: ReadonlyMap<string, string>;
  /** Paths that stay whatever the person says: originals, and files that cannot be read or compared. */
  readonly staying: readonly string[];
}

/** Looks, before a "Replace it" export, for files in the way that the export would leave alone. Changes nothing. */
export async function findUnknownFiles(
  root: FileSystemDirectoryHandle, paths: readonly string[], evidence: ReplaceEvidenceSource = REPLACE_EVIDENCE,
): Promise<UnknownFiles> {
  const unknown = new Map<string, string>();
  const staying: string[] = [];
  const folders = new Map<string, Promise<{ directory: FileSystemDirectoryHandle; receipts: FolderReceipts } | null>>();
  const openFolder = (path: string) => {
    let opened = folders.get(path);
    if (!opened) {
      opened = (async () => {
        let directory = root;
        try {
          for (const name of path ? path.split('/') : []) directory = await directory.getDirectoryHandle(name);
        } catch { return null; }
        return { directory, receipts: evidence.receipts(directory) };
      })();
      folders.set(path, opened);
    }
    return opened;
  };
  let originals = null as Promise<KnownOriginals> | null;
  const loadOriginals = () => originals ??= evidence.originals();
  for (const path of paths) {
    const slash = path.lastIndexOf('/');
    const name = path.slice(slash + 1);
    const folder = await openFolder(slash < 0 ? '' : path.slice(0, slash));
    const handle = await folder?.directory.getFileHandle(name).catch(() => null);
    if (!folder || !handle) continue;
    try {
      const found: FileInFolder = { name, handle, file: await handle.getFile() };
      if (await replaceCheck(folder.directory, folder.receipts, loadOriginals)(found, name)) continue;
      if (await (await loadOriginals()).has(asFound(folder.directory, found), true)) staying.push(path);
      else unknown.set(path, await sha256Blob(found.file));
    } catch { staying.push(path); }
  }
  return { unknown, staying };
}

/**
 * After a "Replace it" export into `root`, finds files still in those folders that our receipts prove this app wrote
 * earlier (exact SHA-256 match) and that this export did not write. Read-only: never deletes or alters any file.
 */
export async function findEarlierExportFilesNotWritten(
  root: FileSystemDirectoryHandle,
  writtenPaths: readonly string[],
  evidence: Pick<ReplaceEvidenceSource, 'receipts'> = REPLACE_EVIDENCE,
): Promise<readonly string[]> {
  const writtenByFolder = new Map<string, Set<string>>();
  writtenByFolder.set('', new Set());
  for (const path of writtenPaths) {
    const slash = path.lastIndexOf('/');
    const folder = slash < 0 ? '' : path.slice(0, slash);
    const name = slash < 0 ? path : path.slice(slash + 1);
    const set = writtenByFolder.get(folder) ?? new Set<string>();
    set.add(folderNameKey(name));
    writtenByFolder.set(folder, set);
  }
  const leftover: string[] = [];
  for (const [folder, writtenKeys] of writtenByFolder) {
    let directory = root;
    try {
      for (const part of folder ? folder.split('/') : []) directory = await directory.getDirectoryHandle(part);
    } catch { continue; }
    const receipts = evidence.receipts(directory);
    const recorded = await receipts.list?.().catch(() => null);
    if (!recorded || recorded.size === 0) continue;
    try {
      for await (const name of directory.keys()) {
        const key = folderNameKey(name);
        if (writtenKeys.has(key)) continue;
        const marks = recorded.get(key);
        if (!marks?.size) continue;
        const handle = await directory.getFileHandle(name).catch(() => null);
        if (!handle) continue;
        const hash = await handle.getFile().then(sha256Blob).catch(() => null);
        if (hash && marks.has(hash)) leftover.push(folder ? `${folder}/${name}` : name);
      }
    } catch { /* An unreadable folder simply reports no leftover files. */ }
  }
  return leftover.sort((a, b) => a.localeCompare(b));
}
