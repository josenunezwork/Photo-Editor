import type { LibraryProject } from '@/lib/library/types';

export function initialAskSetScope(project: LibraryProject | undefined, selectedIds: readonly string[], sourceRefId?: string): 'tabs' | 'project' | 'selection' {
  if (!project) return 'tabs';
  const selected = new Set(selectedIds);
  return project.documents.some(ref => ref.id !== sourceRefId && selected.has(ref.id)) ? 'selection' : 'project';
}
