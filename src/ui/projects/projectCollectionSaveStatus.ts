import type { ProjectCollectionSaveStatus } from '@/lib/document/documentStats';
import type { LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';

import { documentIsBeingWritten, readLinkedProjectSaveAttempt, readProjectCollectionSave } from './projectCollectionSaveState';
import { detachedProjectPhotos, getProjectDocumentLink, linkedProjectPhoto, projectDocumentMatchesOpenHead } from './projectDocumentLinkState';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

/**
 * "Saved in project" status for a live document opened from a project photo.
 * Kept apart from `projectCollectionSaveState.ts` so boot-resident close
 * confirmation does not statically reach the project linkage.
 */
export function resolveProjectCollectionSaveStatus(
  document: Document | null,
  projects: readonly LibraryProject[],
): ProjectCollectionSaveStatus | null {
  if (!document) return null;
  const link = getProjectDocumentLink(document.id);
  if (!link) {
    // A photo's first save makes its project, and a file opened from disk has none: no link to name yet.
    if (documentIsBeingWritten(document.id)) return { state: 'saving', projectName: document.name.trim() || 'Untitled' };
    const name = detachedProjectPhotos.get(document.id)?.projectName;
    return name ? { state: 'detached', projectName: name, reason: COPY.photoRemoved(name) } : null;
  }
  const project = projects.find((entry) => entry.id === link.projectId);
  const ref = linkedProjectPhoto(project, link);
  if (!project || !ref) {
    const name = project?.createdAt === link.projectCreatedAt ? project?.name : link.projectName;
    const projectName = name ?? COPY.project;
    return { state: 'detached', projectName, reason: COPY.photoRemoved(projectName) };
  }
  if (ref.source.kind === 'placeholder') return { state: 'failed', projectName: project.name, reason: COPY.changed };
  const attempt = readLinkedProjectSaveAttempt(document);
  if (documentIsBeingWritten(document.id)) return { state: 'saving', projectName: project.name };
  const receipt = readProjectCollectionSave(document, projects);
  if (receipt && receipt.projectId === project.id && receipt.refId === ref.id) {
    return { state: 'saved', projectName: project.name };
  }
  if (attempt?.state === 'failed') return { ...attempt, projectName: project.name };
  const cleanAtHead = projectDocumentMatchesOpenHead(document, project, ref);
  return {
    state: cleanAtHead ? 'saved' : 'unsaved',
    projectName: project.name,
  };
}
