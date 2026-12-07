import type { LibraryProject } from './types';
export type ProjectLifecycleView = 'active' | 'archived' | 'deleted';
export function projectIsActive(project: LibraryProject): boolean {
  return project.deletedAt === undefined && project.archivedAt === undefined;
}
export function projectsInView(projects: readonly LibraryProject[], view: ProjectLifecycleView): LibraryProject[] {
  return projects.filter(project => view === 'deleted' ? project.deletedAt !== undefined
    : view === 'archived' ? project.deletedAt === undefined && project.archivedAt !== undefined : projectIsActive(project));
}
