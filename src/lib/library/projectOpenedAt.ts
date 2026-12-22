import type { LibraryProject } from './types';

/** When one of the project's photos was last opened, or `null` when none was (or the record is damaged). */
export function projectOpenedAt(project: LibraryProject): number | null {
  const at = project.lastOpenedAt;
  return typeof at === 'number' && Number.isFinite(at) ? at : null;
}
