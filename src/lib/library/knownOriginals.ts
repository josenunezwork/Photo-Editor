import { loadProjectsStrict, loadRecentAssetsStrict } from '@/lib/library/libraryDb';
import { readLinkedFile, type AnyLinkedSource } from '@/lib/library/linkedSource';
import { exportNameKey } from '@/lib/library/batchExportNames';
import type { LibraryDocumentRef } from '@/lib/library/types';

/** A file found where a new one is to go. */
export interface FoundFile {
  readonly name: string;
  readonly file: File;
  /** In a folder the browser gave: the file under the name the disk has for it, which can differ in capitals. */
  readonly handle?: () => Promise<FileSystemFileHandle>;
  /** In a folder of the desktop app. */
  readonly grant?: { readonly grantId: string; readonly path: string };
}

export interface KnownOriginals {
  /**
   * `strict` is for a file without a receipt: then a photo of the same name whose original cannot be opened now also
   * counts, because its folder may have been renamed since and this may be it. So does every file while a project or
   * a photo in one cannot be read: nobody can say then which originals it has.
   */
  readonly has: (found: FoundFile, strict: boolean) => Promise<boolean>;
}

async function hasSameBytes(one: Blob, other: Blob): Promise<boolean> {
  if (one.size !== other.size) return false;
  const [left, right] = await Promise.all([one, other].map(async blob => new Uint8Array(await blob.arrayBuffer())));
  return left!.every((byte, index) => byte === right![index]);
}

/** null: these two cannot be told apart without reading them. */
async function isSamePlace(source: AnyLinkedSource, found: FoundFile): Promise<boolean | null> {
  if (source.kind === 'folder') {
    return found.grant?.grantId === source.grantId ? exportNameKey(found.grant.path) === exportNameKey(source.path) : null;
  }
  if (!found.handle || typeof source.handle.isSameEntry !== 'function') return null;
  return source.handle.isSameEntry(await found.handle());
}

export function knownOriginals(
  photos: readonly LibraryDocumentRef[], opened: readonly FileSystemFileHandle[] = [], everyProjectRead = true,
): KnownOriginals {
  const byName = new Map<string, { readonly source: AnyLinkedSource; readonly linked: boolean }[]>();
  const add = (source: AnyLinkedSource, linked: boolean) => {
    const key = exportNameKey(source.kind === 'handle' ? source.handle.name : source.path.slice(source.path.lastIndexOf('/') + 1));
    byName.set(key, [...byName.get(key) ?? [], { source, linked }]);
  };
  for (const { source, originalHandle, originalFolder } of photos) {
    if (source.kind === 'handle' || source.kind === 'folder') add(source, true);
    if (originalHandle) add({ kind: 'handle', handle: originalHandle }, true);
    if (originalFolder) add({ kind: 'folder', ...originalFolder }, true);
  }
  for (const handle of opened) add({ kind: 'handle', handle }, false);
  return {
    async has(found, strict) {
      for (const { source, linked } of byName.get(exportNameKey(found.name)) ?? []) {
        const same = await isSamePlace(source, found).catch(() => null);
        if (same) return true;
        if (same === false && !(strict && linked)) continue;
        // A person's own opened file is only compared by its place: it is not needed to tell a renamed folder.
        if (!linked) continue;
        const original = await readLinkedFile(source, { mustBe: 'whatever-is-there', prompt: false }).catch(() => null);
        if (!original?.ok || await hasSameBytes(found.file, original.file)) return true;
      }
      return strict && !everyProjectRead;
    },
  };
}

/** The originals of every project, archived and deleted ones too (they can come back), and the files opened last. */
export async function loadKnownOriginals(): Promise<KnownOriginals> {
  let closedCount = 0;
  const [projects, recents] = await Promise.all([
    loadProjectsStrict(closed => { closedCount = closed.length; }), loadRecentAssetsStrict(),
  ]);
  return knownOriginals(
    projects.flatMap(project => project.documents), recents.flatMap(({ handle }) => (handle ? [handle] : [])),
    closedCount === 0 && projects.every(project => !project.unreadablePhotos?.length),
  );
}
