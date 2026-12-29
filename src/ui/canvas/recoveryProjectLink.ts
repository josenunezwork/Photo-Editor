import type { LibraryProject } from '@/lib/library/types';
import type { RecoveryProjectLink } from '@/lib/platform/sessionRecovery';
import { linkedProjectPhoto, type ProjectDocumentLink } from '@/ui/projects/projectDocumentLinkState';

/** Copies one live project link into the plain shape a checkpoint stores; undefined when unlinked. */
export function recoveryProjectLinkCopy(link: ProjectDocumentLink | undefined): RecoveryProjectLink | undefined {
  if (!link) return undefined;
  return {
    projectId: link.projectId,
    refId: link.refId,
    ...(link.projectName !== undefined ? { projectName: link.projectName } : {}),
    ...(link.revisionAtOpen !== undefined ? { revisionAtOpen: link.revisionAtOpen } : {}),
    ...(link.tileDocumentIdAtOpen !== undefined ? { tileDocumentIdAtOpen: link.tileDocumentIdAtOpen } : {}),
    ...(link.head ? { head: { tileDocumentId: link.head.tileDocumentId, revisionAtAdd: link.head.revisionAtAdd } } : {}),
    ...(link.projectCreatedAt !== undefined ? { projectCreatedAt: link.projectCreatedAt } : {}),
  };
}

const optionalNumber = (value: unknown) => value === undefined || (typeof value === 'number' && Number.isFinite(value));
const optionalString = (value: unknown) => value === undefined || typeof value === 'string';

function storedLink(value: unknown): RecoveryProjectLink | null {
  if (!value || typeof value !== 'object') return null;
  const link = value as Partial<RecoveryProjectLink>;
  if (typeof link.projectId !== 'string' || !link.projectId || typeof link.refId !== 'string' || !link.refId) return null;
  if (!optionalString(link.projectName) || !optionalNumber(link.revisionAtOpen) || !optionalString(link.tileDocumentIdAtOpen)
    || !optionalNumber(link.projectCreatedAt)) return null;
  const head = link.head;
  if (head !== undefined && (!head || typeof head !== 'object'
    || !(head.tileDocumentId === null || typeof head.tileDocumentId === 'string')
    || !(head.revisionAtAdd === null || (typeof head.revisionAtAdd === 'number' && Number.isFinite(head.revisionAtAdd))))) return null;
  return link as RecoveryProjectLink;
}

/**
 * The link a restored checkpoint may carry, re-checked against the Library as it is now.
 * Null (restore unlinked) when the checkpoint has no link, or its project or photo no longer
 * exists, the project is in Recently deleted, the photo's bytes are on another device, or the
 * project id now names a different project: never a different photo, never one Save cannot write.
 */
export async function resolveRecoveryProjectLink(
  stored: unknown, loadProject: (id: string) => Promise<LibraryProject | null>,
): Promise<ProjectDocumentLink | null> {
  const link = storedLink(stored);
  if (!link) return null;
  let project: LibraryProject | null;
  try { project = await loadProject(link.projectId); } catch { return null; }
  if (!project || project.id !== link.projectId) return null;
  const photo = linkedProjectPhoto(project, link);
  if (!photo || photo.source.kind === 'placeholder') return null;
  return { ...link, ...(link.head ? { head: { ...link.head } } : {}), projectName: project.name };
}

/**
 * Reads the Library before the restored document goes live and returns a synchronous step that
 * reconnects it to its project photo. Save then writes back to that photo and the back button names
 * the project, as when the photo is opened from its project. The project is read from the hydrated
 * Library store, the same cache Save reads, so a link is never restored that Save would refuse.
 * The project modules load lazily to stay out of the canvas chunk.
 */
export async function prepareRecoveryProjectLink(stored: unknown): Promise<(documentId: string) => void> {
  if (!storedLink(stored)) return () => {};
  const [{ useLibraryStore }, linkage] = await Promise.all([import('@/state/libraryStore'), import('@/ui/projects/projectDocumentLinkage')]);
  // A restore can run before anything opened the Library; a failed hydration leaves it empty and restores unlinked.
  if (!useLibraryStore.getState().hydrated) {
    try { await useLibraryStore.getState().hydrateLibrary(); } catch { return () => {}; }
  }
  const link = await resolveRecoveryProjectLink(stored, async id => {
    const state = useLibraryStore.getState();
    return state.hydrated ? state.projects.find(project => project.id === id) ?? null : null;
  });
  if (!link) return () => {};
  // Not "at open": the restored document holds edits the project photo never saw.
  return documentId => linkage.rememberProjectDocumentLink(documentId, link, false);
}

/** Opens a recovery copy that is a project file, and connects what it opened to its project photo. */
export async function openWithProjectLink(stored: unknown, open: () => Promise<unknown>): Promise<void> {
  const [linkDocument, { useEditorStore }] = await Promise.all([prepareRecoveryProjectLink(stored), import('@/state/editorStore')]);
  const before = useEditorStore.getState().document;
  await open();
  const { document } = useEditorStore.getState();
  if (document && document !== before) linkDocument(document.id);
}
