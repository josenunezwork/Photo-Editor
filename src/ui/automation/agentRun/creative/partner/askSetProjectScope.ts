import type { LibraryProject } from '@/lib/library/types';

export type AskSetScopeChoice = 'tabs' | 'project' | 'selection';
export type { AskActiveScope } from '@/ui/automation/agentRun/creative/partner/scope/askSetScope';

export function initialAskSetScope(project: LibraryProject | undefined, selectedIds: readonly string[], sourceRefId?: string): AskSetScopeChoice {
  if (!project) return 'tabs';
  const selected = new Set(selectedIds);
  return project.documents.some(ref => ref.id !== sourceRefId && selected.has(ref.id)) ? 'selection' : 'project';
}
