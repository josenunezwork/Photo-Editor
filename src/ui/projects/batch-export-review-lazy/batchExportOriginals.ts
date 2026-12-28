import { folderNameKey } from '@/lib/export/folderConflictWriter';
import { readLinkedFile, type AnyLinkedSource } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef } from '@/lib/library/types';

export type LinkedOriginalsByName = ReadonlyMap<string, readonly AnyLinkedSource[]>;

/** The files on the person's disk these photos are linked to, by file name as a folder compares names. */
export function linkedOriginalsByName(photos: readonly LibraryDocumentRef[]): LinkedOriginalsByName {
  const byName = new Map<string, AnyLinkedSource[]>();
  const add = (source: AnyLinkedSource) => {
    const name = source.kind === 'handle' ? source.handle.name : source.path.slice(source.path.lastIndexOf('/') + 1);
    const key = folderNameKey(name);
    byName.set(key, [...byName.get(key) ?? [], source]);
  };
  for (const { source, originalHandle, originalFolder } of photos) {
    if (source.kind === 'handle' || source.kind === 'folder') add(source);
    if (originalHandle) add({ kind: 'handle', handle: originalHandle });
    if (originalFolder) add({ kind: 'folder', ...originalFolder });
  }
  return byName;
}

async function hasSameBytes(one: Blob, other: Blob): Promise<boolean> {
  if (one.size !== other.size) return false;
  const [left, right] = await Promise.all([one, other].map(async (blob) => new Uint8Array(await blob.arrayBuffer())));
  return left!.every((byte, index) => byte === right![index]);
}

/**
 * Whether writing `file` under `name` in this folder would lose one of those files. The browser compares two handles
 * without a permission. It tells nothing of a folder link of the desktop app, nor of a name in other capitals: there
 * the same bytes decide, and a file that already holds the bytes to be written loses nothing.
 */
export async function losesLinkedOriginal(
  directory: FileSystemDirectoryHandle, name: string, file: File, originals: LinkedOriginalsByName,
): Promise<boolean> {
  const sameName = originals.get(folderNameKey(name));
  if (!sameName) return false;
  const target = await directory.getFileHandle(name).catch(() => null);
  if (!target) return false;
  for (const source of sameName) {
    if (source.kind === 'handle' && await source.handle.isSameEntry?.(target).catch(() => false)) return true;
    const original = await readLinkedFile(source, { prompt: false }).catch(() => null);
    if (original?.ok && await hasSameBytes(await target.getFile(), original.file) && !await hasSameBytes(file, original.file)) return true;
  }
  return false;
}
