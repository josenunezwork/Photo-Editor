/**
 * Photos edited before the app kept what tells their file from another one get it afterwards: size and date when the app
 * first sees the file, the SHA-256 when the file is first read. It is no change of the project: no step of Undo, no new date.
 */
import { sha256Blob } from '@/lib/automation/core/digest';
import { mutateProjectTileReferences } from '@/lib/library/libraryDb';
import { fitsByDate, isLinkedFileUnproven, linkedFileFacts } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef, LinkedFileFacts } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { refreshProjectPhotoCache } from '@/ui/projects/saveProjectEdit';

type FirstFacts = Pick<LinkedFileFacts, 'hash' | 'modified'> & { readonly size: number };

export async function keepLinkedFileFacts(projectId: string, facts: ReadonlyMap<string, FirstFacts>): Promise<void> {
  const written = await mutateProjectTileReferences(projectId, (fresh) => {
    let isChanged = false;
    const documents = fresh.documents.map((ref) => {
      const first = facts.get(ref.id);
      // Another window may have said meanwhile what the file is.
      if (!first || !isLinkedFileUnproven(ref) || !fitsByDate(ref, first.size, first.modified)) return ref;
      isChanged = true;
      return { ...ref, linkedFile: { ...linkedFileFacts(ref), ...first } };
    });
    return isChanged ? { ...fresh, documents } : null;
  }, 'version-eviction');
  if (written.status === 'changed') refreshProjectPhotoCache(written.project);
}

const WRITE_AFTER_MS = 1_000;
const waiting = new Map<string, FirstFacts>();
let timer: ReturnType<typeof setTimeout> | undefined;

async function writeWaiting(): Promise<void> {
  const facts = new Map(waiting);
  waiting.clear();
  for (const { documents, id } of useLibraryStore.getState().projects) {
    if (documents.some((ref) => facts.has(ref.id))) await keepLinkedFileFacts(id, facts);
  }
}

/** Takes the fingerprint of a file that was just read for a photo without one. An export's photos are written together. */
export async function keepFingerprint(ref: LibraryDocumentRef, file: File, isDated: boolean): Promise<void> {
  waiting.set(ref.id, { hash: await sha256Blob(file), size: file.size, ...(isDated ? { modified: file.lastModified } : {}) });
  clearTimeout(timer);
  timer = setTimeout(() => { void writeWaiting().catch(() => undefined); }, WRITE_AFTER_MS);
}
