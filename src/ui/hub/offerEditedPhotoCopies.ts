/** Offers the files an import recognised as photos the project already holds, edited, as copies beside them. Loaded when it happens. */
import type { EditedPhotosFound } from '@/lib/library/editedPhotosFound';
import { duplicateLayerNameDraft } from '@/lib/layer/layerNames';
import { countNoun } from '@/lib/shell/copyFormat';
import type { ShowNotification } from '@/lib/platform/notifications';
import { useLibraryStore } from '@/state/libraryStore';

const COPY = {
  found: (names: readonly string[], project: string) => (names.length === 1
    ? `“${names[0]}” is already in “${project}”, with your edits.`
    : `${countNoun(names.length, 'photo')} are already in “${project}”, with your edits.`),
  add: (count: number) => (count === 1 ? 'Add as a Copy' : 'Add as Copies'),
  failed: 'The copy could not be added. Try again.',
} as const;

const titleOf = (fileName: string) => fileName.replace(/\.[^.]+$/u, '');
const projectNow = (id: string) => useLibraryStore.getState().projects.find(project => project.id === id && project.deletedAt === undefined);

async function addCopies({ projectId, sources }: EditedPhotosFound, showToast: ShowNotification): Promise<void> {
  const { ingestFilesToProject, ingestSummaryToast } = await import('@/lib/library/bulkIngest');
  const taken = (projectNow(projectId)?.documents ?? []).map(doc => ({ name: doc.title, parentId: null }));
  const copies = sources.map((source) => {
    const title = duplicateLayerNameDraft(taken, { name: titleOf(source.file.name), parentId: null });
    taken.push({ name: title, parentId: null });
    return { ...source, title };
  });
  const { addDocumentToProject, addDocumentsToProject } = useLibraryStore.getState();
  // Without `existingDocuments` nothing is left out: the person has just asked for these.
  const summary = await ingestFilesToProject(copies, projectId, { addDocumentToProject, addDocumentsToProject }, { onProgress: () => undefined });
  showToast(ingestSummaryToast(summary, projectNow(projectId)?.name), summary.added > 0 ? 'success' : 'error');
}

export function offerEditedPhotoCopies(found: EditedPhotosFound, showToast: ShowNotification): void {
  const project = projectNow(found.projectId);
  if (!project) return;
  showToast(COPY.found(found.sources.map(source => titleOf(source.file.name)), project.name), 'info', {
    label: COPY.add(found.sources.length),
    run: () => { addCopies(found, showToast).catch(() => { showToast(COPY.failed, 'error'); }); },
  });
}
