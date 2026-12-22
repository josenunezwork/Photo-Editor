import type { ImportUpgradeMatchPair } from '@/lib/library/organization-lazy/projectImportUpgradeMatch';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { inFlight, type ReshotAddResult, type ReshotLibrary, reshotLibrary, save, list, outcomes, notify, receipts, reshotKey, type ReshotFile, type ReshotAnswer } from '@/ui/projects/away/reshot';

export const flightKey = (projectId: string, documentId: string) => `${projectId}\n${documentId}`;

export function storedPhoto(projectId: string, documentId: string): LibraryDocumentRef | undefined {
  return useLibraryStore.getState().projects.find(project => project.id === projectId)?.documents.find(ref => ref.id === documentId);
}

/**
 * The folder's question port for one project, asked before a re-shot file is read. An unseen file becomes a pending
 * question and answers `ask`, and so does a pending one: there is no default answer and no timeout. An answered one
 * gives its answer once and is then forgotten. A file whose earlier photo is no longer in the project is simply new.
 */
export function reshotPort(projectId: string, hasPhoto: (projectId: string, documentId: string) => boolean = (id, doc) => storedPhoto(id, doc) !== undefined) {
  return (file: ReshotFile): ReshotAnswer => {
    const entries = list(projectId);
    const key = reshotKey(file);
    if (!hasPhoto(projectId, file.documentId)) {
      if (entries.some(entry => entry.key === key)) {
        save(projectId, entries.filter(entry => entry.key !== key));
        notify();
      }
      return 'add';
    }
    const entry = entries.find(candidate => candidate.key === key);
    if (!entry) {
      // A newer save of the same file replaces its older question rather than asking twice.
      const others = entries.filter(candidate => candidate.path !== file.path);
      save(projectId, [...others, { key, path: file.path, size: file.size, modified: file.modified, documentId: file.documentId, answer: 'pending' }]);
      notify();
      return 'ask';
    }
    if (entry.answer === 'pending') return 'ask';
    save(projectId, entries.filter(candidate => candidate.key !== key));
    if (entry.answer === 'replace') inFlight.set(flightKey(projectId, entry.documentId), entry);
    notify();
    return entry.answer;
  };
}

/** The pair the library's replace action takes, for this earlier photo and the copy just added from its new file. */
export async function reshotPair(existing: LibraryDocumentRef, incoming: LibraryDocumentRef): Promise<ImportUpgradeMatchPair | null> {
  const [{ projectPhotoHead }, { classifyImportUpgradeDimensions, photoHasKeptEdits }] = await Promise.all([
    import('@/lib/library/projectPhotoHead'),
    import('@/lib/library/organization-lazy/projectImportUpgradeMatch'),
  ]);
  const existingHead = projectPhotoHead(existing);
  const incomingHead = projectPhotoHead(incoming);
  if (!existingHead || !incomingHead) return null;
  const size = classifyImportUpgradeDimensions(existing.width, existing.height, incoming.width, incoming.height);
  const fileName = incoming.source.kind === 'handle' ? incoming.source.handle.name : incoming.title;
  return {
    stem: existing.title,
    existingId: existing.id,
    incomingId: incoming.id,
    title: existing.title,
    incomingFileName: fileName,
    existingWidth: existing.width,
    existingHeight: existing.height,
    incomingWidth: incoming.width,
    incomingHeight: incoming.height,
    existingHead,
    incomingHead,
    sizeChange: size.sizeChange,
    matchedAsCopy: false,
    looksDifferent: false,
    // The person chose this pair by name; nothing compared the pictures.
    comparisonUnavailable: true,
    hasEdits: photoHasKeptEdits(existing),
    warning: size.warning,
    defaultSelected: true,
  };
}

/** The head key the hot folder compares to tell a kept result from the photo it added (`HotFolderPanel`'s `headOf`). */
function headKey(head: { readonly tileDocumentId: string | null; readonly revisionAtAdd: number | null; }): string {
  return `${head.tileDocumentId ?? 'snapshot'}:${head.revisionAtAdd ?? ''}`;
}

/**
 * The folder's replace port: adds the new file as a photo the way the folder adds any photo, then installs it as the
 * newest version of the earlier photo, so the project ends with one photo, not two. On success it answers with the
 * earlier photo's id and its new head. A refused replace takes the just-added copy back out, leaves the earlier
 * photo as it was, and puts the question back.
 */
export function replacePort(project: Pick<LibraryProject, 'id'>, addPhoto: (file: File) => Promise<ReshotAddResult>,
  library: () => Promise<ReshotLibrary> = () => reshotLibrary()) {
  return async (documentId: string, file: File): Promise<ReshotAddResult> => {
    const projectId = project.id;
    const question = inFlight.get(flightKey(projectId, documentId));
    inFlight.delete(flightKey(projectId, documentId));
    let title = storedPhoto(projectId, documentId)?.title ?? file.name;
    const refuse = (whileOpen: boolean): ReshotAddResult => {
      if (question) {
        save(projectId, [...list(projectId).filter(entry => entry.key !== question.key), { ...question, answer: 'pending' }]);
        outcomes.set(projectId, { kind: 'refused', key: question.key, title, whileOpen });
      }
      notify();
      return { kind: 'failed' };
    };
    const added = await addPhoto(file);
    // The same bytes are already in the project (saved again unchanged): nothing to replace, the question is done.
    if (added.kind === 'already-in-project') return added;
    if (added.kind === 'failed') return refuse(false);
    const ports = await library();
    let whileOpen = false;
    try {
      const fresh = await ports.loadProject(projectId);
      const existing = fresh?.documents.find(ref => ref.id === documentId);
      if (existing?.title) title = existing.title;
      const incoming = fresh?.documents.find(ref => ref.id === added.documentId);
      const pair = existing && incoming ? await reshotPair(existing, incoming) : null;
      if (fresh && pair) {
        const result = await ports.replace({ projectId, projectCreatedAt: fresh.createdAt, pairs: [pair] });
        const entry = result.undoReceipt?.entries.find(candidate => candidate.existingId === documentId);
        if (result.replacedCount === 1 && result.undoReceipt && entry) {
          receipts.set(projectId, { receipt: result.undoReceipt, title: entry.title || title });
          outcomes.set(projectId, { kind: 'replaced', documentId, title: entry.title || title });
          notify();
          return { kind: 'added', documentId, head: headKey(entry.installedHead) };
        }
        whileOpen = result.skipped.some(skip => ports.refusedWhileOpen(skip.reason));
      }
    } catch {
      // A failed replace is a refused one: the library leaves both photos untouched.
    }
    try {
      await ports.removePhoto(projectId, added.documentId);
    } catch {
      // The copy stays as a second photo; the question is still asked again.
    }
    return refuse(whileOpen);
  };
}
