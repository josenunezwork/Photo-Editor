import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { requestProjectMethods } from '@/ui/projects/projectMethodsRequest';

/**
 * The project header's Looks… dialog, reached the way Ask's Make These Consistent reaches the page: queue the request,
 * show the project. The controller hands it to the runtime, which reads no editor or hub state itself.
 */
export function openAskSetProjectLooks(projectId: string): void {
  requestProjectMethods(projectId, { looks: true });
  useLibraryStore.getState().selectHubProject(projectId);
  useEditorStore.getState().setHubOpen(true);
}
