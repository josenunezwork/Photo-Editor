import { askPhotoConversationKey } from '@/lib/library/askPhotoConversations';
import { askLiveBakeScope, askSavedBakeScope, markAskPhotoKeepsBaked, readAskPhotoEditMemory, unmarkAskPhotoKeepsBaked } from '@/lib/library/askPhotoEditMemory';
import type { LibraryProject } from '@/lib/library/types';
import type { Command } from '@/state/history';
import { getProjectDocumentLink } from './projectDocumentLinkage';

export function projectAskPhotoStorageKey(documentId: string, projects: readonly LibraryProject[]): string | null {
  const link = getProjectDocumentLink(documentId);
  if (!link) return null;
  const project = projects.find(candidate => candidate.id === link.projectId && candidate.documents.some(photo => photo.id === link.refId));
  return project ? askPhotoConversationKey(project.id, project.createdAt, link.refId) : null;
}

export function projectAskPhotoBakeScopes(documentId: string): readonly string[] {
  const live = askLiveBakeScope(documentId);
  const tileDocumentId = getProjectDocumentLink(documentId)?.tileDocumentIdAtOpen;
  return tileDocumentId ? [live, askSavedBakeScope(tileDocumentId)] : [live];
}

/** The kept looks whose pixels are baked into the photo as it is now. */
export function bakedAskPhotoVisits(memoryKey: string, documentId: string): readonly string[] {
  const scopes = projectAskPhotoBakeScopes(documentId);
  return readAskPhotoEditMemory(memoryKey).filter(keep => keep.bakedIn?.some(scope => scopes.includes(scope))).map(keep => keep.visit);
}

const marks = new WeakMap<Command, { key: string; scope: string; visits: readonly string[] }>();

export function updateProjectAskPhotoHistory(command: Command, undone: boolean, documentId: string, projects: readonly LibraryProject[]): void {
  if (undone) {
    const mark = marks.get(command);
    if (mark) unmarkAskPhotoKeepsBaked(mark.key, mark.scope, mark.visits);
    marks.delete(command);
    return;
  }
  const key = projectAskPhotoStorageKey(documentId, projects);
  if (!key || !command.rasterizedAdjustments?.length) return;
  const scope = askLiveBakeScope(documentId);
  const visits = markAskPhotoKeepsBaked(key, scope, command.rasterizedAdjustments);
  if (visits.length) marks.set(command, { key, scope, visits });
}
