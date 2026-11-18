import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';

export function readEffectiveAskProjectScopeId(): string | null {
  const workspace = useAgentWorkspaceStore.getState();
  if (workspace.hubAskProjectId !== null) {
    if (workspace.hubAskTransientLeaseCount > 0 || useEditorStore.getState().automationDocumentIsolationActive) {
      return workspace.hubAskProjectId;
    }
    const library = useLibraryStore.getState();
    return useEditorStore.getState().hubOpen
      && library.hubSection === 'projects'
      && library.hubProjectId === workspace.hubAskProjectId
      ? workspace.hubAskProjectId
      : workspace.editorAskBeforeHub?.projectScopeId ?? null;
  }
  return workspace.projectScopeId;
}

export function useEffectiveAskProjectScopeId(): string | null {
  const projectScopeId = useAgentWorkspaceStore(state => state.projectScopeId);
  const hubAskProjectId = useAgentWorkspaceStore(state => state.hubAskProjectId);
  const hubAskTransientLeaseCount = useAgentWorkspaceStore(state => state.hubAskTransientLeaseCount);
  const fallbackScopeId = useAgentWorkspaceStore(state => state.editorAskBeforeHub?.projectScopeId ?? null);
  const hubOpen = useEditorStore(state => state.hubOpen);
  const isolated = useEditorStore(state => state.automationDocumentIsolationActive);
  const hubSection = useLibraryStore(state => state.hubSection);
  const hubProjectId = useLibraryStore(state => state.hubProjectId);
  if (hubAskProjectId !== null) {
    if (hubAskTransientLeaseCount > 0 || isolated) return hubAskProjectId;
    return hubOpen && hubSection === 'projects' && hubProjectId === hubAskProjectId
      ? hubAskProjectId
      : fallbackScopeId;
  }
  return projectScopeId;
}

/** An explicit project entry retains its scope even while another photo remains open behind Ask. */
export function currentAskProject() {
  const library = useLibraryStore.getState();
  const document = useEditorStore.getState().document;
  const projectId = readEffectiveAskProjectScopeId() ?? (document ? getProjectDocumentLink(document.id)?.projectId ?? library.hubProjectId : library.hubProjectId);
  return library.projects.find(project => project.id === projectId) ?? null;
}
