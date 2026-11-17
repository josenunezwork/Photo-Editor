import type { ProjectCollectionSaveStatus } from '@/lib/document/documentStats';
import type { LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';

import { readProjectCollectionSave } from './projectCollectionSaveState';
import { getProjectDocumentLink } from './projectDocumentLinkage';

/**
 * "Saved in project" status for a live document opened from a project photo.
 * Kept apart from `projectCollectionSaveState.ts` so boot-resident close
 * confirmation does not statically reach the project linkage.
 */
export function resolveProjectCollectionSaveStatus(
  document: Document | null,
  dirty: boolean,
  projects: readonly LibraryProject[],
): ProjectCollectionSaveStatus | null {
  if (!document) return null;
  const link = getProjectDocumentLink(document.id);
  if (!link) return null;
  const project = projects.find((entry) => entry.id === link.projectId);
  const ref = project?.documents.find((entry) => entry.id === link.refId);
  if (!project || !ref || ref.source.kind === 'placeholder') return null;
  const receipt = readProjectCollectionSave(document, projects);
  if (receipt && receipt.projectId === project.id && receipt.refId === ref.id) {
    return { state: 'saved', projectName: project.name };
  }
  const cleanAtHead =
    !dirty
    && document.revision === (ref.revisionAtAdd ?? link.revisionAtOpen ?? document.revision);
  return {
    state: cleanAtHead ? 'saved' : 'unsaved',
    projectName: project.name,
  };
}
