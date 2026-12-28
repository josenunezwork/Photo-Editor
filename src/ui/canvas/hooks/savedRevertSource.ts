/**
 * What File ▸ Revert to Saved can go back to, and why it cannot. Boot-resident (the menu reads it), so the reload
 * itself lives in `revertToSaved.ts`, which loads on the first use.
 *
 * A project photo goes back to the version its project holds. Any other document goes back to the file it was opened
 * from, or last saved to. Only a `File` reference is kept, in memory, never pixels. This is not the reopen source in
 * `contextReopenSources.ts`: that one leaves as soon as a GPU checkpoint covers the document, and never follows a save.
 */
import { prunePixelRecords } from '@/lib/document/layerPixelRecord';
import { chosenBefore } from '@/lib/effect/chosenBefore';
import { pruneOpenedPhotos } from '@/lib/effect/openedPhoto';
import type { LibraryProject } from '@/lib/library/types';
import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useHistoryBrushStore } from '@/state/historyBrushStore';
import { useLibraryStore } from '@/state/libraryStore';
import { documentShowsUnsaved, useProjectCollectionSaveStore } from '@/ui/projects/projectCollectionSaveState';
import { detachedProjectPhotos, getProjectDocumentLink, linkedProjectPhoto, projectDocumentsAtOpen, useProjectDocumentLinkStore, type ProjectDocumentLink } from '@/ui/projects/projectDocumentLinkState';
import type { ContextReopenSource } from './contextReopenSources';
import { pruneOpenedLayers } from './openedLayers';

export type SavedRevertFile = Extract<ContextReopenSource, { readonly file: File }>;

export type SavedRevertSource =
  | { readonly kind: 'file'; readonly saved: SavedRevertFile; readonly link: ProjectDocumentLink | null }
  | { readonly kind: 'version'; readonly tileDocumentId: string; readonly title: string; readonly link: ProjectDocumentLink };

export const REVERT_COPY = {
  menu: 'Revert to Saved',
  busy: 'Reverting to saved',
  done: 'Reverted to saved',
  // Row reasons carry no period, like every other menu reason.
  noDocument: 'Open or create a document first',
  nothingSaved: 'There is no saved copy to go back to',
  nothingChanged: 'Nothing has changed since the last save',
  nothingChangedSinceOpen: 'Nothing has changed since you opened it',
  changedInProject: 'This photo changed in the project since you opened it',
  following: 'Opening the version in the project',
  followed: 'This photo changed in its project, so it changed here too',
  finishEditing: 'Finish the edit on the canvas before reverting.',
  changedMeanwhile: 'The photo changed before it could be reverted. Try again.',
  failed: 'The saved copy could not be opened. Your edits are still here.',
  fileChanged: 'The file was changed, moved or deleted outside the editor, so its saved copy is gone. Your edits are still here.',
  tooLarge: 'This photo is too large to revert in place. Close it without saving, then open it again.',
  unconfirmed: 'Could not confirm the revert. Check the photo and History before going on.',
} as const;

const savedFiles = new Map<string, SavedRevertFile>();

/** `null` when the document's file can no longer be named, so Revert never goes back to an older one. */
export function recordSavedRevertFile(documentId: string, saved: SavedRevertFile | null): void {
  if (saved) savedFiles.set(documentId, saved);
  else savedFiles.delete(documentId);
}

export function savedRevertFileFor(documentId: string): SavedRevertFile | null {
  return savedFiles.get(documentId) ?? null;
}

/** Keeps only open documents, so a closed tab never holds its file. */
export function pruneSavedRevertFiles(liveDocumentIds: ReadonlySet<string>): void {
  for (const id of [...savedFiles.keys()]) if (!liveDocumentIds.has(id)) savedFiles.delete(id);
  pruneOpenedPhotos(liveDocumentIds);
  pruneOpenedLayers(liveDocumentIds);
  prunePixelRecords(liveDocumentIds);
  const chosen = chosenBefore.getState().chosen;
  if (chosen && !liveDocumentIds.has(chosen.documentId)) chosenBefore.setState({ chosen: null });
  const { marked } = useHistoryBrushStore.getState();
  if (marked && !liveDocumentIds.has(marked.documentId)) useHistoryBrushStore.setState({ marked: null });
}

/** `following`: the project moved to another version, and the open photo goes there. */
export function savedRevertSource(document: Document, projects: readonly LibraryProject[], following = false): SavedRevertSource | 'none' | 'changed-in-project' {
  const saved = savedRevertFileFor(document.id);
  const link = getProjectDocumentLink(document.id);
  // A photo taken out of its project has no saved version left, and its first original is not its last save.
  if (!link) return saved && !detachedProjectPhotos.has(document.id) ? { kind: 'file', saved, link: null } : 'none';
  const photo = linkedProjectPhoto(projects.find((project) => project.id === link.projectId), link);
  if (!photo) return 'none';
  if (!following && link.head && !matchesProjectPhotoHead(photo, link.head)) return 'changed-in-project';
  if (photo.source.kind === 'snapshot') return { kind: 'version', tileDocumentId: photo.source.tileDocumentId, title: photo.title, link };
  // Not saved to the project yet: its saved state is the linked original this tab opened.
  return saved && (photo.source.kind === 'handle' || photo.source.kind === 'folder') ? { kind: 'file', saved, link } : 'none';
}

/** Undone past a save to the project: the photo as opened is clean, but it is no longer the version the project holds. */
function showsOlderHead(document: Document): boolean {
  const saved = getProjectDocumentLink(document.id)?.head;
  const opened = projectDocumentsAtOpen.get(document)?.head;
  return !!saved && !!opened && (saved.tileDocumentId !== opened.tileDocumentId || saved.revisionAtAdd !== opened.revisionAtAdd);
}

/** The menu row's reason, or `null` when Revert can run. */
export function revertToSavedRefusal(document: Document | null, dirty: boolean, savedToFile: boolean, projects: readonly LibraryProject[]): string | null {
  if (!document) return REVERT_COPY.noDocument;
  const source = savedRevertSource(document, projects);
  if (source === 'none') return REVERT_COPY.nothingSaved;
  if (!documentShowsUnsaved(dirty, document, savedToFile, projects) && !showsOlderHead(document)) {
    const hasSavedCopy = savedToFile || source === 'changed-in-project' || source.kind === 'version' || source.saved.kind === 'project';
    return hasSavedCopy ? REVERT_COPY.nothingChanged : REVERT_COPY.nothingChangedSinceOpen;
  }
  return source === 'changed-in-project' ? REVERT_COPY.changedInProject : null;
}

export function readRevertToSavedRefusal(): string | null {
  const { document, dirty } = useEditorStore.getState();
  const { activeTabId, savedDocumentByTabId } = useDocumentTabsStore.getState();
  return revertToSavedRefusal(document, dirty, activeTabId !== null && savedDocumentByTabId.has(activeTabId), useLibraryStore.getState().projects);
}

export function useRevertToSavedRefusal(document: Document | null): string | null {
  const dirty = useEditorStore((state) => state.dirty);
  const savedToFile = useDocumentTabsStore((state) => state.activeTabId !== null && state.savedDocumentByTabId.has(state.activeTabId));
  // The link and receipt maps are module state; their epochs are the change signal for the read below.
  useProjectDocumentLinkStore((state) => state.epoch);
  useProjectCollectionSaveStore((state) => state.epoch);
  return useLibraryStore((state) => revertToSavedRefusal(document, dirty, savedToFile, state.projects));
}
