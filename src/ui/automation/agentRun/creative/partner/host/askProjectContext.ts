import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';

/** A linked photo wins over the Library selection that opened the workspace. */
export function currentAskProject() {
  const library = useLibraryStore.getState();
  const document = useEditorStore.getState().document;
  const projectId = document ? getProjectDocumentLink(document.id)?.projectId ?? library.hubProjectId : library.hubProjectId;
  return library.projects.find(project => project.id === projectId) ?? null;
}
