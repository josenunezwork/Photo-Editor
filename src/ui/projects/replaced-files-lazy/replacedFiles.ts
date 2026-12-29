/** Which photos of a project lie on a file that is no longer the one they were added from. */
import { fitsByDate, isLinkedFileUnproven, isSameLinkedFile, linkedFileFacts, readLinkedFile, wasLinkedFileRead } from '@/lib/library/linkedSource';
import { datesInFolder, type FolderDates } from '@/lib/library/linkedFolderDates';
import type { LibraryDocumentRef, LinkedFileDate } from '@/lib/library/types';
import { projectExportOriginalSource } from '@/ui/projects/projectEditExport';

const AT_ONCE = 4;

export interface ReplacedPhotosLook {
  /** Also finds the photos whose file the person called another photo. */
  readonly answered?: boolean;
  /** Told of the files of photos edited before the app kept what tells a file, when it sees them for the first time. */
  readonly onFirstLook?: (seen: ReadonlyMap<string, LinkedFileDate>) => void;
}

/**
 * Never asks for permission. A photo stored before the file's size and date were is read only when the file is dated after
 * it was added, so that opening an old project does not read all its files: an older file copied over is found, and
 * refused, when it is written to or delivered.
 */
export async function findReplacedPhotos(documents: readonly LibraryDocumentRef[], signal: AbortSignal, { answered = false, onFirstLook }: ReplacedPhotosLook = {}): Promise<readonly LibraryDocumentRef[]> {
  const folders = new Map<string, Promise<FolderDates>>();
  const seen = new Map<string, LinkedFileDate>();
  const isReplaced = async (ref: LibraryDocumentRef): Promise<boolean> => {
    const facts = linkedFileFacts(ref);
    const source = projectExportOriginalSource(ref);
    if (!source) return false;
    const read = async () => {
      const found = await readLinkedFile(source, { mustBe: 'whatever-is-there', prompt: false });
      return found.ok ? found.file : null;
    };
    let file: File | null = null;
    let now: LinkedFileDate | undefined;
    if (source.kind === 'folder') {
      if (!folders.has(source.grantId)) folders.set(source.grantId, datesInFolder(source.grantId));
      now = (await folders.get(source.grantId)!).get(source.path);
    } else {
      file = await read();
      now = file ? { size: file.size, modified: file.lastModified } : undefined;
    }
    if (!now) return false;
    if (facts?.another?.size === now.size && facts.another.modified === now.modified) return answered;
    if (facts?.hash === undefined) {
      if (!isLinkedFileUnproven(ref)) return false;
      const fits = fitsByDate(ref, now.size, now.modified);
      if (fits && facts?.size === undefined) seen.set(ref.id, now);
      return !fits;
    }
    const known = { ...facts, hash: facts.hash };
    if (known.size !== undefined && known.size !== now.size) return true;
    if (known.modified === undefined ? now.modified <= ref.addedAt && !wasLinkedFileRead(known, now) : known.modified === now.modified) return false;
    file ??= await read();
    return file !== null && !await isSameLinkedFile(known, file, now.modified);
  };
  const found = new Set<string>();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, documents.length) }, async () => {
    while (next < documents.length && !signal.aborted) {
      const ref = documents[next++]!;
      if (await isReplaced(ref).catch(() => false)) found.add(ref.id);
    }
  }));
  if (signal.aborted) return [];
  if (seen.size > 0) onFirstLook?.(seen);
  return documents.filter(({ id }) => found.has(id));
}
