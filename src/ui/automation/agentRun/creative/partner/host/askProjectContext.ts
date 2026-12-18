import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { readEffectiveAskProjectScopeId } from '@/ui/automation/agentRun/creative/partner/scope/askScopeFacts';

export { readEffectiveAskProjectScopeId, useEffectiveAskProjectScopeId } from '@/ui/automation/agentRun/creative/partner/scope/askScopeFacts';

/** An explicit project entry retains its scope even while another photo remains open behind Ask. */
export function currentAskProject() {
  const library = useLibraryStore.getState();
  const document = useEditorStore.getState().document;
  const projectId = readEffectiveAskProjectScopeId() ?? (document ? getProjectDocumentLink(document.id)?.projectId ?? library.hubProjectId : library.hubProjectId);
  return library.projects.find(project => project.id === projectId) ?? null;
}
