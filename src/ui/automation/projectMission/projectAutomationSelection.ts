import type { LibraryProject } from '@/lib/library/types';

/** A stale selection refuses review rather than silently adding other photos. */
export function projectAutomationSelection(project: LibraryProject, selected: readonly string[]): readonly string[] {
  if (selected.length === 0) return project.documents.map(ref => ref.id);
  const ids = new Set(selected);
  const ordered = project.documents.filter(ref => ids.has(ref.id)).map(ref => ref.id);
  return ordered.length === ids.size ? ordered : [...selected];
}
