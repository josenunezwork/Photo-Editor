import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { ProjectOpenSessionTarget } from './projectOpenSessionModel';

export function hasProjectContinueHistory(
  project: LibraryProject,
  sessions: ReadonlyMap<string, readonly ProjectOpenSessionTarget[]>,
): boolean {
  if (sessions.size > 0) return true;
  // Count only history the click can reopen: a remembered or opened photo that
  // is still in the project and not a placeholder. Every such photo keeps
  // projectContinueSources non-empty.
  const remembered = new Set(project.editingSession?.documentIds ?? []);
  return project.documents.some(ref => ref.source.kind !== 'placeholder'
    && (remembered.has(ref.id) || typeof ref.lastOpenedAt === 'number'));
}

export function projectContinueTarget(project: LibraryProject, sessions: ReadonlyMap<string, readonly ProjectOpenSessionTarget[]>): ProjectOpenSessionTarget | undefined {
  const targets = [...sessions.values()].flat();
  return targets.find(target => target.current)
    ?? targets.find(target => target.refId === project.editingSession?.activeDocumentId)
    ?? targets.sort((a, b) => (project.documents.find(ref => ref.id === b.refId)?.lastOpenedAt ?? 0)
      - (project.documents.find(ref => ref.id === a.refId)?.lastOpenedAt ?? 0))[0];
}

export function projectContinueSources(project: LibraryProject): LibraryDocumentRef[] {
  const available = project.documents.filter(ref => ref.source.kind !== 'placeholder');
  const remembered = project.editingSession?.documentIds.flatMap(id => available.filter(ref => ref.id === id)) ?? [];
  const sources = remembered.length ? remembered : [...available].sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0)).slice(0, 1);
  const active = project.editingSession?.activeDocumentId;
  // Open the last active photo last so native opening leaves it active.
  return sources.filter(ref => ref.id !== active).concat(sources.filter(ref => ref.id === active));
}

export async function reopenProjectSources(sources: readonly LibraryDocumentRef[], isCurrent: () => boolean,
  open: (ref: LibraryDocumentRef, keepHubOpen: boolean) => Promise<boolean>): Promise<boolean> {
  for (let index = 0; index < sources.length; index += 1) {
    if (!isCurrent()) return false;
    if (!await open(sources[index], index !== sources.length - 1)) return false;
  }
  return sources.length > 0;
}
