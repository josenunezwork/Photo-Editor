import type { LibraryProject } from '@/lib/library/types';
import type { RecoveryProjectLink } from '@/lib/platform/sessionRecovery';
import { getProjectDocumentLink, type ProjectDocumentLink } from '@/ui/projects/projectDocumentLinkState';

/** Copies the live project link of `documentId` into the plain shape a checkpoint stores; undefined when unlinked. */
export function recoveryProjectLinkFor(documentId: string): RecoveryProjectLink | undefined {
  const link = getProjectDocumentLink(documentId);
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
 * exists, or the project id now names a different project: never a different photo.
 */
export async function resolveRecoveryProjectLink(
  stored: unknown, loadProject: (id: string) => Promise<LibraryProject | null>,
): Promise<ProjectDocumentLink | null> {
  const link = storedLink(stored);
  if (!link) return null;
  let project: LibraryProject | null;
  try { project = await loadProject(link.projectId); } catch { return null; }
  if (!project || project.id !== link.projectId) return null;
  if (link.projectCreatedAt !== undefined && project.createdAt !== link.projectCreatedAt) return null;
  if (!project.documents.some(ref => ref.id === link.refId)) return null;
  return { ...link, ...(link.head ? { head: { ...link.head } } : {}), projectName: project.name };
}

/**
 * Reads the Library before the restored document goes live and returns a synchronous step that
 * reconnects it to its project photo. Save then writes back to that photo and the back button names
 * the project, as when the photo is opened from its project. Loaded lazily to keep the Library and
 * project modules out of the canvas chunk.
 */
export async function prepareRecoveryProjectLink(stored: unknown): Promise<(documentId: string) => void> {
  if (!storedLink(stored)) return () => {};
  const [{ loadProject }, linkage] = await Promise.all([import('@/lib/library/libraryDb'), import('@/ui/projects/projectDocumentLinkage')]);
  const link = await resolveRecoveryProjectLink(stored, loadProject);
  if (!link) return () => {};
  // Not "at open": the restored document holds edits the project photo never saw.
  return documentId => linkage.rememberProjectDocumentLink(documentId, link, false);
}
