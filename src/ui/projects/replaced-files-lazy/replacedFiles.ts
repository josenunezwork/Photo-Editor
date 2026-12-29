/** Which photos of a project lie on a file that is no longer the one they were added from. */
import { isSameLinkedFile, linkedFileFacts, readLinkedFile, wasLinkedFileRead } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { listGrantPhotos } from '@/ui/hub/pickFolderAsProject';
import { projectExportOriginalSource } from '@/ui/projects/projectEditExport';

const AT_ONCE = 4;

interface FileDate { readonly size: number; readonly modified: number }

export async function datesInFolder(grantId: string): Promise<ReadonlyMap<string, FileDate>> {
  const { folders } = getPlatformHost();
  const listed = folders ? await listGrantPhotos(folders, grantId, () => true) : null;
  return new Map(listed?.photos.map((photo) => [photo.path, photo]));
}

/**
 * Never asks for permission. A photo stored before the file's size and date were is read only when the file is dated after
 * it was added, so that opening an old project does not read all its files: an older file copied over is found, and
 * refused, when it is written to or delivered. `answered` also finds those the person called another photo.
 */
export async function findReplacedPhotos(documents: readonly LibraryDocumentRef[], signal: AbortSignal, answered = false): Promise<readonly LibraryDocumentRef[]> {
  const folders = new Map<string, ReturnType<typeof datesInFolder>>();
  const isReplaced = async (ref: LibraryDocumentRef): Promise<boolean> => {
    const facts = linkedFileFacts(ref);
    const source = projectExportOriginalSource(ref);
    if (!facts || !source) return false;
    const { another } = facts;
    const isAnswered = ({ modified, size }: FileDate) => another?.size === size && another.modified === modified;
    const read = async () => {
      const found = await readLinkedFile(source, { mustBe: 'whatever-is-there', prompt: false });
      return found.ok ? found.file : null;
    };
    if (source.kind === 'folder') {
      if (!folders.has(source.grantId)) folders.set(source.grantId, datesInFolder(source.grantId));
      const now = (await folders.get(source.grantId)!).get(source.path);
      if (!now) return false;
      if (isAnswered(now)) return answered;
      if (facts.size === undefined && now.modified <= ref.addedAt) return false;
      if (facts.size !== undefined && facts.size !== now.size) return true;
      if (facts.modified === now.modified) return false;
      const file = await read();
      return file !== null && !await isSameLinkedFile(facts, file, now.modified);
    }
    const file = await read();
    if (!file) return false;
    if (isAnswered({ size: file.size, modified: file.lastModified })) return answered;
    if (facts.size === undefined && file.lastModified <= ref.addedAt && !wasLinkedFileRead(facts, file)) return false;
    return !await isSameLinkedFile(facts, file, file.lastModified);
  };
  const found = new Set<string>();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, documents.length) }, async () => {
    while (next < documents.length && !signal.aborted) {
      const ref = documents[next++]!;
      if (await isReplaced(ref).catch(() => false)) found.add(ref.id);
    }
  }));
  return signal.aborted ? [] : documents.filter(({ id }) => found.has(id));
}
