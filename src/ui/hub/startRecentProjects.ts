import { useMemo } from 'react';

import { projectOpenedAt } from '@/lib/library/projectOpenedAt';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { existingSampleProject } from './hubSampleExisting';

// Start is in the boot bundle, so this decides whether there is a project row without the row's own code: importing
// StartProjectRow (or the projects page's models) here puts the automation runtime into every start.

/** When this project was last worked in: opened or changed, whichever is later. */
export const lastTouched = (project: LibraryProject) => Math.max(project.updatedAt, projectOpenedAt(project) ?? 0);

/** The person's own live projects, newest first. The sample project is not theirs: with nothing else here, Start keeps offering the samples. */
export function startRecentProjects(projects: readonly LibraryProject[]): LibraryProject[] {
  const sample = existingSampleProject(projects);
  return projects
    .filter(project => project !== sample && project.archivedAt === undefined && project.deletedAt === undefined)
    .sort((a, b) => lastTouched(b) - lastTouched(a));
}

export function useStartRecentProjects(): LibraryProject[] {
  const projects = useLibraryStore(state => state.projects);
  return useMemo(() => startRecentProjects(projects), [projects]);
}
