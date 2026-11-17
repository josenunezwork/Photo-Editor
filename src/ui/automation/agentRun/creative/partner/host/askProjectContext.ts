import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';

/** An explicit project entry retains its scope even while another photo remains open behind Ask. */
export function currentAskProject() {
  const library = useLibraryStore.getState();
  const document = useEditorStore.getState().document;
  const projectId = useAgentWorkspaceStore.getState().projectScopeId ?? (document ? getProjectDocumentLink(document.id)?.projectId ?? library.hubProjectId : library.hubProjectId);
  return library.projects.find(project => project.id === projectId) ?? null;
}
