import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import type { AskSetResolvedScope } from './useAskSetController';

export function detectAvailableAskSetContext(): {
  readonly availableCount: number;
  readonly scope: AskSetResolvedScope | null;
  readonly projectId: string | null;
  readonly projectName: string | null;
} {
  const openDoc = useEditorStore.getState().document;
  const linkedProjectId = openDoc ? getProjectDocumentLink(openDoc.id)?.projectId ?? null : null;
  const library = useLibraryStore.getState();
  const projectId = useAgentWorkspaceStore.getState().projectScopeId ?? linkedProjectId ?? library.hubProjectId;
  const project = projectId ? library.projects.find(item => item.id === projectId) ?? null : null;
  if (project) {
    const selectedIds = projectPhotoSelection(project.id);
    const validSelected = selectedIds.filter(id =>
      project.documents.some(doc => doc.id === id && doc.source.kind !== 'placeholder'),
    );
    if (validSelected.length > 0) {
      return {
        availableCount: validSelected.length,
        scope: 'selection',
        projectId: project.id,
        projectName: project.name,
      };
    }
    const validDocs = project.documents.filter(doc => doc.source.kind !== 'placeholder');
    if (validDocs.length > 0) {
      return {
        availableCount: validDocs.length,
        scope: 'project',
        projectId: project.id,
        projectName: project.name,
      };
    }
  }
  const tabs = useDocumentTabsStore.getState().tabs.filter(tab => tab.kind === 'document');
  if (tabs.length > 1) {
    return {
      availableCount: tabs.length,
      scope: 'tabs',
      projectId: null,
      projectName: null,
    };
  }
  return { availableCount: 0, scope: null, projectId: null, projectName: null };
}

